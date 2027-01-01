# 0037. A release holds the wake while the released turn runs

Status: Accepted
Date: 2026-11-29

## Context
A worker ends a phase by recording `release-worker`, then its handoff, then ending its turn. The store drops `story.worker` on release, so the coordinator saw an unstaffed story and woke Jarvis once the story had been quiet for one period. When the handoff landed later, Jarvis started a replacement for the phase just finished (BAA-1, STALL-1 review round 2, PRURL-1; 17 premature wakes in the local store). ADR 0024 chose not to wait for a released worker's process, because a hung process would block the wake forever.

## Decision
- A release whose recorded turn pid is alive and started at or after the machine's boot holds the wake. The hold ends at the first event after the release that is not Jarvis's own, when the pid dies, or 12 quiet periods after the release (2 minutes in production), the same grace a fresh story gets. In a command-line story, a red or mutation story with no worker keeps waiting after that event, unless something else needs Jarvis, until the released turn ends, its process dies, or 12 quiet periods pass since the release. The pending release and any handoff then wake Jarvis once through the usual quiet-period rule.
- `check` and `waiting` each read the hold once per story, so one pass never both holds and wakes, and the card shows no wait on Jarvis while it holds. It is read from the story history, so a restart keeps it.
- The coordinator checks the pid itself and does not call `supervisor.running()`, whose `finish()` would record a second `turn-ended`.
- The hold reads the history only up to the revision of the story it is judging, so a handoff recorded mid-check does not lift the hold for an older view of the story.
- The ceiling keeps ADR 0024's bound: a hung or reused pid delays the wake by at most 12 quiet periods.

## Consequences
- ADR 0024's "does not wait for a released worker's process" now holds only up to the ceiling. ADR 0019's wake rule gains the hold.
- `delivery-model.mjs` carries the `holdsReleasedWake` flag and the `NoWakeWhileReleasedTurnRuns` invariant; the `release-waits-for-handoff` e2e scenario covers the late handoff.
- See also ADR 0070: a routine handoff starts the next role instead of waking Jarvis.

## Where
- `command-center/coordinator.mjs`: `released`, `holds`, `routed`, `check`, `waiting`
- `command-center/router.mjs`: `route` (the releasing wait)
- `command-center/delivery-model.mjs`
