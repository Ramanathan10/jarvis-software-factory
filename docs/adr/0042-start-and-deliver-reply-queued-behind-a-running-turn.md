# 0042. `start` and `deliver` reply queued at once while a turn of the story runs

Status: Accepted
Date: 2026-12-01

## Context
One turn runs per worktree, so the daemon holds a worker start, and a message to a worker, until the story's running turn ends. It held the HTTP reply too. The CLI's `fetch` gives up after undici's 300 second headers timeout and printed `fetch failed`, while the daemon did the work later. A retried `start` got 409 "already in progress", and in PROF-1 Jarvis asked the owner to restart the Command Center for no reason. A turn has no time limit and a Claude Code Bash call stops at 10 minutes, so waiting for the turn cannot be made safe. `deliver` also said `nobody` while a decision the dashboard had already handed waited behind the turn, and background Jarvis reads `nobody` as "staff the phase".

## Decision
- The hold stays: the daemon waits for idle, then assigns, then spawns, and reserves a decision in `sent` before handing it. Only the reply moves earlier.
- `supervisor.waitingOn(story)` gives the pid of a running turn of the story, a released worker's included, or nothing.
- A `start` with a turn running replies 202 `{ story, queued: true, behind: { pid } }` at once. The daemon records `assign-worker` when the turn ends. The synchronous refusals (missing story, empty prompt, blocker, phase, worker already assigned) still refuse at once.
- A second manual `start` while one is queued is refused with 409 and exit 1, and launches nothing. A start that is launching and not queued keeps "already in progress".
- `onDecision` receives `queue(pid, seqs)` and calls it when the hand is about to wait behind a running turn: when the adapter waits on the turn, before an automatic test start is awaited, and never for an answer routed to Jarvis. `deliverPending` races the hand against that signal and replies 202 `{ story, seqs, told: 'queued', behind: { pid } }`. A seq stays in the `waiting` map until the turn that carries it starts or the hand settles, whichever is first, so a decision inside the new turn's settle window is not reported queued. A decision already delivered into a running turn is not reported queued.
- `deliver` with no worker assigned and a start queued answers `nobody` with "A worker start for <story> is queued behind the running turn; deliver again after its assign-worker." and does not wait for a hand behind that start.
- A queued start that fails after the turn ends records `release-worker` by jarvis with "A queued start failed after the running turn ended: <error>." A refusal before assignment, or a start dropped at shutdown, records `activity` "A queued start was refused when the running turn ended: <reason>." when the story has no worker, and is otherwise only logged, because the store refuses an `activity` without its assignment. A failed launch whose process cannot be stopped records `activity` on its assignment. Each leaves Jarvis to the existing "No news" wake; the store's wake rules do not change.
- The CLI treats 202 as success.

## Consequences
- The reply no longer tells the caller whether the work finished; Jarvis reads the later release or activity detail.
- The reply to a decision that waits for a launching worker's session is not `queued` until the hand waits on that worker's turn.
- Raising the CLI's timeout was rejected: any limit is shorter than some turn.
