# TURN-1: A worker keeps one recorded turn at a time, and a turn that outlives its worker's release still records how it ended

Work item: #62. Branch `story/turn-1-turn-started-release-mid-turn`, base `073e06e`. Spec: `docs/specs/story/turn-1-turn-started-release-mid-turn.md`.

## Problem

The store keeps one running turn per worker but does not protect it.

1. A second `turn-started` for a worker whose turn is recorded is accepted and replaces the first; the first turn (pid, log, time) is forgotten. `jarvis-turn-started` refuses the same case.
2. A turn whose worker is released mid-turn cannot record its end. The store refuses it ("Current assignment does not match."), and in production the supervisor never tries: `finish` skips a released story. Every released turn's outcome is dropped, and a released turn that crashes wakes nobody.

Releasing mid-turn is the normal protocol: the store refuses a phase change while a worker is assigned, so every scout, test author and publisher records `release-worker` from inside its running turn. Who it affects: Jarvis and the owner, who never learn that a worker crashed after its handoff.

## Reproduction

On `073e06e`, Node 24.18.0, `openStore` on a temporary database (`reproduce.mjs`):

1. Create a story, select a harness, assign a worker. `turn-started` pid 111, then pid 222: both accepted; `worker.turn.pid` is 222. One `turn-ended` is accepted; a second is refused "No turn is running."
2. Fresh story: `turn-started` pid 111, `release-worker` (accepted), then `turn-ended` failed, code 1, wake: refused 409 "Current assignment does not match." Pending for Jarvis: `create`, `release-worker` only.

## Root cause

- `mission-console/store.mjs` `apply`, case `turn-started` (line 283): checks assignment and pid, then sets `story.worker.turn` unconditionally. Compare `jarvis-turn-started` (line 301), guarded by `!story.jarvis?.turn`.
- `apply` case `release-worker` (line 278) and the cleanup branch in `record` (line 659) delete `story.worker`, turn included, so `turn-ended` (line 288) fails its assignment check.
- `command-center/supervisor.mjs` `finish` (line 80) returns when `story.worker.turn` is gone, by design in ADR 0003 ("a story whose worker was released ... is skipped: that turn is already accounted for"). `sweep` (line 169) looks only at `story.worker.turn`.

## Settled decisions

1. A `turn-started` while the worker's turn is recorded is refused with 409 and leaves the recorded turn unchanged; a `turn-started` after `turn-ended` is accepted. Not asked: issue #62 acceptance criteria 1 and 2 decide it. Message proposed: "A worker turn is already running."
2. A turn whose worker is released mid-turn still records its end; the release is not refused (question `release-mid-turn`, owner: "Record the end after release").
3. A released turn's end wakes Jarvis only when the turn failed, that is exited with a non-zero code (question `released-turn-wake`, owner: "Only when it failed"). A clean end, a silent end and a `lost` end of a released turn are recorded and wake nobody, including a turn Jarvis released.
4. When the store refuses a second `turn-started`, the daemon logs "A worker turn on <story> is running but could not be recorded" and leaves that process untracked, as for any refused start today (question `second-start-process`, owner: "Log it and leave it untracked").
5. Before and after is captured as test output (question `before-and-after`, owner: "Test output before and after"). Before: the scout's `reproduce.mjs` (output `reproduction-073e06e.txt`) and the new store, supervisor and e2e tests on unchanged `073e06e`, failing. After: the same on the branch, passing (question `before-after-reference`, owner: "Reproduction and red tests, then the same on the branch").
6. The PR description carries an architecture diagram of the turn lifecycle (question `architecture-diagram`, owner: "Yes, turn lifecycle"): a worker's turn from `assign-worker` and `turn-started` through `release-worker` mid-turn to `turn-ended`, showing which events the store refuses, who records each (worker, daemon, Jarvis) and which end wakes Jarvis.
7. A story keeps at most one released turn. While it is recorded, any `turn-started` is refused with 409, and `supervisor.idle` waits for it even when a new worker is assigned (question `released-turn-slot`, owner: "One slot; no new turn until it ends").
8. After a daemon restart, `sweep` checks a released turn like an assigned one: a live process started since boot is adopted; otherwise its end is recorded with code null and the outcome `turnVerdict` gives an assigned turn (`ended` when the worker recorded something since its start, as a self-released worker always has; `lost` when it recorded nothing), with no wake (question `released-turn-restart`, owner: "Yes, same rule as assigned turns").
9. A released turn's failed end is news for Jarvis even when a new worker is assigned (question `released-turn-new-worker`, owner: "Yes, it is news").
10. The board is unchanged: a released turn that is still running is not shown (question `released-turn-board`, owner: "Leave the board alone").
11. The released turn is kept on every route out of and back into the phase that set it (phase changes, `replan`, `return-to-build`, `return-to-testing`, `blocked`/`resume`, cleanup) and cleared only by its own `turn-ended`. `complete-cleanup` is still accepted while it is recorded; the later end is never recorded: the supervisor no longer finds the story (question `released-turn-routes`, owner: "Yes").

## Fix

### mission-console/store.mjs

- `turn-started`: refuse with 409 "A worker turn is already running." while `story.worker.turn` or the released turn is recorded (decisions 1 and 7).
- Both release paths (`apply` `release-worker` and the cleanup branch in `record`): when the worker has a turn, keep it as `story.releasedWorker` (`id`, `role`, `session`, `turn`). Both paths change together. No other event touches it (decision 11).
- `turn-ended`: when `input.assignment` is the current worker's, behave as today. When it is the released worker's and its turn is recorded, accept it, clear the released turn, and leave any new worker's `turn` and `lastTurn` untouched.
- `record`: the event of a released turn's `turn-ended` carries the released worker, not `story.worker ?? worker`, so `coordinator.needs` and `serve.assignmentRan` read it as that worker's.
- Stay off the two refusal messages STALL-1 (#82) rewords; merge `origin/main` before publishing.

### Wake (decision 3)

- `supervisor.finish` sets `wake` for a released turn from the exit code alone: `wake: true` only when `code` is non-zero, and the store's released branch derives `wake` from `code` again rather than trusting the input. Assigned turns keep `turnVerdict` unchanged (failed or silent).

### command-center/supervisor.mjs

- `finish` also matches the released turn by pid. For a released turn it skips `fill`/`worker-session` and the `stranded` auto-release, which act on the current worker.
- `sweep` covers the released turn per decision 8, through `finish(..., null, true)` as for an assigned turn; a live one started since boot is adopted.
- `running()` reads the released turn from the story instead of searching history for the first `release-worker`, and returns true while it runs whether or not a new worker is assigned (decision 7); `finishedReleased` goes if nothing else needs it.
- `track`: unchanged; a refused `turn-started` is logged and the process left untracked (decision 4).

### command-center/coordinator.mjs

- `needs` (decision 9): `forJarvis` also counts a pending `turn-ended` whose `event.worker.id` is not the current worker's. That event already cleared `releasedWorker`, so the rule cannot compare against it; pending means `wake: true`, which decision 3 limits to a failed turn. A failed released turn then wakes Jarvis while a new worker is assigned and idle.

### Docs

- `mission-console/README.md`, `turn-started`/`turn-ended` row: a second start is refused while a turn runs; a released worker's turn still records its end.
- `skills/jarvis/RUNBOOK.md` line 59: the daemon records `turn-ended` for a released worker's turn too, and when it wakes Jarvis.
- New ADR (next free number at publish, 0033 on `073e06e`; renumbered 0036 at merge) superseding ADR 0003's bullet on released turns.

## Acceptance criteria

1. The two reproduction sequences no longer fail: the second `turn-started` is refused 409 with pid 111, its log and time unchanged; the `turn-ended` after `release-worker` is accepted.
2. A `turn-started` after `turn-ended` is accepted.
3. The released turn's `turn-ended` event carries the released worker's id, also when a new worker was assigned before it ended; the new worker's `turn` and `lastTurn` are unchanged.
4. The daemon records the end of a released turn when its process exits, with the outcome and code. It is a pending event for Jarvis when the code is non-zero, and not when the turn ended cleanly, recorded nothing, or was released by Jarvis and ended cleanly.
5. New tests in `store.test.mjs` and `supervisor.test.mjs` cover both sequences and fail on `073e06e`.
6. An e2e scenario under `e2e/scenarios/` where a worker releases and its turn then exits 1 fails without the fix and passes with it.
7. The lifecycle model models the released turn and passes; the delivery model is rerun and passes.
8. While a released turn is recorded, `turn-started` for a newly assigned worker is refused 409, and `supervisor.idle` does not resolve until the released turn ends, with or without a new worker assigned.
9. After a restart, `sweep` records the end of a released turn whose process is gone, with the outcome an assigned turn would get and no wake, and adopts a live one started since boot.
10. With a new worker assigned and idle, a pending `turn-ended` whose `event.worker.id` is not the current worker's (a released turn that failed) is returned by `coordinator.needs`.
11. The released turn survives a phase change, `replan`, `return-to-build`, `return-to-testing`, `blocked` and `resume`, and cleanup; each route has a store test. `complete-cleanup` is accepted with it recorded.
12. The README row says: "A `turn-started` is refused while the worker's turn, or a released worker's turn, is running. A worker released mid-turn keeps its turn as `releasedWorker` until the Command Center records that turn's `turn-ended`, which carries the released worker and is pending for Jarvis only when the turn failed." RUNBOOK line 59 adds: "It also records `turn-ended` for a worker released during its turn, and waits for that turn before starting another; a released turn wakes Jarvis only when it failed." `skills/jarvis/BACKGROUND.md` line 12 reads "a failed or lost worker turn, including one that ended after its worker was released". `.agents/skills/verify-story-lifecycle/SKILL.md` names `releasedWorker` where it describes workers, updates its state and event counts if the model grows, and moves its coverage-record commit forward. A new ADR supersedes the ADR 0003 bullet on released turns and says why ADR 0024's no-news wake still does not wait for a released process while `supervisor.idle` now does. `e2e/README.md` changes only if a scenario's expectation changes; `skills/jarvis/SKILL.md` and `skills/ai-sdlc/SKILL.md` restate none of this and stay.

## Test level

Unit first: `store.test.mjs` for both sequences and the new-worker case; `supervisor.test.mjs` for a released turn's end, wake and restart. Then the e2e scenario (daemon behaviour changes, AGENTS.md). Existing scenarios that count turn ends may change expectations: `failed-turn-answer-redelivered`, `answer-before-release`, `released-scout-keeps-planning`, `clean-handoff-with-no-jarvis-chat` (in each, a replacement now starts only after the released turn ends); any change to one is stated in the PR.

Store tests also cover each route in decision 11 and the refused start in decision 7; supervisor tests cover the idle wait, the restart sweep and the wake; a coordinator test covers decision 9.

Lifecycle model: add `releasedWorker` to `guarded`, `abstract` and `concrete` as presence only (fixed pid) under a released id distinct from `W`, and a `turn-ended` input for that id in `eventInputs`. The model runs at about 297,600 of 300,000 states; if it overflows, drop unread fields first and raise the limit only per `.agents/skills/verify-story-lifecycle/SKILL.md`, updating its numbers.

Commands: focused `node --test mission-console/store.test.mjs command-center/supervisor.test.mjs`; models `node --test mission-console/lifecycle-model.test.mjs` and `node --test command-center/delivery-model.test.mjs`; `node e2e/run.mjs`; full `node --test`; gate `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

## Run decisions

- Before and after: test output (decision 5). Environment: this machine, Node 24, temporary databases only.
- Architecture diagram: the turn lifecycle (decision 6), in the PR description.

## Out of scope

- The two refusal messages STALL-1 (#82) rewords in `store.mjs`, and the other parallel stories (PROF-1, ORIG-1, AZMRG-1, MUT-1).
- `jarvis-turn-started`, already guarded.
- Anything under `adapters/`.
- The board (`command-center/ui/app.js`), per decision 10.

## Plan critique

Not run: the profile turns cross-model review off (Claude seats only).



## Context pack

### Files and entry points

- `mission-console/store.mjs`: `apply` cases `release-worker`, `turn-started`, `turn-ended`; the cleanup `release-worker` branch and the event build in `openStore` `record` (`event.worker = story.worker ?? worker`, the `wake` for `turn-ended`).
- `command-center/supervisor.mjs`: `finish` (records `turn-ended`), `recordedSince`, `turnVerdict`, `running` (already follows a released turn through `release.worker.turn` and `finishedReleased`), `sweep` (only `story.worker.turn` today), `track` (records `turn-started`; on refusal it logs and leaves the process untracked).
- `command-center/coordinator.mjs` `needs`: a `turn-ended` with no assigned worker is news; with a worker, only one whose `event.worker.id` is the current worker.
- `command-center/serve.mjs`: `assignmentRan` reads `turn-ended` events by `event.worker.id`; `startStoryWorker` waits on `supervisor.idle` before a start; `onDecision` waits on `idle` before a resume.
- `mission-console/lifecycle-model.mjs`: `guarded`, `abstract`, `concrete`, `eventInputs` (single worker id `W`).
- `command-center/delivery-model.mjs`: decision delivery and turn starts.
- `command-center/ui/app.js` `isBusy`, `turnOf`: read `worker.turn` and `worker.lastTurn`.

### Rules that apply

- `AGENTS.md`: `node --test` before committing; no package dependencies; no comments in source (`comment-ratchet.mjs`); reasons the code cannot show go in an ADR under `docs/adr/` (next free number at publish; 0032 is the latest on 073e06e); a store change is checked with `.agents/skills/verify-story-lifecycle/SKILL.md`; a change to how worker turns start is checked with `.agents/skills/verify-decision-delivery/SKILL.md` and tried end to end with `node e2e/run.mjs`; a daemon behaviour change gets an e2e scenario that fails without the fix (`e2e/README.md`).
- Docs that restate the behaviour and change with it: `mission-console/README.md` row "`turn-started`, `turn-ended`"; `skills/jarvis/RUNBOOK.md` line 59 (when the daemon records `turn-ended`); ADR 0003 bullet on released turns (superseded by a new ADR).
- Keep the store and Command Center harness-neutral; nothing under `adapters/` is affected.
- STALL-1 (#82) rewords two refusal messages elsewhere in `store.mjs` at the same time: stay off those lines and merge origin/main before publishing.
- Profile: required gates `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; spec at `docs/specs/story/turn-1-turn-started-release-mid-turn.md` as the first commit; pipeline "Tests" (also runs `node e2e/run.mjs`); cross-model review off (Claude seats only); implementation level full; 3 review rounds; reply to every PR comment before resolving it.

### Commands

- Focused: `node --test mission-console/store.test.mjs command-center/supervisor.test.mjs`
- Lifecycle model: `node --test mission-console/lifecycle-model.test.mjs` (about 15 minutes, ~297,600 states against a 300,000 limit).
- Delivery model: `node --test command-center/delivery-model.test.mjs`
- End to end: `node e2e/run.mjs` (one scenario: see `e2e/README.md`).
- Full: `node --test` (foreground; read `ℹ pass N` / `ℹ fail N`).

### Similar earlier changes

- 073e06e LAUNCH-1 (#115, ADR 0031): assignment before program start; a stopped start records no `turn-ended`; `assignmentRan` in `serve.mjs`.
- 346da7b DLV-3 (#83, ADR 0028): restart delivery; `restart-delivery.test.mjs` asserts an adopted turn's `turn-ended` precedes the resumed `turn-started`.
- ADR 0027: a sent decision is released when its turn ends, including the carrying turn of a released worker.
- ADR 0024: the no-news wake does not wait for a released worker's process.

### Risks

- Lifecycle state space: a new guarded field (released assignment and pid) multiplies states against the 300,000 limit. Keep it to presence plus pid; raise the limit only per the skill.
- A new worker may be assigned before the released turn ends (the wake path does not wait, ADR 0024; a chat Jarvis can record `assign-worker` directly). The old turn's end must not touch the new worker's `turn` or `lastTurn`, and its event must carry the released worker, not the new one, because `coordinator.needs` and `serve.assignmentRan` match on `event.worker.id`.
- E2E expectations that count turn ends or failed turns may shift: `failed-turn-answer-redelivered` (second story releases, then exits 1; `expectFailedTurns`), `answer-before-release` ("no turn it could not record"), `released-scout-keeps-planning` (`rig.turnsEnded`), `clean-handoff-with-no-jarvis-chat`.
- Wake rule: `recordedSince` counts the worker's own `release-worker` and `handoff`, so with the current `turnVerdict` a clean released turn wakes nobody and a failed one (non-zero exit) wakes Jarvis.
- Case 1 guard: no normal path records a second `turn-started` while one is recorded (`startStoryWorker` and resumes wait on `idle`; a restart finishes dead turns in `sweep` first). On refusal, `track` logs and leaves the second process untracked, which is today's behaviour for any refused start.
- Restart: `sweep` checks only `story.worker.turn`, so a released turn that ends while the daemon is down would stay recorded as running unless `sweep` also covers the released turn.
