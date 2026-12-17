# ADRN-1: A test fails when two ADRs share a number or the ADR index and folder disagree

Work item: #131. Branch `story/adrn-1-adr-number-clash-caught`, base `093f67e`. Spec: `docs/specs/story/adrn-1-adr-number-clash-caught.md`.

## Problem

Scout summary: two stories running at once can each take the same ADR number, and nothing in `node --test` notices. The scout reproduced it on origin/main 093f67e: a second `0041-*.md` with no README row, plus a README row for a missing `0043-*.md`, pass all nine test files that read `docs/adr/` (154 tests, 153 pass, 0 fail, 1 skipped). Root cause: no test checks the ADR folder as a whole; each existing test looks up one ADR by number or slug. Main today is clean (42 files, 0001 to 0042, one README row each), so a whole-folder check passes on main.

Today the clash surfaces only when a reviewer compares the branch with main, and the story goes back to build to merge main and renumber. This week SRVT-1 and another story both took 0041.

## Settled decisions

1. Planner-settled: the test lives at the repository root as `adr-index.test.mjs`, beside `maintainer-skills.test.mjs` and `plan-template.test.mjs`. Inside `docs/adr/` it would itself be a non-ADR file the check must skip.
2. Planner-settled: the same test also fails when a README row's link text number differs from the number its file name starts with (for example `[0041](0042-x.md)`). Gaps in the numbering and row order stay out of scope.
3. Planner-settled: the failure message is fixed text, not a scan of test files. Scanning every `*.test.mjs` would make affected-tests (ADR 0040) rerun this check on every test change, and a hardcoded list of tests goes stale. The duplicate message names both files, says to renumber the one this branch added (the test cannot tell which came first), fix its README row, and search the old number in `*.test.mjs` files and docs, naming `command-center/stalled-turn-docs.test.mjs` and `command-center/assigned-before-start-docs.test.mjs` as examples of tests that find an ADR by number.
4. Owner (question `rerun`): detection on the branch's next push, check rerun or publish is enough; add no workflow that reruns PR checks when main moves.
5. Owner (questions `before-after`, `diagram`): no before-and-after, the test output is the evidence; no architecture diagram.
6. Planner-settled: no ADR. The test states the rule itself.

## Design

### adr-index.test.mjs (new)

Reads the names in `docs/adr/` and keeps those matching `^\d{4}-.+\.md$`. Reads `docs/adr/README.md` and splits it on `/\r?\n/` and takes every table row after the header and separator lines as an index row; a row not in the form `| [NNNN](NNNN-slug.md) | ... |` fails the index test and is named. File names are compared as exact strings against the folder listing, never with `existsSync`, so a case difference fails the same way on Windows and Linux. Three tests:

- duplicate numbers: groups files by their first four digits; for any group of two or more, fails with a message naming every file in it and the renumber guidance in decision 3.
- index matches folder: every ADR file has a row linking it, every row links a file in the listing, and no two rows link the same file; the message names each file without a row, each row whose file is missing, each row that does not parse and each file linked twice. It runs independently of the duplicate test, so a duplicate with a row per file fails only the duplicate test.
- row numbers match: each row's link text equals the first four digits of the file it links.

Uses `node:test`, `node:assert`, `node:fs` and `node:path` only, no comments, no package dependency. It reads the folder listing and README, so affected-tests reruns it whenever an ADR is added, removed or renamed, or the index changes.

No other file changes.

## Acceptance criteria

1. With two files in `docs/adr/` starting with the same four digits, `node --test adr-index.test.mjs` fails, and the message names both files and says to renumber the one this branch added, update its README row, and update tests and docs that cite the old number (naming `stalled-turn-docs` and `assigned-before-start-docs` as examples).
2. With an ADR file that has no row in `docs/adr/README.md`, the test fails and names that file.
3. With a README row that links a file not in `docs/adr/`, the test fails and names that row's file.
4. With a README row whose link text number differs from its file's number, the test fails and names the row.
5. On main as of the base commit (and after taking origin/main before publishing), every test in `adr-index.test.mjs` passes, and `node affected-tests.mjs --e2e` passes.
6. A README table row that does not parse as `| [NNNN](NNNN-slug.md) | ... |`, or two rows linking the same file, fail the test and are named.
7. A row whose file name differs from the file only in letter case fails on every platform.
8. Files in `docs/adr/` that do not match `NNNN-*.md`, such as `README.md`, are ignored.

## Test level

Unit-level repository check, the same shape as `maintainer-skills.test.mjs`. The checks take the folder path as input inside the test file so the test author can prove each failure against a throwaway fixture folder in a temp directory (duplicate, missing row, missing file, mismatched link number, unparsable row, row listed twice, case-only difference, README with CRLF endings) and then assert the real `docs/adr/` passes. Red first: the fixture tests run before the checking code exists and fail.

Focused: `node --test adr-index.test.mjs`. Full gate: `node affected-tests.mjs --e2e`. Mutation: the story changes no production file, so mutation is not applicable; the checking logic lives in the test file, so each failure branch gets its own fixture case in its place.

## Run decisions

Before and after: none (owner, `before-after`); the failing and passing test output is the evidence. Architecture diagram: none (owner, `diagram`). Owner checks: none; no criterion needs the owner's hands.

## Out of scope

- Gaps in numbering and row order in the README.
- Renumbering any existing ADR, or touching another running story's ADR.
- Files owned by parallel stories: DLVF-1 (`command-center/serve.mjs`, `console-service.mjs`, `coordinator.mjs`), DIAG-2 (`mission-console/store.mjs`, `lifecycle-model.mjs`, `roles.mjs`, phase-ending docs and skills), TVRD-1 (`command-center/supervisor.mjs`), CLR-1 (`command-center/clear.mjs`), OCH-1 (`skills/self-improvement/hooks/openclaw`). This story changes none of them. If one of them adds an ADR, merging main brings its row and this test checks it.
- Timing caveat: GitHub does not rerun a PR's checks when main moves, so a clash shows on the branch's next push, check rerun or publish (the publisher takes origin/main and reruns affected-tests), not the moment main takes the number. The owner chose not to add a rerun workflow (`rerun`).

## Plan critique

Cross-model review is off for this owner, so two Claude seats (Opus and Sonnet) each reviewed the plan separately against the repository; no second provider reviewed it.

1. Both: "renumber the later one" cannot be decided from file names. Changed to "the one this branch added".
2. Opus: rows in another shape would be skipped silently, so a bad row could hide a missing file. Every table row now parses or fails.
3. Opus: `existsSync` is case-insensitive on Windows and not on Linux CI. Names are compared as exact strings against the listing.
4. Sonnet: a README with CRLF endings could break an anchored regex. Lines split on `\r?\n`, with a fixture.
5. Sonnet: two rows linking one file passed every check. Added to the index test.
6. Sonnet: a duplicate with no row fails two tests. Kept; the index test runs independently, and criterion 1 holds either way.

Both confirmed: all 42 rows match the row form on main, temp-folder fixtures are outside affected-tests tracing, the folder listing is traced, and a new file starts at zero in the comment ratchet.

## Context pack

### Files and entry points

- `docs/adr/README.md`: the index, a table of rows `| [NNNN](NNNN-slug.md) | Decision |`. 42 rows today.
- `docs/adr/NNNN-slug.md`: 42 files, 0001 to 0042.
- Test files that read `docs/adr/` (from the affected-tests trace records): `cli-entry.test.mjs`, `command-center/queued-reply-docs.test.mjs`, `command-center/release-hold-docs.test.mjs`, `command-center/stalled-turn-docs.test.mjs`, `command-center/timeline-docs.test.mjs`, `install.test.mjs`, `maintainer-skills.test.mjs`, `mission-console/pull-request-hosts-docs.test.mjs`, `private-details.test.mjs`. Also by fixed path, not by listing: `command-center/assigned-before-start-docs.test.mjs` (0031, 0004), `skills/ai-sdlc/pr-review-grouping-docs.test.mjs` (0020).
- Tests that find an ADR by number and so need updating on a renumber: `stalled-turn-docs.test.mjs:52` (`^0034-`, and 0003, 0019 point to "ADR 0034"), `assigned-before-start-docs.test.mjs:8` (fixed 0031 path), `install.test.mjs:487,828` (0008, 0004, 0005 by prefix), `timeline-docs.test.mjs:32` (0010), `pull-request-hosts-docs.test.mjs:75` (number after 0028). The issue asks the new test's failure message to say so.
- New file: one test file, likely `docs/adr/adr-index.test.mjs` or a root `adr-index.test.mjs` (root holds `maintainer-skills.test.mjs`, `plan-template.test.mjs`, `private-details.test.mjs`). `node --test` picks up `**/*.test.mjs` anywhere.
- `.github/workflows/test.yml`: runs `node --test` then `node e2e/run.mjs` on `pull_request` (the merge ref) and on pushes to main.

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing; no package dependencies; source files carry no comments (`comment-ratchet.mjs`, `comment-ratchet.json`); no names of people, organizations or real repositories in tracked files (`private-details.test.mjs`).
- ADR 0040: affected-tests records each folder a test lists by its list of names, so a test that calls `readdirSync('docs/adr')` reruns whenever an ADR is added, removed or renamed, and whenever `README.md` changes if it reads it.
- Kickoff: take an ADR number at publish time, not at planning, and add one only if the fix needs a reason the code cannot show. Do not touch any other running story's ADR.
- Team rule: reply to every pull request comment before resolving it.
- Merge method: squash or rebase only.

### Commands

- Focused: `node --test <new test file>`.
- Required gate: `node affected-tests.mjs --e2e` (foreground). Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: the change is a test file only, so `{files}` is empty and mutation is not applicable, unless a helper module is added.

### Similar earlier changes

- Renumber commits: ARC-1 (ddcdcec), E2E-1 (802c997), STALL-1 (285114a), REL-1 (1d74566), TURN-1 (4f3346c), plus HOOK-1 and LPR-1 per the issue. SRVT-1 and another story both took 0041 this week.
- `maintainer-skills.test.mjs` and `plan-template.test.mjs` are small whole-repository docs checks of the same shape.

### Risks

- Parallel stories: no other running story (DLVF-1, DIAG-2, TVRD-1, CLR-1, OCH-1) is expected to change `docs/adr/README.md` except to add its own row. If one adds an ADR, merging main brings its row, and the new test checks it too. The test only reads ADRs; it changes none.
- Timing: PR CI runs on the merge ref, but GitHub does not rerun a PR's checks when main moves. A clash shows on the next push, rerun or publish (the publisher merges origin/main and reruns `affected-tests`, which reruns this test because the folder listing changed). It does not show the moment main takes the number.
- Lines a test regex must accept: the README row format `| [NNNN](NNNN-slug.md) | text |`, including rows whose decision text holds backticks (0025, 0030, 0042).
- Non-ADR files in `docs/adr/`: today only `README.md`. If the test file lives in `docs/adr/`, the check must skip it and anything not named `NNNN-*.md`.
