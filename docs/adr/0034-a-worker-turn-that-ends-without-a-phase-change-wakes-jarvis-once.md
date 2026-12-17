# 0034. A worker turn that ends without a phase change wakes Jarvis once, then the owner

Status: Accepted
Date: 2026-11-28

## Context
A worker that ended its turn cleanly, still assigned, with only an `activity` recorded (often one asking Jarvis to change the phase), left its story stuck. ADR 0003 woke Jarvis only for a failed turn or one in which the worker recorded nothing, so an `activity` counted as progress. The #66 question for an unstaffed story never ran for an assigned one. Issue #82 saw four such stalls on 2026-11-26, lasting 45 minutes to 5 hours. The store's refusals did not say who records what next.

## Decision
- A clean worker turn that leaves its worker assigned with nothing waiting (no open question, blocker, cleanup or undelivered decision, and not in `ci`) wakes Jarvis once for that assignment; when Jarvis's turn leaves it that way, or the same assignment stalls again, the card asks the owner with Done and Hold.
- `turnVerdict` decides from the story at the end of the turn, not from how many events the turn recorded. Waiting on somebody means an unanswered question, a blocker, a cleanup request, an owner decision not yet delivered, or the `ci` phase, where an assigned worker waits for Hawkeye between turns. Failed and lost turns wake as before.
- A stall's `turn-ended` detail starts "Worker ended its turn without a phase change and is still assigned." The verdict reads the store's whole history for an earlier stall of the same assignment, not the snapshot's forty events, so a restart keeps the state.
- The coordinator skips a stall that a later turn of the same worker superseded, and a stall of an earlier assignment once another worker is assigned. When the story is idle after Jarvis's turn, or the same assignment stalled before, it records one `action-jarvis-` question with Done and Hold. Hold is silent until a new event: a wake type, or a worker `turn-started` or `turn-ended`. An `activity`, a `worker-session` and a `pr-observed` without a wake are not new.
- Jarvis cannot resume an idle worker, because `deliver` carries only owner decisions. Its stall turn can release the worker and record the event the worker's activity names, restaff the story, or record `blocked`; doing nothing brings in the owner.
- The store keeps one map, `workerEvents`, from each phase to the events a worker records there. A refusal for a wrong phase reads "The story is in <phase>, not <expected>. In <phase>, record <events>." A phase change by an assigned worker reads "A worker is still assigned. Record release-worker yourself with this assignment, then record <event> again." when the event is valid in the phase; an event that is wrong for the phase gets the wrong-phase refusal.
- The kickoff and the `ai-sdlc` skill tell a worker never to end a turn with an `activity` that asks Jarvis to change the phase.

## Consequences
- A clean silent turn that leaves the story waiting no longer wakes Jarvis.
- A `resume` after `blocked` does not reach an idle assigned worker. That gap predates this record.
- Resumed turns in the e2e scenarios end with a question, as a real worker's would.

## Where
- `command-center/supervisor.mjs` — `turnVerdict`, `stallOf`, `waitsOnSomebody`
- `command-center/coordinator.mjs` — `stalled`, `superseded`
- `mission-console/store.mjs` — `workerEvents`, `wrongPhase`
- `e2e/scenarios/worker-ends-turn-with-only-activity.mjs`
