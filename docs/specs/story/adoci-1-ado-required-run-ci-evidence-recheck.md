# ADOCI-1: A story with a required Azure DevOps pipeline and no Build or Status policy wakes Jarvis on its first observation, so a passed run moves it out of ci

Work item: #322. Branch `story/adoci-1-ado-required-run-ci-evidence-recheck`, base `08f9956` (origin/main). Spec: `docs/specs/story/adoci-1-ado-required-run-ci-evidence-recheck.md`.

## Problem

An owner on an Azure DevOps repository saw a story sit in `ci` after the profile's required Release pipeline passed on the story branch, and the card did not show the run. Expected: a passed run of each required pipeline on the PR head satisfies `ci`; the card shows the run and what `ci` still waits for; a head with no run is shown as missing it. It affects every Azure DevOps story whose required pipeline is not also a Build policy.

## Reproduction

`~/.ai-sdlc/stories/ADOCI-1/repro.mjs <worktree>` on 29508cd: a temporary store, a story in `ci` with `pr-opened` `requiredPipelines: ['Release']`, `watchOnce` with a scripted `az`, the card's real `ciReason`, then `pr-ready`. Eight cases in `repro-summary.txt`. With no Build or Status policy the observation is `no-checks` and `watchOnce` reports 0 wakes in every case except case 6 (Release also a Build policy, `passed`, 1 wake). Recorded runs then behave as ADOPIPE-1 designed: a passed run on the head reaches `merge`; a run only on an older head is refused "No run of Release on the observed head." Case 5: an optional Build policy left `queued` makes the observation `running` and refuses `pr-ready` with "Checks still running on the observed head."

## Root cause

1. `mission-console/store.mjs:297-299` (`observePr`): the registered PR's observation wakes only for a new head, a merge reconcile, or status `failed`/`passed`/`merged`/`closed` (or leaving `failed`/`passed`/`closed`). ADOPIPE-1 made `pr-ready` treat `no-checks` like `passed` when `story.requiredPipelines` is set, but not the wake. Jarvis's `pr-opened` rule waits for the first observation (`skills/jarvis/SKILL.md:79`), the "No run of" staffing rule needs a `pr-ready` refusal, and with no pending news the coordinator, in-app watch and supervisor never wake a `ci` story (`pr-opened` wakes Jarvis once, before any observation), so nobody records the run and the card keeps "no run of Release on <head>".
2. `mission-console/watcher.mjs:217-239` (`summarizeAzureChecks`) counts every Build and Status policy, including ones whose `configuration.isBlocking` or `configuration.isEnabled` is false.

## Settled decisions

1. `adoci1-wake-fix`: the store wakes Jarvis on a changed `no-checks` observation when the story has required pipelines; today's "No run of" rule then staffs a CI worker to find, record and `pr-ready` the run. Keeps ADOPIPE-1 decision 1: Hawkeye reads no pipeline runs and no profile.
2. `adoci1-optional-policy`: in scope. Hawkeye ignores Azure policies that are not blocking or not enabled when it counts checks.
3. `adoci1-run-decisions`: before-and-after as text; no diagram.
4. Planner-settled, from the reproduction: no question on which card line the owner saw; "sat in ci" with "card did not show the run" matches the wake gap. The card already renders each recorded run's result, id, head and link (`command-center/ui/app.js:289-295`, row at 1145), so the card does not change.
5. Planner-settled: the case where a worker records a PR-triggered build's merge commit as `head` is fixed in skill text only (one sentence), since the worker, not Hawkeye, records runs.

## Fix

### `mission-console/store.mjs` (`observePr`)

For the registered PR (not a lesson PR), when `story.requiredPipelines` is non-empty, a `no-checks` status counts as `passed` in the wake rule, for both the current and the previous status. Nothing else changes: `checksSame` still suppresses a repeated poll, the stored observation keeps `no-checks`, and the detail text is unchanged (no `event.detail` reader is affected).

### `mission-console/watcher.mjs` (`summarizeAzureChecks`)

Skip a policy whose `configuration.isBlocking === false` or `configuration.isEnabled === false` before counting it. A missing, `null` or `true` value counts as today.

### Docs and skills

- `mission-console/README.md:34`: "where only Build and Status policies count as checks" becomes "where only blocking, enabled Build and Status policies count as checks". `:162` (`pr-observed`) adds: "With required pipelines on the story, a `no-checks` observation wakes Jarvis as a `passed` one does."
- `skills/pull-request/SKILL.md:14`: after "Hawkeye does not observe these runs, so nothing wakes anyone when one finishes:" add "a changed observation with no checks wakes Jarvis, who sends `pr-ready` with the observed head; " and the head rule: "A build the PR triggered reports the PR's merge commit as its source; match it to the observed head by the PR source commit in its trigger information (`pr.sourceSha`), and record that commit as `head`." (Unverified Azure behaviour, under Risks.)
- `skills/pull-request/SKILL.md:34`: "without them the store counts only Build and Status policies" becomes "without them the store counts only blocking, enabled Build and Status policies".
- `skills/jarvis/SKILL.md:79` (phase table, row 8): "while a watcher runs, wait for its first observation, then supply that head" gains "; on a story with required pipelines, an observation with no checks wakes you as a passed one does: when no CI worker is assigned, send `pr-ready` with that head, and a refusal for "No run of" staffs the CI worker as below". No backticks on "no checks": the lifecycle model reads backticked words in that column as store events.
- `skills/jarvis/BACKGROUND.md:18`: the "No run of" bullet opens with "A `pr-observed` in ci reading no checks on a story with required pipelines and no CI worker: send `pr-ready` with the observed head, as the phase table says;".
- `skills/jarvis/RUNBOOK.md:200`: "on Azure DevOps Hawkeye sees only Build and Status policies" becomes "on Azure DevOps Hawkeye sees only blocking, enabled Build and Status policies".
- `e2e/README.md`: a row for the new scenario.
- Pinned docs tests change with the text: `mission-console/pull-request-hosts-docs.test.mjs:18`, `skills/pull-request/required-pipelines-docs.test.mjs:27,46,53`; new pins for the `SKILL.md:14` sentences, the phase-table clause and the `BACKGROUND.md` clause.
- Phase end: unchanged. `ci` still ends on an accepted `pr-ready`, so the AGENTS.md phase-end file set does not apply. The Jarvis phase table row 8 gains one clause (who sends `pr-ready` after the new wake), so the lifecycle model reads it; it adds no event and no transition.

## Acceptance criteria

1. The reproduction no longer fails: on the fixed branch, `repro.mjs` cases 1-4 and 8 report 1 watcher wake after the first `no-checks` observation; case 7 (no `requiredPipelines`) still reports 0; case 5 reports `no-checks`, 1 wake, and `pr-ready` accepted.
2. A first `no-checks` observation of a story in `ci` with `requiredPipelines: ['Release']` returns `wake: true`; the same observation repeated returns no change.
3. With `requiredPipelines` missing or `[]`, a first `no-checks` observation returns `wake: false`, as today.
4. With required pipelines, `no-checks` then `running` on the same head wakes, as `passed` then `running` does today.
5. A lesson PR's `no-checks` observation does not wake, whatever the story's `requiredPipelines`.
6. `summarizeAzureChecks`: a queued Build policy with `isBlocking: false` gives `no-checks`; a rejected one with `isEnabled: false` gives `no-checks`; a queued one with `isBlocking` missing, `null` or `true` gives `running`; an approved blocking policy beside a queued optional one gives `passed`.
7. New scenario `azure-required-run-wakes-jarvis` passes, and fails on base: the story is seeded to `ci` through `openStore` with `pr-opened` `requiredPipelines: ['Release']` and no worker, and every pending event acknowledged (as `seed()` in `failed-check-on-ready-pr.mjs` does), so no wake precedes the observation; `watchOnce` with a scripted `az` (no policies) records `no-checks`; the first `jarvis-woken` has a `seq` above that `pr-observed`; the scripted Jarvis's fixed policy starts a CI worker; that worker records a passed Release run on an older head, is refused `pr-ready` with "No run of Release on the observed head.", records a passed run on the observed head, records `release-worker`, then `pr-ready` (as `draft-until-pipelines-pass.mjs` does); the story reaches `merge` with `readyHead` on the head. The test records neither the run nor `pr-ready`. On base it fails waiting for that `jarvis-woken`.
8. Each doc and skill text under Docs and skills carries its quoted wording, pinned by a docs test; `azure-required-run-on-ready-pr` still passes.

## Test level

Unit: criteria 2-5 in `mission-console/required-pipelines.test.mjs`, criterion 6 in `mission-console/watcher-hosts.test.mjs`; docs tests for every quoted text (`skills/pull-request/required-pipelines-docs.test.mjs`, `mission-console/pull-request-hosts-docs.test.mjs`), red before the text changes. End to end: criterion 7. Focused: `node --test mission-console/required-pipelines.test.mjs mission-console/watcher-hosts.test.mjs mission-console/store.test.mjs mission-console/pull-request-hosts-docs.test.mjs skills/pull-request/required-pipelines-docs.test.mjs`, then `node e2e/run.mjs "Claude Code" azure-required-run-wakes-jarvis azure-required-run-on-ready-pr`. Quick gate: `node affected-tests.mjs` (runs the lifecycle model, since `store.mjs` and the phase table change; never rerun it alone). The model builds only GitHub PRs, so it never sets `requiredPipelines` and does not exercise the new wake; the unit tests carry it, and no model update is needed. Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: the profile's Stryker command over the changed lines of `store.mjs` and `watcher.mjs`. Final check in publishing: `node e2e/run.mjs`, then the required pipeline Tests. The delivery model is not needed: the wake uses the existing `pr-observed` queue, and how decisions reach workers or turns start does not change.

## Run decisions

- Before and after: yes (`comparison: true`), as text. Before reference: `repro-summary.txt` from 29508cd, already saved; after: the same script on the fixed branch, plus the new scenario's output red on base and green after. Environment: this machine, scripted `az`, no live organization.
- Architecture diagram: none.

## Out of scope

- Hawkeye reading pipeline runs (`az pipelines runs list`); a long run is still waited out in CI worker turns, as ADOPIPE-1 accepted.
- Card changes; coordinator, in-app and supervisor wake rules (WAKEFR-1 owns in-app wakes).
- A CI worker already assigned and idle when the observation arrives: the coordinator holds a `no-checks` wake for Jarvis until the worker releases, exactly as it does for `passed` today. Accepted; unchanged.
- Install, setup and RUNBOOK proven-table work in INSTFL-1, ADOKEY-1, CPPROV-1.

## Plan critique

Two seats of the authorized provider (Claude), each given the requirements, constraints and draft plan separately; cross-model review is off for this owner, so no second provider reviewed the plan. Both agreed on, and I verified against the code:
1. The scenario as first written passed on base: `pr-opened` with no worker wakes Jarvis (coordinator `needs()`), and the scripted Jarvis starts a CI worker on that wake. Fixed in criterion 7: seed and acknowledge, then require a `jarvis-woken` after the `pr-observed`.
2. The accepted `pr-ready` is refused while the worker is assigned. Fixed: `release-worker` first.
3. The doc edits break pinned docs tests, and `skills/pull-request/SKILL.md:34` restates the policy rule. Fixed under Docs and skills.
4. Nothing Jarvis reads said what to do with the new wake; a model could read "No checks reported" as "wait". Fixed with the phase-table clause and the `BACKGROUND.md` clause.
Single-seat: the head sentence must say how to match a PR build to the head (fixed, `pr.sourceSha`, Unverified); an idle assigned CI worker gets no wake (accepted, same as `passed`, Out of scope). Checked sound: wakes in `merge` and `pr-review` match today's `passed`; `=== false` handles every absent policy field; the delivery model never reads `pr-observed`.

## Context pack

### Files and entry points



### Rules that apply



### Commands



### Similar earlier changes



### Risks
