# JSWP-1: `jarvis.mjs` refuses a console database path that does not exist instead of creating an empty one

Work item: #132. Branch `story/jswp-1-jarvis-swapped-args-no-empty-db`, base `093f67e`. Spec: `docs/specs/story/jswp-1-jarvis-swapped-args-no-empty-db.md`.

## Problem

Every `jarvis.mjs` subcommand opens whatever path sits in the database position and creates it when it is missing. With swapped arguments, `handover HOOK-1 <db>` creates a SQLite file named `HOOK-1` in the current folder (often a story worktree) and reports "Invalid story ID.", which points at the story id instead of the argument order. Workers and Jarvis call the CLI dozens of times per story, so the slip recurs (HOOK-1, CQL-1 and this story's scout).

## Reproduction

In an empty scratch folder on base `093f67e`:

| Command | Exit | Output | Left behind |
|---|---|---|---|
| `node jarvis.mjs handover HOOK-1 ./console.sqlite` | 1 | `Invalid story ID.` | `HOOK-1`, SQLite |
| `node jarvis.mjs snapshot --help` | 0 | `[]` | `--help`, SQLite |
| `node jarvis.mjs pending missing.sqlite` | 0 | `[]` | `missing.sqlite`, SQLite |

## Root cause

`mission-console/jarvis.mjs:149`, `const store = openStore(command === 'demo' ? ':memory:' : file);`, runs for every command with no existence check. `openStore` (`mission-console/store.mjs:568`) runs `new DatabaseSync(path)`, which creates the file, then creates the tables. The usage check at `jarvis.mjs:130-135` counts arguments, and swapped arguments have the right count.

## Settled decisions

1. Planner: the fix lives in `mission-console/jarvis.mjs` only. `store.mjs` stays untouched (DIAG-2).
2. Planner: right after the argument-count check, before the `watch`, `wait` and `wait-any` number checks and before `openStore`, every command except `serve` and `demo` refuses a database path that does not exist (`existsSync`), creates nothing, and exits 1 through the existing `InputError` path.
3. Planner: the refusal names the path and that command's usage, for example `No console database at HOOK-1. The database path comes first: node jarvis.mjs handover <db> <story>`. The usage line keeps its current text; the per-command part is taken from it, so the two cannot drift.
4. Planner: `record` checks the path before it reads stdin, so a missing database fails at once, not after the 5-second input limit. Placing the check first also means swapped `watch HOOK-1 <db>` and `wait-any HOOK-1 <db>` get the database refusal, not "Watch interval must be between 15 and 3600 seconds."
5. Planner: an existing file that is not a console (a directory, a text file) still opens as today. Issue #132 asks only for missing paths.
6. Planner: a leftover file from an earlier slip (the issue lists `HOOK-1`, `AZMRG-1`, `FEED-1` in a checkout) exists, so swapped `handover HOOK-1 <db>` would still open it and fail on the story argument. When `handover` or `wait` fails with an `InputError` (such as "Invalid story ID.") and the story argument names an existing file, the mark of a swap, the CLI adds that command's usage to the message. Otherwise the store's message stands alone, so a correct call on a missing story prints exactly "Story does not exist." (review round 1). A file in the current folder named like the missing story still draws the hint. Deleting the leftover files in the owner's checkout is not part of this story.
7. Planner: `jarvis.test.mjs` `scratch()` creates the database first with `openStore(path).close()`, so the REC-1 `record` tests keep testing stdin handling; none of their assertions change.
8. Owner, question `dash-path`: a database path starting with `-` (such as `--help`) is refused for every command, `serve` included, with the usage line and exit 1; nothing is created.
9. Owner, question `e2e-scenario`: add the e2e scenario `swapped-handover-creates-no-database` with its `e2e/README.md` row, as well as the CLI tests.
10. Owner, question `before-after`: command output; rerun the scout's reproduction on the fixed branch beside `reproduction.txt`.
11. Owner, question `diagram`: none.

## Fix

### `mission-console/jarvis.mjs`

- Import `existsSync` from `node:fs`.
- Keep the usage line as a list of per-command parts joined with ` | `, and pick the command's part for the refusal message.
- Before `openStore`: refuse a database argument starting with `-` with the usage line (decision 8); then, for every command but `serve` and `demo`, throw `InputError` when `existsSync(file)` is false. Both run right after the argument-count check.
- Wrap `store.handover` and `waitForWake` so an `InputError` they throw gets the command's usage appended when the story argument names an existing file (decision 6).
- No comments (comment ratchet).

### `mission-console/jarvis.test.mjs`

- `scratch()` creates the database before returning its path.
- New CLI tests, each spawned with its working directory set to an empty scratch folder (listed under Test level).

### `e2e/scenarios/`, `e2e/scripted.mjs` and `e2e/README.md`

- `e2e/scripted.mjs`: the `stray` step takes `handover` as well as `record`. A `handover` stray runs `handover <story> <db>` (swapped) in the worker's working directory, expects exit 1, stderr naming `handover <db> <story>`, and no file named after the story in that folder, then records an activity.
- New scenario `swapped-handover-creates-no-database`, modelled on `stray-record-without-input`: a scout runs the swapped `handover`, then releases and hands off. On unchanged code the stray call prints "Invalid story ID." and creates the file, so the scripted worker fails and the handoff never arrives.
- `e2e/README.md`: one new row in the Scenarios table. That file belongs to E2ED-1 and DIAG-2; a one-row addition rebases cleanly or conflicts only on adjacent rows.

## Acceptance criteria

1. In an empty folder, `node mission-console/jarvis.mjs handover HOOK-1 <existing db>` exits 1, creates no file, leaves the database's bytes unchanged (hash before and after, store closed first), and stderr names `HOOK-1` and `handover <db> <story>`.
2. Each of `snapshot`, `handover`, `record`, `pending`, `ack`, `watch`, `watch-once`, `wait` and `wait-any` given a database path that does not exist exits 1, creates no file, and its stderr names the path and that command's usage. `record` does so without waiting for stdin.
3. `snapshot --help` and `serve --help` each create no file and exit 1 with the usage line.
4. `serve <new path> 0` still creates the database and listens; `demo 0` still runs in memory and creates no file.
5. Swapped `watch HOOK-1 <db>` and `wait-any HOOK-1 <db>` exit 1 with the database refusal naming their usage.
6. With a leftover SQLite console named `HOOK-1` in the folder, swapped `handover HOOK-1 <db>` exits 1 and stderr names `handover <db> <story>`.
7. Every command still works on an existing database; the REC-1 `record` tests pass with unchanged assertions.
8. `node e2e/run.mjs swapped-handover-creates-no-database` passes on the fix and fails on base `093f67e`, and `e2e/README.md` lists it.

## Test level

CLI level: the tests spawn `jarvis.mjs` as REC-1's do, the lowest level that sees files created in the working directory. A test-author subagent writes them first; they fail on base `093f67e`:

- swapped `handover` in an empty folder (criterion 1);
- the nine commands against a missing path, each with an empty working folder (criterion 2), and `record` finishing well under the 5-second input limit. On base these commands would create the file and run on, so each test passes bounded arguments (`wait <missing> S 0`, `wait-any <missing> 0 0`) and every spawn has a kill timer, as REC-1's `record()` does, so the red run fails fast instead of hanging; `record` keeps the stdin error guard;
- `snapshot --help` and `serve --help` (criterion 3);
- `serve <new path> 0` creates the file and `demo 0` creates none, each stopped after its listening line (criterion 4; they pass before and after and guard the exemptions against mutants);
- swapped `watch` and `wait-any` (criterion 5) and the leftover `HOOK-1` case (criterion 6).

Focused: `node --test mission-console/jarvis.test.mjs`. Gate: `node affected-tests.mjs --e2e`. Mutation: Stryker on the changed lines of `jarvis.mjs` with `mission-console/jarvis.test.mjs`.

## Run decisions

- Before and after: command output (decision 10). Before reference: `~/.ai-sdlc/stories/JSWP-1/reproduction.txt`, captured by the scout on base `093f67e`. After: the same three commands, plus `serve --help`, run in an empty scratch folder on the fixed branch, never against the live database; the PR shows both side by side.
- Architecture diagram: none (decision 11).

## Out of scope

- `store.mjs`, `RUNBOOK.md`, `BACKGROUND.md` and `mission-console/README.md` (DIAG-2). The runbook already says the database path comes first; no doc states that the CLI creates a database, so no doc changes.
- The kickoff wording in `command-center/serve.mjs:167,191` that invites the swap (DLVF-1); a possible follow-up.
- Refusing an existing file that is not a console database.
- `serve <story id>` with a path not starting with `-` still creates that file; `serve` exists to create one.

## Plan critique

Two Claude seats reviewed the same packet separately; the profile does not authorize cross-model sharing, so no second provider reviewed the plan. Findings and changes:

1. Both: a leftover file from an earlier slip still opens and still says "Invalid story ID." Added decision 6 and criterion 6.
2. Seat B: the number checks for `watch` and `wait-any` ran before the database check, so a swap there named the interval, not the database. Moved the check first (decisions 2 and 4, criterion 5).
3. Seat A: on base, missing-path tests for `wait`, `wait-any` and `watch` would block for up to 12 hours. Tests use zero-second arguments and kill timers.
4. Seat A: nothing ran `demo`, so a mutant dropping its exemption would survive. Added a `demo 0` test.
5. Seat A: "database unchanged" needed a measure. Criterion 1 compares a hash.
6. Seat B, low confidence: on a fresh machine Jarvis reads `pending` after starting the Command Center, which creates the database before it prints its address; a read before that now refuses instead of creating an empty console. Accepted: the refusal names the cause.

## Context pack

Work item: #132, "`jarvis.mjs` creates an empty database when its arguments are swapped". Branch `story/jswp-1-jarvis-swapped-args-no-empty-db`, base `093f67e` (origin/main). Bug lane.

### Reproduction (unchanged code, base 093f67e)

Run in an empty scratch folder, never against the live database. Full output: `~/.ai-sdlc/stories/JSWP-1/reproduction.txt`.

| Command | Exit | Output | File left behind |
|---|---|---|---|
| `node jarvis.mjs handover HOOK-1 ./console.sqlite` | 1 | `Invalid story ID.` | `HOOK-1`, 28672 bytes, `SQLite format 3` header |
| `node jarvis.mjs snapshot --help` | 0 | `[]` | `--help`, 28672 bytes, SQLite |
| `node jarvis.mjs pending missing.sqlite` | 0 | `[]` | `missing.sqlite`, 28672 bytes, SQLite |

The scout also made the slip itself, which counts as a fourth occurrence. The kickoff wrote "Console CLI: ... `handover <db>`", and the scout ran `handover JSWP-1 <live db>` from the worktree. That created `JSWP-1` (28672 bytes, SQLite) in the worktree and printed "Invalid story ID." The scout removed the file, and `git status` is clean. The live database was only opened read-only as the story argument. No write reached it.

### Root cause

`mission-console/jarvis.mjs:149`: `const store = openStore(command === 'demo' ? ':memory:' : file);` runs for every command. `openStore` (`mission-console/store.mjs:568`) calls `new DatabaseSync(path)`, which creates the file, then creates the tables. Nothing checks that `file` exists, so the story id or `--help` given in the database position becomes a new database. The usage check at `jarvis.mjs:130-135` only counts arguments, and swapped arguments have the right count. The handover then fails on the story id because the real database path is now in the story position.

### Files and entry points

- `mission-console/jarvis.mjs` (198 lines): `main()` at 128-185. The argument validation is at 130-147. `openStore` is at 149, and `serve` and `demo` are handled at 150-157. The other commands (`record`, `snapshot`, `pending`, `handover`, `ack`, `watch`, `watch-once`, `wait`, `wait-any`) follow at 158-185. `record` reads stdin (`readEventInput`, 5-second first-byte limit) after `openStore`. The usage string is at 134 and already says `handover <db> <story>`. `InputError` comes from `store.mjs`, and `isMain` turns any thrown error into stderr plus exit code 1 (188-197).
- `mission-console/store.mjs:568`: `openStore`. Do not change it. DIAG-2 owns the file.
- `command-center/console-service.mjs:72-73`: the Command Center makes the folder and opens or creates the database itself. Production creates the console there, never through `jarvis.mjs record`, so `serve.mjs` and the daemon do not depend on the CLI creating it.
- Tests: `mission-console/jarvis.test.mjs` (REC-1). `scratch(t)` returns `<tmp>/stories.db` without creating it, and every `record()` test spawns `jarvis.mjs record` against that new path. The CLI currently creates the file. Other CLI callers already have a database before they call: `background-jarvis.test.mjs:111` (fixture opens the store), `pull-request-store.test.mjs:185` (`publishing()` opens the store), `store.test.mjs:92` (`openStore(file)` runs before `wait-any`), `e2e/scripted.mjs:48,56,116` and `e2e/rig.mjs:172` (the rig's daemon opened `console.sqlite`).

### Rules that apply

- AGENTS.md: no comments in source files (`comment-ratchet.json` holds `jarvis.mjs` at its count). No package dependencies. Run `node affected-tests.mjs --e2e` before committing. Keep the store harness-neutral. Never commit a profile or a database (`private-details.test.mjs`).
- AGENTS.md: "A bug found in a live story gets a scenario there that fails without the fix; `e2e/README.md` says how to write one." This bug came from the HOOK-1 and CQL-1 retros, in live stories. The planner must either add a scenario under `e2e/scenarios/`, for example a scripted worker that runs `handover <story> <db>` and finds no file created, or say in the plan why a CLI test in `jarvis.test.mjs` meets the rule. `stray-record-without-input.mjs` (REC-1) is the closest model: a stray CLI call inside a scripted turn.
- Kickoff: change `mission-console/jarvis.mjs` only, not `store.mjs`. Add an ADR only if the fix needs a reason the code cannot show, numbered at publish time.
- Profile gates: test `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; Stryker mutation on the changed ranges of `jarvis.mjs` with `{tests}` = `mission-console/jarvis.test.mjs` (plus any test file the story changes). Lint, typecheck, build, dependencies and static analysis are declined. Spec: `docs/specs/story/story/jswp-1-jarvis-swapped-args-no-empty-db.md`, or the branch name's basename, following the existing specs (for example `docs/specs/story/cirb-1-runbook-ci-return-to-build.md`). Team rule: reply to every PR comment before resolving it. Merges are squash or rebase only.

### Commands

- Focused: `node --test mission-console/jarvis.test.mjs`
- Gate: `node affected-tests.mjs --e2e` (foreground, or wait for it to exit); `node e2e/run.mjs` for a new scenario.
- Mutation: the profile's Stryker command, with `--mutate "mission-console/jarvis.mjs:<start>-<end>"` and `{tests}` = `mission-console/jarvis.test.mjs`.

### Similar earlier changes

- REC-1 (`13bf691`): `record` fails within 5 seconds when no input arrives. It changed the same `main()`, `mission-console/README.md` and `e2e/README.md`, added CLI tests that spawn `jarvis.mjs` in a temp folder, and added the `stray-record-without-input` scenario. It is the template for this fix.
- CQL-1 retro: stated the argument order in the runbook (`skills/jarvis/RUNBOOK.md:119`, "the database path always comes first") and made the private-details test check the SQLite header. Issue #132 says the refusal is still needed.

### Restatements and owners

- `skills/jarvis/RUNBOOK.md:119` and `skills/jarvis/BACKGROUND.md:7` give `handover <db> <story>`. Both are DIAG-2 files. They are already correct and need no change.
- `mission-console/README.md:40,54` give `wait-any <db> ...` and `snapshot <db> <harness>`. The file is DIAG-2's. The README says nothing about the CLI creating a database, so it needs no change unless the plan documents the refusal.
- The kickoff wording that invites the swap comes from `command-center/serve.mjs:167,191` ("Console CLI: node <path>" followed by "Console database: <path>"). The Jarvis-written kickoffs add text like "`snapshot|handover|record <db>`". `serve.mjs` belongs to DLVF-1. Rewording it is out of scope, but it could be a follow-up.

### Risks

1. **REC-1 tests depend on `record` creating the database.** A check placed before `openStore` runs before `readEventInput`. Then "No event arrived on stdin within 5 seconds", "The event on stdin is empty" and the exit-0 `record` tests in `jarvis.test.mjs` would all get the new missing-database error. The test author must create the database in `scratch()` first, for example `openStore(path).close()`, and must not weaken any assertion.
2. **`serve` still creates whatever it is given.** `serve --help` or `serve HOOK-1` creates that file, because `serve` is meant to create a database (issue criterion 3: `serve <new path>` still creates it). Issue criterion 2 says "`--help` given as the database path creates no file", and it names no command. The reproduction does not settle whether `serve` should refuse a path that starts with `-`, or whether `--help`/`-h` should print usage. That is the one behaviour decision left for the planner.
3. **An existing non-database path still opens.** An empty SQLite file left by an earlier slip, or a directory or text file, passes an existence check. A leftover `HOOK-1` file would be opened as a console. Issue #132 asks only for refusing a missing path.
4. **Message wording.** The issue asks the message to say which argument is the database and to name the usage order. The current usage line already gives `handover <db> <story>`. The refusal should name the missing path and the order, for example "No console database at HOOK-1. The database path comes first: handover <db> <story>."
5. **Parallel stories.** `jarvis.mjs` is JSWP-1's only file. `store.mjs`, `RUNBOOK.md`, `mission-console/README.md` and `e2e/README.md` belong to DIAG-2 or E2ED-1. If a new e2e scenario needs an `e2e/README.md` line, as REC-1 added one, that collides with E2ED-1 and DIAG-2.
6. **Windows paths.** `existsSync` on a relative path resolves against the cwd, the same way `DatabaseSync` does. `:memory:` is used only by `demo`, which skips the check.
