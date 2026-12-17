# SLOT-1: The run-slot test passes on macOS, Linux and Windows

Work item: GitHub issue #165. Branch `story/slot-1-run-slot-test-macos-linux`, base `ac07f5d`. Spec: `docs/specs/story/slot-1-run-slot-test-macos-linux.md`.

## Problem

The test "a run waits for a slot before it runs a test, tests it starts take none, and a list waits for nothing" (`affected-tests.test.mjs:141`) fails on the macOS and Ubuntu runners of the Tests workflow and passes on Windows. Every CI run on main is red on two of three runners, so a real regression on those runners is hidden behind a known failure.

## Reproduction

1. WSL Ubuntu, a `git archive` copy of `ac07f5d`: `node --test --test-name-pattern="a run waits for a slot" affected-tests.test.mjs` fails after 120 s, `actual: null, expected: 0`, after printing `Waiting: 1 heavy runs are already going on this machine`.
2. CI run 46809078337 shows the same failure on macOS and Ubuntu. Evidence: `repro-wsl-ubuntu-before.txt`, `ci-run-46809078337-failed.log`, `zombie-probe-output.txt` in the story folder.

## Root cause

- `affected-tests.test.mjs:144` starts `holder` with async `spawn` as a child of the test process; it exits after 4 s. Its pid goes into the only slot file.
- `drive()` (`affected-tests.test.mjs:16-20`) runs the tool with `spawnSync`, which blocks the test process's event loop for the whole run.
- Node reaps an async child only from its event loop. While `spawnSync` blocks, the exited holder stays a zombie on POSIX, and `alive()` in `run-slot.mjs:9-16` (`process.kill(pid, 0)`) still reports it alive. The driven run waits until `spawnSync`'s 120 s timeout kills it, so `status` is `null`.
- Windows has no zombies: an exited process fails `kill(pid, 0)` at once, so the test passes there.

A second, latent flaw: the test relies on the holder exiting on its own after 4 s. Even with the loop free to reap it, a slow runner could spend those 4 s before the driven run checks the slot; the run would then find the slot free, never print `Waiting:`, and the assertion would fail. A fix that only makes the drive async keeps that race.

## Settled decisions

1. Fix in the test, not in `run-slot.mjs` (owner, `fix-scope`: test only). The only caller of `takeSlot` is `affected-tests.mjs:269`, and the pid in a slot file is that `affected-tests` process's own. Its parent is a shell or the CI runner, which reaps it, and nothing in the repository starts `affected-tests.mjs` asynchronously and then blocks in `spawnSync`. A zombie holder exists only in this test. A zombie check in `alive()` would need per-OS code (`/proc/<pid>/stat` on Linux, `ps` on macOS) for a case real runs never reach.
2. The holder no longer times its own exit (planner). It runs until killed; the test kills it once the driven run has printed `Waiting:`. That removes the 4 s race and makes the test faster.
3. Gates for a bug that lives in a test (planner). The red is the existing test failing on WSL Ubuntu at `ac07f5d` (`repro-wsl-ubuntu-before.txt`). The phase 2 subagent writes the test change, because the test is the fix. Phase 3 has no production change. Mutation testing does not apply: no production line changes.
4. No before-and-after (owner, `before-after`): the test output before and after is the evidence.
5. No architecture diagram (owner, `diagram`).

## Fix

### affected-tests.test.mjs

- Add an async way to drive the tool: the same command, environment and `timeout: 120000` as `drive()`, started with `spawn`, so the test process's event loop keeps running and reaps exited children. `drive()` and the new helper share one place that builds the command, environment and options. The helper sets both streams to UTF-8 and checks the output collected so far, not each chunk, so a line split across chunks is still seen.
- In the slot test, the holder runs about 120 s instead of 4 s, so it never frees the slot before the run checks it, yet still ends if the test process dies before cleanup. The driven run starts with the async helper; once its collected output contains `Waiting:`, the test kills the holder. `takeSlot` prints `Waiting:` only after a full pass over the slots failed, so the kill cannot race the first check. The test then awaits the run's exit and asserts status 0 and the `Waiting:` line, as today.
- The list in this test also goes through the async helper, so a list that wrongly waits for the held slot fails at the test timeout instead of blocking the event loop for 120 s.
- The test gets a timeout of about 30 s. `t.after` kills the holder and any driven run still going, so a failed or timed-out test leaves no process working in the fixture folder the file's `after` deletes.

### affected-tests.mjs and run-slot.mjs

Unchanged.

## Acceptance criteria

1. The focused slot test passes on WSL Ubuntu from a `git archive` copy of the branch head, five runs in a row, each in a few seconds rather than 120 s.
2. The same test passes on Windows, and `node --test affected-tests.test.mjs run-slot.test.mjs` passes on Windows and on WSL Ubuntu.
3. The test still proves what its name says: the driven run printed `Waiting: 1 heavy runs are already going on this machine`, then exited 0, and `held.test.mjs` saw `RUN_SLOT_HELD=1`; `--list` returns without waiting while the slot is held.
4. The Tests workflow on the pull request passes this test on macOS, Ubuntu and Windows. WSL Ubuntu proves Linux only: if the billing block refuses Actions, the handoff says so, the pull request links issue #165 without closing it, and the issue stays open until a Tests run shows macOS green.
5. `node affected-tests.mjs --e2e` passes on Windows.
6. No production file changes; the comment ratchet and `private-details.test.mjs` still pass.

## Test level

Unit-level test of the tool, in the existing file. Red: the unchanged test on WSL Ubuntu at `ac07f5d` (already captured). Green: the changed test on WSL Ubuntu and Windows.

- Focused: `node --test --test-name-pattern="a run waits for a slot" affected-tests.test.mjs` (Windows, and WSL Ubuntu on a `git archive` copy under `~/slot1-*` with `git init -q`).
- File: `node --test affected-tests.test.mjs run-slot.test.mjs`.
- Full: `node affected-tests.mjs --e2e` on Windows, run detached and awaited; CI runs `node --test` and `node e2e/run.mjs` on all three OSes.

How the fix is shown on each OS: Linux by WSL Ubuntu locally (red before, green five times after); Windows locally; macOS by the Tests workflow on the pull request, since it shares the POSIX zombie mechanism and cannot run here.

## Run decisions

No before-and-after: no screen changes; the WSL Ubuntu test output (red before, saved as `repro-wsl-ubuntu-before.txt`; green after) is kept in the story folder and quoted in the handoffs. No architecture diagram, so the plan event carries no `diagram`.

## Out of scope

- A zombie check in `run-slot.mjs` (see decision 1).
- Other tests' use of `spawnSync`: none starts an async child before a synchronous drive.
- Files owned by parallel stories: `mission-console/store.mjs`, `roles.mjs`, the ai-sdlc, pull-request and jarvis skills, `mission-console/README.md`, `mission-console/watcher.mjs`, `command-center/serve.mjs`, `console-service.mjs`, `coordinator.mjs`, `supervisor.test.mjs`. This story touches none of them.

## Plan critique

Two Claude seats, each given the requirement, constraints, code and plan separately. Cross-model review is off for this run, so no second provider reviewed the plan. Both confirmed the root cause, the reason `run-slot.mjs` stays unchanged, that no other test in `affected-tests.test.mjs` or `run-slot.test.mjs` has the same zombie exposure, and that killing the holder after `Waiting:` cannot race the first slot check.

1. Both: a failed or timed-out test left the driven run alive, working in the fixture folder the file's `after` deletes (EBUSY on Windows). Changed: `t.after` kills the driven run too, and the async helper keeps `timeout: 120000`.
2. Seat 1: a holder that never exits outlives a killed test process. Changed: the holder runs about 120 s.
3. Seat 1: `spawn` ignores `encoding`, and a per-chunk check can miss a split `Waiting:` line. Changed: the helper sets UTF-8 and checks the collected output.
4. Seat 2: the list stayed on `spawnSync`, which blocks the test timeout, so a regressed list would still take 120 s. Changed: the list in this test goes through the async helper.
5. Both: acceptance criterion 4 let WSL stand in for macOS. Changed: if Actions is blocked, the issue stays open until a Tests run shows macOS green.
6. Seat 1 (low, already true before): the test does not prove the test file ran after the slot freed. Not taken: `held.test.mjs` asserting `RUN_SLOT_HELD=1` and status 0 already prove the run took the slot path; an ordering assertion would test `takeSlot`'s output format rather than the bug.

## Context pack

### Files and entry points

- `affected-tests.test.mjs:141-153`: the failing test. `drive()` at lines 16-20 runs the tool with `spawnSync` (timeout 120000). `holder` is spawned at line 144.
- `run-slot.mjs`: `alive(pid)` uses `process.kill(pid, 0)`; `claim()` takes over a slot only when its holder is not alive; `takeSlot()` polls every 2 s.
- `run-slot.test.mjs`: unit tests of `takeSlot`; its "holder no longer running" test uses a `spawnSync` child, which is reaped, so it is not affected.
- `affected-tests.mjs:269`: takes a slot when it runs test files or `--e2e`.
- `.github/workflows/test.yml`: "Tests" runs `node --test` then `node e2e/run.mjs` on windows-latest, macos-latest and ubuntu-latest.

### Rules that apply

- AGENTS.md: run `node affected-tests.mjs` before committing; the story's test gate is `node affected-tests.mjs --e2e`, foreground. No package dependencies. Source files carry no comments (`comment-ratchet.mjs`); a reason the code cannot show goes in an ADR. No owner names or private words (`private-details.test.mjs`).
- ADR 0041 introduced run slots (commit 575c4a5, "Heavy test runs share two slots on a machine").
- Profile gates: test `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation by Stryker on changed production lines. Lint, typecheck, build, dependencies and static analysis declined.
- Spec location `docs/specs/story/<branch>.md`, first commit after approval. Merge by squash or rebase only. Cross-model review off.

### Commands

- Focused: `node --test --test-name-pattern="a run waits for a slot" affected-tests.test.mjs` (Windows) and the same in WSL Ubuntu on a copy of the branch (`git archive HEAD` extracted under `~/slot1-repro`, then `git init -q`) for Linux.
- File: `node --test affected-tests.test.mjs run-slot.test.mjs`.
- Full: `node affected-tests.mjs --e2e`; CI runs `node --test` and `node e2e/run.mjs` on all three OSes.

### Similar earlier changes

- 575c4a5 added run slots and this test; c653f62 (#148) added `affected-tests.mjs` and its `drive()` helper.

### Risks

- A fix only in `run-slot.mjs` (treat a zombie as gone) needs per-OS code: `/proc/<pid>/stat` on Linux, `ps` on macOS. In real use a slot holder is a separate `affected-tests` process reaped by its shell, so a zombie holder is a test artefact.
- The test has a 120 s cost when it fails; a fix that still blocks on the holder must not depend on timing the holder's exit.
- macOS cannot be run on this machine; it shares the POSIX zombie mechanism with Linux. GitHub Actions on this account may be refused by a billing block.
- File overlap with parallel stories: none. GCON-1, QAPR-1, STLW-1, SUPT-1 and RBMG-1 touch none of `affected-tests.test.mjs`, `affected-tests.mjs` or `run-slot.mjs`.
