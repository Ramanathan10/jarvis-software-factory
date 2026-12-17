# SUPT-1: The daemon test reads the recorded worker turn before letting the child end

Work item: original issue 110. Branch `story/supt-1-supervisor-test-turn-race`, base `ac07f5d`. Spec: `docs/specs/story/supt-1-supervisor-test-turn-race.md`.

## Problem

`command-center/supervisor.test.mjs`, "the daemon starts a story worker, assigns it, and records the turn its program ends" (line 310), fails intermittently on windows-latest with `TypeError: Cannot read properties of undefined (reading 'pid')` (run 46082434014, PR #93). Expected: the test passes however slow the runner is. It affects every PR whose CI lands on a slow Windows runner.

## Reproduction

Scout's scratch copies under `~/.ai-sdlc/stories/SUPT-1/repro/`, run with `node --test --test-name-pattern="records the turn its program ends" <copy>`:

- unchanged: pass 3/3
- child exits at once (no 150 ms timer): pass 3/3, because Node startup on Windows outlasts the HTTP reply
- 500 ms pause before the `worker.turn.pid` read: fail 3/3, `TypeError ... reading 'pid'`
- both: fail 3/3

The pause is what a slow runner does, so it is the red check.

## Root cause

`launchReal` (line 303) starts a child whose script is `setTimeout(() => process.exit(0), 150)`. A timer decides when the turn ends. When the child exits before line 327 reads `story().worker.turn.pid`, the supervisor has already recorded `turn-ended` (`command-center/supervisor.mjs` `follow`), and the store's `turn-ended` case deletes `worker.turn` (`mission-console/store.mjs:343-357`). The read of `undefined.pid` throws.

## Settled decisions

1. The child waits for its stdin to close, not for a release file. Settled by the planner: the issue allows either; stdin close needs no polling timer and no safety cap, and the child also exits if the test process dies, so a crashed run cannot leave a child holding the temp directory on Windows. Checked on this machine: a child with `process.stdin.on('end', () => process.exit(0)).resume()` stayed alive 800 ms and exited code 0 about 10 ms after `stdin.end()`.
2. Test only. `mission-console/store.mjs` and `command-center/supervisor.mjs` stay unchanged (GCON-1 owns store.mjs). Settled by the planner from the issue and Jarvis's scope.
3. No e2e scenario: the flake is in a unit test, not product behaviour. Settled by the planner (AGENTS.md asks for a scenario only for a bug found in a live story).
4. No before-and-after (`run-before-after`, owner: "No before-and-after; the red and green test output in the verification notes is the evidence").
5. No architecture diagram (`run-diagram`, owner: "No diagram").

## Fix

### command-center/supervisor.test.mjs

- `launchReal` becomes a held launch, used only by this test: it spawns `process.execPath -e "process.stdin.on('end', () => process.exit(0)).resume()"` with `cwd: worktree` and `stdio: ['pipe', 'ignore', 'ignore']`, reports `{ session, pid, log, ended }` through `onTurn` as now, and exposes the child (or a `release()` that calls `child.stdin.end()`) and `ended` to the test.
- The test, after the start reply: asserts `worker.session === 'session-9'`, `worker.turn.pid > 0`, and the second start refused with "already has a worker", all while the child is held. Then it releases the child, keeps the existing poll until `worker.turn` is gone, and asserts `worker.lastTurn.code === 0` and a `turn-ended` event.
- `finally` releases the child (a second `stdin.end()` is harmless) and awaits `ended` when a child was started, before `recorder.close()` and `center.close()`, so a failed assertion never leaves a live child locking the directory that `t.after` removes.
- No comments added; no other test changes.

## Acceptance criteria

1. With a 500 ms pause inserted before the `worker.turn.pid` read in a scratch copy of the changed test, `node --test --test-name-pattern="records the turn its program ends" <copy>` passes 50 times in a row. The same pause in the unchanged test fails (reproduction above).
2. No timer keeps the child alive or ends it: the child's script contains no `setTimeout` or `setInterval` and ends only when the test closes its stdin.
3. While the child is held, the test asserts the recorded turn's pid is greater than 0, before releasing it.
4. After release, the test asserts `worker.lastTurn.code === 0` and that a `turn-ended` event exists.
5. A failing assertion before release still ends the child: `finally` releases it and waits for it to exit.
6. `node affected-tests.mjs --e2e` passes locally, and the required Tests workflow, which runs the whole `node --test`, passes on the PR. `comment-ratchet.json` is unchanged and the comment-ratchet test passes.
7. Only `command-center/supervisor.test.mjs` changes (plus the spec under `docs/specs/story/`).

## Test level

Unit, in the test file itself. This story has no production change, so the phases map as follows:

- Red: the scout's `delayed` copy of the current test fails 3/3 with `TypeError ... reading 'pid'`; the test author reruns it once on the base and records the command and output.
- Test-first: a separate test-author subagent rewrites `launchReal` and the test as above. That change is the fix.
- Green: the rewritten test passes in the file run, and a scratch copy of it with the 500 ms pause passes 50/50 (criterion 1). The pause lives only in the scratch copy; no environment hook is added.
- Implement (phase 3): no production code; the implementer checks each criterion and the diff scope.
- Mutation: not applicable; the only changed file is `command-center/supervisor.test.mjs`, a test file.

Focused: `node --test --test-name-pattern="records the turn its program ends" command-center/supervisor.test.mjs`. File: `node --test command-center/supervisor.test.mjs`. Story gate: `node affected-tests.mjs --e2e` (never `node --test` locally, per AGENTS.md); "node --test passes" is met by the required Tests workflow on the PR. Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

## Run decisions

- Before and after: none (decision 4). The red run (unchanged test with the pause) and the green run (changed test with the pause, 50/50) go in the verification notes.
- Architecture diagram: none (decision 5); no `diagram` is sent on the `plan` event.
- Owner checks: none; every criterion is run by an agent.

## Out of scope

- `mission-console/store.mjs` (GCON-1), `command-center/serve.mjs` and `console-service.mjs` (QAPR-1), `command-center/coordinator.mjs` (STLW-1), `affected-tests.mjs` (SLOT-1), `mission-console/watcher.mjs` and the runbook (RBMG-1). This story changes none of them.
- Issue #84, the similar timing window in a coordinator test.
- Other tests that use timed children.

## Plan critique

Two Claude seats, each given the requirements, constraints and this draft separately. Cross-model review is off, so no second provider reviewed the plan.

- Both found no defects. Each built a scratch prototype of the fix: one ran it with the 500 ms pause 50/50 green (about 0.8 s each), and a copy with a failing pid assertion failed cleanly in 0.77 s with no hang and no EBUSY from `rmSync`.
- Both confirmed a second `stdin.end()`, including on an exited child, raises no error.
- Noted, not a defect: the coordinator uses the same `launch` for a Jarvis wake, which would start a child nobody releases and hang `center.close()`. It cannot fire here (10 s quiet window; the test runs under 1 s with the pause). Added to the implementer's notes: keep the test short and add no wait that approaches the quiet window.
- Noted, not a defect: `finally` awaits `ended` with no limit. No realistic case hangs (EOF waits in the pipe until the listener attaches). No timer is added to the child.

No change to the fix.

## Context pack

### Files and entry points

The flaky test is `command-center/supervisor.test.mjs:310`, "the daemon starts a story worker, assigns it, and records the turn its program ends" (the issue's line 242 has moved to 310; the failing read is now line 327). It launches a real child through `launchReal` (line 303) with the script `setTimeout(() => process.exit(0), 150)`. After `requestStart` returns, line 327 reads `story().worker.turn.pid`. When the child has already exited and the supervisor has recorded `turn-ended`, the store has deleted `worker.turn` (`mission-console/store.mjs:343-357`, `turn-ended` case), so the read throws `TypeError: Cannot read properties of undefined (reading 'pid')`.

Scratch copies under `~/.ai-sdlc/stories/SUPT-1/repro/`, each the test file with its relative imports pointed at the worktree, run with `node --test --test-name-pattern="records the turn its program ends" <copy>`, three runs each:

| Copy | Change | Result |
|---|---|---|
| baseline | none | pass 3/3 |
| exit-sooner | child script `process.exit(0)` (no 150 ms timer) | pass 3/3 |
| delayed | 500 ms pause inserted before line 326 | fail 3/3, `TypeError ... reading 'pid'` at line 328 of the copy (327 in the repo) |
| exit-sooner-delayed | both | fail 3/3, same error |

Finding: making the child exit sooner alone does not show the race here, because Node's own startup on Windows (tens of ms) outlasts the HTTP reply. A pause between the start reply and the read shows it every time, which is what a slow CI runner does. The fixed test must pass the `delayed` and `exit-sooner-delayed` variants.

- `command-center/supervisor.test.mjs:303-308` `launchReal(script)`: spawns `process.execPath -e script` with `cwd: worktree`, `stdio: 'ignore'`, and reports `{ pid, ended }` through `onTurn`. Used only by the test at line 310.
- `command-center/supervisor.test.mjs:310-337` the flaky test. Asserts: refusals before start (319-323), the start reply (325), `worker.session` (326), `worker.turn.pid > 0` (327), a second start refused while assigned (328), then polls until `worker.turn` is gone and asserts `lastTurn.code === 0` and a `turn-ended` event (330-332).
- `command-center/supervisor.mjs:159-176` `track()`: records `turn-started` with the pid, then `follow` records `turn-ended` when `ended` resolves (lines 97, 113).
- `mission-console/store.mjs:337-357` `turn-started` sets `worker.turn`; `turn-ended` deletes it and sets `worker.lastTurn`. Not to be changed (GCON-1 owns store.mjs).

The scout suggested a release file; settled decision 1 replaced it with stdin close.

No overlap: only `command-center/supervisor.test.mjs` changes. STLW-1 changes `command-center/coordinator.mjs`, QAPR-1 `serve.mjs` and `console-service.mjs`, which this test imports but does not change.

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing (story `test` gate is `node affected-tests.mjs --e2e`, foreground); no comments in source files (`comment-ratchet.json` count for the file must not rise); keep the app free of package dependencies; harness-neutral store.
- A bug found in a live story gets an e2e scenario; this one is a test-only flake found in CI, not product behaviour, so no scenario is needed. No route, decision-delivery or worker-start code changes, so the delivery and lifecycle models do not apply.
- Profile gates: test, secrets (gitleaks). Mutation: no production file changes, so it will be not applicable (name the changed file).
- Spec at `docs/specs/story/supt-1-supervisor-test-turn-race.md` (existing specs sit there without the `story/` branch prefix) as the first commit after approval. Merge by squash or rebase only.
- Issue acceptance (comment of 2026-11-29): no timer keeps the child alive; assert `turn.pid > 0` before releasing; after release assert `lastTurn.code === 0` and a `turn-ended` event; 50 consecutive runs with a 500 ms pause before the read all pass; `node --test` passes; comment counts unchanged.

### Commands

- Focused: `node --test --test-name-pattern="records the turn its program ends" command-center/supervisor.test.mjs`; file: `node --test command-center/supervisor.test.mjs`.
- Stress (scratch copy with the 500 ms pause): loop the focused command 50 times.
- Full: `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

### Similar earlier changes

- Issue #84 (open): the same kind of timing window in a coordinator test, whose quiet window starts before the daemon opens. Not fixed yet, so no pattern to copy.
- `serve.test.mjs` uses held launches (`releasers`, line 750) to control when a fake turn ends; the same idea of a test-controlled release.

### Risks

- A held child left running keeps the temp directory locked on Windows; close its stdin in `finally` and await its exit.
