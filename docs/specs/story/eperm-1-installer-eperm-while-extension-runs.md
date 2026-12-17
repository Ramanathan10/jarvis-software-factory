# EPERM-1: the installer reports a held folder, cleans up after itself, and the README says to quit the app first

Work item: original issue 242. Branch `story/eperm-1-installer-eperm-while-extension-runs`, base `4fc294e`. Spec: `docs/specs/story/eperm-1-installer-eperm-while-extension-runs.md`.

## Problem

On Windows, `node install.mjs copilot` dies with an uncaught EPERM or EBUSY stack trace while the Command Center extension is running. It leaves an empty `ai-sdlc-backups/<stamp>/extensions` folder, installs no skill (the extension goes first), and does not say what holds the folder or how to free it. The README's update step does not say to stop the extension first. Quitting the app and running the installer again works. This affects every owner who updates the factory in the GitHub Copilot app.

## Reproduction

On this machine (Windows 11, Node 24):

1. Make a folder with one file in it.
2. Spawn `node -e "setInterval(()=>{},1000)"` with its cwd in the folder, then `renameSync` the folder: **EBUSY**.
3. Kill that child, open the file with `openSync` in the same process, then `renameSync` the folder: **EPERM**.

`install()` makes the same call when the installed extension differs from the repository. A test that installs the extension into a temp home, changes one of its files, holds another file open, and runs `install({ only: ['copilot'] })` again throws EPERM and leaves `<home>/.copilot/ai-sdlc-backups/<stamp>/extensions` empty. An extension that already matches is reported `current` before any rename, so the change is needed.

## Root cause

`install.mjs` `moveAside()` (lines 98-105) creates `<stamp>/<kind>` with `mkdirSync`, then calls `renameSync` with nothing around it. Windows refuses to rename a folder that a process has open or uses as its cwd, so the error escapes `install()` and `main()`, and the folders `mkdirSync` made stay behind.

## Settled decisions

1. Q `eperm-after-in-use`, owner: "Stop that harness: install nothing more for it this run, so the extension and skills stay at one version. The owner stops the extension and runs the installer again."
2. Q `eperm-stop-steps`, owner: "Quit the GitHub Copilot app, run the installer again, then start the app and open the Command Center canvas."
3. Planner, from the code: catch the held-folder error in `moveAside()`, so every caller is covered: the extension, each skill, the `.bak-` sweep and `--replace` on a link harness.
4. Planner: only EPERM and EBUSY on win32 are a held folder. On macOS and Linux a rename's EPERM means a permission problem, not a running program, so every other code and every other platform still throws as today.
5. Planner: a held folder gives a new per-item state, `in-use`. It is a failure: in the summary, in `unusable`, and the run exits 1.
6. Planner: cleanup removes only folders this run created and left empty. `mkdirSync(..., { recursive: true })` returns the first folder it created, or `undefined` when `<stamp>/<kind>` already exists from an earlier move this run. The fix removes from `<stamp>/<kind>` up to that folder with non-recursive `rmdirSync`, stopping silently at the first error, so a folder that holds anything, or is briefly locked, is left and never throws. On a first run that includes `ai-sdlc-backups` itself; an older run's folder is never touched.
7. Planner: the tests hold a real folder rather than adding an injectable rename, so the red run on the base commit needs no code the story adds.
8. Planner: decision 1 keeps the versions together when the extension is the held item, which is the reported case. If a skill is held after the extension was updated, the run stops with the extension new and the later skills old. That case is accepted, not prevented: checking every item before moving any would add a pass for a rare case, and the message tells the owner to run again, which brings everything to one version.

## Fix

### install.mjs

- `moveAside()`: wrap `renameSync`. On win32 EPERM or EBUSY, run the cleanup in decision 6 and return `false`. Other errors rethrow. It still returns a path on success and `null` when there is no backup folder, so the `null` checks are unchanged.
- Each caller checks `false` before its success branch, so nothing is copied into, linked over, or reported as moved from a held folder:
  - `put()`: `movedTo === false` records `in-use` for the item with its path, and copies nothing.
  - `sweep()`: records `in-use` for that `.bak-` folder.
  - `--replace` on a link harness: records `in-use` for the skill and does not call `link()`.
- A per-harness `held` flag, set by the first `in-use`, stops that harness: the copy branch skips the remaining skills, the sweeps and the extension sweep; the link branch skips the remaining skills and its sweep. Other harnesses still run.
- `main()`: add `in-use` to the summary order and to `unusable`, and print one line per held item.
  - Extension: "NOT UPDATED: the Command Center extension is running, so <path> could not be moved aside and nothing else was installed for GitHub Copilot app. Quit the GitHub Copilot app, run the installer again, then start the app and open the Command Center canvas."
  - Any other path: "NOT UPDATED: a program has a file open in <path>, so nothing else was installed for <harness>. Close it, then run this again."

### README.md

- Row 95 (GitHub Copilot app): "Run the installer again after updating this repository." becomes "After updating this repository, quit the GitHub Copilot app, run the installer again, then start the app and open the Command Center canvas. While the app runs, its extension holds its folder, and the installer stops and says so." "nothing is deleted" becomes "nothing of yours is deleted".
- Row 94 (link harnesses): "nothing is deleted" becomes "nothing of yours is deleted", since `--replace` can now remove an empty backup folder it just made.

### AGENTS.md

"Setting the factory up for someone", step 2, gains a sixth result: "the Command Center extension is running": tell the person to quit the GitHub Copilot app, run `node install.mjs copilot` again, then start the app and open the Command Center canvas. "Five results need them" becomes "Six results need them", and the assertion at `install.test.mjs:845` changes with it.

### docs/adr/0008 and docs/adr/README.md

- Title and index row: "and nothing is deleted" becomes "and nothing of yours is deleted".
- Line 14: "Nothing is deleted." becomes "Nothing of yours is deleted: the only thing the installer removes is an empty backup folder it made for a move that failed." Then a new sentence: "On Windows, a folder another program holds (EPERM or EBUSY on the rename) is not moved; the result is `in-use`, a failure, and nothing more is installed for that harness this run."
- Line 16's list of failure states adds `in-use`.

## Acceptance criteria

1. With the installed extension changed and held by an open file (EPERM) or by a child's cwd (EBUSY), `install({ only: ['copilot'] })` returns without throwing, reports the extension as `in-use`, leaves the extension folder's files and contents exactly as before, copies or updates no skill, runs no sweep, and leaves no `ai-sdlc-backups` folder that the run created.
2. An `ai-sdlc-backups/<older stamp>` folder and an `ai-sdlc-backups` that existed before the run are still there afterwards.
3. `main(['copilot'])` with the extension held exits 1 and prints the extension line in the Fix, word for word; no stack trace.
4. On the copy harness, a held skill (the extension already current) is reported `in-use` with the generic line; skills after it are unchanged and the `.bak-` sweep does not run.
5. On a link harness with `--replace`, a held blocking skill folder is reported `in-use`, its contents are unchanged, no link is made, and nothing throws.
6. Off win32, a rename error still throws (POSIX: a skill whose parent folder is `chmod 0o555` gives EACCES). This guards decision 4; it passes on the base commit too.
7. README row 95 contains the settled sentence in the Fix; rows 94 and 95 say "nothing of yours is deleted".
8. AGENTS.md step 2 names the "Command Center extension is running" result with its fix, and says "Six results".
9. ADR 0008 line 14 and line 16 name `in-use`, and its title and the index row say "nothing of yours is deleted".

## Test level

Unit tests in `install.test.mjs`. The held-folder tests (criteria 1-5) are skipped off win32; the Windows CI job runs them.

- They do not use `fixture(t)`, which registers its folder removal first. Each makes its own temp root and registers one `t.after` hook that closes the fd, kills its own spawned child and awaits `exit`, then removes the root, in that order. They kill only that child.
- EPERM: install the extension, change one installed file, `openSync` another, install again; assert criteria 1 and 2.
- EBUSY: same, with a spawned node child whose cwd is inside the installed extension folder.
- `main()` output and exit code (criterion 3), held skill on the copy harness (criterion 4), held blocking skill with `--replace` on a link harness (criterion 5).
- POSIX throw guard (criterion 6), skipped on win32 and when running as root.
- Text: the README Copilot row by itself, not the whole Install section (line 88 already says "run the installer again"); AGENTS.md step 2; ADR 0008 and its index row (criteria 7-9).

Criteria 1-5 and 7-9 fail on the base commit: the install call throws, and the new text is not there. Criterion 6 is a guard and passes on both.

Focused: `node --test install.test.mjs`. Gate: `node affected-tests.mjs --e2e`.

## Run decisions

- Before and after, Q `eperm-before-after`, owner: "Yes, capture command output as described." Method: command output. A script runs `node install.mjs copilot` against a temporary home with the installed extension changed and a file in it held open. Before: the EPERM stack trace and the empty `ai-sdlc-backups/<stamp>/extensions` it leaves. After: the new message, exit code 1, and no leftover folder. Environment: this Windows machine. Before reference: base commit `4fc294e`, captured right after approval. `comparison`: true.
- Architecture diagram, Q `eperm-diagram`, owner: "No diagram." No `diagram` on the `plan` event.

## Out of scope

- Stopping or restarting the extension from the installer; the owner does it.
- Checking every item for a hold before moving any (decision 8).
- RELOAD-1 (#246): a long Jarvis chat keeping an old skill. STALEW-1 (#243): in-app wake timing. Neither has a branch on origin today; merge origin/main before publishing.

## Plan critique

Two Claude seats, each given the draft plan, the issue and the code separately. No second provider reviewed the plan: the owner has ruled out cross-model review for now. Each finding was checked against the code; all held, and the plan changed:

1. Both: an installed extension that matches is `current` before any rename, so the test must change it first. Added to Reproduction and the tests.
2. Seat 2: a truthy "held" marker would make `put()` copy into the held folder and `--replace` link over it. `moveAside()` now returns `false`, and each caller's check is named; criterion 5 covers `--replace`.
3. Seat 2: `fixture(t)` registers its folder removal first, so a later close hook would run after it. The held-folder tests make their own root with one ordered hook.
4. Both: "other errors still throw" had no test that fails on base. Criterion 6 is now a POSIX guard, stated as passing on base.
5. Both: the README test on the whole section passes on base. It now checks the Copilot row alone.
6. Both: AGENTS.md step 2 lists installer results and missed this one. Added (criterion 8).
7. Seat 1: the ADR title, index row, line 16, and README row 94 restate "nothing is deleted" or the failure states. All named (criteria 7, 9).
8. Seat 1: an `rmdirSync` failure during cleanup would throw again. Cleanup now stops silently at the first error.
9. Both: EPERM off Windows is a permission error, not a running program. Only win32 EPERM and EBUSY are a held folder (decision 4).
10. Seat 2: a held skill after an updated extension still mixes versions. Accepted and stated (decision 8); criterion 4 tests that the run stops there.
## Context pack

### Files and entry points

- install.mjs install(): copy harness (copilot) calls put() for the extension FIRST (target ~/.copilot/extensions/ai-sdlc-console), then each skill. put() -> moveAside() -> backupFolder() picks ai-sdlc-backups/<stamp>, then mkdirSync(<stamp>/extensions) and renameSync(path, to). On Windows a running extension (its process cwd or open handles in the folder) makes renameSync throw EPERM/EBUSY. Nothing catches it: main() dies with a stack trace, the empty <stamp>/extensions (and <stamp>) folders stay, and no skill is installed because the extension goes first. renameSync is atomic, so the extension itself is untouched.
- install.mjs main(): per-harness summary states and messages (not-moved, backup-is-link, backup-is-file); unusable list decides exit 1. A new state (e.g. in-use) would slot in here.
- README.md:95 Install table, Copilot row ("Run the installer again after updating this repository.") is the update step to extend: stop the extension before reinstalling, reload it after. No other doc gives update steps; RUNBOOK.md:87 says the extension is installed by node install.mjs copilot.
- docs/adr/0008 records the backup layout and states; a new failure state belongs there.
- adapters/copilot/extension.mjs: the extension; RUNBOOK.md:96 says its server runs only while its canvas is open, :104 says the extension host holds the database open (db is not in the extension folder).


### Rules that apply

- AGENTS.md: no comments (comment-ratchet), no package deps, install copies only git-tracked files (stage new files), tests use t.after close-before-remove, never kill a PID you did not spawn, rmSync maxRetries do not wait on Windows (ADR 0047), source/test files keep ADR updates.
- Owner CLAUDE.md: plain, concise wording.
- install.test.mjs (1075+ lines) holds README wording tests (e.g. :813, :824 matches /run the installer again/i) that will need updating with README text.


### Commands

- Focused: node --test install.test.mjs
- Gate: node affected-tests.mjs --e2e (never node --test)


### Similar earlier changes

- INST-1 (39b27d5) added backup-is-link/backup-is-file states: a failure state reported per harness, a test per state, ADR 0008 updated. Follow that shape.


### Risks

1. Reproduction: on Windows a child process spawned with cwd inside the installed extension folder makes renameSync fail with EPERM; the test must spawn and kill only that child (and close it before folder removal). No fs injection exists in install(); a Windows-only test with a real held folder, or an injectable rename, is a planner choice.
2. Cleanup scope: remove only what this run created and is empty (<stamp>/extensions, then <stamp>, never ai-sdlc-backups or other runs' folders). The same EPERM can hit a skill folder; decide whether to handle every moveAside or only the extension.
3. After the failure: stop the harness (as backup-is-link does) or keep installing the skills. Decide exit code (failure).
4. Message wording: how the owner stops the Command Center extension in the Copilot app is not written anywhere in the repo (closing the canvas may not stop the extension process). Ask the owner the exact stop and reload steps, or word it generically ("close the GitHub Copilot app" / quit it), for both the installer message and README.
5. Ten parallel stories; RELOAD-1 (#246, a long Jarvis chat keeps an old skill after a reinstall) may touch reinstall wording in README or the runbook; STALEW-1 (#243) touches the extension. Merge origin/main before publishing.
6. This machine's ~/.copilot/ai-sdlc-backups shows no empty folders now; the bug is reproducible only with the extension running.
