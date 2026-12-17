# 0036. A worker keeps one recorded turn, and a released turn records its end

Status: Accepted
Date: 2026-11-29
Supersedes: the bullet of [0003](0003-the-daemon-watches-every-worker-turn.md) that skips a released worker's turn

## Context
A second `turn-started` replaced the recorded turn, and a turn whose worker released mid-turn could not record its end: the store refused it and the supervisor never tried. Workers release from inside their own turn before every phase-changing handoff, so every such turn's outcome was dropped, and a crash after release woke nobody (#62).

## Decision
- `turn-started` is refused with 409 while the worker's turn, or a released worker's turn, is recorded.
- Releasing a worker that has a turn keeps that turn as `story.releasedWorker`. Only its own `turn-ended` clears it. The event carries the released worker, and the current worker's `turn` and `lastTurn` stay untouched.
- The supervisor records the end of a released turn from the exit code alone: it wakes Jarvis only when the code is non-zero, and the store derives that wake from the code itself, so a release that lands between the supervisor's read and its write cannot wake Jarvis for a silent end. The worker's own release already said what a clean end would say, and Jarvis's release of a worker that recorded nothing is no news either.
- `sweep` and `supervisor.idle` treat a released turn like an assigned one, so a replacement never starts beside it, a restarted daemon records or adopts it, and a failed end is news for Jarvis even when a new worker is assigned.

- The daemon releases a start that failed and was stopped with `stopped: true`, and the store then keeps no released turn for it: its end is never recorded, as before, and it must not hold the slot.

## Consequences
- The lifecycle model models `releasedWorker` as presence only, which grows it from about 297,600 to about 526,000 story states. `explore`'s limit is 540,000, and the model passes under the 4 GB heap of [0032](0032-the-tests-workflow-raises-the-node-heap.md) in about 20 minutes.
- A replacement starts only after the released turn has ended.
- [0024](0024-a-story-with-nobody-working-on-it-wakes-jarvis-once.md)'s no-news wake waits for a released turn only up to the ceiling of [0037](0037-a-release-holds-the-wake-while-the-released-turn-runs.md). `supervisor.idle` waits until the turn's end is recorded, because starting a worker beside a running turn is what this decision refuses.
- `complete-cleanup` is still accepted with a released turn recorded; the later end is never recorded: the supervisor no longer finds the story.
