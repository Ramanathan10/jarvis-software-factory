# LAUNCH-1: A started worker is assigned before its program runs, and a start that cannot be assigned leaves no process behind

Work item: #53, with #40. Branch `story/launch-1-refused-assignment-worker-keeps-running`, base `5103cb7`. Spec: `docs/specs/story/launch-1-refused-assignment-worker-keeps-running.md`.

## Problem

The daemon starts a worker's program, watches it for 10 s (Codex: up to 70 s more while it waits for a session id), and only then records `assign-worker`.

- #53: if the store refuses that assignment (blocked, cleanup, phase changed), or Codex never prints a session id, the start errors while the program keeps running, untracked, so a later start can run a second agent in the same worktree.
- #40: a worker that reads its story in that window finds no assignment. Real workers are not told to wait; this story's planner hit it.
- A daemon restart inside the window leaves the program unrecorded.

## Reproduction

`~/.ai-sdlc/stories/LAUNCH-1/repro.mjs` drives the real `startStoryWorker` and `startWorker` with a stand-in child and a 1.5 s settle. On `cb0ffc5`:

1. `blocked` during the settle: the start fails ("Resume or replan the blocked story first."), the process keeps running, nothing is recorded.
2. `request-cleanup` during the settle: fails ("Story is awaiting cleanup."), same result.
3. Codex with no `thread_id`: fails ("Codex did not report a session id."), same result.

The start order is unchanged on `5103cb7`.

## Root cause

- `command-center/serve.mjs:76-81` `startStoryWorker` awaits `launch` (spawn plus settle plus, for Codex, the session poll) and only then records `assign-worker` at line 80. When that record throws, `supervisor.track` at line 81 is skipped and nothing stops the child.
- `adapters/harnesses.mjs:315-322` `startWorker` unrefs the child after the settle and, when `sessionFrom` finds no id within `waitMs`, throws with the child alive.
- `adapters/harnesses.mjs:309` registers the kickoff turn in `turns` only after the settle.
- Codex 0.158.0 has no start option for a session id or name (`codex exec --help`; only `resume` takes one), so its assignment cannot carry the real id at spawn.

## Settled decisions

1. One plan for #53 and #40: assign before spawn, and rework the delivery and approval models and ADR 0004 (issue-40-scope, issue-40-scope-corrected).
2. A start that fails after spawn force-stops the process tree: `taskkill /PID <pid> /T /F` on Windows, SIGKILL to the process group on macOS and Linux (stop-how).
3. The start call waits up to 10 s for the stopped process to exit; if it is still running, the error gives its pid and log and says it may still be running (wait-for-stop).
4. The error and the daemon log are the trace; no new console event for the stop (refusal-trace).
5. A kickoff that fails inside the settle after its assignment was recorded gets `release-worker` only; Jarvis decides as today, and the testing start keeps its blocker (failed-kickoff-release).
6. Codex gets a provisional assignment in this story, after PRURL-1, so the store change does not conflict (codex-window-2, resume-now). PRURL-1 has merged; this plan is on that base.
7. No before-and-after and no architecture diagram (before-and-after, architecture-diagram).
8. Planner: a decision that reaches a Codex worker whose session id is not known yet waits for the start to finish instead of waking Jarvis; the code can only resume a known session.
9. Planner: a sessionless worker is never released while its turn's process lives. After a restart the supervisor reads its turn log for the id while the turn lives and once more when it ends; it releases only when the process is gone and no id was found, or when an id was found but `worker-session` could not be recorded, in which case it writes it once more after `turn-ended` and, if that fails too, releases with a detail that names the id and says it could not be recorded.
10. Planner: the release after a failed start is recorded `by: 'jarvis'`, so it is not news and background Jarvis is not woken; the start's caller already holds the error, as today. The kickoff turn's own `turn-ended` is not recorded when the start fails inside the settle.
11. Planner: a new ADR 0031 records the decision; ADR 0004 stays true for the settle and gets a pointer.

## Fix

### mission-console/store.mjs

- `assign-worker` takes `session` as today, or `provisional: true` with no session; the worker then has no `session` until filled.
- New event `worker-session` (`assignment`, `session`): refused unless the assignment is current and its session is unset; sets `worker.session`. Accepted on a blocked or cleanup story, like `turn-started`. Not news (not in `wakes`).
- No phase changes, so the transitions and the Jarvis phase table do not change. `mission-console/lifecycle-model.mjs` gains a worker state with no session, so `concrete()` and `abstract()` can reach and accept `worker-session`; rerun it.

### command-center/serve.mjs startStoryWorker

- After `supervisor.idle`, the startable check, the worktree check and `prepare`, with no `await` between the last of them and the spawn: Claude Code makes the session id and records `assign-worker` with it; Codex records `assign-worker` with `provisional: true`. A refused assignment now fails before anything is spawned. Assigning after `prepare` keeps the manual testing start's `testingKickoff` and leaves no assignment when `prepare` or the worktree check throws.
- `launch` gets the session (Claude Code) and an `onSpawn` that calls `supervisor.track` at spawn, recording `turn-started` under the new assignment. `onTurn` keeps its current timing, so background Jarvis on Codex still records `jarvis-turn-started` with the real id.
- Codex: when `launch` reports the session id, record `worker-session` through a write that retries `Story changed` like `supervisor.record`, since the worker may be recording too. If a `Story changed` conflict persists after the retries, leave the session unset and let the start succeed: the supervisor reads the id from the turn log when the turn ends. Any other failure stops the turn and releases.
- If `stop()` times out and the kickoff's `turn-started` was recorded, the worker is not released and no blocker is recorded: its assignment and recorded turn stay, so `supervisor.idle` and a restarted daemon still see the pid, and the supervisor records `turn-ended` when it exits. If the turn was not recorded, the worker is released, and a testing start records its blocker.
- On any launch failure after the assignment was recorded: record `release-worker` for it, `by: 'jarvis'`, with the error, then rethrow as today (502). The tracked kickoff turn records no `turn-ended` in that case. The testing start's `blockTestStart` still records its blocker after the release.
- `workerRan` skips a worker with no session instead of caching under an undefined key.

### adapters/harnesses.mjs startWorker

- Takes `session` from the caller when the harness accepts one; otherwise makes a log name as today.
- Before its first `await`: spawn, put the kickoff turn in `turns` (Claude Code, under its session), and call `onSpawn` with pid, log, `ended` and `stop`. `onTurn` is still called when the session is known, as today; only story-worker starts pass `onSpawn`.
- Codex: register the turn in `turns` under the real id in the same step that reports it (an `onSession` callback), before returning.
- On the `sessionFrom` timeout, call the turn's `stop()`, then throw "Codex did not report a session id, so its process <pid> was stopped. See <log>." (or "may still be running" after 10 s).
- `stop()` lives on the turn object, closes over the child, force-stops its tree, and resolves when the child closes or 10 s pass. It is injectable for tests, like `spawnProcess`. Nothing stops a bare pid.

### command-center/serve.mjs onDecision

- A decision for a story whose worker has no session yet waits for that story's start in `starts`, or after a restart for the supervisor to fill or release the session, catching a rejected start. Then it reads the story again: same assignment with a session, deliver as today; released or failed, take the existing no-worker path.

### command-center/supervisor.mjs

- `sweep`, including the first one before startup delivery, reads `sessionFrom` on the turn log of a provisional worker this daemon does not own and records `worker-session` when it finds the id. When that turn's process is gone, it reads the log once more; with no id it records `turn-ended` and then `release-worker` ("Codex ended without reporting a session id. See <log>."). When it finds an id but the `worker-session` write failed, it writes it again after `turn-ended`; if that fails too it releases with "Codex ended with its session id <id> in the log, but it could not be recorded. See <log>.", so a worker never stays assigned with no session and no turn.
- `track` at spawn records `turn-started` but subscribes `finish` only when the start tells it to: after the start succeeds, or when a stop timed out and the worker stays assigned. A start that fails and stopped its process records the release, and no `turn-ended`.
- `session(id)` returns a promise that settles when a provisional worker gets its session or is released, for `onDecision`.

### e2e/scripted.mjs

- `work()` knows its assignment by its session, or, while the session is pending, by the turn pid the daemon recorded for it. The scripted Codex worker can be told to print no `thread_id`.

### Kickoffs and skills

- A real Codex worker that finds a pending session on an assignment for its role in its phase takes it as its own. `skills/ai-sdlc/SKILL.md` says so where it tells a worker to read its handover.

### Models

- `delivery-model.mjs`: flag `assignsBeforeSpawn` in `current`. `Assign` starts the replacement's kickoff turn in the same step, recorded and in `tails`, and only once no other turn runs, as `supervisor.idle` makes the code wait. Turn 0 can start with its session unknown, so the first Codex worker's window is modelled; a `SessionKnown` step follows, and a hand that finds no session waits for it. Pinned by tests in `serve.test.mjs` and `harnesses.test.mjs`. No bound is lowered; if the search outgrows `node --test`, I report it.
- `approval-model.mjs`: flag `assignsAtSpawn` in `approvalCurrent`. `Spawn` and `Assign` become one step; `LaunchFailure` after assignment releases and blocks; `Restart` mid-start finds the assignment and adopts the turn. Pinned by a `serve.test.mjs` test.

### Docs and skills

- New `docs/adr/0031-a-worker-is-assigned-before-its-program-starts.md`; ADR 0004 Consequences points to it.
- `.agents/skills/verify-decision-delivery/SKILL.md`: the steps, the new flags, the not-covered list (drop "the kickoff turn of a replacement worker" and "a restart while a kickoff turn settles"), the coverage record.
- `.agents/skills/verify-story-lifecycle/SKILL.md`: `worker-session` and a provisional assignment.
- `mission-console/README.md` event table: `assign-worker` gains `provisional`; new row for `worker-session`.
- `mission-console/console.mjs`: a worker with no session reads "Session pending" instead of "Session undefined".
- `e2e/README.md`: a worker turn is assigned before it starts; new scenario rows.
- `skills/jarvis/RUNBOOK.md`: where it says when the daemon assigns.

## Acceptance criteria

1. The three reproduction cases no longer leave a process: blocked or cleanup before the start spawns nothing and returns the store's reason; a Codex start with no session id stops the process before the call returns, and the error says so with pid and log.
2. On both harnesses, `assign-worker` and `turn-started` are recorded before the program can read the story. Codex also records `worker-session` when it prints its id.
3. A kickoff that fails inside the settle leaves no worker (`release-worker` recorded `by: 'jarvis'` with the error), no process, no `turn-ended` and no background Jarvis wake; the start returns the error as today.
4. A decision recorded during the settle reaches the worker after its kickoff turn ends, never beside it; on Codex it waits for the session id and does not wake Jarvis. If the Codex start fails instead, the decision stays pending and takes the no-worker path.
5. A daemon restart during the settle adopts the kickoff turn. A Codex worker without a session gets it from the log, whether Codex prints it before or after the restart, or once its turn has ended; it is released only after its process is gone with no id.
6. After a refused or failed start, a new start runs exactly one process.
7. A manual testing start still sends `testingKickoff`; a `prepare` that throws, or a missing worktree, records no assignment.
8. Background Jarvis on Codex still records `jarvis-turn-started` with its real session id.
9. Restating files say:
   - ADR 0004 Consequences: "A worker is assigned before its program starts; see ADR 0031."
   - verify-decision-delivery: "`Assign` starts the replacement's kickoff turn, recorded; a Codex session can be unknown until `SessionKnown`," with the two flags in its table.
   - verify-story-lifecycle: "`assign-worker` may be provisional; `worker-session` fills the session once."
   - `mission-console/README.md`: "`assign-worker` takes `session`, or `provisional: true` for Codex; `worker-session` takes `assignment` and `session`."
   - `e2e/README.md`: "The daemon assigns a worker's session before its program starts."
   - `skills/jarvis/RUNBOOK.md`: "the daemon records the assignment before the worker starts."
   - `skills/ai-sdlc/SKILL.md`: "An assignment for your role with its session pending is yours."
10. Gates pass: `node --test`; `gitleaks git --no-banner --log-opts=origin/main..HEAD`; `node e2e/run.mjs` on both harnesses.

## Test level

Unit and model tests first, then end to end with real processes. Red before any production change:

- `harnesses.test.mjs`: a caller-given session is used; the kickoff turn is in `turns` and `onTurn` fires before the settle; a Codex start with no id calls `stop()` through the child, not a pid.
- `serve.test.mjs`: assign before spawn (a blocked story spawns nothing); assign after `prepare` (manual testing start keeps `testingKickoff`, a throwing `prepare` assigns nobody); release on settle failure with no `turn-ended` and no wake; a Codex decision before the session id waits and is delivered, and one whose start fails stays pending; the testing start blocks after release.
- `coordinator.test.mjs`: a first Codex Jarvis wake records `jarvis-turn-started` with the real id.
- `store.test.mjs`: provisional assignment and `worker-session` (current assignment only, once, accepted while blocked or in cleanup).
- `supervisor.test.mjs`: a sweep fills a missing session from the log when the id appears after the restart, and after a clean turn end; no id by the end or the timeout releases the worker.
- `delivery-model.test.mjs`, `approval-model.test.mjs`: pass with the new flags, fail with them off; traces go into verify-decision-delivery.
- E2E, each failing on `5103cb7`: `worker-assigned-before-it-reads.mjs` (both harnesses: the scripted worker reads once on its first step and finds its assignment) and `codex-start-without-session-stops.mjs` (Codex: no `thread_id`, the start fails, the scripted process ends within `quietMs`, the story has no worker). The rig's wait for the assignment stays only where a scenario needs it.

Focused: `node --test` on the test files above. Full: `node --test`, then `node e2e/run.mjs`.

## Run decisions

None: the bug shows on no screen (before-and-after, architecture-diagram).

## Out of scope

- `mission-console/watcher.mjs`; PRURL-1's lines in `store.mjs` (the `pr-opened` case) are untouched.
- Background Jarvis turns, which are not story workers.
- Several daemons at once.

## Plan critique

No OpenAI seat ran: Codex is over its usage limit until Nov 30 and GPT via Cursor is outside the plan. Seats: a fresh Claude reviewer and Grok (xAI), same neutral brief. Claude: 8 findings, all verified and adopted (onSpawn, assign after prepare, sweep fills or releases a session, release by jarvis, scripted pid match, workerRan guard, caught start rejection, ADR 0031). Grok: 6 findings, 5 adopted and 1 a duplicate (timed-out stop keeps the worker, retried worker-session, model Assign and first-worker window, .agents/skills paths, lifecycle sessionless worker). A final review found a restart release that could leave a live process and an unstated turn-ended mechanism; both fixed (decision 9, supervisor track).

## Context pack

### Files and entry points

- `command-center/serve.mjs`: `startStoryWorker`, `beginWorker` (per-story start promise `starts`, testing kickoff intent, `blockTestStart`), the `start` CLI path that Jarvis calls (`node serve.mjs start <story> <port>`).
- `adapters/harnesses.mjs`: `run`, `started`, `settled`, `SETTLE_MS`, `startWorker`, `messageWorker`, `turns`.
- `command-center/supervisor.mjs`: `track`, `idle`, `sweep` (no kill).
- `command-center/approval-model.mjs`: `Spawn` then always `Assign`; no step for a spawned start whose assignment is refused. `LaunchFailure` happens before spawn.
- `command-center/delivery-model.mjs` and `.claude/skills/verify-decision-delivery/SKILL.md`: turn 0 (kickoff) "starts recorded"; "What it does not cover" already lists "A restart while a kickoff turn settles".
- `docs/adr/0004-how-a-worker-program-is-started.md`: detached spawn, 10 s settle, failures returned as 502 with the message exposed.
- e2e: `e2e/rig.mjs` (`rig.record`, `rig.calls`, `processEnded`, `checkTurns` waits up to 30 s for scripted processes to end, `checkCalls` requires scripted runs = turn-started + jarvis-woken), `e2e/daemon.mjs` (2 s settle), `e2e/scripted.mjs` (a worker waits for its assignment until `turnMs`, then fails), `e2e/README.md` scenario table.
- Tests: `adapters/harnesses.test.mjs` (fake `spawnProcess`), `command-center/serve.test.mjs`, `command-center/clear.test.mjs` (fake child pid 4646 in "never reported a session"; must not be tree-killed by raw pid).

### Rules that apply

- AGENTS.md: `node --test` before committing; no package dependencies; no source comments (`comment-ratchet.mjs`); a change to how worker turns start is checked with `verify-decision-delivery` and tried end to end with `node e2e/run.mjs`; a live-story bug gets an e2e scenario that fails without the fix; keep store and Command Center harness-neutral (harness specifics in `adapters/`); ADR only for a reason the code cannot show (next free number at publish time; 0028 is the latest today).
- Profile: required gates `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; pipeline "Tests" (runs `node e2e/run.mjs`); no review bot; spec at `docs/specs/story/launch-1-refused-assignment-worker-keeps-running.md` as the first commit; implementation level full; review round limit 3; cross-model review authorized; team rule: reply to every PR comment before resolving it.
- Parallel: PRURL-1 (#57) edits `mission-console/store.mjs` and `watcher.mjs`; this story stays out of both.

### Commands

- Focused: `node --test command-center/serve.test.mjs adapters/harnesses.test.mjs command-center/approval-model.test.mjs command-center/delivery-model.test.mjs`
- Full: `node --test`; `node e2e/run.mjs` (both harnesses, about 3 minutes); one scenario: `node e2e/run.mjs "Claude Code" <scenario>`.

### Similar earlier changes

- DLV-2/DLV-3 (#83) and the restart-delivery work: added e2e scenarios and model flags with pinning tests.
- `clear.test.mjs` "the turn log of a Jarvis launch that never reported a session is cleared" exercises the Codex no-session throw with a fake child.

### Risks

- Killing by raw pid in tests with fake children could hit a real process; the stop must go through the child object (or an injectable stopper), never a bare pid from a fake.
- Windows tree stop needs `taskkill`; POSIX needs `process.kill(-pid)` on the detached group.
- A retry right after the refusal could start beside a process still exiting unless the start waits for it to end.
- A daemon restart during the settle window still leaves an unrecorded process; this fix does not cover it (it is #40's window).
- The e2e post-checks (`checkCalls`, `checkTurns`) will count a stopped, never-assigned start as a mismatch; the scenario needs an allowance like `expectFailedTurns`.
