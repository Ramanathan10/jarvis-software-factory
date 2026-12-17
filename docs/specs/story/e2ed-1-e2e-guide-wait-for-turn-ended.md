# E2ED-1: The e2e guide tells a scenario to wait for the daemon's turn-end records before it writes the store

Work item: #126. Branch `story/e2ed-1-e2e-guide-wait-for-turn-ended`, base `093f67e`. Spec: `docs/specs/story/e2ed-1-e2e-guide-wait-for-turn-ended.md`.

## Problem

A scenario that writes the story store itself reads a snapshot's revision and then calls `record`. If the daemon records `turn-ended`, `jarvis-woken` or `jarvis-turn-ended` in between, the revision moves and `record` throws "Story changed". This cost AZMRG-1 a return to build on windows-latest (#120). Several scenarios already wait, but the guide never states the rule, so the next scenario author can repeat the bug.

## Settled decisions

1. The owner chose the proposed text in step 4 only (`wording`): the issue's sentence widened to cover `rig.record`, a released worker's turn, `jarvis.waking`, and the Jarvis turn a turn's end wakes, and exempting seeds before the first `start`. After the plan critique, the Jarvis clause names what wakes Jarvis and asks for a `jarvis-turn-ended` with a higher `seq` (see Plan critique); scope is unchanged. Review round 1 corrected the wording: the Jarvis clause no longer asks for a `jarvis-turn-ended` that never comes, and the last clause no longer says an unwaited `rig.record` throws. Review round 2 showed that a list of what wakes Jarvis stays incomplete, and the owner replaced it (`wording-round-3`: "Short rule: wait for what the scenario expects"): the rule promises no complete wait condition; the author waits for the last write their scenario expects and then writes at once. A second check then pinned "its `seq`" to the news event's and the seeding exemption to "no `await` in between".
2. No before-and-after capture; the docs test and the diff are the evidence (`before-after`).
3. No architecture diagram (`diagram`).
4. Settled by the planner: text only, as the kickoff and issue say. No rig helper and no change to existing scenarios.
5. Settled by the planner: the red test is a new `command-center/e2e-store-write-docs.test.mjs` that asserts the exact text, following `merge-withdraws-docs.test.mjs`.

## Design

### e2e/README.md

In "A bug becomes a scenario", step 4, append on the same line after "Scale any fixed wait to `rig.quietMs`.", so the numbered list stays intact:

A step that writes the store itself once a turn has started, with `rig.record` or with `openStore(rig.db)` and a snapshot's revision, races the daemon's own writes, which can make `record` throw "Story changed". It first waits with `rig.until` for the last write the scenario expects from the daemon and the turns it runs, such as a `turn-ended`, or the end of the Jarvis turn that took the news (`jarvis.handled` at least the news event's `seq`, no `jarvis.turn` or `jarvis.waking`), and then writes at once. Seeding a story right after `create`, with no `await` in between, needs no wait.

### command-center/e2e-store-write-docs.test.mjs

New test: reads `e2e/README.md` and asserts that the physical line of step 4 includes the text above after "Scale any fixed wait to `rig.quietMs`.".

## Acceptance criteria

1. `e2e/README.md` step 4 contains the text above, word for word.
2. `node ~/.ai-sdlc/stories/E2ED-1/repro.mjs <worktree>` prints PASS against the finished worktree. The script checks for `jarvis.handled`, which the chosen text names, in place of `jarvis-turn-ended`, which it no longer does (`repro-criterion`: "Check jarvis.handled in repro.mjs").
3. The new docs test fails on the base and passes after the change.
4. `node affected-tests.mjs --e2e` passes.

## Test level

The spec is the first commit after approval. Docs test (text assertion), the lowest level that can see the change. Write it first and see it fail on the unchanged README. Focused: `node --test command-center/e2e-store-write-docs.test.mjs`. Full: `node affected-tests.mjs --e2e`. Mutation: not applicable, no production code changes; the guard is checked by reverting the passage in a scratch copy and confirming the test fails.

## Run decisions

Before and after: none (`before-after`). Architecture diagram: none (`diagram`).

## Out of scope

- A rig helper that waits for idle, and changes to existing scenarios.
- DIAG-2 (#138) runs in parallel and also edits `e2e/README.md`, in another paragraph. Before publishing, take origin/main by rebase so the branch stays squash- or rebase-mergeable. Re-run the focused docs test after the rebase.
- A complete wait condition. Daemon writes that can still follow the awaited one, which the author has to expect:
  - `worker-session` and `release-worker` for a worker with no session (`supervisor.mjs:121`, `:132`).
  - A queued start or delivery, or a decision for an idle assigned worker: `assign-worker` and `turn-started` (`serve.mjs:107`, `supervisor.mjs:163`).
  - The question after a failed, lost or unstartable Jarvis turn, or for a stalled or unstaffed story (`coordinator.mjs` `end()`, `stalled()`, `stuck()`).
  - Another wake: for events a scripted Jarvis records without `by`, for owed decisions at or below `handled` (`coordinator.mjs:80`), or with no news for an unstaffed story (`coordinator.mjs:126`).
  - The watcher's `pr-observed` and the wake it can cause (`serve.mjs:350`, `watcher.mjs:271`).
- Which news never wakes Jarvis: a closed story, an open `action-jarvis-` question, a held answer, and events recorded with `by: 'jarvis'` (`coordinator.mjs:64-68`, `store.mjs:703`).

## Plan critique

Cross-model review is not authorized in the profile, so two Claude seats reviewed the plan separately; no second provider reviewed it.

1. Both seats confirmed the named fields are on `rig.snapshot(story)` and the store transitions match `mission-console/store.mjs`.
2. Material (seat 2): "when that end wakes Jarvis" gave the author nothing to check, and the snapshot check passes for about one quiet period before `jarvis-woken` (`turn-ended` sets `wake` only for a failed or lost turn or a stalled worker, `store.mjs:760`, `supervisor.mjs:22-26`; news such as a handoff also wakes). Changed: the clause now names what wakes Jarvis and asks for a `jarvis-turn-ended` with a higher `seq`, so an older Jarvis turn does not match.
3. Material (seat 2), minor (seat 1): the coordinator and supervisor can write after `jarvis-turn-ended`. Changed: listed under Out of scope; the approved scope stays one rule.
4. Minor: placement could break the numbered list; now appended on the same line. Criterion 2 now names the reproduction's path. Test level says the spec is committed first. Re-run the docs test after the DIAG-2 rebase.

## Context pack

### Files and entry points

- `e2e/README.md:75`: "A bug becomes a scenario", step 4 (the issue calls the section "How to write one"; the heading on main is "A bug becomes a scenario"). The new sentence goes after "Scale any fixed wait to `rig.quietMs`."
- `e2e/rig.mjs:177`: `rig.until(what, check, ms, gaveUp)`, not yet named anywhere in the README. `rig.mjs:187`: `rig.worker` is `rig.until` with a turn-count give-up.
- `mission-console/store.mjs:330-375`: `turn-started` sets `story.worker.turn`; `turn-ended` deletes it, or deletes `story.releasedWorker` for a released worker's turn. `jarvis-woken` sets `story.jarvis.waking`; `jarvis-turn-started` sets `jarvis.turn`; `jarvis-turn-ended` deletes both. Each of these daemon writes bumps the revision, which is what makes a scenario's `record` throw "Story changed".
- Scenarios that write through `openStore(rig.db)` after turns start, and how they wait today:
  - `conflict-on-ready-pr.mjs:98` and `failed-check-on-ready-pr.mjs:99`: `rig.event(story, 'jarvis-turn-ended') && !snapshot.jarvis?.turn && !snapshot.jarvis?.waking`.
  - `failed-turn-answer-redelivered.mjs:19`: same three conditions.
  - `azure-conflict-on-ready-pr.mjs:77` and `merge-during-diagram.mjs:68`: `rig.turnsEnded(story, 1)` before the watcher writes.
  - `merge-in-pr-review-withdraws-question.mjs`, `merged-retro-waits-on-lesson-pr.mjs`, `answer-before-release.mjs`: seed the store before any turn starts, which needs no wait.

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing; the story's test gate is `node affected-tests.mjs --e2e`. No comments in source files. Keep the repo free of personal or real work names.
- Text-only story: the plan template still asks for a red test on the added text. Precedent: `command-center/*-docs.test.mjs` (for example `merge-withdraws-docs.test.mjs`) read docs with `flat(file)` and assert an exact sentence.
- Spec at `docs/specs/story/e2ed-1-e2e-guide-wait-for-turn-ended.md` as the first commit after approval.
- Mutation: no production code changes, so the gate is not applicable; the wording guard is checked by reverting the passage in a scratch copy.
- Merge: squash or rebase only; take origin/main by rebase before publishing.

### Commands

- Focused: `node --test command-center/<new>-docs.test.mjs`.
- Full gate: `node affected-tests.mjs --e2e`; secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Reproduction: `node ~/.ai-sdlc/stories/E2ED-1/repro.mjs <worktree>`.

Work item #126 (P3 enhancement, text only). Base `093f67e`. Reproduction: `repro.mjs` against the unchanged worktree prints FAIL, exit 1 (`repro-before.txt`): `e2e/README.md` step 4 never says that a scenario step that writes the store must first wait for every running turn to end.

### Similar earlier changes

- `4f9d283` AZMRG-1 (#120) fixed the race inside `conflict-on-ready-pr` by waiting for the scripted Jarvis turn; this story writes the rule down.
- The README's existing `turns` rule in step 4 ("a count too low fails at random") is the same kind of timing guidance.

### Risks

- DIAG-2 (#138) edits `e2e/README.md` in another paragraph: a text conflict is possible at publish; rebase on origin/main.
- The issue's wording says "no worker or Jarvis turn is running". A released worker's turn (`story.releasedWorker`) and a woken-but-not-started Jarvis (`jarvis.waking`) also move the revision when they end; the wording should cover both or name the snapshot fields.
- The rule should be limited to writes made after a turn has started; seeds before the first `start` need no wait.
