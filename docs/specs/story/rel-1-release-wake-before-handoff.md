# REL-1 plan: a release does not wake Jarvis while the released worker's turn is still running

> Note after merge: the `skills/jarvis/RUNBOOK.md` sentence shipped in #134, not as a follow-up issue. Decisions 3 and 8, Docs, acceptance criterion 7 and Out of scope below keep the approved wording.

Work item: #101. Branch `story/rel-1-release-wake-before-handoff`, base `285114a`. Context pack: `context-pack.md` on the story.

## Problem

A worker ends a phase by recording `release-worker`, then its handoff (or `return-to-build`), then ending its turn. If the handoff lands more than one quiet period (10 s) after the release, the daemon wakes background Jarvis on the release alone. Jarvis sees a released worker with no phase event and starts a replacement for the old phase.

This happened in BAA-1, where a duplicate reviewer was refused only by luck, and in STALL-1 review round 2 and PRURL-1, where a replacement reviewer kickoff was assigned as the implementer and wasted a turn. Across the local store, a release woke Jarvis before the worker's own phase event 17 times.

## Reproduction

`repro.mjs` in the story folder runs a real daemon on a temp database with `quietMs` 200 (output in `repro-285114a.txt`):

1. Create a Codex story in scout and record `assign-worker`.
2. Record `turn-started` with a live pid, then `release-worker`.
3. Start the daemon with a stub launch.
4. A release with no handoff launches Jarvis at 224 ms. With the handoff 700 ms after the release, Jarvis launches at 202 ms, before the handoff.

## Root cause

- `needs()` in `command-center/coordinator.mjs` suppresses the wake only while `story.worker.turn` is set.
- `mission-console/store.mjs` deletes `story.worker` on release, so the running turn survives only on the release event's `worker.turn`.
- `check()` then wakes after `quietMs`; `unstaffed()` shares the blind spot.
- ADR 0024 chose this on purpose: "The daemon does not wait for a released worker's process to exit... a hung process would block the wake forever." The fix keeps that bound.
- A released turn's end records no event, because `supervisor.finish()` returns early when `story.worker` is gone. The coordinator must therefore watch the pid itself.

## Settled decisions

From the owner:

1. **Hold (`rel-hold`):** after a release whose turn still runs, the wake waits for the next event that is not Jarvis's own or the turn's end, whichever comes first, bounded by a ceiling. The normal handoff wakes Jarvis at once with the handoff in its news.
2. **Ceiling (`rel-ceiling`):** 12 quiet periods after the release (2 minutes in production), the same grace a fresh scout gets (`intakeGrace`).
3. **No phase guard (`rel-guard`):** Jarvis's replacement start does not gain `expectedPhase`. The hold covers the case, and the skills stay out of this story.
4. **Before-and-after (`rel-before-after`):** none. The e2e scenario is the evidence.
5. **Diagram (`rel-diagram`):** yes. Scope: the wake rule after a release, as a state diagram. States: released with live turn (held); then the next event that is not Jarvis's own, the turn's end (pid dead or started before boot), or the ceiling, each leading to "Jarvis woken once". A release with no live turn goes straight to the plain quiet period. For the PR description, drawn by Rocket in the diagram phase.

From planning:

6. The hold reads the release event's `worker.turn` with the coordinator's own `alive` and `bootedAt`. It does not call `supervisor.running()`, whose `finish()` side effect could double-record `turn-ended`.
7. The hold covers both `needs()` and the no-news `unstaffed()` path.
8. No change to `store.mjs`, `lifecycle-model.mjs`, `roles.mjs`, `watcher.mjs`, `command-center/ui` or the skills under `skills/`; other stories own them.

## Design

### `command-center/coordinator.mjs`

A `releasing(story)` check is true when all of these hold:

- the story has no worker;
- its latest `release-worker` in the history carries a `worker.turn` whose pid is `alive` and whose `at` is at or after `bootedAt`;
- no event after that release is anything but Jarvis's own (`owns`), so the handoff, `return-to-build`, an answer or any other worker or owner event clears it;
- `Date.now() - Date.parse(release.at)` is below `quietMs * intakeGrace`.

While `releasing` is true, `needs()` returns `[]` and `unstaffed()` is false. When it clears, the pending release (and the handoff, if any) wake Jarvis through the existing quiet-period rule, once.

### `command-center/delivery-model.mjs` and its test

A new fix flag. With it, `Release` sets `woke` only when no turn of the released session runs, and that session's `TurnEnd` (and the next recorded event that is not Jarvis's own) sets `woke`. The ceiling is an environment step that also sets `woke`. Every invariant still holds with the flag on, `Unowned` included, and the old behaviour reaches a premature-wake state the flag excludes.

### e2e

- New `e2e/scenarios/release-waits-for-handoff.mjs`: a scout records `release-worker`, waits 5 s (past the 2 s quiet period) with a `node -e` step, then records the handoff. It asserts one `jarvis-woken` whose `handled` is at or past the handoff seq, and exactly one replacement start (the planner).
- If the rig reaches review cheaply, a second story in the same scenario: a reviewer releases, then records `return-to-build` late. It asserts no worker starts with a reviewer kickoff in building. Otherwise this case is covered in `coordinator.test.mjs` only.
- `e2e/README.md` lists the scenario.

### Docs

- New ADR (next free number at publish time, 0037 after the merge) amending ADR 0024's "does not wait" bullet and ADR 0019's wake rule.
- `mission-console/README.md` changes only if it states the rule; the scout found none.
- The skills stay out of this story (owner's `rel-guard` answer; MUT-1 owns them). The publisher files a follow-up issue for one sentence in `skills/jarvis/RUNBOOK.md` beside the wake rules, and in `skills/jarvis/BACKGROUND.md` if it states them.

## Acceptance criteria

1. The reproduction no longer wakes Jarvis while the released turn runs and no later event has landed.
2. When the handoff lands while the turn runs, the handoff wakes Jarvis once, with the handoff in its news.
3. A release with no handoff wakes Jarvis once the turn ends, when the pid is dead, after the machine restarts (turn started before `bootedAt`, the machine's boot time), or at the ceiling of 12 quiet periods. A daemon restart alone keeps the hold, since the hold is read from the story's history.
4. A release with no recorded turn wakes after `quietMs` as today. The existing `scoutHandedOff` and "released scout keeps the plain quiet period" tests pass.
5. The new e2e scenario fails on 285114a and passes with the fix. `node e2e/run.mjs` passes, and `e2e/README.md` lists the scenario.
6. `delivery-model.test.mjs` passes with the new flag, and the old behaviour reaches the premature-wake state.
7. The new ADR states the rule; ADR 0024 and 0019 point to it. The follow-up issue for the skills sentence is filed and linked in the PR.
8. The PR description carries the wake-rule diagram.

## Test level

Integration through the real daemon: `coordinator.test.mjs` cases for AC 1-4, the model test for AC 6, the e2e scenario for AC 5.

Focused: `node --test command-center/coordinator.test.mjs command-center/delivery-model.test.mjs`. Full: `node --test` and `node e2e/run.mjs`.

## Out of scope

- `store.mjs`, `lifecycle-model.mjs` (TURN-1), `command-center/ui` (FAIL-1), retro, `watcher.mjs` and `roles.mjs` (LPR-1), the skills (MUT-1).
- #54 and #55, queued behind this story.
- Recording a `turn-ended` for a released turn.
- An `expectedPhase` guard on Jarvis's replacement start.
- Any edit under `skills/`, including the `RUNBOOK.md` and `BACKGROUND.md` sentences (follow-up issue).

## Plan critique

Not run. Cross-model review is off for this repository until the owner says otherwise; the critique uses Claude seats at review.

## Context pack

Story REL-1, issue #101. Base 285114a (origin/main, STALL-1 merged). Scout: Black Widow.

**Still reproduces on 285114a.** STALL-1 changed the assigned-worker stall path; it did not touch the released-worker path. Every point in the issue's "Verification against main" holds at this base, line numbers aside. Evidence: `~/.ai-sdlc/stories/REL-1/repro-285114a.txt`, produced by `repro.mjs` beside it (run as `node repro.mjs <worktree>`):

- Case 1, a release with a live turn and no handoff: the release event carries `worker.turn.pid` (the script's own, alive), and the stub launch is called with phase `coordinator` 224 ms after the daemon starts (quietMs 200). One `jarvis-woken`, with no handoff in the story.
- Case 2, the same, with the handoff recorded 700 ms later: Jarvis is launched at 202 ms, before the handoff lands. This is the BAA-1, STALL-1 review round 2 and PRURL-1 shape.

### Files and entry points

- `command-center/coordinator.mjs`
  - `needs()` (lines 63-73) returns `[]` for a story with a worker only while `story.worker.turn` is set. After a release, `story.worker` is gone, so every pending event, the release included, is news.
  - `check()` (lines 249-271) wakes once `updatedAt` is older than `quietMs`.
  - `unstaffed()`/`stuck()` (lines 90-118) is the no-news wake (ADR 0024). It can also fire on a released story once the release is handled, and it has the same blind spot.
  - The coordinator already takes `alive` and `bootedAt`.
- `mission-console/store.mjs`
  - Line 298: `release-worker` deletes `story.worker`.
  - Line 698: the event keeps `worker`, including `turn: { pid, log, at }`, so the release event is the only record of the running turn.
  - `history(id)` is ordered newest first.
- `command-center/supervisor.mjs`
  - `running(id)` (lines 129-145) already reads the latest `release-worker`'s `worker.turn`, checks `adopted()` (live pid, started after boot), and latches `finishedReleased`. Only `idle()` uses it, to hold starts and deliveries.
  - It has side effects: it calls `finish()` on an assigned turn it did not adopt.
  - After a release, the turn's end records no `turn-ended`: `finish()` returns early because `story.worker` is gone. So the wake after the turn ends can only come from the still-pending release event once the hold clears. No new event announces it.
- `command-center/serve.mjs`
  - Line 279 passes `busy: id => starts.has(id)` to the coordinator.
  - `startStoryWorker` accepts `expectedPhase` (line 67), but Jarvis's `serve.mjs start` does not pass it.
- `command-center/delivery-model.mjs`: the `Release` step (line 123) sets `woke = true` unconditionally. Under the fix, a release wakes only once no turn of the released session runs, so the model changes and needs a fix flag, not just a rerun.
- Tests and rig:
  - `command-center/coordinator.test.mjs`: the `coordinated()` rig, `scoutHandedOff`, and "a scout story whose worker was released keeps the plain quiet period", at line 873.
  - `e2e/scenarios/released-scout-keeps-planning.mjs` and `clean-handoff-with-no-jarvis-chat.mjs` are the nearest scenarios.
  - `e2e/scripted.mjs` has no sleep step. A delay is written as `{ run: ['node', '-e', 'setTimeout(()=>{},5000)'] }`.
- Docs that state the rule:
  - ADR 0019: a story is woken when it has news and has been quiet for ten seconds.
  - ADR 0024: "The daemon does not wait for a released worker's process to exit... a hung process would block the wake forever". **The fix reverses this bullet; it needs a new ADR that amends 0024 and says how a hung process is bounded.**
  - `skills/jarvis/RUNBOOK.md` line 48 (the no-news wake).
  - `e2e/README.md` (scenario table).
  - `skills/jarvis/BACKGROUND.md` and `mission-console/README.md` have no wording on the release wake; recheck after the design settles.

### Rules that apply

- AGENTS.md:
  - Run `node --test` before committing; it prints a spec summary.
  - No package dependencies, and source files carry no comments (comment ratchet). Put reasons in an ADR.
  - A change to how Jarvis is woken is checked with `.agents/skills/verify-decision-delivery/SKILL.md`. The issue says `.claude/skills/...`; the real path is `.agents/`.
  - It also needs an e2e scenario under `e2e/scenarios/` that fails without the fix, listed in `e2e/README.md`.
  - Keep the store harness-neutral, and keep names, profiles and databases out of the repository.
- Profile:
  - Gates: `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Lint, typecheck, build, dependencies, static analysis and mutation are declined.
  - The spec goes in `docs/specs/story/rel-1-release-wake-before-handoff.md`, as the first commit.
  - The Tests pipeline runs `node e2e/run.mjs`. There is no review bot.
  - Reviews are Claude-only (cross-model off). The review round limit is 3. Reply to every PR comment before resolving it.
- Parallel stories:
  - TURN-1 owns `store.mjs` and `lifecycle-model.mjs`; LPR-1 owns the retro in `store.mjs`, `watcher.mjs` and `roles.mjs`. This fix does not need `store.mjs`, because the release event already carries the turn.
  - FAIL-1 owns `command-center/ui`.

### Commands

- Focused: `node --test command-center/coordinator.test.mjs`, `node --test command-center/supervisor.test.mjs`, `node --test command-center/delivery-model.test.mjs`
- E2E: `node e2e/run.mjs <scenario>` and the full `node e2e/run.mjs`
- Full: `node --test`
- Reproduction: `node ~/.ai-sdlc/stories/REL-1/repro.mjs <worktree>`

### Similar earlier changes

- WAKE-1 (#41, 28fb5de): the background Jarvis wake and `quietMs`.
- IDLE-1 (#74, 9e45f2f): the no-news wake, ADR 0024.
- DLV-1 (#69): never hand to a released session.
- STALL-1 (#125, 285114a): the assigned-worker stall wake, ADR 0034.
- The approval model (ADR 0018) holds starts on released turns through `supervisor.idle`.

### Risks

- **A hung released process.** ADR 0024 chose not to wait, so that a hung process could not block the wake forever. An unbounded hold brings back the silent idle IDLE-1 removed. A ceiling or a later-event rule bounds it.
- **Pid reuse on Windows.** `bootedAt` is machine boot, not daemon start, so a reused pid could keep a released turn looking alive. `supervisor.idle` carries the same risk. A ceiling bounds it.
- **Reusing `supervisor.running()` from `check()`.** Its `finish()` side effect could double-record `turn-ended` alongside `sweep()`. Reading the release event's turn with the coordinator's own `alive`/`bootedAt` avoids that.
- **The release event's own order.** The live daemon wakes Jarvis about 10 s after a release, the race this story fixes. Workers on this story record `release-worker`, `handoff` and `draft-plan` back to back.
