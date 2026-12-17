# 0031. A worker is assigned before its program starts, and a start that fails after the spawn stops the program

Status: Accepted
Date: 2026-11-28

## Context
The daemon used to start a worker's program, watch it for ten seconds (Codex: up to a minute more for a session id), and only then record `assign-worker`. Two faults followed (issues #53 and #40):
- If the store refused the assignment (the story was blocked, in cleanup or had changed phase), or Codex printed no session id, the start call failed while the program kept running, untracked. A later start could run a second agent in the same worktree.
- A worker that read its story inside the window found no assignment, and a daemon restart inside it left a running program no story knew about.

## Decision
- `startStoryWorker` records `assign-worker` after the kickoff is prepared and before it spawns. A refused assignment now fails before anything runs. Claude Code takes a session id the daemon chooses and passes to `startWorker`. Codex cannot be given one, so its assignment is `provisional: true` and the new `worker-session` event fills the session once, when Codex prints it.
- `startWorker` reports the program to its caller in the step that spawns it (`onSpawn`: process, log, `ended`, `stop`), so the daemon records `turn-started` at once. It registers the kickoff turn in `turns` in the same step, so a message waits for it. Codex registers it under the real id when it learns it.
- A start that fails after the spawn force-stops the process tree (`taskkill /PID <pid> /T /F` on Windows, SIGKILL to the process group elsewhere), waits up to ten seconds for it to exit, and records `release-worker` by Jarvis, so the release is not news. The error names the process and the log, and says so if the process may still be running. The kickoff turn records no `turn-ended`. If the stop times out and the kickoff's `turn-started` was recorded, the worker keeps its assignment and turn, with no blocker, so the supervisor still sees the process; otherwise it is released and a testing start records its blocker.
- The error and the daemon log are the trace; no new console event records the stop. A failed kickoff releases the worker and leaves the story as it was; only the testing start records a blocker, as before.
- A decision for a Codex worker whose session is not known yet waits for the start, or after a restart for the supervisor, then goes to the session or takes the no-worker path. After a restart the supervisor reads the session from the turn log while the turn runs and once more when it ends. It releases a sessionless worker only when its process is gone and the log has no id, or the log has an id that could not be recorded: the write is tried again after `turn-ended`, and if it fails again the release detail names the id and says it could not be recorded.
- Delivery and approval models: `assignsBeforeSpawn` and `assignsAtSpawn`. The approval model drops the interrupted-start guard, because no program runs unassigned any more; the check stays in `serve.mjs` for a crash between the start marker and the assignment.

## Consequences
- ADR 0004 still holds for the ten-second settle. Only what happens around it changed.
- A Codex worker can read its story before its session is known. The ai-sdlc skill tells it that an assignment for its role with its session pending is its own.
- A start that failed leaves an `assign-worker` and a `release-worker` in the story history. The automatic test start ignores an assignment released by Jarvis with no turn ended, so a resume after a failed start still launches.

## Where
- `command-center/serve.mjs` — `startStoryWorker`, `onDecision`
- `adapters/harnesses.mjs` — `startWorker`, `stopTree`
- `command-center/supervisor.mjs` — `track`, `sweep`, `session`
- `mission-console/store.mjs` — `assign-worker`, `worker-session`
