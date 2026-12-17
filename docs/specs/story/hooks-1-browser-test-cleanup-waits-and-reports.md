# HOOKS-1: Browser test cleanup waits for a held folder and fails the file naming any folder or browser process it leaves behind

Work item: #296. Branch `story/hooks-1-browser-test-cleanup-waits-and-reports`, base `9d1171b`. Spec: `docs/specs/story/hooks-1-browser-test-cleanup-waits-and-reports.md`.

## Problem

The six `command-center/*.browser.test.mjs` files leave their temporary folder (browser profile, story database) on disk whenever anything holds it during the `after` hook, and say nothing: the run passes. The system temp folder on this machine holds about 6000 such folders. The hooks also ignore the list of browser processes `close()` reports still running on the profile. Anyone running the suite on Windows is affected: disk fills silently and a leaked browser goes unreported.

Expected: the hook waits out a short hold, removes the folder, and fails the file naming any folder or browser process it could not get rid of.

## Reproduction

On unchanged `9d1171b`, Windows 11, Node 24.18.0: a watcher took the new `closed-notice-browser-*` folder as its cwd while `node --test command-center/closed-notice.browser.test.mjs` ran. Result: `pass 5, fail 0`, exit 0, folder still on disk, nothing printed. A probe shows `rmSync(dir, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 })` throws `EPERM` after 0 ms on a held folder (ADR 0047).

## Root cause

Each hook ends with `try { if (root) rmSync(root, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 }); } catch {}`: `closed-notice.browser.test.mjs:141`, `evidence.browser.test.mjs:257`, `inbox-focus.browser.test.mjs:178`, `notice-layout.browser.test.mjs:229`, `question-card.browser.test.mjs:149`, `timeline.browser.test.mjs:168`. On Windows with Node 24.18 those retry options do not wait, and the empty `catch` hides the failure. Each hook also runs `await browser?.close()` and drops the list it resolves to.

## Settled decisions

1. q-report (owner): "Fail the file when the folder is still there after the wait or close() lists a leftover browser process; one message names the full folder path and each leftover."
2. q-placement (owner): "New command-center/browser-cleanup.mjs with one exported function, used by all six hooks. Red test: fast unit tests with an injected delete, plus a Windows test with a held folder; Stryker mutates it." `browser-launch.mjs` stays unchanged.
3. q-comparison (owner): "No. The failing-then-passing tests and the reproduction run in the gates are the evidence (comparison: false)."
4. q-diagram (owner): "No diagram."
5. Wait length: the first delete plus up to 10 retries 500 ms apart (about 5 s), the numbers ADR 0047 gives `demo/run.mjs remove()`. The wait awaits a timer promise, not `Atomics.wait`: the hooks are async and have no signal re-entry to block. Settled by the planner.
6. The delete runs after every close the hook already does, in today's order, and `removeRoot`'s own report comes after its delete, so reporting a leftover never skips the delete. If an earlier close rejects, the hook stops there and the file fails on that error, as today; wrapping the closes is out of scope. Settled by the planner (AGENTS.md: close before remove, in one hook).
7. The message names the full folder path, since question-card and timeline share the `qfmt-browser-` prefix. Settled by the planner.
8. When no Chrome or Edge is found, `before` returns before `mkdtempSync`, so `root` and `browser` stay unset; the hook does nothing and passes, as today. Settled by the planner.
9. A `close()` entry that is not a process, `process query failed: ...` or `close failed: ...`, fails the file like a leftover process and is quoted in the message: cleanup could not show the profile is free, and hiding it would bring back the silent leak this story removes. Settled by the planner from q-report; the owner can change it at approval.
10. Folders from runs killed mid-file (no hook runs) stay out of scope, and nobody deletes existing temp folders: other sessions may own them. Settled by the planner.

## Fix

### `command-center/browser-cleanup.mjs` (new)

Exports `async function removeRoot(root, leftovers = [], { remove = rmSync, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), retries = 10, delayMs = 500 } = {})`.

- `root` unset (undefined, null or empty string) and `leftovers` empty: no delete, no wait, resolves.
- Otherwise calls `remove(root, { recursive: true, force: true })`; on a throw, awaits `wait(delayMs)` and tries again, at most `retries` more times. It never passes `maxRetries` or `retryDelay`.
- After a success it does not wait or call `remove` again.
- Then, if the last attempt threw or `leftovers` is non-empty, it throws one `Error` whose message contains the full `root` path with the last error's `code` (or its message when there is no code) when the folder was left, and each `leftovers` entry verbatim when any. A `leftovers` value that is not an array (for example `undefined` from `browser?.close()` when `browser` is unset) counts as empty.

No comments, no package dependency. Staged with `git add` before tests run.

### The six `command-center/*.browser.test.mjs` hooks

Replace `await browser?.close();` with `const leftovers = await browser?.close();`, keep every other close and its order as today, and replace the `try { if (root) rmSync(...) } catch {}` line with `await removeRoot(root, leftovers);` as the hook's last statement. Drop the `await sleep(500);` just before the delete in all six hooks (closed-notice:140, evidence:256, inbox-focus:177, notice-layout:228, question-card:148, timeline:167): the retry wait covers it. Other `sleep` calls in those files stay. Remove the `rmSync` import from a file where nothing else uses it. The `evidence.browser.test.mjs` hook also closes its raw `DatabaseSync` handle (`raw`, moved to module scope) with `raw?.close()` before `removeRoot`, because an open handle on the story database would fail the file on Windows (commit 2f43ddd).

## Acceptance criteria

1. The reproduction no longer passes silently: with a process the test started holding a folder as its cwd past the wait, `removeRoot` rejects with a message containing that folder's full path, and with the hold released inside the wait it removes the folder and resolves (Windows test in `browser-cleanup.test.mjs`).
2. With an injected `remove` that throws twice then succeeds, `removeRoot` resolves after exactly 3 calls and 2 waits of 500 ms.
3. With an injected `remove` that always throws an error with `code: 'EPERM'`, `removeRoot` calls it 11 times, waits 10 times, and rejects with a message containing the path and `EPERM`.
4. With `leftovers` `['1234 chrome']` and a `remove` that succeeds, `remove` is called once, then `removeRoot` rejects with a message containing `1234 chrome`. With the folder also left, one message contains both the path and the entry. With `leftovers` `['process query failed: timed out after 60 s']` it rejects and the message contains that text.
5. With `remove` succeeding first time and `leftovers` `[]`, `undefined` or `null`, it resolves after one call and no wait.
6. With `root` `undefined`, `null` or `''` and `leftovers` `[]` or `undefined` (the no-browser path: `removeRoot(undefined, undefined)`), `remove` and `wait` are never called and it resolves.
7. A test in `browser-cleanup.test.mjs` reads each of the six files and checks its top-level `after` hook contains `const leftovers = await browser?.close();` and ends with `await removeRoot(root, leftovers);` as its last statement, and that none of the six contains `retryDelay: 200`.
8. With no browser found, `before` returns before `mkdtempSync` (unchanged), so the hook reaches `removeRoot(undefined, undefined)`, covered by AC6. `findBrowser` falls back to installed Chrome and Edge, so a skip run is checked only on a machine without them; on this one it is a code-reading check.
9. With Chrome present and nothing holding the folder, each of the six files passes under `node --test`.
10. Tests stop only processes they started and held; no PID is read from a file or the store.
11. `node affected-tests.mjs --e2e`, the comment ratchet and the private-details check pass.

## Test level

Unit level for the new module, the lowest that shows the behaviour: `command-center/browser-cleanup.test.mjs`, written first, red on `9d1171b` because `browser-cleanup.mjs` does not exist and each case's assertion is then what fails once a stub exists. Cases: AC2 to AC6 with injected `remove` and `wait` (no real time), and AC1 on win32 only (skipped elsewhere): spawn a `node` child with `cwd` set to a fresh `mkdtemp` folder, wait for it to report ready, then (a) let it exit by itself after about 2.5 s, inside the wait, pass a `remove` that wraps the real `rmSync` and counts throws, and check the folder is gone and at least one call threw before the success, so a version without retries fails; (b) keep it alive past the wait with `delayMs` cut to 50 ms and check the rejection names the folder. In both, one `t.after` kills that child through its own handle if it is still running, waits for its `exit`, then removes the folder with `removeRoot`. The six hooks' wiring is checked by AC7's text test; their runs (AC9) show nothing else broke.

Focused: `node --test command-center/browser-cleanup.test.mjs`, then each `node --test command-center/<name>.browser.test.mjs`. Quick gate: `node affected-tests.mjs`, `gitleaks git --no-banner --log-opts=origin/main..HEAD`, Stryker with `--mutate "command-center/browser-cleanup.mjs"`. Final gate after review: `node e2e/run.mjs` locally, then the Tests workflow.

## Run decisions

Before and after: none (`comparison: false`, q-comparison). Architecture diagram: none (q-diagram).

## Out of scope

`command-center/browser-launch.mjs`, other tests' `rmSync` retries, folders left by killed runs, the shared `qfmt-browser-` prefix, and SUMM-1's files (`e2e/run.mjs` and its tests).

## Plan critique

Cross-model review is off, so two Claude seats reviewed the plan, each given the same packet separately; no second provider reviewed it. Findings and changes:

1. Both: all six hooks have `sleep(500)` before the delete, not two. Fixed: dropped in all six.
2. Both: `close()` can return `process query failed` or `close failed`, which would now fail the file. Settled decision 9 and AC4 now state it.
3. Both: AC8 cannot skip here, because `findBrowser` falls back to installed Chrome. Restated as a code-reading check, with `removeRoot(undefined, undefined)` added to AC6.
4. Both: AC9's prefix scan picks up other runs' folders. Removed. One seat: AC7 passes on wrong wiring, so it is now a text test of each hook.
5. Both: decision 6 overstated what it covered when an earlier close rejects. Reworded; that case is out of scope.
6. Windows test: case (a) could pass without a retry, and only case (b) cleaned up after itself. Now (a) asserts a throw before the success, and both cases clean up in one `t.after`.

## Context pack

# HOOKS-1 context pack

Story: HOOKS-1, "Browser test cleanup waits for a held folder and reports one it cannot remove". Bug, GitHub issue #296 (follow-up to #244, BLAUNCH-1). Base: origin/main 9d1171b.

## Reproduction (unchanged code, 9d1171b, Windows 11, Node 24.18.0)

Evidence under `~/.ai-sdlc/stories/HOOKS-1/`.

1. `rmsync-probe.txt`: `rmSync(dir, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 })` (the exact options the six hooks use) on a folder a child process holds as its cwd threw `EPERM` after 0 ms; the folder stayed. After the holder exited, a plain retry removed it. So the hook's retry options do not wait.
2. `repro-holder.txt`, `repro-test-output.txt`: a watcher process took the new `closed-notice-browser-*` folder as its cwd while `node --test command-center/closed-notice.browser.test.mjs` ran. The run reported `pass 5, fail 0`, exit 0, and `closed-notice-browser-U4dKYd` (holding `browser-profile` and `console.sqlite`) was still on disk afterwards. Nothing was printed about it. (The repro folder was removed by hand once the holder let go.)
3. `close-probe.txt`: on this machine `launchBrowser(...).close()` resolved to `[]` after 754 ms. The six hooks `await browser?.close()` and discard that list.
4. `after-hook-throw-probe.txt`: an error thrown from a top-level `after` hook in `node:test` is reported as a failure of the file (`fail 1`, the error message printed, exit 1), so a hook can report a leftover by throwing after its other cleanup.
5. Scale on this machine: the system temp folder holds 2685 `evidence-browser-*`, 3061 `qfmt-browser-*`, 207 `inbox-focus-browser-*`, 19 `closed-notice-browser-*` and 7 `notice-layout-browser-*` folders; the newest are from 2026-12-12/13, after BLAUNCH-1 merged. Some will be from runs killed mid-file (Stryker, timeouts), where no hook runs at all; that cause is outside this story. They were left in place: other sessions may own them.

Root cause: each of the six `after` hooks wraps `rmSync(root, { recursive, force, maxRetries: 25, retryDelay: 200 })` in `try { } catch {}`. On Windows with Node 24.18 `maxRetries`/`retryDelay` do not wait (ADR 0047), so any brief hold (a browser child still exiting, an indexer or antivirus scan, a sqlite handle) makes the delete fail at once, and the empty `catch` hides it. The hooks also ignore the leftover list `close()` returns.

## Files and entry points

The six hooks (all top-level `after`, one per file, each with `await sleep(500)` just before the delete, `root` from `mkdtempSync(join(realpathSync.native(tmpdir()), '<prefix>'))`):

- `command-center/closed-notice.browser.test.mjs:136-142` (prefix `closed-notice-browser-`): socket close, `await browser?.close()`, `await center?.close()`, rmSync.
- `command-center/evidence.browser.test.mjs:252-258` (`evidence-browser-`): same shape.
- `command-center/inbox-focus.browser.test.mjs:172-179` (`inbox-focus-browser-`): browser close, `retire()`, `await Promise.all(closing)`, `sleep(500)`, rmSync.
- `command-center/notice-layout.browser.test.mjs:224-230` (`notice-layout-browser-`): browser close, `Promise.all(centers.map(c => c.close()))`, rmSync.
- `command-center/question-card.browser.test.mjs:141-150` (`qfmt-browser-`): browser close, center close, legacy server close, `legacyStore?.close()`, `sleep(500)`, rmSync.
- `command-center/timeline.browser.test.mjs:163-169` (`qfmt-browser-`, same prefix as question-card): same shape as closed-notice.

Each file skips all its tests when no Chrome or Edge is found (`skip` constant); then `browser`/`root` may be unset and the hook must still do nothing harmful.

Related code:

- `command-center/browser-launch.mjs`: `launchBrowser(browserPath, root, opts)` returns `{ debugPort, close }`. `close()` never rejects and resolves to a list of strings: on Windows one `"<pid> <kind>"` per process still naming the profile after a 30 s wait, or `"process query failed: ..."` / `"close failed: ..."`; `[]` on other platforms. The brief says not to change this file unless the reproduction shows it is needed; it does not.
- `demo/run.mjs:80-89` `remove(path)`: up to 11 `rmSync(path, { recursive, force })` attempts, `Atomics.wait` 500 ms between, rethrows the last error. Not exported, and `demo/run.mjs` calls `main()` at import (line 255), so tests cannot import it. No shared waiting-delete helper exists anywhere else in the repository (`git grep "Atomics.wait\|retryDelay"`); about 15 other tests use `rmSync`/`rm` `maxRetries` in `t.after`, outside this story.

## Rules that apply

- AGENTS.md: no source comments (`comment-ratchet.mjs`); no package dependencies; keep personal and work details out; a test signals only processes it spawned and holds, never a recorded PID; a test that opens a Command Center or story database in a temp folder closes it before removing the folder, in one hook (these files use one top-level `after`, already in that order); on Windows with Node 24.18 `rmSync` retries do not wait, so code whose delete must outlast a short lock retries itself with a real wait, as `remove()` in `demo/run.mjs` does (ADR 0047).
- ADR 0047: the demo retries 10 times 500 ms apart; synchronous wait there only to block signal re-entry, which does not apply to an async test hook.
- Stage a new file with `git add` before running tests (only if a new file is added).
- Memory/known gotcha: `await center.close()` can hang while Chrome is alive; the hooks already close the browser first.
- Mutation: Stryker cannot activate mutants in browser-run UI files; here the changed files are test files. If no production file changes, mutation is "not applicable" and each guarded behaviour is broken by hand (ai-sdlc phase 4).

## Commands

- Focused: `node --test command-center/closed-notice.browser.test.mjs` (and each of the six; each takes a few seconds to ~1 min with Chrome).
- Reproduction harness (out of repo): a watcher process that `chdir`s into the new `<prefix>*` folder for 60 s while the file runs; the fixed hook should then wait and, since 60 s outlasts its wait, fail the file naming the folder; with a hold shorter than the wait it should remove the folder and pass.
- Quick gate: `node affected-tests.mjs`; `gitleaks git --no-banner --log-opts=origin/main..HEAD`; Stryker per profile.
- Final gate: `node e2e/run.mjs`, then the Tests workflow.

## Similar earlier changes

- BLAUNCH-1 (#244, PR #297, 6a45fbb): `close()` waits until no browser process holds the profile and resolves to the leftovers; the owner left these six hooks alone there, which is this story.
- CODEXQ-1: found `rmSync` retries do not wait; fixed `demo/run.mjs remove()`; ADR 0047 records it.
- STALE-1 / WRAN-1: hook ordering hangs on Windows (close before remove).

## Open decisions for the planner (settled: see the plan's Settled decisions)

1. Report how: throw from the hook so the file fails (recommended; probe 4 shows it fails the run with the message) or print a warning and pass.
2. Where the wait-and-retry lives: (a) inline the same few lines in each of the six hooks (no new file; the brief's default, since no helper "already fits"); or (b) one exported helper, for example in `browser-launch.mjs` beside `close()`, which every file already imports, with its own unit test in `browser-launch.test.mjs` (gives the test author a red test and Stryker real mutants, but changes a file the brief says to leave alone). With (a) the only red test is a held-folder run of a browser file, which is slow and Windows-only.
3. Wait length: 10 retries 500 ms apart (~5 s, ADR 0047's numbers) is the default.
4. What to do with a non-empty `close()` list: fail with it alongside any folder report (recommended), or only print it. Either way the folder delete still runs first.

## Risks

- A hook that now fails can turn a currently green gate red when something outside the test holds the folder for more than the wait (another session's scan or indexer). That is the requested behaviour, but it can show up as a new flake under load; Unverified how often.
- Leftover folders from killed runs (no hook runs) stay; out of scope.
- question-card and timeline share the prefix `qfmt-browser-`; a report naming the full path tells them apart. Renaming the prefix is out of scope unless the owner wants it.
- On macOS/Linux deletes of open folders succeed, so the wait path is Windows-only in practice; tests of it skip off win32 or use an injected delete.
