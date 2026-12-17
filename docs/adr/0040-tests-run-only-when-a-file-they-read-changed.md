# 0040. A test file runs only when a file it read has changed

Status: Accepted
Date: 2026-11-30

## Context
`node --test` grew from 2 minutes to 17 on CI in four days, and to 23 to 34 minutes on a story's machine, where the lifecycle model alone takes about 30. Every return to build ran all of it: on TIME-1, three implementer turns spent 143 of 157 minutes waiting for tests that could not have caught the change, among them a one-line fix. A worker's edit also left CRLF line endings in the working tree, and a test that matches source text failed on them after a 26-minute run.

Choosing tests from the source text was tried first and dropped: file and folder names in strings made half the test files depend on the whole repository.

## Decision
- `node affected-tests.mjs` runs a test file unless every file it read is the same as when it last passed.
- What a test file read is recorded while it runs. `affected-tests-trace.mjs` is loaded into the test's process and every Node.js process it starts, and notes each module loaded, each path given to `node:fs`, and each folder listed. A file is compared by the exact bytes the test sees after checkout normalization, a folder by its list of names.
- A script started with an environment of its own is not traced, so its path and the modules it imports count as read. A file or folder named in the arguments of any program a test starts counts as read. `git` started inside the repository counts as reading every file, so that test runs on any change.
- A path reached through a link the test made into the repository counts as the file it points to. Links are followed this way, not by resolving every path, because resolving made a test that works in many scratch folders four times slower.
- Only a passing test file is recorded, as soon as it finishes, and not when a file it read changed during the run. Test files that took longest last time run last, so an interrupted run keeps the rest. Records are kept under the repository's common git folder, so every worktree on the machine shares them, and the last 12 states are kept for each test file. A record made by another Node.js major version or operating system is not used.
- Before anything runs, text files whose attributes say `eol=lf` and that hold CRLF in the working tree are rewritten with LF. List mode previews that conversion in memory. Binary inputs retain all bytes. A separate cache key prevents hits on older, normalized hashes.
- `--e2e` treats `node e2e/run.mjs` the same way. `--all` forces every test file and, with `--e2e`, the end-to-end run, and a named test file always runs.
- CI still runs `node --test` and `node e2e/run.mjs` in full: it has no records, and it catches what the trace cannot see.

## Consequences
- The first run on a machine runs everything. After that a change to `command-center/ui/app.js` runs the test files that read it, and the lifecycle model runs only when the store, the roles or the model change.
- A test that reads an environment variable, the clock, the network or a file outside the repository is not rerun when only that changes.
- A file read by a program other than Node.js or `git` is seen only when its path is in the arguments.
- A traced test takes about a sixth longer.

## Where
- `affected-tests.mjs`, `affected-tests-trace.mjs`, `affected-tests.test.mjs`
- `AGENTS.md`, `CONTRIBUTING.md`, `README.md`
