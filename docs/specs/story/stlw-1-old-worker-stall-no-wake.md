# STLW-1: A stall of an earlier worker no longer wakes Jarvis once another worker is assigned

Work item: #142. Branch `story/stlw-1-old-worker-stall-no-wake`, base `ac07f5d`. Spec: `docs/specs/story/stlw-1-old-worker-stall-no-wake.md`.

## Problem

Worker A stalls (ends a turn still assigned with no phase change; ADR 0034). Before Jarvis handles that stall, A is released and worker B is assigned. While B is idle, A's pending stall wakes the background Jarvis once, and Jarvis spends a turn on news about a worker that is gone. No state goes wrong and the owner is asked nothing; the cost is one wasted Jarvis turn.

## Reproduction

`~/.ai-sdlc/stories/STLW-1/repro/repro-output.txt` on unchanged `ac07f5d`, using the `coordinated` rig: assign A, A's turn ends as a stall (seq 5, `wake: true`), `release-worker` A, assign B with no turn, nothing acknowledged, open the Command Center. Result: one background Jarvis turn whose kickoff names seq 5. Both controls pass on main: a released worker's failed turn wakes Jarvis with B idle, and a stall of the current worker wakes Jarvis once.

## Root cause

`command-center/coordinator.mjs:74`: `forJarvis` lets every `turn-ended` through unless `superseded` (line 82). `superseded` calls `stallOf(event, story.worker.id)` (`supervisor.mjs:19`), which matches only a stall of the current assignment, so a stall of A is never superseded once B is current. TURN-1 (ADR 0036) removed the current-worker check from `forJarvis` so a released turn's failed end wakes Jarvis; that removal also let an earlier assignment's stall through.

## Settled decisions

1. Fix in `superseded`, not by restoring a worker check in `forJarvis`: a failed or lost end never carries the stall prefix (`supervisor.mjs` `describe`), so it keeps waking. Planner decision.
2. No new e2e scenario. AGENTS.md asks for one when a bug is found in a live story; this one came from the TURN-1 review. A scenario would have to restaff inside one quiet period, which is the timing risk #84 already shows. The gate's `node e2e/run.mjs` still runs `worker-ends-turn-with-only-activity` and `released-turn-fails`, which cover both kept paths end to end. Planner decision; the owner can overrule at approval.
3. Amend ADR 0034 in place rather than add an ADR: the decision does not change, it is restored. The repository amends ADR bullets in place for such corrections (for example afd7a7d, 8f0228d). Planner decision.
4. Every other restatement already says a stall "wakes Jarvis once for that assignment" (`skills/ai-sdlc/SKILL.md:173`, `skills/jarvis/SKILL.md:65`, `RUNBOOK.md:43,59`, `BACKGROUND.md:20`, `mission-console/README.md:147`, `e2e/README.md:32`, `.agents/skills/verify-story-lifecycle/SKILL.md:55`). The fix makes the code match them; none changes, so there is no overlap with GCON-1 or RBMG-1.
5. Owner answered `before-after`: no capture; the red-then-green coordinator test is the evidence.
6. Owner answered `diagram`: no diagram.

## Fix

### command-center/coordinator.mjs

`superseded` (lines 82-83) also returns true for a stall of a worker that is not the current one:

`const superseded = (story, event) => (event.worker.id !== story.worker.id && stallOf(event, event.worker.id)) || (stallOf(event, story.worker.id) && <later turn-started of the current worker, unchanged>);`

It reuses `stallOf`, so no new import. It reads `event.worker.id` without `?.` because the store attaches `worker` to every `turn-ended` (`store.mjs:784`), so `?.` would only add equivalent mutants. `superseded` is only reached through `forJarvis`, which runs only while a worker is assigned (line 78).

Actor walkthrough:
- Unstaffed window: between A's release and B's assignment `story.worker` is null, line 78 does not apply `forJarvis`, and Jarvis is still woken with A's stall and the release as news. That is intended: Jarvis must restaff. The fix acts only once another worker is assigned.
- B assigned and idle: A's stall is skipped; the `release-worker` is not `forJarvis` news, so nothing wakes, as for any idle new worker. `stalled()` finds A's `turn-ended` or the release as the latest event, and `stallOf(latest, B)` is false, so the owner is not asked either.
- Same session reassigned: the new assignment has a new id, so the old assignment's stall is skipped too. That is intended: ADR 0034 wakes once per assignment.
- A background Jarvis wake for A's stall that failed: `failed.has(seq)` is checked before `superseded`, so the retry still wakes Jarvis with B idle. Intended: the Jarvis failure needs attention.
- B's own first stall: `stallOf(event, B)` with no later B turn, so it is not superseded and wakes Jarvis once; `stalled()` then asks the owner as today.
- Released worker's failed or lost end: no stall prefix, so `superseded` is false and it wakes (ADR 0036).
- `stalled()`, `turnVerdict`, the supervisor and the store are unchanged.

### docs/adr/0034-a-worker-turn-that-ends-without-a-phase-change-wakes-jarvis-once.md

Line 13, first sentence, becomes: "The coordinator skips a stall that a later turn of the same worker superseded, and a stall of an earlier assignment once another worker is assigned."

## Acceptance criteria

1. The reproduction no longer fails: with A's stall pending and unacknowledged, A released and B assigned and idle, the background Jarvis is not woken and no `action-jarvis-` question is asked. A new coordinator test shows it and fails on `ac07f5d`.
2. A released worker's failed turn still wakes Jarvis when a new worker is assigned and idle: the existing test "a released worker's failed turn wakes the background Jarvis while a new worker is assigned and idle" (`coordinator.test.mjs:1247`) passes unchanged.
3. A stall of the current worker still wakes Jarvis once, then asks the owner: the existing tests "a worker that ended its turn without a phase change wakes Jarvis once, and when Jarvis changes nothing the owner is asked on the card" (:1282) and "the first stall of a new assignment wakes Jarvis again, even after an earlier assignment stalled" (:1331) pass unchanged.
4. ADR 0034 line 13 reads as given under Fix.
5. `node affected-tests.mjs --e2e` passes, including `node e2e/run.mjs`.

## Test level

Unit, in `command-center/coordinator.test.mjs`, beside the stall tests. The new test builds its own sequence with `assign` and `turnEnd`: `turnEnd(rig, assign(rig))` (A's stall), `release-worker` for A, `assign(rig, 'planner-1')` (B), no `ackAll`. It must not use `releasedThenReplaced`: that acknowledges everything, which hides the bug, and releases before the turn ends, which never yields a stall prefix. Then `rig.open()`, `settle()`, and assert `rig.jarvisTurns() === 0` and `notices(rig).length === 0` (every `action-jarvis-` question, not only the stall prompt). Only the Jarvis-turn count fails on main: there the woken Jarvis turn never ends, so `stalled()` asks nothing during the wait. The red run must be against unchanged `coordinator.mjs` with this exact test and the same `settle()`, so the zero is not vacuous (the :1282 test wakes within the same wait).

- Focused: `node --test --test-name-pattern "stall|released" command-center/coordinator.test.mjs`
- File: `node --test command-center/coordinator.test.mjs`
- Gate: `node affected-tests.mjs --e2e`
- Mutation: `coordinator.mjs` lines 82-83. Expected kills: `!==` to `===` or the clause to `true` (the :1282 test), `stallOf(...)` to `true` (the :1247 test), the clause to `false` (the new test).

## Run decisions

- Before and after: none. Owner answer to `before-after`: "No capture: the red-then-green coordinator test is the evidence". The PR quotes the red run on `ac07f5d` and the green run on the branch.
- Architecture diagram: none (owner answer to `diagram`: "No diagram"); the `plan` event carries no `diagram`.
- Owner checks: none; no acceptance criterion needs a hand action.

## Out of scope

- A released worker's clean end with a new worker assigned (already silent; tested at :1257).
- `stalled()` and the owner question for a stall; `turnVerdict`; the supervisor; the store.
- Timing of coordinator tests on slow CI (#84, queued behind this story).
- Files owned by parallel stories: `mission-console/store.mjs`, `roles.mjs`, skills, `mission-console/README.md` (GCON-1); `serve.mjs`, `console-service.mjs` (QAPR-1); `affected-tests.mjs` (SLOT-1); `supervisor.test.mjs` (SUPT-1); `watcher.mjs`, the Jarvis runbook (RBMG-1). This story changes none of them.

## Plan critique

Two Claude seats (claude-opus-5-5), each given the same packet separately; no second provider reviewed the plan, because cross-model review is off for every story. No blocking defect. Both confirmed the store accepts the test's sequence, the test fails on `ac07f5d` and passes with the fix, and no failed, lost or released end is suppressed. Changes made:
1. The notice assertion counts every `action-jarvis-` question (`notices`), not only `stallNotices`, and the plan says the Jarvis-turn count is what fails on main (both seats).
2. The fix reads `event.worker.id` without `?.`, so no equivalent mutants survive (seat 2).
3. Tests are cited by name; the stall test starts at :1282, not :1285 (seat 1).
4. The walkthrough adds the same-session reassignment and the failed-Jarvis-wake retry, both intended (seat 2), and drops a `handoff` the new test does not record (seat 1).

## Context pack

### Files and entry points

- `command-center/coordinator.mjs`: `needs` (lines 67-80), `forJarvis` (74), `superseded` (82-83), `stalled` (112-122, uses `stallOf` with the current worker only; not affected).
- `command-center/supervisor.mjs`: `stallPrefix` (14), `stallOf` (19), `turnVerdict` (21-27), `describe` (48-55).
- `command-center/coordinator.test.mjs`: rig `coordinated` (32-101), `releasedThenReplaced` (1235-1245), the released-turn tests (1247, 1257), stall helpers `assign`/`turnEnd` (1271-1283), stall tests (1285-1500), including "the first stall of a new assignment wakes Jarvis again" (1331) and "a stall that a later turn of the same worker superseded" (1378).
- `e2e/scenarios/worker-ends-turn-with-only-activity.mjs` (the stall scenario) and `e2e/scenarios/released-turn-fails.mjs` (restaffing after a release); `e2e/README.md` says how to write a scenario.
- `docs/adr/0034-...wakes-jarvis-once.md` decision bullet: "The coordinator skips a stall that a later turn of the same worker superseded." The fix widens this to a stall of an earlier assignment. ADR 0036 explains why a released turn's failed end still wakes.

### Rules that apply

- AGENTS.md: a change to how Jarvis is woken is tried end to end with `node e2e/run.mjs`; a bug found in a live story gets an e2e scenario that fails without the fix (`e2e/README.md`). The issue came from the TURN-1 review, not a live story, so whether a scenario is required here is a planner call; the change is to how Jarvis is woken, so the e2e run applies either way.
- AGENTS.md: no comments in source files (`comment-ratchet.mjs`); a reason the code cannot show goes in an ADR. Keep the store and Command Center harness-neutral. No package dependencies.
- `.agents/skills/verify-decision-delivery/SKILL.md` applies to a change in how decisions reach a worker or worker turns start; this fix changes neither. `.agents/skills/verify-story-lifecycle/SKILL.md:55` restates the stall-wake rule ("wakes Jarvis once for that assignment"); the fix makes the code match it, so no wording change is expected there.
- Stryker: `coordinator.mjs` runs in Node, so mutants activate. Profile gates: test `node affected-tests.mjs --e2e`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, mutation with `--mutate "{ranges}"`.
- Merge by squash or rebase only; rebase onto origin/main before publishing.

### Commands

- Focused: `node --test --test-name-pattern "stall|released" command-center/coordinator.test.mjs`
- File: `node --test command-center/coordinator.test.mjs`
- Gate: `node affected-tests.mjs --e2e` (foreground; long, see memory on the e2e gate)
- End to end only: `node e2e/run.mjs`

### Similar earlier changes

- STALL-1 (#125, 285114a, ADR 0034): stall wake once, then the owner; added `superseded` and `stalled`.
- REL-1 (#134, 1d74566, ADR 0037): hold the wake while a released turn runs.
- TURN-1 (#135, 4f3346c, ADR 0036): removed the current-worker check in `forJarvis`; the source of this regression (F1 in its review round 3).

### Risks

- Wider than needed: a `turn-ended` with the stall prefix from another worker is skipped even when no worker is assigned. Not reachable: line 78 applies `forJarvis` only when a worker is assigned.
- The skip relies on the detail prefix, the same signal `stallOf` uses. A change to `stallPrefix` wording is shared through the import.
- Timing in an e2e scenario: the background Jarvis wakes for A's stall after one quiet period unless release and reassignment land first, so the scenario must restaff faster than the quiet period or hold the daemon (see E2ED-1's lesson to wait for the daemon write a scenario expects).
- Coordinator tests are timing-based (#84); keep new tests on the existing `settle()` pattern.
