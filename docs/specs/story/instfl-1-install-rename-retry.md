# INSTFL-1: a brief lock on a folder the installer moves aside is waited out instead of reported as in-use

Work item: #318. Branch `story/instfl-1-install-rename-retry`, base `29508cd`. Spec: `docs/specs/story/instfl-1-install-rename-retry.md`. Context pack: the registered document artifact `~/.ai-sdlc/stories/INSTFL-1/context-pack.md`.

## Problem

On Windows, the installer reports `in-use` ("NOT UPDATED: ...") when something holds a file in a folder for only a moment while the installer renames it aside, for example an antivirus scan of newly copied files. Nothing more is installed for that harness this run, and the next run succeeds. The owner saw four install tests fail this way on Windows. Expected: a lock on a file that ends within a short wait is waited out, and the install goes ahead. A folder still held after the wait, or a program running with its working folder inside it, is still reported `in-use`.

## Reproduction

`repro/brief-lock-probe.mjs` on base `29508cd`:

1. Install the Copilot extension into a temp home, then change it.
2. Have a child process hold `mission-console/jarvis.mjs` in it open for 300 ms, then release it.
3. Install again at once. The result is `extension in-use after 139 ms`. With a 1000 ms hold it is `in-use after 136 ms`.
4. A third run, after the lock ends, gives `updated`.

The reported intermittent failure did not reproduce here: 5 of 5 plain runs of `install.test.mjs` passed. So the red test is the deterministic brief hold above.

Planner probe (`repro/code-probe.txt`, Node 24.18): renaming a folder gives `EPERM` while another process has a file in it open, and `EBUSY` while another process has its working folder inside it.

## Root cause

`install.mjs:105-113`: `moveAside` tries `renameSync(path, to)` once. Its catch treats the first win32 `EPERM`/`EBUSY` as a held folder. It cannot tell a lock that ends 100 ms later from a running program.

## Settled decisions

1. `instfl-budget`: "Retry every 100 ms for up to 2 s. install() takes the wait as an option, like stamp; the held-folder tests pass 0 so they stay as fast as today, and one test pins the 2 s default."
2. `instfl-ebusy`: "Only EPERM waits. EBUSY (a program running with its working folder inside) stays an immediate in-use, as today."
3. `instfl-run`: "Neither: no before and after (comparison false) and no diagram. The red and green test output is the evidence."
4. From the story brief, not asked: a genuinely running extension is still reported `in-use`. The wait is bounded and never turns a still-held folder into `updated`.
5. From the profile, not asked: cross-model review is off, the gates are those under Test level, and the implementation level is the profile's.
6. Planner's choice, within decision 1: `main(args, options)` passes the same wait option through to `install()`, so the in-process `runMain` held tests can pass 0. The two held tests that spawn `install.mjs` as a command keep the 2 s default, about 4 s in all, and show that the command line waits.

## Fix

### install.mjs

- `install()` takes a new option, the most it waits for a held file, in milliseconds, with a default of 2000. `main`'s options take it too and pass it to `install()`. `main` called with no such option, as the command line calls it, uses 2000.
- In `moveAside`, a win32 `EPERM` on the rename is retried against a deadline of `Date.now()` plus the budget, taken before the first attempt. Between attempts it waits for real with `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)`, where `ms` is the smaller of 100 and the time left. Once the deadline has passed it makes one final attempt, then gives up. So a held file costs at least the full budget, never a count of waits that can fall short of it. With a budget of 0 it makes one attempt and does not wait.
- A win32 `EBUSY` returns `false` on its first occurrence, with no wait, as today. An `EBUSY` that follows an `EPERM` retry also ends the wait at once.
- It removes the backup folders it made (`made`) only after the final failed attempt, then returns `false`.
- Any other error code, and any error off Windows, still throws at once with no wait.
- All three callers (`sweep`, `put` and the `--replace` link path) go through `moveAside`, so all three gain the wait. No caller changes.

### install.test.mjs

- A new helper, `holdBriefly(file, trigger)`, spawns a child that opens `file`, prints `held`, then polls every 10 ms for the folder `trigger`. About 300 ms after it first sees `trigger`, it closes the file and keeps running.
  - `trigger` is the backup folder `moveAside` creates just before its rename, such as `<home>/.copilot/ai-sdlc-backups/<stamp>/extensions`. So the lock is still held at the first rename however slow the machine is.
  - On `29508cd` the folder is removed at once after the failed rename. The child may never see it, and if it does, the release comes after `in-use` was already returned. Either way the result is `in-use`, every time. After the fix, the folder stays for the whole wait, and the release comes well inside 2 s.
  - The test waits for `held` with a promise that rejects on the child's `error` or `exit`, so a child that fails to start cannot hang the test. `Atomics.wait` blocks the test's own event loop, so an in-process timer could not release the lock.
  - `heldRoot`'s single `t.after` stops each child and waits until it settles on `exit` or `error`, then removes the folder.
- Red test 1 (winHeld): a changed, installed extension with `mission-console/jarvis.mjs` held by `holdBriefly`, and `install()` called with the default budget. It expects the extension row to be `updated` and the new content in place. On `29508cd` it gets `in-use`.
- Red test 2 (winHeld): an old backup in the skills folder, held by `holdBriefly` with the sweep's backup folder as the trigger. The extension and every skill are current, so no earlier move makes that folder. It expects `moved`.
- A test that pins the default: a file held open in the test process for the whole run, and `install()` called with no wait option. It gives `in-use` no sooner than 2000 ms and no later than 8000 ms after the call, and leaves no backup folder.
- One of the two held tests that spawn `install.mjs` also asserts the command took at least 2000 ms, showing that `main` uses the default.
- The `EBUSY` held test (`holdCwd`) passes a wait of 10000 and asserts `in-use` in under 5000 ms. That shows `EBUSY` does not wait, with a wide margin under load.
- `runMain` gains an options argument that it passes on to `main`. The existing held tests that call `install()`, `copilot()` or `runMain` pass a wait of 0 and keep every expectation. The other spawned held test keeps the default and its expectations.
- `adapters/copilot/extension.test.mjs` needs no change: it holds nothing.

### docs/adr/0008-install-links-skills-and-copies-only-when-needed.md

The in-use sentence on line 14 becomes:

"On Windows, a folder another program holds (EPERM or EBUSY on the rename) is not moved; the installer first waits up to 2 seconds for a held file to close (EPERM), and a folder still held after that, or one a program is running in (EBUSY), is `in-use`, a failure, and nothing more is installed for that harness this run."

The ADR test at `install.test.mjs:1583-1594` pins the new sentence in place of the old one. No new ADR: ADR 0008 holds the rule and ADR 0047 gives the reason for the real wait.

## Acceptance criteria

1. On Windows, with a file in a changed, installed Copilot extension held open by another process for about 300 ms, `install({ only: ['copilot'] })` called while it is held returns `updated` for the extension, not `in-use`. On `29508cd` the same test returns `in-use`.
2. A brief hold on an old backup in the skills folder is waited out, and the sweep reports it `moved`.
3. With a file held open for the whole run and no wait option, the result is `in-use` no sooner than 2000 ms and no later than 8000 ms after the call. `node install.mjs copilot` on such a hold takes at least 2000 ms and exits 1. Nothing more is installed for that harness, and the "NOT UPDATED: the Command Center extension is running ..." line is unchanged.
4. With a program's working folder inside the extension (`EBUSY`) and a wait of 10000, the result is `in-use` in under 5000 ms.
5. With a wait of 0, a held file gives `in-use` after one attempt, as on `29508cd`. All existing held tests keep their expectations.
6. Off Windows, or for an error code other than `EPERM` and `EBUSY`, `moveAside` throws at once, as today. No Windows test can make the rename fail with another code, so this is checked by the mutation run: a surviving mutant there gets a test if the test author can produce one, or a one-line reason in the verification notes.
7. After a final failed attempt, no empty backup folder that `moveAside` made is left, and a backup folder that existed before the run stays. The existing EPERM-1 tests for this pass unchanged.
8. ADR 0008's in-use sentence reads as given under Fix, and the ADR test pins it. README.md:95 ("While the app runs, its extension holds its folder, and the installer stops and says so.") and AGENTS.md:15 stay unchanged and true.
9. The comment ratchet does not go up, and no package dependency is added.

## Test level

Integration tests in `install.test.mjs`: real folders in a `mkdtemp` home, a real child process holding the lock, and `install()` called directly. This is the lowest level that shows a Windows sharing lock. A separate test-author subagent writes the red tests for AC 1 to 5 first, and AC 1 and 2 fail on `29508cd`.

- Focused: `node --test --test-concurrency=1 install.test.mjs`, about 3 to 4 min idle.
- Timing check before handoff: the brief-hold tests run with more copies than cores, alongside about 30 held busy-loop node children. The 300 ms hold must still end well inside the 2 s budget under that load.
- Quick gate: `node affected-tests.mjs`, in the foreground. Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: Stryker command runner, `--mutate` on the changed lines of `install.mjs`, with `install.test.mjs` as the test file. Timeout reruns go at concurrency 1.
- Final checks in publishing: `node e2e/run.mjs`, then the required "Tests" pipeline. If the Actions billing block refuses it, say so and run the checks locally.
- Timing report, for Jarvis's measurement of the gate split and incremental mutation: every handoff states the wall time of each `node affected-tests.mjs` run and each focused run, the mutation run's wall time, the lines it covered, and the mutants killed, survived and timed out. It also states the seconds the change adds to a focused `install.test.mjs` run, compared with the base.

## Run decisions

No before and after (`comparison: false`) and no architecture diagram (`instfl-run`).

## Out of scope

- Making `install()` async, or changing its result states and messages.
- Probing the live GitHub Copilot app, which this worker cannot reach. Which code its running extension produces stays Unverified.
- Load timeouts of `install.test.mjs` under heavy machine load (the scout's 1200 s file timeout). That is not this bug.
- The parallel stories' areas: ADOKEY-1 (setup preflight), CPPROV-1 (runbook table), WAKEFR-1 (Copilot wakes), ADOCI-1 (Azure DevOps CI). None touches `install.mjs` or `install.test.mjs`. Before publishing, the branch rebases onto origin/main.

## Plan critique

Two seats of the same provider got the same neutral packet: the requirements, the owner's decisions, this plan and the code. Cross-model review is off, so no second provider reviewed the plan. Findings and what changed:

1. Both seats: a fixed 300 ms timer starting at `held` can end before the first rename on a loaded machine, so the red tests could pass on `29508cd`. Changed: `holdBriefly` releases only after the backup folder `moveAside` makes just before its rename appears, so the base always gives `in-use`.
2. A count of 20 waits can total under 2000 ms. Changed: the wait runs against a `Date.now()` deadline with a final attempt after it.
3. A lower bound alone does not pin the 2 s default. Changed: the pin test also asserts no later than 8000 ms.
4. Nothing checked that the command line waits. Changed: one spawned held test asserts at least 2000 ms.
5. `runMain` could not pass a wait. Changed: it gains an options argument.
6. The `EBUSY` "well under 2000 ms" check could flake under load. Changed: wait 10000, assert under 5000.
7. Waiting for `held`, and `heldRoot`'s cleanup, could hang if the child errors. Changed: both settle on `exit` or `error`.
8. No Windows test can produce a rename error other than `EPERM`/`EBUSY`. AC 6 now leaves that to the mutation run.

Accepted: the 100 ms interval is not pinned by any test. A mutant that changes only the interval may survive, and gets a one-line reason in the verification notes.

## Context pack

# INSTFL-1 context pack

Story: install tests fail intermittently on Windows when a rename briefly gets EPERM (issue #318). Branch `story/instfl-1-install-rename-retry`, base `29508cd` (origin/main). Scout: Black Widow, read-only.

### Reproduction (unchanged code, base 29508cd)

Evidence is in `~/.ai-sdlc/stories/INSTFL-1/repro/`.

1. **The cause shows up every time.** `brief-lock-probe.txt` comes from a throwaway script that installs the Copilot extension into a temp home and changes it. A child process then holds `mission-console\jarvis.mjs` in it open for 300 ms (then 1000 ms), and the script installs again at once:
   - `second run, lock held for 300 ms then released: extension in-use after 139 ms`
   - `second run, lock held for 1000 ms then released: extension in-use after 136 ms`
   - `third run, after the lock ended: extension updated`
   So `moveAside` (`install.mjs:98-115`) reports `in-use` on the first `EPERM`/`EBUSY` and never waits, even for a lock that ends a fraction of a second later. The next run succeeds.
2. **The reported flake did not reproduce on this machine.** `plain-1..5.txt`: 5 of 5 runs of `node --test --test-concurrency=1 install.test.mjs` passed (139 tests, 137 pass, 2 skipped, 0 fail; 181, 188, 222, 233 and 251 s).
3. **Under load: no `in-use` failure, but a load timeout.** `load-1.txt` and `load-summary.txt` cover one run with 32 held busy-loop node children (16 cores). Every test it reached passed, including all the held ones, at about 9 to 26 s each. The file then hit node's 1200 s file timeout at 120 of 139 tests. That timeout comes from the load. It is not this bug, so it does not count as a reproduction. No busy-loop child was left running (CIM query empty).
4. **Fresh-copy renames did not fail.** `rename-probe-idle.txt`: 100 copies of `mission-console` into a temp folder, each renamed at once: 100 ok, 0 transient errors. Defender real-time and on-access protection are on (`brief-lock-probe.txt`, bottom).

Conclusion: the code defect is proven. `moveAside` cannot tell a passing lock from a held folder, and a brief lock gives `in-use`. The trigger on the owner's machine is not known; the issue suggests antivirus (see Risks). "install.test.mjs passes 10 runs in a row" already holds on the base on this machine, so it cannot be the red test. The red test has to be a deterministic brief hold that fails today, like the probe.

### Files and entry points

- `install.mjs:98-115` `moveAside(path, kind, entry)`:
  - It builds the backup target and records the folders it creates (`made`).
  - It calls `renameSync` once. On win32 `EPERM`/`EBUSY` it removes `made` (innermost first) and returns `false`. Any other error, or any error off Windows, is thrown.
  - Callers: `sweep` (line 122), `put` (line 132) and the link-harness `--replace` path (line 173). `false` makes the caller call `inUse` (line 117), which sets `held = true` and stops the rest of the harness.
- `install.mjs:2`: imports from `node:fs`. No sleep helper exists, and `install()` is synchronous. Making it async would change `main` and every caller and test.
- `demo/run.mjs:80-89` `remove()`: the repository's pattern for a real wait. It retries 10 times, waits 500 ms each time with `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)`, and throws on the last failure. ADR 0047:17 gives the reason.
- `install.test.mjs`:
  - `winHeld` (line 1144) skips off win32.
  - `heldRoot`/`heldCopilot` (around 1150-1203) give `holdOpen(file)` (an `openSync` fd in this process, which gives `EPERM`) and `holdCwd(folder)` (a spawned node child with cwd inside, which gives `EBUSY`). Both are released in one `t.after`, and the root removal is retried 20 × 100 ms.
  - 18 `winHeld` tests (1222-1400 and later) expect `in-use`. In plain run 1 the held and in-use tests took 30.7 s in total.
- Tests the issue names, which hit `in-use` on the owner's machine:
  - "an extension copy that differs in ... is updated" (line 269)
  - "a change to a part of the extension ... updates the installed one" (297)
  - "a held skill after the extension moved ..."
  - "every move in one run shares one backup folder" (470)
- `adapters/copilot/extension.test.mjs` installs this checkout and uses the same `install()`.

### Rules that apply

- AGENTS.md:41 (Windows, Node 24.18): `rmSync` `maxRetries`/`retryDelay` do not wait. Code that must outlast a short lock retries with a real wait, as `remove()` in `demo/run.mjs` does (ADR 0047).
- AGENTS.md:38 and 39: a test signals only processes it spawned and still holds, and removes only paths it created.
- AGENTS.md:40: a test that opens something in a temp folder closes it before removing the folder, in one `t.after`, and resolves a child wait on `exit` or `error`.
- AGENTS.md (comment ratchet): no source comments. A reason the code cannot show goes in an ADR, at the next free number at publish time (currently 0052), and only if needed.
- AGENTS.md: the repository stays free of real organization or work details, and the application has no package dependencies.
- Bug lane: a running extension must still be reported `in-use` (kickoff and issue).
- **Every statement of the in-use rule.** Each must change together if the wording changes:
  - `docs/adr/0008-install-links-skills-and-copies-only-when-needed.md:14`: "On Windows, a folder another program holds (EPERM or EBUSY on the rename) is not moved; the result is `in-use`, a failure, and nothing more is installed for that harness this run." This sentence is pinned word for word by `install.test.mjs:1583-1594` ("ADR 0008 and its index row say nothing of yours is deleted, and the ADR names in-use").
  - `README.md:95` (GitHub Copilot app row): "While the app runs, its extension holds its folder, and the installer stops and says so." Still true after a retry.
  - `AGENTS.md:15`: "the Command Center extension is running" result. Still true.
- Gate or check mismatches between the profile and the instruction files: none. AGENTS.md names `node affected-tests.mjs` as the quick test gate and `node e2e/run.mjs` as the publishing check, both the same as the profile.

### Commands

- Focused: `node --test --test-concurrency=1 install.test.mjs` (about 3 to 4 min idle on this machine).
- Quick gate, test: `node affected-tests.mjs` (foreground). Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`. `{tests}` is `install.test.mjs`, which runs about 3 min per mutant, so expect a long run. A plain 120 s timeout may be too short: consider the timeout-rerun rule.
- Final check in publishing: `node e2e/run.mjs`, then the required pipeline "Tests" (`.github/workflows/test.yml`). It may be refused by the account's Actions billing block.
- Declined: lint, typecheck, build, dependencies, static analysis.

### Similar earlier changes

- EPERM-1, `d073de2` (#280): added the `in-use` result, `moveAside`'s `EPERM`/`EBUSY` branch and the `winHeld` tests. Spec: `docs/specs/story/eperm-1-installer-eperm-while-extension-runs.md`.
- CODEXQ-1 / ADR 0047: the real-wait retry in `demo/run.mjs` `remove()` (10 × 500 ms), added after `rmSync` retries did not wait.
- INST-1 (#80) and FIRSTRUN-1 (#229): backup folders, and copies of tracked files only.

### Risks

- **The retry budget costs test time.** Each `winHeld` test that ends in `in-use` waits out the whole budget. With 18 such tests, a 2 s budget adds about 36 s to every focused run and every `affected-tests` run that includes `install.test.mjs`, and more under mutation (each mutant reruns the file). A real held extension also makes the owner wait out the budget once per run, because `held` stops later moves.
- **Cleanup ordering.** `moveAside` must remove the folders it made (`made`) only after the last failed attempt, not after each one. A later attempt needs the target parent to exist.
- **The retry must not turn a real hold into `updated`, or into a hang.** It needs a fixed, bounded total wait, using the synchronous `Atomics.wait`, because `install()` is synchronous.
- **Unverified: antivirus as the trigger** (source: issue #318, "antivirus scanning new files, for example"). Defender is on here, yet 100 fresh-copy renames saw no transient `EPERM`. The owner's real trigger is not known, so a budget chosen here may still be too short on their machine.
- **Unverified: what a genuinely running Copilot extension holds.** It may be an open file (`EPERM`) or a cwd inside the folder (`EBUSY`). This decides whether retrying `EBUSY` only delays an honest `in-use`. EPERM-1's spec and tests treat both the same. Not checked against the live Copilot app (not reachable from this worker).
- **Brief-hold test under load.** A test that holds a lock for N ms and expects `updated` is timing-sensitive. The lock must end well inside the budget even when the child is slow to close under load. Release it from the child, starting its timer only once the backup folder moveAside makes before its rename appears (plan critique finding), and keep the budget at several times the hold. AGENTS.md (ai-sdlc phase 2) asks such a test to be run with more copies than cores before handoff.
- **Mutation and Windows-only code.** The retry branch runs only on win32. Stryker can run it here, and CI's Linux runners skip it.
- Parallel stories (ADOKEY-1, CPPROV-1, WAKEFR-1, ADOCI-1) do not touch `install.mjs` or `install.test.mjs`. Expect a rebase onto main before publishing.

### Planner probe: which error code each hold gives

`repro/code-probe.mjs` and `repro/code-probe.txt` (Node 24.18, this machine). Renaming a folder gives `EPERM` while another process has a file in it open, in the folder itself or in a subfolder. It gives `EBUSY` while another process has its cwd inside the folder. So an antivirus scan of a file gives `EPERM`, and `holdCwd` in `install.test.mjs` gives `EBUSY`. Of the 18 `winHeld` tests, 13 use `holdOpen` (`EPERM`) and 2 use `holdCwd` (`EBUSY`). Which code the live Copilot extension gives is still Unverified.
