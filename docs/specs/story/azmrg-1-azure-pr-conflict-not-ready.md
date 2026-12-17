# AZMRG-1: An Azure DevOps pull request that conflicts with its target is marked conflicting and refused as ready

Work item: original issue 113. Branch `story/azmrg-1-azure-pr-conflict-not-ready`, base `073e06e`. Spec: `docs/specs/story/azmrg-1-azure-pr-conflict-not-ready.md`.

## Problem

MRG-1 (#112) taught Hawkeye to read mergeability for GitHub pull requests. The Azure DevOps reader added by PRURL-1 (#108) reports none, so every Azure DevOps pull request is "unknown": it is never conflicting, `pr-ready` is never refused for a conflict, and Jarvis is never woken to send the story back to build. A story whose Azure DevOps PR conflicts with its target can be marked ready and moved to `merge`. This affects any owner whose repository is on Azure DevOps.

## Reproduction

`~/.ai-sdlc/stories/AZMRG-1/repro.mjs <worktree>` on 073e06e (output in `repro-before.txt` beside it). It stubs the `run` seam of `readAzurePr` with an active PR whose `az repos pr show` answer carries `mergeStatus: 'conflicts'`, an approved Build policy and no threads, drives a throwaway store to `ci` with `pr-opened`, runs `watchOnce`, then sends `pr-ready`.

- `readAzurePr` returns `{ head, status: 'passed', failedCount: 0, failures: [], review }` with no `merge` key.
- The stored observation has no `merge`, and the `pr-observed` event has no `conflict: true`, so Jarvis is not woken.
- `pr-ready` is accepted and the story moves to `merge`. Expected: refused with "Merge conflict with main on the observed head."

## Root cause

`summarizeAzureChecks` (`mission-console/watcher.mjs:161-181`) builds the Azure observation from the `az repos pr show` answer and never reads `data.mergeStatus`. The store is already provider-neutral: `observePr` accepts `merge` (`store.mjs:121-147`), `pr-ready` refuses a conflicting observation (`store.mjs:441`), and becoming `conflicting` in `ci` or `merge` wakes Jarvis. GitHub maps it in `summarizePr` (`watcher.mjs:43-46`).

## Settled decisions

1. Mapping, from the issue's acceptance criteria (planner settled, no question): `mergeStatus` `conflicts` is `conflicting`, `succeeded` is `clean`, and every other value (`queued`, `notSet`, `rejectedByPolicy`, `failure`, missing) carries no `merge`. Azure DevOps has no "behind" answer.
2. A completed or abandoned Azure DevOps PR carries no `merge`, whatever its `mergeStatus` says, as on GitHub (planner settled). Azure often keeps `succeeded` on a completed PR, so the status check comes first.
3. No new `az` call: `mergeStatus` is already in the `az repos pr show` answer (planner settled).
4. The end-to-end check is a new scenario, `azure-conflict-on-ready-pr`, not an extension of `conflict-on-ready-pr` (planner settled). Extending would put a second story and a second scripted Jarvis into a GitHub scenario, so a failure would not say which host broke. The new scenario stops at the return to build; the rebuild and republish steps after it are provider-neutral and stay covered by `conflict-on-ready-pr`.
5. The scenario reads the PR through `readAzurePr` with a `run` seam that answers from a JSON file the scenario rewrites (planner settled). The rig's Command Center sweeps registered PRs every 30 seconds with the real reader, so the rig gets a fail-closed `az` shim beside its `gh` stand-in: it prints "az is not available in the e2e rig" and exits 1. The daemon's sweep then warns and records nothing instead of reaching a real Azure CLI or the network. A full `az` stand-in is not needed.
6. No new story state and no new wake path: the fix only adds `merge` to an observation the store already accepts (planner settled). Lifecycle and decision-delivery models are untouched.
7. Before and after: captured as command output (owner, `azmrg1-before-after`). The before reference is `repro-before.txt`, already captured on 073e06e before any change; the after is a rerun of `repro.mjs` on the finished branch. Both go into the PR description as text.
8. Architecture diagram: a small data-flow diagram (owner, `azmrg1-diagram`), from `az repos pr show` through the observation to the store's conflict wake and `pr-ready` refusal.

## Fix

### mission-console/watcher.mjs

In `summarizeAzureChecks`, add `const merge = data.status !== 'active' ? null : azureMerge[data.mergeStatus] ?? null;` with `const azureMerge = { conflicts: 'conflicting', succeeded: 'clean' };` beside the other Azure constants, and spread `...(merge && { merge })` into the returned object, mirroring `summarizePr`. `readAzurePr` is unchanged.

### e2e/rig.mjs

Write a fail-closed `az` and `az.cmd` into the rig's `bin`, next to `gh` and `gh.cmd`.

### e2e/scenarios/azure-conflict-on-ready-pr.mjs

New scenario, shaped like `conflict-on-ready-pr`, with fictional names: story `E2E-AZURE-CONFLICT`, URL `https://dev.azure.com/e2e-org/E2E/_git/greetings/pullrequest/1`, made-up GUIDs for project and repository. Steps:

1. Seed the story to `ci` with `pr-opened` and a passed, clean observation; Hawkeye runs a first turn and keeps its assignment.
2. `watchOnce` with the Azure reader on `mergeStatus: 'succeeded'` reports no change; after the file switches to `conflicts`, it reports exactly one change, `merge: 'conflicting'`, and a `pr-observed` event with `conflict: true` is recorded in `ci`.
3. A scripted background Jarvis is woken past the assigned Hawkeye, releases it and records `return-to-build`; the story is in `building` with no `readyHead`, no worker and no stored observation.

### mission-console/README.md

Watcher paragraph, after "where only Build and Status policies count as checks.": add "It reads mergeability from GitHub's `mergeable` and `mergeStateStatus` and from Azure DevOps's `mergeStatus`, where `conflicts` is conflicting, `succeeded` is clean and any other value is unknown." `pr-observed` row, after "no `merge` means unknown,": add "(Azure DevOps reports only `conflicting` or `clean`; a completed or abandoned PR on either host carries none)".

### e2e/README.md

New row after `conflict-on-ready-pr`: "| `azure-conflict-on-ready-pr` | The same story on an Azure DevOps PR. The watcher reads it through the Azure reader with a stubbed `az` answer whose `mergeStatus` turns from `succeeded` to `conflicts`; it wakes Jarvis with `conflict: true`, and a scripted background Jarvis releases Hawkeye and returns the story to build. The rig's `az` is fail-closed, so the Command Center's own sweep never reaches a real Azure CLI. |"

## Acceptance criteria

1. The reproduction no longer fails: with `mergeStatus: 'conflicts'` the observation carries `merge: 'conflicting'`, the `pr-observed` event has `conflict: true`, and `pr-ready` is refused with "Merge conflict with main on the observed head."
2. `readAzurePr` on an active PR returns `merge: 'conflicting'` for `conflicts`, `merge: 'clean'` for `succeeded`, and no `merge` key for `queued`, `notSet`, `rejectedByPolicy`, `failure` and a missing field.
3. A completed or abandoned PR with `mergeStatus: 'conflicts'` or `succeeded` carries no `merge` key.
4. The existing test "an Azure DevOps read runs show, policy list and one thread read" passes unchanged, so the field comes from `az repos pr show` and no call is added.
5. A store-level test runs an Azure `conflicts` read through `watchOnce` on a story in `ci`: Jarvis's news has the `pr-observed` with `conflict: true`, and `pr-ready` on that head is refused with the message above.
6. `node e2e/run.mjs` runs `azure-conflict-on-ready-pr`, which fails on 073e06e at step 2 and passes with the fix; `conflict-on-ready-pr` still passes.
7. `mission-console/README.md` and `e2e/README.md` carry the wording in Fix.
8. `node --test` (comment ratchet, private-details and lifecycle model included), `node e2e/run.mjs` and gitleaks pass.

## Test level

Unit and contract tests through the `run` seam, one store-level integration test, and one e2e scenario. Written first, by a separate subagent:

- `mission-console/watcher-hosts.test.mjs`: one test per mapping (AC 2) and one for ended PRs (AC 3), asserting the whole observation with `deepEqual` or `'merge' in`, never `=== undefined`.
- `mission-console/pull-request-store.test.mjs`: AC 5.
- `e2e/scenarios/azure-conflict-on-ready-pr.mjs` and the rig shim: AC 6.

Focused: `node --test mission-console/watcher-hosts.test.mjs mission-console/pull-request-store.test.mjs`. Full: `node --test`, then `node e2e/run.mjs`.

## Run decisions

- Before and after: method command output. Screen: none, the change has no UI. Environment: the story worktree, offline, through the `run` seam stub in `repro.mjs`. Before reference: `~/.ai-sdlc/stories/AZMRG-1/repro-before.txt` (073e06e: no `merge`, no `conflict: true`, `pr-ready` accepted). After: `node repro.mjs <worktree>` on the finished branch, expected to show `merge: 'conflicting'`, `conflict: true` and the refusal "Merge conflict with main on the observed head." Both outputs go into the PR description side by side.
- Architecture diagram: scope is the Azure DevOps data flow only. The `az repos pr show` answer (`status`, `mergeStatus`) feeds `summarizeAzureChecks`, whose observation carries `merge` into the store's `observePr`. In `ci` or `merge` that leads to two outcomes: a `pr-observed` event with `conflict: true` that wakes Jarvis (release, then `return-to-build`), and the `pr-ready` refusal. The one new edge, `mergeStatus` to `merge`, is marked. Drawn with `diagram-design` in a form the PR description renders; not committed.

## Out of scope

- GitHub mergeability, the store's `merge` handling, Jarvis's conflict handling and the skills: unchanged.
- A full `az` stand-in for the e2e rig.
- Parallel stories STALL-1, PROF-1, ORIG-1, TURN-1 and MUT-1 own their own files; none touches the Azure reader.

## Plan critique

Not run: the profile does not authorize cross-model sharing, so no second provider reviewed this plan.

## Context pack

Story AZMRG-1, GitHub issue #113: an Azure DevOps pull request that conflicts with its target is still marked ready. Scouted on origin/main 073e06e.

### Reproduction (unchanged code, 073e06e)

Script: `~/.ai-sdlc/stories/AZMRG-1/repro.mjs <worktree>`; output saved in `repro-before.txt`. It stubs the `run` seam of `readAzurePr` with an active PR whose `az repos pr show` answer carries `mergeStatus: 'conflicts'`, an approved Build policy and no threads, then drives a throwaway store to `ci` through `pr-opened`, runs `watchOnce`, and sends `pr-ready`.

- `readAzurePr` returns `{ head, status: 'passed', failedCount: 0, failures: [], review }`, with no `merge` key.
- The stored observation has no `merge`; the `pr-observed` event has no `conflict` flag, so Jarvis is not woken.
- `pr-ready` is accepted and the story moves to `merge`. Expected: refused with "Merge conflict with main on the observed head."

Root cause: `summarizeAzureChecks` (mission-console/watcher.mjs:161-181) never reads `data.mergeStatus`. The store side is provider-neutral and already handles `merge` (observePr, `pr-ready` refusal, conflict wake), so the fix is confined to the Azure reader.

### Files and entry points

- `mission-console/watcher.mjs`: `summarizeAzureChecks(data, policies)` builds the Azure observation; `readAzurePr(url, signal, posted, { run })` calls `az repos pr show` (the answer already holds `mergeStatus`), `az repos pr policy list` and one `az devops invoke` thread read. GitHub's shape to follow: `summarizePr` lines 43-46, `merge` null unless the PR is open, spread as `...(merge && { merge })`.
- `mission-console/watcher-hosts.test.mjs`: Azure reader tests with the `azStub({ pr, policies, threads })` run seam and the `shown(extra)` PR fixture (fictional org `org`, project `Proj`, repo `repo`).
- `mission-console/watcher.test.mjs:157-195`: the GitHub mergeability tests to mirror.
- `mission-console/pull-request-store.test.mjs:265-290`: a store-level Azure observation through `watchOnce` with a run stub.
- `e2e/scenarios/conflict-on-ready-pr.mjs`: the GitHub conflict scenario; it calls `watchOnce` with a `readPr` built on the gh stand-in. There is no az stand-in; an Azure variant can pass `readPr` built on `readAzurePr` with a `run` seam that reads a JSON file.
- `mission-console/README.md` line 38 (watcher paragraph) and line 157 (`pr-observed` row) describe what Hawkeye reads; neither says Azure mergeability is read. `e2e/README.md` line 45 lists the scenario.

### Rules that apply

- AGENTS.md: no comments in source (comment ratchet); no package dependencies; keep store and Command Center harness-neutral; no real organization, people or repository names (`private-details.test.mjs`); a bug found in a live story gets an e2e scenario that fails without the fix. This bug was found by audit, not in a live story; the issue's acceptance asks for a scenario or an extension of `conflict-on-ready-pr`.
- Azure DevOps `mergeStatus` (PullRequestAsyncStatus) values: `conflicts`, `failure`, `notSet`, `queued`, `rejectedByPolicy`, `succeeded`. The issue maps `conflicts` to conflicting, `succeeded` to clean, everything else to no `merge` (unknown). Azure has no "behind" answer.
- A completed (merged) or abandoned (closed) PR carries no `merge`, as on GitHub.
- Profile gates: `node --test`, `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Pipeline "Tests" also runs `node e2e/run.mjs`. Cross-model review off: Claude seats only. Spec goes to `docs/specs/story/azmrg-1-azure-pr-conflict-not-ready.md` as the first commit after approval.
- Lifecycle and decision-delivery models are untouched: no store, roles or Jarvis phase table change.

### Commands

- Focused: `node --test mission-console/watcher-hosts.test.mjs mission-console/watcher.test.mjs`
- Full: `node --test`, then `node e2e/run.mjs`.
- Reproduction: `node ~/.ai-sdlc/stories/AZMRG-1/repro.mjs <worktree path>`.

### Similar earlier changes

- 811221c MRG-1 (#112): GitHub mergeability, store `merge` handling, `conflict-on-ready-pr` scenario. Spec `docs/specs/story/mrg-1-watch-pr-mergeability.md`.
- c0255fd PRURL-1 (#108): added the Azure DevOps reader and its tests.

### Risks

- `mergeStatus` is computed asynchronously; a fresh push reads `queued` until Azure finishes. Unknown keeps the stored answer only while the head is unchanged, so a stale `conflicting` from the old head is dropped on a new head. No extra handling needed.
- Put the mapping in `summarizeAzureChecks`, which already receives the `az repos pr show` answer, so no new az call is needed and the existing "show, policy list and one thread read" call test must still pass.
- An e2e scenario for Azure must not need a real `az`; a run seam stub keeps it offline.
