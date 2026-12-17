# BLAUNCH-1: close() returns only once no browser process holds the profile, so the real-browser test deletes its folder under load

Work item: GitHub issue 244. Branch `story/blaunch-1-browser-launch-profile-folder-cleanup`, base `4fc294e`. Spec: `docs/specs/story/blaunch-1-browser-launch-profile-folder-cleanup.md`.

## Problem

In a full `node --test` run on Windows, "a real browser reports its port, and close leaves nothing listening on it" (`command-center/browser-launch.test.mjs`) fails in its cleanup hook with EPERM on its `browser-launch-*` folder. Expected: the test passes in 10 full `node --test` runs in a row on Windows.

## Reproduction

Reproduced on this machine (16 cores, Node 24.18, Chrome), with 32 busy-loop `node` processes as CPU load (scripts in the planner's scratchpad):

1. `node --test command-center/browser-launch.test.mjs` run 20 times under load: 2 of 20 failed with the issue's exact error, `EPERM, Permission denied: ...\browser-launch-XXXXXX`, after the hook's 50 x 200 ms retries.
2. A probe that calls `launchBrowser` then `close()` and lists every process whose command line names the profile: after `close()` returned, 12 of 15 runs still had the main browser process, its children, or both (utility, renderer, gpu-process). Deleting the folder then failed with EPERM for up to 16.4 s, longer than the hook's 10 s.
3. Idle, the same probe left nothing behind and deleted at once, which is why the file passes alone.

## Root cause

`command-center/browser-launch.mjs:56-61`, `close()`:

- After `askToClose`, if the main process is still running, it runs `taskkill /pid <pid> /T /F` and returns as soon as taskkill returns. It never waits for the main process's `exit`. Under load the main process never exited on its own within `closeMs` after `Browser.close` (10 of 10 probe runs reached taskkill), and it was still listed seconds after `close()` returned.
- If the main process has already exited, it returns at once. Chrome's children (renderer, utility, gpu-process) outlive the main process and keep files in the profile open.
- Tree-killing first does not fix it: a probe that skipped `Browser.close` and ran `taskkill /T /F` at once, then waited 5 s for `exit`, still left the main process or orphaned children in 14 of 20 runs, and deletes took up to 23.6 s.

## Settled decisions

1. Each wait has a 30 s deadline, and there is no kill code for leftovers. (blaunch-q1-deadline; its throw was replaced by decision 6)
2. The six `*.browser.test.mjs` cleanup hooks stay as they are; a follow-up GitHub issue asks for their cleanup to wait and report. (blaunch-q2-browser-tests)
3. No before and after: `comparison: false`. (blaunch-q4-before-after)
4. No architecture diagram. (blaunch-q5-diagram)
5. Acceptance proof: on the branch, 20 of 20 passes of the load repro, then 10 full `node --test` runs in a row on Windows. (blaunch-q3-acceptance)
6. `close()` never throws. It resolves to a list of strings: one per leftover process (`<pid> <type>`), or one naming the query failure; empty when clean or when no query runs. `browser-launch.test.mjs` asserts the list is empty. The six other browser test files ignore the result and cannot hang on it. (blaunch-q6-close-report)

## Fix

### command-center/browser-launch.mjs

- One `exited` promise, created at spawn, settles on the child's `exit` or `error`.
- `launchBrowser` takes an injectable `run` (default `execFile`) beside `start`, used for `taskkill` and the process query.
- `close()`: ask the browser to close as today; wait up to `closeMs` for `exited`; if the main process still runs, `taskkill /pid <pid> /T /F` (ours, not yet exited) or `SIGKILL`, then wait up to 30 s for `exited`. If it still has not exited, fall through: the query below lists it, because its command line names the profile.
- On Windows, when the browser was spawned with a PID (`child.pid` set), then run one PowerShell call through `run`, with an `execFile` `timeout` of 60 s (ending that PowerShell is allowed: we spawned it and hold it). It polls `Get-CimInstance Win32_Process` every 200 ms for up to 30 s for processes, other than itself, whose command line contains the profile path, compared ordinal and case-insensitive (`IndexOf(..., OrdinalIgnoreCase)`; no `-like` or `-match`). No image-name filter: `CHROME_PATH` can name a launcher. The profile path reaches PowerShell through an environment variable, so the query never matches its own command line. Children quote the switch as `--user-data-dir="<path>"`, so the match is on the path alone.
- Output contract: the script always exits 0 once it finishes polling. It prints nothing when clean, or one line per leftover process: `<pid> <type>`, where type is the `--type=` value from the command line or `browser` when there is none. A spawn error, a non-zero exit or the 60 s timeout is a query failure.
- The wait runs when the main process exited before `close()` was called, because that is when orphaned children are left. It does not run when the browser never got a PID, so the launch-failure tests and errors stay as today.
- `close()` resolves to the list in decision 6 and never rejects: a query failure becomes one entry, `process query failed: <message>`.
- On the launch-failure path (no DevTools port), the thrown error stays "the browser never reported a DevTools port ..." with its exit and stderr; a non-empty list from `close()` is appended to it, never in its place.
- POSIX skips the process wait: deleting a folder with open files succeeds there.
- Worst case for one `close()`: about 10 s in `askToClose`, `closeMs` (5 s), taskkill, 30 s exit wait, then the query (6-9 s PowerShell startup under load plus 30 s), about 85 s; under the measured load it was 12-32 s, and idle about 1 s more than today.

Prototype evidence (scratchpad copy of the module, not committed): with these waits, 25 of 25 probe runs under the same load left nothing on the profile and deleted the folder first try (57-716 ms). The wait loop was proven against a dummy process holding the path: it returned about 0.2 s after the holder exited, stopped at its deadline while the holder ran, and returned in 0.7 s when nothing held the path.

### command-center/browser-launch.test.mjs

The cleanup hook stays as it is (50 x 200 ms, then throws). Unit tests on `platform: 'win32'` inject a fake `run`. Every fake child given a PID uses the PID of a sleeper process the test spawned and holds (killed in its `t.after`), never a made-up number: on base the injected `run` is ignored and the real `taskkill /T /F` would hit whatever owns that PID.

## Acceptance criteria

1. In the real-browser test, `close()` resolves to an empty list, and right after it the test deletes its profile folder with one `rmSync` and no retry, which succeeds.
2. On `win32`, `close()` waits for the main process's `exit` after `taskkill`: with a fake `run` whose `taskkill` returns at once and a child that emits `exit` later, `close()` does not settle before the `exit`.
3. On `win32`, `close()` does not settle before the process query returns, and calls `run` with `powershell`, the exact script, and the profile path in the environment variable (asserted exactly, so mutants in the script are killed).
4. When the query prints leftover lines, `close()` resolves (does not reject) to one `<pid> <type>` entry per process.
5. When the query fails (spawn error, non-zero exit, timeout), `close()` resolves to one entry, `process query failed: <message>`; it does not reject.
6. The query runs when the main process exited before `close()` was called.
7. A browser that never got a PID runs no query, and the two launch-failure tests keep their messages and their under-5 s check.
8. On Linux and macOS no query runs (a guard, not red on base: base never queries).
9. The load repro passes 20 of 20 on the branch: `node --test command-center/browser-launch.test.mjs` 20 times in a row while 32 busy-loop `node` children, held and killed by the runner, load the CPU. On base it failed 2 of 20.
10. 10 full `node --test` runs in a row on Windows pass on the branch with no failure in `command-center/browser-launch.test.mjs`. A failure elsewhere is recorded with its test name and does not count as a passing run.
11. The follow-up GitHub issue for the six `*.browser.test.mjs` cleanup hooks is filed and linked in the PR description.

## Test level

Unit tests with fake `start` and `run` in `command-center/browser-launch.test.mjs` for criteria 2-8; criteria 2-6 are red on base (today's `close()` never calls the query and never waits for `exit`). The test "a browser that hands over to another process and exits with 0 is still waited for" stays as it is: its child has no PID, so no query runs. Criterion 1 extends the real-browser test. Criteria 9 and 10 are run by the gates worker and recorded as `activity`; the load-repro runner lives in the worker's scratchpad. Focused: `node --test command-center/browser-launch.test.mjs`. Gate: `node affected-tests.mjs --e2e`.

## Run decisions

No before and after (`comparison: false`, decision 3). No architecture diagram (decision 4).

## Out of scope

- EPERM-1 (installer EPERM while the extension runs) touches `install.mjs`, not these files: no overlap.
- The six `*.browser.test.mjs` cleanup hooks (decision 2); the publisher files the follow-up issue.

## Plan critique

Two Claude seats reviewed the plan separately; cross-model sharing is not authorized, so no second provider reviewed it. Both found: the two launch-failure tests run as `win32` on Windows and would start a real PowerShell (fixed: no query without a PID); a failed query could hide the launch error (fixed: appended); a throwing `close()` skips the Command Center shutdown in the six browser files' after-hooks (the owner chose a reporting `close()`, decision 6); checking leftovers "with the same query" cannot catch a wrong query (fixed: criterion 1 deletes once with no retry). One seat each: a red run on base with a made-up PID would run a real `taskkill /T` on it (fixed: held sleeper PIDs); the Linux-only criterion cannot be red on base (marked a guard); no outer timeout on PowerShell (fixed: 60 s); script mutants survive unless the call is asserted exactly (criterion 3); children quote `--user-data-dir="..."` and a launcher's name defeats an image filter (fixed: match the path alone, no image filter); the output contract and the post-taskkill deadline were undefined (fixed); `exited` must settle on `error` (fixed).

## Context pack

### Files and entry points

`command-center/browser-launch.mjs` (`launchBrowser`, its `close()`), `command-center/browser-launch.test.mjs`. Six `*.browser.test.mjs` files also call `launchBrowser` and `close()`: `closed-notice`, `evidence`, `inbox-focus`, `notice-layout`, `question-card`, `timeline`.

### Rules that apply

`AGENTS.md`: no comments in source files (`comment-ratchet.mjs`); a test that opens a folder closes what is open in it before removing it; on Windows Node 24.18 `rmSync` retries do not wait; never signal a process ID read from a store or file, only one the test spawned and still holds (ADR 0047).

### Commands

Focused: `node --test command-center/browser-launch.test.mjs`. Gate: `node affected-tests.mjs --e2e`.

### Similar earlier changes

STAGE-1 (demo tests killed another story's Chrome through a recorded process ID), CODEXQ-1 (demo home left behind under load), STALE-1 and WRAN-1 (temporary-folder tests that hung on Windows).

### Risks

A real PowerShell query adds seconds to every `close()` on Windows under load. A made-up PID in a test would run a real `taskkill /T` on whatever owns it: tests use the PID of a sleeper they spawned and hold.
