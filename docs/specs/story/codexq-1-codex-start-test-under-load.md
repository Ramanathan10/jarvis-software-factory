# CODEXQ-1: The Codex start test passes however long the Command Center takes to open, and a stopped supervisor never leaves a wait running

Work item: GitHub issue #204. Branch `story/codexq-1-codex-start-test-under-load`, base `328ce0e`. Spec: `docs/specs/story/codexq-1-codex-start-test-under-load.md`.

## Problem

The `serve.test.mjs` test "an answer recorded while a Codex start has no session yet waits for the session and is delivered to it, without waking Jarvis" fails with `Jarvis is not woken for a decision the worker is about to take` (1 !== 0), and the failed run never exits: `node --test` waits on it forever. The issue saw it under load; on this machine it fails every time, even alone (3 of 3 alone, 24 of 24 at 24 wide). It blocks the test gate for every story on a slow or busy machine, and a hung test process holds a run slot (ADR 0041) until someone kills it.

Expected: the test passes whatever `start()` costs, and a failing test exits.

The owner later added two demo failures found while this story ran: the cleanup in `demo/run.mjs` (decision 5) and the killed Command Center test in `demo/run.test.mjs` (decision 6).

## Reproduction

On `328ce0e`:

```
node --test --test-name-pattern="an answer recorded while a Codex start has no session yet" command-center/serve.test.mjs
```

It fails the Jarvis assertion and then hangs; the scout killed it at 40 s. The scout's harness (`repro\repro.mjs` in the story folder) ran 24 copies at a time: 24 fail, 24 hang. Instrumented timeline (ms from test start): question recorded 26; Jarvis woken 96 for event 2 `question`; `rig.open` returns 117; supervisor stopped 313 with no waits; `idle` called 319, after the stop; `idle` checks at 1327, 2333, 3342 and on until killed.

## Root cause

1. **The test wakes Jarvis itself.** It records the `question` before it opens the Command Center, with no worker and `quietMs: 60` (`command-center/serve.test.mjs:948-949`). `start()` takes about 90 ms here (git checks in `watchCode`), and the coordinator's first `check()` runs inside it (`command-center/coordinator.mjs:279-291`, `317-326`). By then the story has been quiet for over 60 ms, and a pending question on a story with no worker is news (`needs()`, `coordinator.mjs:68-79`), so Jarvis is woken before the start or the answer happen. When `start()` finishes inside 60 ms, as on CI, the test passes.
2. **A stopped supervisor still starts waits.** `close()` stops the supervisor first (`command-center/serve.mjs:418-427`). The stop function returned by `start()` (`command-center/supervisor.mjs:219-226`) rejects only the waits that exist when it runs and leaves no mark. The test's `t.after` opens the start gate and then calls `close()`; the held launch resumes only on a later microtask, so the supervisor is already stopped when the start finishes, the queued delivery runs `onDecision`, and it calls `supervisor.idle('tl-1')` (`serve.mjs:370`). The fake turn's pid is the test process, which stays alive, so `idle()` (`supervisor.mjs:187-196`) re-arms a ref'd 1 s timer forever. `session()` (`supervisor.mjs:197-207`) has the same gap.

## Settled decisions

1. Fix the test by acknowledging the setup `question` right after recording it (`rig.recorder.ack(question.seq)`), not by raising `quietMs` or moving the record after `open`. The test is about the answer recorded during a start; the setup question is not what it checks, and acking it leaves the 150 ms window able to catch any wake the answer causes. Settled by the planner.
2. After stop, `idle()` and `session()` keep settling at once when nothing needs waiting for, and reject with the existing message "The Command Center stopped before the earlier turn ended." only where they would otherwise start a wait. Rejecting, not resolving, matches what a stop already does to a running wait and keeps a closed daemon from resuming a worker. After a stop only `onDecision` can still call them (`serve.mjs:87` is unreachable: `beginWorker` refuses while `stopping`). Its `idle` at `serve.mjs:370-371` rejects into `deliver`, which records the existing "not delivered" `activity` and returns `told: 'nobody'`, as a wait running at stop does today; its `session` at `serve.mjs:339` rejects into `hand`, which releases `sent`, and on to `notify`'s catch or `deliverPending`'s error. The decision stays pending and the next daemon's startup delivery hands it again. Settled by the planner.
3. No change to `serve.mjs`, `coordinator.mjs` or the store. Whether an unanswered question on an unstaffed story should wake Jarvis is production behaviour in CLOSEDQ-1's area. Settled by the planner.
4. No before-and-after and no architecture diagram. The PR description shows the test output on base (fails and hangs) and on the branch (passes and exits). Owner's answer to `run-decisions`.
5. The demo cleanup in `demo/run.mjs` is fixed in this story. Owner's answer to `demo-cleanup-eperm` (event 15278), verbatim: "Fix it here: make the demo cleanup in demo/run.mjs wait and retry, with a test (recommended)".
6. The failing killed Command Center test in `demo/run.test.mjs` is fixed in this story. Owner's answer to `gates-demo-red` (event 15071), verbatim: "Return to build so this story also fixes demo/run.test.mjs".

## Fix

### command-center/supervisor.mjs

`createSupervisor` keeps a `stopped` flag, false until the stop function that `start()` returns runs, which sets it before rejecting the current waits. In `idle()` and `session()`, the `check` function, after its existing "resolve now" test and before arming a timer, rejects with the existing stop message when `stopped` is set. `sweep()` and the stop function are otherwise unchanged. No new comments (comment ratchet).

### command-center/serve.test.mjs

In the test at 946-962, keep the `question` event `recordEvent` returns and ack it on the next line. Nothing else in the test or its fixtures changes.

### command-center/supervisor.test.mjs

Two new tests beside "stopping the daemon ends a wait for an earlier daemon's turn" and the `session()` tests (see Test level).

### .agents/skills/verify-decision-delivery/SKILL.md

The `waitsForAdoptedTurns` row restates what a stop does to `idle`. Its "and stopping the daemon rejects those waits" becomes "and stopping the daemon rejects those waits, and any `idle` that would wait after the stop", and its tests column adds the new `idle` test's name.

### docs/adr/0003-the-daemon-watches-every-worker-turn.md

Line 22 restates it too. "A daemon that stops while waits in `idle` are pending rejects those waits, so a message never waits forever on a daemon that is gone." becomes "A daemon that stops rejects the waits in `idle` and `session` that are pending, and any it is asked for afterwards that would wait, so a message never waits forever on a daemon that is gone."

### demo/run.mjs

`remove()` relies on `rmSync`'s `maxRetries` and `retryDelay`, which on Windows with Node 24.18 do not wait: it throws `EPERM` after about 1 ms. Under load the demo then fails to delete its home (13 of 68 runs of the killed Command Center test; the holder of the lock is not identified). `remove()` waits between attempts itself and retries, so the stop path (`removeHome`) and the startup sweep both ride out a short lock. The wait is bounded: at least the 5 s the current options intend, and short enough that a lock that stays still ends in the existing "could not stop cleanly and delete" message and exit 1 well inside the tests' 60 s limit. A delete that fails still leaves `.demo-home` (ADR 0047). ADR 0047 gains a line saying why the demo waits itself instead of using `rmSync`'s options (no source comments). `demo/README.md` needs no change.

### demo/run.test.mjs

"when the Command Center is killed, proven worker, released and Jarvis turns are stopped and an unproven pid is left alone" failed with one stopped pid more than it expected, on base `328ce0e` too. Root cause: it killed the Command Center once `LUMEN-12`, `PARK-1` and `PARK-2` had no Jarvis turn and both parked stories had a worker turn, without waiting for `LUMEN-12`'s own scout turn to end. The demo proved that live turn and stopped it, correctly. Only the Windows assertion on the demo's kills saw the extra pid.

The test now also waits until `LUMEN-12` holds its two questions and has no worker turn, released-worker turn, Jarvis turn or Jarvis wake. That wait's limit goes from 60 s to 120 s and the test's timeout from 180 s to 360 s. Its assertions on proven and unproven turns are unchanged, and `demo/run.mjs` does not change for it.

## Acceptance criteria

1. The reproduction command passes on the story branch, alone and with 24 copies at once on a scratch copy (scout's `repro.mjs`, one run slot), and every copy exits.
2. After a supervisor's stop function runs, `idle(id)` for a story whose turn is still alive rejects with "The Command Center stopped before the earlier turn ended." instead of polling; on base it never settles.
3. After stop, `session(id)` for a provisional worker with no session rejects with the same message; on base it never settles.
4. After stop, `idle(id)` for a story with no live turn, and `session(id)` for a story with no worker, still resolve at once.
5. A wait already running when stop runs still rejects as today ("stopping the daemon ends a wait for an earlier daemon's turn" passes unchanged).
6. The `waitsForAdoptedTurns` row of `.agents/skills/verify-decision-delivery/SKILL.md` reads "and stopping the daemon rejects those waits, and any `idle` that would wait after the stop" and names the new `idle` test, and line 22 of `docs/adr/0003-the-daemon-watches-every-worker-turn.md` reads "A daemon that stops rejects the waits in `idle` and `session` that are pending, and any it is asked for afterwards that would wait, so a message never waits forever on a daemon that is gone." No other current doc restates what a stop does to `idle` or `session`; the DLV-3, LAUNCH-1 and SRVT-1 specs stay as history.
7. `node --test command-center/delivery-model.test.mjs` and `node --test command-center/approval-model.test.mjs` pass, as `verify-decision-delivery` requires for a change to `idle` in `supervisor.mjs`.
8. `node affected-tests.mjs --e2e` passes.
9. The PR description says the issue saw the failure under load, and that it fails on every run wherever `start()` takes longer than the test's 60 ms `quietMs`.
10. A folder in the demo's home that is locked for 1.5 s after its delete starts no longer fails the demo: a stop exits 0 and deletes the home, and a start over a leftover home goes on to serve. A lock that outlasts the wait still ends as today ("a home that cannot be deleted is named and the demo exits non-zero" and "a delete that fails leaves the marker file, so the next start still wipes the home" pass unchanged).
11. "when the Command Center is killed, proven worker, released and Jarvis turns are stopped and an unproven pid is left alone" kills the Command Center only after `LUMEN-12` holds its two questions with no worker turn, released-worker turn, Jarvis turn or Jarvis wake, and passes with its assertions on proven and unproven turns unchanged.

## Test level

Unit, in `command-center/supervisor.test.mjs`, written first, plus the one-line fix to the serve test:

- "a wait asked for after the daemon stopped is refused, not left polling": `fixture` with a `living` set holding a pid, a `turn-started` for it, `stop = supervisor.start(60000)`, `stop()`, then `idle('tl-1', 5)` raced against a 300 ms deadline. The same test checks that `idle` on `no-such-story` still resolves after stop (criterion 4).
- "a session wait asked for after the daemon stopped is refused": `provisional(t)`, `start`, `stop`, then `session('tl-1', 5)` raced against a 300 ms deadline. It also checks `session('no-such-story')` resolves after stop.

Each test runs in this order, so base fails and exits instead of hanging: (1) capture the race's outcome without asserting; (2) end the wait's cause: clear `living`, and for `session` also call `supervisor.sweep()` so the worker is released; (3) await the original `idle`/`session` promise with a `.catch`, so it resolves on base, rejects on the fix, and leaves no timer running when `t.after` closes the service; (4) only then assert the captured outcome is a rejection matching `/stopped before the earlier turn ended/`. An assertion before step 3 would leave base's 5 ms poll calling a closed service.

Red on base: both new tests fail on the assertion and the file exits. The serve test fails on base whatever the supervisor does, so it shows criterion 1 only; its hang on base is shown by the two supervisor tests.

Commands:

- Focused: `node --test command-center/supervisor.test.mjs` and `node --test --test-name-pattern="an answer recorded while a Codex start has no session yet" command-center/serve.test.mjs`
- Under load: the scout's `repro.mjs` on a scratch copy, 24 at a time, one run slot.
- Models: `node --test command-center/delivery-model.test.mjs command-center/approval-model.test.mjs`
- Gate: `node affected-tests.mjs --e2e`

Demo cleanup (decision 5), end to end in `demo/run.test.mjs`, written first:

- "a stop waits out a short lock on a folder in the home and deletes the home"
- "a start waits out a short lock on a folder in a leftover home"

Each test spawns and holds a child whose working directory is `home/console`, waits until the delete has started (the entry before `console` is gone), holds 1.5 s more, then stops that child. Both are Windows only, because only Windows keeps a working directory from being deleted. They are skipped elsewhere, so the Linux and macOS CI legs do not see them; the Windows leg runs them. Red on `b950afc`: both fail with `EPERM` on `demo-home/console`, and the file exits.

Focused: `node --test --test-name-pattern="waits out a short lock" demo/run.test.mjs`

"a stop deletes the home when its marker file is already gone" holds `remove()` to ignoring a path that does not exist: it deletes `.demo-home` from a running demo and expects the stop to exit 0 and delete the home. It passes on `3bef691` and fails with `force: false` in `remove()`.

Killed Command Center test (decision 6): the test itself is the end-to-end check, so no test is added. Red on base `328ce0e`: the old test failed 3 of 3 with one extra pid, and the corrected test passed 3 of 3. With `stopRecordedTurns` made to skip released workers in a scratch copy, the corrected test fails with "Timed out waiting for the proven turns to stop".

Focused: `node --test --test-name-pattern="when the Command Center is killed" demo/run.test.mjs`

## Run decisions

Before and after: none (decision 4). Architecture diagram: none, so the `plan` event sends no `diagram`. The PR description carries the base and branch test output instead.

## Out of scope

- `command-center/serve.mjs` (NULLSPEC-1, WRAN-1) and `command-center/coordinator.mjs` (CLOSEDQ-1): unchanged. `serve.test.mjs` may also be touched by the serve-lane stories; whoever publishes second rebases.
- Whether a pending question on an unstaffed story should wake Jarvis.
- How long `start()` takes, and any other `quietMs` test.
- The delivery and approval models: their `Restart` step drops the stopping daemon's in-memory waits and hands, and the new daemon adopts the turns. A post-stop `idle` belongs to the stopping daemon, so it is already inside `Restart`, and `startupDelivers` hands the decision again. No new step or flag; both model tests run as a gate.
- The stopped daemon's "not delivered" `activity` says "Jarvis is being woken", though its coordinator has stopped. A wait running at stop records the same note today; quieting `undelivered` during shutdown is a `serve.mjs`/`coordinator.mjs` change for another story.

## Plan critique

Two Claude seats, each given the requirements, constraints and this draft separately; cross-model sharing is not authorized, so no second provider reviewed the plan. Both found the root cause right and both red tests failing and exiting on base. Findings, each checked against the code and taken:

1. ADR 0003 line 22 also restates what a stop does to `idle` (seat B). Added to Fix and criterion 6.
2. A rejected post-stop `idle` records `deliver`'s "not delivered" `activity`, not only a "nobody" log (seat B). Settled decision 2 and Out of scope now say so.
3. `serve.mjs:87` is unreachable after stop and the `session` rejection goes through `serve.mjs:339` into `hand` (seat B). Settled decision 2 cites the real paths.
4. Line numbers for `idle`, `session` and the stop function were off, and `t.after` releases the gate before `close()` (both seats). Corrected.
5. The PR description should say both the issue's "under load" and the failure on every run here (seat A). Added criterion 9.

## Context pack

### Files and entry points

- `command-center/serve.test.mjs`: the failing test at 946-962; its fixture `decisionDuringStart` at 925-944 and `startFixture` at 746-778 (`t.after` opens the gate, then closes each center). Sibling test 964-981 (fails: true) uses `quietMs: 60000` and is not affected.
- `command-center/supervisor.mjs`: `idle()` 191-201, `session()` 202-213, `start()` returning the stop function 214-228. Only `serve.mjs` calls `idle`/`session` (`serve.mjs:87` in `startStoryWorker`, `339` and `370` in `onDecision`).
- `command-center/serve.mjs`: `start()` 247-433; `close()` stops the supervisor first, then the coordinator, server, code watcher, then awaits `starts` (418-427).
- `command-center/coordinator.mjs`: `needs()` 68-79, `check()` 270-293, `start()` 317-326. Not changed by this story.
- `command-center/supervisor.test.mjs`: existing waits and stop tests at 188-214 ("stopping the daemon ends a wait for an earlier daemon's turn"), `session()` tests at 516-540.

### Rules that apply

- `AGENTS.md`: a test signals only a process it spawned and still holds. The fixture's fake turn uses `process.pid` but never signals it; keep it that way.
- `AGENTS.md`: a change to `idle` in `supervisor.mjs` is listed in `.agents/skills/verify-decision-delivery/SKILL.md`; run `node --test command-center/delivery-model.test.mjs` and `node --test command-center/approval-model.test.mjs` and say so in the gates handoff.
- `AGENTS.md`: no source comments (comment ratchet); no package dependencies; no names of people or repositories in tracked files.
- `AGENTS.md`: this story changes no event text, no HTTP route, no phase and no lifecycle, so the event-detail, e2e-scenario and lifecycle-model rules do not apply. The e2e run is still part of the test gate.
- Issue #204 itself says "Under load"; this scout found the failure deterministic here. The PR description should say both.
- Profile: test gate `node affected-tests.mjs --e2e` (foreground, waits for a run slot); secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with Stryker on changed ranges (the serve.test change is test-only; `supervisor.mjs` lines get mutated). Spec at `docs/specs/story/codexq-1-codex-start-test-under-load.md`, as earlier specs in that folder are named. Before-and-after: recommend none (not visible in the Command Center). Architecture diagram: recommend none.

### Commands

- Focused: `node --test --test-name-pattern="an answer recorded while a Codex start has no session yet" command-center/serve.test.mjs`
- Supervisor: `node --test command-center/supervisor.test.mjs`
- Under load: `node <story folder>/repro/repro.mjs <copy> 96 24 30000 "an answer recorded while a Codex start has no session yet"` on a scratch copy (takes one run slot).
- Delivery models: `node --test command-center/delivery-model.test.mjs command-center/approval-model.test.mjs`
- Full gate: `node affected-tests.mjs --e2e`

### Similar earlier changes

- `1b18fb6` SRVT-1: start and deliver reply queued behind a running turn (added `idle`'s use on the delivery path).
- `073e06e` LAUNCH-1: assign a worker before its program starts (provisional Codex worker, `session()` wait).
- `c5df295` MRGQ-1 and `597ed1a` TVRD-1 also touched `supervisor.mjs`.

### Risks

- Parallel stories: NULLSPEC-1 and WRAN-1 change `serve.mjs`; CLOSEDQ-1 changes `coordinator.mjs`. This fix changes neither file. The test fix is in `serve.test.mjs`, which the serve-lane stories may also touch; whoever publishes second rebases.
- A new `await` in `serve.mjs start()` (from a parallel story) makes `quietMs` tests flakier. Acking the question removes this test's dependence on `start()`'s duration.
- Whether an unanswered question on an unstaffed story should wake Jarvis is production behaviour in `coordinator.mjs` (CLOSEDQ-1's area). Out of scope here; the test should not depend on it.
- Rejecting `idle()` after stop surfaces as a refused start or delivery during shutdown, the same path the existing stop rejection already takes (`serve.mjs:86-90`, `370-371` with `idle.catch`). The 252-test regression run passed with it.
