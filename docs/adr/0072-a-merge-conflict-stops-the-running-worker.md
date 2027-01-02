# 0072. A merge conflict stops the running worker

Status: Accepted
Date: 2027-01-01

## Context
Jarvis is not woken while a worker turn runs, so a pull request that started conflicting waited for the turn to end. A CI watcher spent 34 to 65 minutes on a run for a head that had to be replaced.

## Decision
A merge conflict stops the running worker. In `ci`, `merge`, `publishing` and `pr-review` the Command Center records `release-worker` as Jarvis, stops the process tree through the handle it owns, and wakes Jarvis, which returns the story to build and staffs it as before. The released turn ends as `ended`, so it wakes nobody, and a new start queues until the process is gone.

The store keeps `conflictHead`, the head last seen conflicting, so a publisher is not stopped again for the old pushed head. A newer head that reads clean or behind sets `conflictCleared`, so the earlier conflict stops nothing. A conflict return from PR review needs no `threads` (ADR 0071): the round's items are reported again after republishing.

## Consequences
- A turn that outlived a Command Center restart has no handle and is left running. Process ids get reused.
- A stopped worker may leave an unfinished merge or rebase, uncommitted changes, a git lock or an unrecorded reply.
- A return from PR review on a conflict withdraws unanswered review questions, and the round's items are reported again.
- A background command whose parent had already exited may survive the stop.

## Where
- `command-center/coordinator.mjs`, `halt`
- `command-center/supervisor.mjs`, `stop`
- `adapters/harnesses.mjs`, `messageWorker`, `startWorker`
- `mission-console/store.mjs`, `observePr`, `return-to-build`
- `skills/jarvis/RUNBOOK.md`
