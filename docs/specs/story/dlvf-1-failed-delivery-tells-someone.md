# DLVF-1: A decision that cannot reach its worker is shown on the story and wakes Jarvis

Work item: #54. Branch `story/dlvf-1-failed-delivery-tells-someone`, base `093f67e`. Spec: `docs/specs/story/dlvf-1-failed-delivery-tells-someone.md`.

## Problem

When the daemon resumes an assigned worker with the owner's decision and the message fails, the owner sees nothing on the card, the background Jarvis is not woken, and the only trace is a line in the daemon's own output. The decision sits pending with nobody responsible for it. This affects every command-line story whose harness program is missing, cannot start, or exits at once.

## Reproduction

`node ~/.ai-sdlc/stories/DLVF-1/repro.mjs`: a Codex story with an assigned worker, a question and an answer, and the real `loadAdapters` + `messageWorker` with a spawn that hits ENOENT. `requestDelivery` replies `{ story: 'tl-1', seqs: [4], told: 'nobody' }` with no reason; no event is recorded after the answer; 0 coordinator launches over ten quiet periods.

## Root cause

1. `command-center/serve.mjs:35-59` `deliver` wakes Jarvis only through `adapter.wakeCoordinator`, which `loadAdapters` (30-33) never builds, so it logs and returns `'nobody'`.
2. `command-center/coordinator.mjs:63-75` `needs` drops a pending owner decision as news while a worker is assigned, and a spawn that fails before a pid records no turn, so nothing else wakes Jarvis. `check` (275) also holds every wake until the story has been quiet for `quietMs`.
3. `command-center/console-service.mjs:130-157` `deliverPending` adds a `reason` only when no worker is assigned.

## Settled decisions

1. **Card display** (question `card`, owner: Activity and wake Jarvis): the daemon records an `activity` on the story saying the decision was not delivered and why, and wakes the background Jarvis.
2. **Repeat failures and restarts** (question `repeat`, owner: Once per worker per run): one `activity` and one wake per (assignment, decision seq) per daemon run. A restarted daemon whose startup delivery fails again records and wakes once more.
3. **Evidence** (question `evidence`, owner: Neither): no before-and-after and no architecture diagram.
4. **Which failures** (planner): every error `deliver` catches other than a stale assignment: a spawn error before a pid, `commandFor` throwing, and a program that exits non-zero inside the settle window. A failure while the decision's assignment is no longer current counts as stale and is handed to the worker assigned now, as today.
5. **Every decision type** (planner): `answer`, `approve`, `plan-feedback`, `comparison-choice`, `request-cleanup`.
6. **No store change** (planner): no new event or wake type; `mission-console/store.mjs` and the lifecycle model stay untouched (DIAG-2 owns them). The activity is recorded with `assignment` and `by: 'jarvis'`, so the supervisor does not count it as the worker's own work.
7. **Blocked or cleanup stories** (planner): the store refuses `activity` while a story is blocked or has cleanup requested (`store.mjs:212`, `725`). There the card already shows the blocker or cleanup; the daemon logs the failure and still wakes Jarvis with the reason in its kickoff. Recording a notice there would need a store change.
8. **A failure during a Jarvis turn** (planner): the wake waits for that turn to end and then happens once, carrying the reason. Jarvis may already have read it in a deliver reply; one extra, bounded wake is preferred to a decision nobody is told about when the failure came from the dashboard batch.
9. **Failed deliveries are their own set** (planner): the existing `coordinator.owe` for a stale hand with no session keeps its current behaviour, including the quiet wait. Only failed deliveries count as news while a worker is assigned and skip the quiet wait.
10. **Reason lives in ADR 0002** (planner): the once-per-run rule and its reason go into ADR 0002, not a new ADR, so `docs/adr/README.md` (ADRN-1) is untouched.

## Fix

### command-center/serve.mjs

- `deliver` drops the dead `adapter.wakeCoordinator` branch and its `log` fallback for it. It returns `'worker'`, `'acknowledged'` or `'stale'` as today, and `{ told: 'nobody', reason }` for no adapter, no session and a failed message. On a failed message it first checks `current()`; when the assignment changed it returns `'stale'`. Otherwise it calls an `undelivered(reason)` callback and returns the reason "the worker could not be messaged (<error>)".
- `onDecision` passes `undelivered: reason => coordinator.undelivered({ story, seqs, types, assignment, reason })`.
- `jarvisKickoff(story, news)` prints each news event's reason when it has one: "News (event seq: type): 4: answer (not delivered: <reason>)".

### command-center/coordinator.mjs

- New `undelivered({ story, seqs, types, assignment, reason })`: for the seqs not yet reported for this assignment in this run, records `activity` with `assignment`, `by: 'jarvis'` and detail "The Command Center could not deliver the owner's <types> (event seq <seqs>) to this worker: <reason>. It stays pending, and Jarvis is being woken." sliced to 3900 characters, through the existing `record` (three tries on "Story changed"). Any other refusal is logged. Then it keeps the reason for each new seq in a `failed` map and nudges. Seqs already reported do nothing.
- `needs`: with a worker assigned and no worker turn running, a pending decision in `failed` is news and counts for `forJarvis`, `approve` included.
- `check`: a story whose unhandled news includes a seq in `failed` skips the quiet wait.
- `wake` reads the reasons for its news before it clears them from `failed`, and gives the kickoff each event with its reason.
- `waiting` names "a decision could not be delivered" for such news.

### command-center/console-service.mjs

`hand` accepts a string or `{ told, reason }` from `onDecision`, keeps the `=== 'stale'` loop and the release unless `told === 'worker'`, and adds `reason` to its result only when there is one. `deliverPending` passes it through to the `/api/deliver` reply.

### command-center/delivery-model.mjs

Adds `SpawnFails(proc)` at the same point as `Spawn`: the hand ends with no turn and releases its seqs from `sent`; with the new flag `toldOnFailure` it also sets `woke`. `current` and the test file's `version()` helper set `toldOnFailure: true`, so the older replays keep their meaning. A new test: `check({ ...current, toldOnFailure: false })` reports `unowned`.

### e2e/daemon.mjs and a new scenario

`spawnProcess` spawns a missing program for a worker turn while a marker file exists under `AI_SDLC_HOME` (worker turns only: `options.env.AI_SDLC_ACTOR !== 'jarvis'`); off by default. New scenario `e2e/scenarios/answer-to-unstartable-worker.mjs`: a worker asks a question and ends its turn; the test sets the marker; the owner answers through `/api/decision`; the story shows the not-delivered activity, and one Jarvis launch's kickoff names the story, the answer's seq and "not delivered"; the test removes the marker and calls deliver itself, as `failed-turn-answer-redelivered.mjs` does, and the worker receives the answer.

## Acceptance criteria

1. The reproduction no longer fails: the deliver reply is `told: 'nobody'` with a `reason` naming the failure, an `activity` naming the decision and the cause is recorded with the current assignment, and the answer stays pending.
2. The background Jarvis is launched once, well under `quietMs`, with a kickoff that names the story, the pending seqs and "not delivered: <reason>".
3. The same holds when `commandFor` throws, and through the dashboard path (`/api/decision`, batch hand).
4. A program that exits non-zero inside the settle window records the activity and wakes Jarvis once, with the failed `turn-ended` and the owed decision in one wake.
5. A second failure for the same assignment and seq in the same daemon run records nothing more and wakes nobody; its deliver reply still carries the reason.
6. After a daemon restart, a startup delivery that fails again records the activity and wakes Jarvis once.
7. Once a replacement worker is assigned, or the program works, the next deliver hands the decision and replies `told: 'worker'`.
8. A failed delivery of an `approve` to an assigned test author wakes Jarvis the same way.
9. A transient "Story changed" conflict on the activity write is retried and the activity is recorded.
10. A failure while a Jarvis turn runs wakes Jarvis once, after that turn ends.
11. On a blocked story, the failure is logged, nothing is recorded, and Jarvis is woken with the reason.
12. A stale hand with no session still waits the quiet period before waking Jarvis, as today.
13. Replies with no reason carry no `reason` key, so existing exact-match tests hold.
14. `node --test command-center/delivery-model.test.mjs` passes; with `toldOnFailure` off, `check` reports `unowned`.
15. `serve.test.mjs` covers deliver with a failing spawn through the real `loadAdapters` + `messageWorker`; its `deliver` unit tests that used `wakeCoordinator` are replaced by tests of the new returns; the new e2e scenario fails without the fix and passes with it.
16. Docs say, in substance:
    - RUNBOOK "Message a worker": "`nobody` with a `reason` when no worker is assigned or the worker could not be messaged".
    - RUNBOOK "Wake the coordinator" and "Undelivered decisions": "When the assigned worker could not be messaged, the Command Center records an activity on the story saying the decision was not delivered and why, and wakes the background Jarvis once per decision for that worker, without waiting for the story to go quiet."
    - RUNBOOK "Background Jarvis": the ten-second rule gains that exception, and the wake list gains "a decision the assigned worker could not be messaged with".
    - BACKGROUND.md step 4: a `nobody` reply whose reason says the worker could not be messaged follows "The worker could not be messaged" in the runbook's "Undelivered decisions": release that worker and start a replacement.
    - ADR 0002: the nobody-with-reason case and the once-per-assignment-per-run rule with its reason; ADR 0005: the `wakeCoordinator` sentences are removed.
    - verify-decision-delivery: the `SpawnFails` step row; the `toldOnFailure` flag row with its tests; under "What it does not cover", the settle-window exit and the once-per-run limit.
    - `e2e/README.md`: a row for the new scenario.

## Test level

Unit and integration first, written by a separate test-author subagent: `serve.test.mjs` (deliver through the real adapter map with a spawn that hits ENOENT; `commandFor` throwing; settle-window exit; repeat; restart; replacement; changed assignment), `coordinator.test.mjs` (a failed decision with a worker assigned wakes within one nudge; kickoff names the reason; approve; during a Jarvis turn; blocked story; stale owe still waits; "Story changed" retry), `console-service.test.mjs` (reply carries the reason only when there is one), the model test, and the e2e scenario. Reason text is asserted loosely: `explained()` rewrites ENOENT when the command is missing from PATH.

- Focused: `node --test command-center/serve.test.mjs command-center/coordinator.test.mjs command-center/console-service.test.mjs command-center/delivery-model.test.mjs`
- e2e: `node e2e/run.mjs`
- Gate: `node affected-tests.mjs --e2e`

## Run decisions

Before and after: none (question `evidence`). Architecture diagram: none. The pull request carries the test and e2e output.

## Out of scope

- Harnesses with no adapter (the Jarvis chat path).
- A card notice on a blocked or cleanup story (decision 7).
- `mission-console/store.mjs`, `roles.mjs`, the lifecycle model (DIAG-2); `supervisor.mjs` (TVRD-1); `docs/adr/README.md` (ADRN-1).
- Text conflicts with DIAG-2 in `skills/jarvis/RUNBOOK.md`, `BACKGROUND.md` and `e2e/README.md` are resolved by rebasing on whichever merges first.

## Plan critique

Two Claude seats, each given the requirements and draft separately; cross-model sharing is off in the profile, so no second provider reviewed the plan. Findings verified against the code and resolved: the store refuses `activity` on cleanup and blocked stories (decision 7); a `reason: undefined` key would break exact-match tests (criterion 13); "Story changed" needs the coordinator's retry (criterion 9); the existing stale `owe` must keep its quiet wait, so failed deliveries are a separate set (decision 9); a failure during a Jarvis turn (decision 8); reasons read before being cleared; the `deliver` unit tests that pin `wakeCoordinator` are replaced; the model's `version()` helper needs the new flag or every old replay reports `unowned`; the once-per-run limit is invisible to the model and is listed as not covered; scripted Jarvis never delivers while a worker is assigned, so the scenario calls deliver itself; the supervisor would count a daemon activity as worker work without `by: 'jarvis'`; a `commandFor` error after the assignment changed is treated as stale; BACKGROUND.md step 4 and the RUNBOOK ten-second rule are corrected.

## Context pack

### Files and entry points

- `command-center/serve.mjs`: `loadAdapters` (30-33), `deliver` (35-59), `start` → `onDecision` (277-320; the command-line branch at 296-302 already uses `coordinator.notices`, `coordinator.owe` and `coordinator.nudge`), `jarvisKickoff` (183-195, lists news as `seq: type` only, no reason).
- `command-center/coordinator.mjs`: `needs` (63-75), `unhandled`/`owed` (80, 283-285), `nudge` (286-288), `wake` (190-229), `waiting` (251-259, drives the card's "waiting on Jarvis").
- `command-center/console-service.mjs`: `hand` (93-122, releases `sent` unless `told === 'worker'`), `deliverPending` (130-157, the `/api/deliver` reply and its `reason`).
- `adapters/harnesses.mjs`: `messageWorker` (287-311), `run` (251-257), `started` (267), `settled` (271-283), `explained`/`launchProblem` (235-244). Read-only for this story unless the fix needs it.
- `mission-console/store.mjs`: `activity` (261-288) is accepted from the daemon with the current `assignment` and is not a wake type (`wakes`, 39-45). Any new event type or wake type changes this file, which DIAG-2 is changing in parallel.
- Tests: `command-center/serve.test.mjs` (`deliver` unit tests at 16-68 already assert the `wakeCoordinator` path with a fake adapter; integration tests from ~133 use `start` + `loadAdapters` + `requestDelivery`), `command-center/coordinator.test.mjs` (deliver replies at 204, 249, 287), `command-center/console-service.test.mjs` (`deliverPending` replies at 529-553, 986-992).
- Delivery model: `command-center/delivery-model.mjs` (226 lines) and `delivery-model.test.mjs`. It models no spawn failure: `Spawn` always produces a turn. Its `Unowned` invariant (line 216) is the one a `SpawnFails` step without the fix should break (worker assigned, Jarvis not woken, decision pending, carried by nothing).
- e2e: `e2e/daemon.mjs` wires `loadAdapters(harnesses, (message, options) => messageWorker(message, { ...options, spawnProcess, settleMs }))`, and `spawnProcess` always spawns `node e2e/scripted.mjs`. A scenario for a resume that cannot spawn needs a rig hook (for example a playbook turn step or marker that makes `spawnProcess` spawn a missing program). Closest existing scenario: `e2e/scenarios/failed-turn-answer-redelivered.mjs`. Scenarios are listed in `e2e/README.md`.

**Delivery failures that exist today**

All go through the `catch` in `deliver` (`serve.mjs:42-45`):

| Failure | Process? | Trace today |
|---|---|---|
| Spawn error before a pid (`ENOENT`, `EACCES`, `.cmd` on Windows; `harnesses.mjs:244` rewrites ENOENT to a launch-problem sentence when the program is missing from PATH) | No | Daemon log only. **The bug.** |
| `commandFor` throws (for example an unreadable profile, PROF-1 spec line 40) | No | Daemon log only. Same silent path. |
| Program starts and exits non-zero inside the settle window (`harnesses.mjs:271-283`) | Yes | `onTurn` ran, so the supervisor records `turn-started` and a failed `turn-ended`, which wakes Jarvis. The deliver reply is still bare `'nobody'` and the card says nothing about the decision. |
| `STALE_ASSIGNMENT` | No | Handed again to the current worker; not a failure. |
| No session / no adapter | n/a | No worker: coordinator already treats the decision as news (ADR 0024). No adapter: only non-command-line harnesses, which the Jarvis chat handles. |

The issue's comment (taking over #24's criterion) asks that every delivery failure, not only a spawn failure, tell the owner and show the decision as not delivered.

**Statements of the current behaviour a fix must update**

- `skills/jarvis/RUNBOOK.md:38` (Wake the coordinator): "A decision whose assigned worker could not be messaged stays pending, and the Jarvis chat finds it by reading `pending` at the start of each turn."
- `skills/jarvis/RUNBOOK.md:147` (Undelivered decisions): "The Command Center tells Jarvis why when the adapter can wake the coordinator, and otherwise prints the reason where it was started."
- `skills/jarvis/RUNBOOK.md:37` (Message a worker): reply values; "With no worker assigned it says `nobody` with a `reason`" (would gain the failed-message case).
- `skills/jarvis/RUNBOOK.md:57`: "A resumed turn that fails this way is reported as a decision the worker could not be messaged with."
- `skills/jarvis/RUNBOOK.md:43` (Background Jarvis): "With a worker assigned, only a turn that needs attention, between the worker's turns, wakes it." (would gain the undelivered decision).
- `skills/jarvis/RUNBOOK.md:154`: the "worker could not be messaged" row (what Jarvis does; probably unchanged).
- `skills/jarvis/BACKGROUND.md`: check its wake list when the new wake is added.
- `docs/adr/0002-decisions-reach-a-worker-through-the-daemon.md:16`: "`/api/deliver` answers `nobody` with a `reason` when the story has no worker".
- `docs/adr/0005-each-agent-harness-is-one-row.md:19,23`: "may have `wakeCoordinator({ prompt })`" and "No adapter built from the table provides `wakeCoordinator` today; `deliver` supports it for an adapter that does."
- `.agents/skills/verify-decision-delivery/SKILL.md`: step table and invariants, when the model gains a failure step.
- `e2e/README.md`: scenario table row for the new scenario.
- Historical specs (`docs/specs/story/idle-1-…`, `prof-1-…`, `wake-1-…`) restate it too; specs are records of past stories and are not edited.

### Rules that apply

- `AGENTS.md`: a change to how decisions reach a worker is checked by the delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`) and by `node e2e/run.mjs`; a change to the HTTP route a decision arrives on, or a check that guards it, adds a scenario with one refused and one accepted request; a bug found live gets a scenario that fails without the fix (`e2e/README.md` says how). The issue's acceptance criteria also ask for the delivery model, a `serve.test.mjs` unit test through the real adapter map, and a new e2e scenario that fails without the fix.
- Keep the store and Command Center harness-neutral; harness-specific code goes under `adapters/`.
- No source comments (`comment-ratchet.mjs`); a reason the code cannot show goes in an ADR (next free number at publish time; today the last is 0042).
- No package dependencies. No personal names or real work details in tracked files.
- `node affected-tests.mjs --e2e` is the test gate (run detached and wait in chunks on this machine: memory "e2e gate exceeds command limit"). Secrets gate: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: Stryker on changed ranges; `command-center/ui` files are mutated by hand.
- Merges are squash or rebase only; take origin/main by rebase before publishing and say so in the handoff.
- Profile: cross-model review off (Claude seats only), implementation level full, review round limit 3, reply to every PR comment before resolving it. Before-and-after and architecture diagram: ask; recommend none (the bug shows on the card only as a missing notice; a test and e2e scenario show it better).

### Commands

- Focused: `node --test command-center/serve.test.mjs command-center/coordinator.test.mjs command-center/console-service.test.mjs`
- Model: `node --test command-center/delivery-model.test.mjs` (and `approval-model.test.mjs` if start paths change)
- e2e: `node e2e/run.mjs` (or one scenario as `e2e/README.md` describes)
- Gate: `node affected-tests.mjs --e2e`
- Reproduction: `node ~/.ai-sdlc/stories/DLVF-1/repro.mjs` (temp DB, port 0; prints the reply, events after the answer, coordinator launches)

### Similar earlier changes

- SRVT-1 (#156, `docs/specs/story/srvt-1-serve-start-deliver-timeout.md`): `queued` replies from start and deliver; last change to `serve.mjs` and `console-service.mjs`.
- IDLE-1 (`docs/specs/story/idle-1-unstaffed-story-wakes.md`, ADR 0024): the `reason` on a `nobody` reply with no worker, added only on the `/api/deliver` path so the dashboard batch path and the delivery model stayed as they were.
- WAKE-1 (`docs/specs/story/wake-1-wake-jarvis-when-needed.md`): coordinator wake rules.
- STALL-1 (#125, ADR 0034): a worker turn that ends without a phase change wakes Jarvis once, then asks the owner with Done/Hold through an `action-jarvis-` question; a precedent for a card notice to the owner.
- REL-1 (#134), TURN-1 (#135): released-turn wake hold.
- PROF-1 (#118): names the same silent path for an unreadable profile.
- `startStoryWorker`'s `abandon`/`refuse` (`serve.mjs:80-132`) already record a daemon `activity` or `release-worker` with the failure detail for a failed start; a precedent for recording a delivery failure on the story.

### Risks

- **Parallel stories.** DIAG-2 changes `mission-console/store.mjs`, `roles.mjs` and the phase-ending docs and skills, which likely include `skills/jarvis/RUNBOOK.md`, `BACKGROUND.md` and `e2e/README.md`. A fix that adds an event or wake type touches `store.mjs`; recording a daemon `activity` with the assignment and waking through the coordinator's in-memory `owe`/`nudge` avoids it. Doc edits in RUNBOOK and e2e README may conflict textually with DIAG-2. TVRD-1 changes `supervisor.mjs`; avoid it.
- **Wake loop.** If each failed delivery wakes Jarvis and Jarvis's first move is `deliver` again, a permanently missing program could wake Jarvis repeatedly. The runbook's row says Jarvis releases the worker and starts a replacement, and a failed start already releases and blocks; the fix should make a repeat failure for the same decision and assignment not wake Jarvis again, or rely on the release.
- **Restart.** `coordinator.owe` is in memory. After a daemon restart, `StartupDeliver` hands the pending decision again, fails again and must owe again, or the decision is silent after a restart. A recorded `activity` survives; the wake does not, unless re-derived.
- **Double wake for the settle-window failure.** That case already wakes Jarvis through the failed `turn-ended`; an additional owed decision should join that wake, not cause a second one.
- **Batch path.** The dashboard answer path discards `hand`'s result; the fix must act inside `onDecision`/`deliver`, not only in `deliverPending`'s reply.
- **Dead code.** `deliver`'s `wakeCoordinator` branch and ADR 0005's mention of it are dead in production; the fix may replace it with a coordinator callback and must keep the `deliver` unit tests meaningful.
- **Model scope.** The delivery model needs a spawn-failure step behind a fix flag so `check` finds `Unowned` without the fix; the model takes about ten seconds, the lifecycle model is untouched unless `store.mjs` changes.
