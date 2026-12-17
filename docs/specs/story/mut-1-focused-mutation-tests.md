# MUT-1: Run the mutation gate against only the tests that cover the change

Work item: none (console story MUT-1). Branch `story/mut-1-focused-mutation-tests`, base `073e06e`. Spec: `docs/specs/story/mut-1-focused-mutation-tests.md`.

## Problem

This repository's mutation gate is off (`gates.mutation` is `null`). Stryker can run here only through its command runner with `node --test`, which has no per-test coverage, so every mutant reruns the whole 666 s suite: an estimated 19-25 h for `mission-console/pull-request-url.mjs` alone (102 mutants). The command setup recommends, `npx stryker run --mutate {files}`, does not start at all, because the repository has no `package.json`. Stories mutate by hand instead. The owner wants a gate that finishes in minutes so they can turn it on. Running only the sibling test took 13 s on the same file.

## Settled decisions

1. `mut-tests-names`: `{tests}` names the sibling test file of each changed production file (`foo.test.mjs` for `foo.mjs`), plus every test file the story changed.
2. `mut-tests-empty`: a gate command containing `{tests}` never runs with it empty. The worker mutates the changed lines by hand under the phase 4 hand-mutation rule and records why.
3. `mut-pass-rule`: the changed-line rule stays, with no score threshold. The worker lists each survivor on a changed line, with file, line and mutator, from Stryker's clear-text output.
4. `before-and-after`: captured, as terminal screenshots.
5. `diagram`: no architecture diagram.
6. `mut-config`: the gate is one command line, with no Stryker config file. `.stryker-tmp/` and `reports/` are added to `.gitignore`.
7. `mut-concurrency`: Stryker's default concurrency (cores minus one); the command sets no `--concurrency`.
8. `mut-setup-recommend`: setup, the profile schema and the example profile stay as they are. `{tests}` is defined only in the ai-sdlc gates phase.
9. `bna-screens`: before is setup's recommended command failing to start, plus the whole suite under Stryker with `--dryRunOnly`, both on base `073e06e` right after approval. After is the new gate run on the same file. Each capture shows its own terminal window only.
10. `mut-no-code`: when `{files}` is empty, the gate does not apply and is reported as not applicable. The empty-`{tests}` rule applies only when `{files}` names a file.
11. `mut-test-home`: the red tests live in a new `skills/ai-sdlc/mutation-gate-docs.test.mjs`.

Settled without asking, as facts: `{tests}` is space-separated paths relative to the repository root, because `node --test` takes its files that way; `{files}` keeps its current meaning.

The gate the owner saves in setup after merge (the owner's step; no worker writes the profile):

`stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters clear-text,progress --mutate {files}`

## Design

### skills/ai-sdlc/SKILL.md (phase 4)

Replace the `mutation` bullet with the wording in acceptance criterion 1. It defines `{tests}` (decision 1), the not-applicable case (decision 10), the empty-`{tests}` case (decision 2) and how survivors are read and listed (decision 3). The hand-mutation paragraph and the rest of phase 4 stay as they are.

### .gitignore

Add `/.stryker-tmp/` and `/reports/`, anchored to the repository root where Stryker writes them, so no deeper folder of those names is hidden (no tracked path matches either today) (decision 6). This means a failed or interrupted Stryker run, or a run with the default html reporter, does not leave the worktree dirty.

### skills/ai-sdlc/mutation-gate-docs.test.mjs (new)

Text tests in the shape of `mission-console/pull-request-hosts-docs.test.mjs` (whitespace-normalised `includes` on each phrase), plus a `git check-ignore` test. No comments (comment ratchet).

## Acceptance criteria

1. The `mutation` bullet in phase 4 of `skills/ai-sdlc/SKILL.md` reads: "`mutation`: replace `{files}` with the changed production files, and when the command contains `{tests}` replace `{tests}` with the test files to run; run it on those only. `{tests}` names the test file beside each changed production file in the repository's own test-naming convention, such as `foo.test.mjs` for `foo.mjs`, and every test file the story changed, as paths from the repository root separated by spaces. When the story changed no production code file, `{files}` is empty and the gate does not apply: report mutation as not applicable, naming the changed files, never as passing. When the command contains `{tests}`, `{files}` names a file and `{tests}` is empty, do not run the command, because a test command given no files can run the whole suite: mutate the changed lines by hand as below and record why in the verification notes. A command without `{tests}` is run on `{files}` alone. Read surviving mutants from the tool's clear-text output and list each one on a changed line, with its file, line and mutator, in the verification notes. No mutation score passes or fails a story."
2. `.gitignore` lists `/.stryker-tmp/` and `/reports/`, and `git check-ignore .stryker-tmp/x reports/x` names both paths as ignored.
3. `skills/ai-sdlc/mutation-gate-docs.test.mjs` checks criteria 1 and 2, and fails on base `073e06e` before the change.
4. `node --test` passes, comment ratchet included.
5. With `{files}` = `mission-console/pull-request-url.mjs` and `{tests}` = `mission-console/pull-request-url.test.mjs`, the gate command above finishes in under 5 minutes on this machine (a bound I chose; the preview took 13 s with 4 runners), prints a clear-text report listing survivors with file and line, and adds nothing to `git status --porcelain`. Its wall clock, score and survivor count are recorded beside `timings-before.md`.
6. Before and after screenshots per decision 9 are registered as `before` and `after` artifacts, and the PR description gives the comparison in words with each screenshot's caption and local path. The PR also states the 19-25 h whole-suite estimate as text.
7. No file under `skills/ai-sdlc-setup/`, `command-center/` or `mission-console/` changes.

## Test level

Unit tests on text and on git's ignore rules, the lowest level that can show the change; this story changes no code. The test author writes `skills/ai-sdlc/mutation-gate-docs.test.mjs` first and it must fail on base. Focused: `node --test skills/ai-sdlc/mutation-gate-docs.test.mjs`. Full: `node --test` (foreground; spec summary). Required gates: `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation is not required by the profile (`null`), and under criterion 1 it would not apply, since the story changes no production code file.

## Run decisions

- Before and after: terminal screenshots (decision 4) of the screens in decision 9, target `mission-console/pull-request-url.mjs`, on this machine in the story worktree. Before reference: base `073e06e`, captured right after approval and before any change; `timings-before.md` holds the scout's numbers. Each command runs in its own terminal window and only that window is captured, never the whole desktop. The whole-suite dry run takes about 15 minutes of one test runner. The before captures run before the `.gitignore` change exists, so the worker removes anything Stryker leaves (`.stryker-tmp/`, `reports/`) before the test author starts.
- Architecture diagram: none (decision 5).

## Out of scope

- `skills/ai-sdlc-setup/` (SKILL.md, schema, example, preflight): decision 8. Setup keeps recommending `npx stryker run --mutate {files}`.
- A Stryker config file, a score threshold and a concurrency setting: decisions 3, 6 and 7.
- Code that computes `{tests}`: the agent substitutes it, as it does `{files}` and `{base}`.
- `command-center/` and `mission-console/` code: five bug stories may start there.
- The owner's profile: the owner saves the new gate in setup after merge.

## Plan critique

The profile does not authorize cross-model sharing, so no second provider reviewed this plan. I re-read it against the brief and the code: every decision the brief left open has an answer, criterion 1 covers each of decisions 1, 2, 3 and 10, and the one file outside phase 4 that this story changes is `.gitignore`.

## Context pack

### Files and entry points

- `skills/ai-sdlc/SKILL.md:112`: phase 4 says only "`mutation`: replace `{files}` with the changed production files and run it on those only." Lines 114 and 116 define the pass rule (every surviving mutant on a changed line goes to a test author; hand mutation when the tool cannot run) and line 118 forbids changing a gate's command outside setup.
- `skills/ai-sdlc-setup/SKILL.md:66`: Repository question 3 recommends `npx stryker run --mutate {files}` (JS/TS) or `dotnet stryker --mutate {files}` (C#) and defines `{files}`. Line 113 skips `mutation` in the default-branch check "which needs changed files". The "Change an answer" table (line 86) ties Mutation testing to the Stryker install question.
- `skills/ai-sdlc-setup/assets/profile.schema.json:70`: the `gates` description defines `{files}` and `{base}`. Placeholders are free text; nothing validates them.
- `skills/ai-sdlc-setup/assets/profile.example.json:26`: `"mutation": "npx stryker run --mutate {files}"`.
- `skills/ai-sdlc-setup/scripts/preflight.mjs:137,244`: Stryker is "found" on PATH or in `node_modules/.bin`; a gate "uses" Stryker when its command contains `stryker`. No code substitutes any placeholder: the agent does.
- `skills/ai-sdlc-setup/scripts/preflight.test.mjs`: tests the schema (`the example profile satisfies the schema`, line 40) and reads skill text through `skillText` (line 546), the pattern a red test on new skill text would use.

### Rules that apply

- `AGENTS.md`: `node --test` before committing (foreground; spec summary, not TAP); no package dependencies unless a story adds them deliberately; no comments in source files (comment ratchet); no owner names or private words in tracked files; ADR under `docs/adr/` only for a reason the code cannot show (next free number today 0033, taken at publish time).
- Profile: required gates `node --test` and gitleaks on `origin/main..HEAD`; mutation is `null` until this story merges, and the owner saves the new gate in setup afterwards. Never write the profile.
- Team rule: reply to every pull request comment before resolving it.
- Stay out of `command-center/` and `mission-console/` code: five bug stories may start there. Reading and measuring there is fine.

### Commands

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs`.
- Full: `node --test` (CI also runs `node e2e/run.mjs`, unaffected here).

### Measurements (today, this machine, 16 cores, Node 24.18, Stryker 10.1.1 global)

- Full suite: 1007 tests, 46 test files, 666 s (`full-suite.log`).
- Target: `mission-console/pull-request-url.mjs` (changed in c0255fd, PRURL-1), 102 mutants.
- Gate as setup recommends it today, `npx stryker run --mutate {files}`: Stryker's default runner is `npm test`; with no `package.json` it cannot start. The working form needs `--testRunner command --commandRunner.command "node --test"`.
- Before, full suite under Stryker (`stryker-full-dryrun.log`): the initial run alone took 889 s (one full suite in the sandbox). It failed 3 tests (comment ratchet, maintainer skills, private details) only because my scratch copy had no `.git`; in a real worktree the sandbox sits inside the checkout and finds it. Estimate for the mutants: 102 × 666–889 s is 19–25 h with one runner; each `node --test` already uses every core, so 15 parallel runners shorten it far less than 15×. Fair estimate: several hours per file, and `store.mjs` has several hundred mutants.
- After, sibling test only, `--commandRunner.command "node --test mission-console/pull-request-url.test.mjs"`, concurrency 4: 13 s, score 89.22% (91 killed, 11 survived: 8 regex, 1 block, 1 conditional, 1 method) (`stryker-focused-sibling.log`).
- After, sibling plus the tests of the two direct importers (`pull-request-store`, `store`, `watcher`, `watcher-hosts`), concurrency 4: 475 s, score 94.12% (59 killed, 37 timed out, 6 survived: 4 regex, 1 conditional, 1 method) (`stryker-focused-importers.log`). The five files take 10 s plainly; the 37 timeouts (mutants that hang `store.test.mjs`) cost most of the 475 s.

### Facts for the {tests} decision

- 20 of 47 production `.mjs` files have a sibling `foo.test.mjs`. Of the 27 without one, 22 are `e2e/` and `adapters/copilot/extension.mjs` (no `node --test` test imports them); `mission-console/console.mjs`, `jarvis.mjs`, `is-main.mjs`, `media.mjs` and `readiness-sync/check-story.mjs` are reached only through other tests.
- Test files whose static import graph reaches the file: 14 of 46 for `pull-request-url.mjs` (includes `serve.test.mjs`, `supervisor.test.mjs`), 13 for `store.mjs`, 2 for `preflight.mjs`. Static imports miss tests that spawn a module as a child process (`jarvis.mjs`, `console.mjs` are run that way).
- Stryker's `thresholds.break` (a failing score) is a config-file option only; there is no CLI flag. Without it Stryker exits 0 whatever the score, so the pass rule today is the skill's "no survivor on a changed line", read from the report.
- Stryker writes `.stryker-tmp/` and `reports/` into the working directory; `.gitignore` lists neither, so a gate run leaves the worktree dirty (Command Center's clear refuses a dirty worktree).

### Similar earlier changes

- 5ae55b6 (#14) added the `{base}` placeholder: the same four files (setup SKILL, example, schema, ai-sdlc SKILL), no test. This story follows that shape plus a red test on the new text.
- SETUP-1 spec (`docs/specs/story/setup-1-rerun-setup-changes-answers.md`) owns the Change-an-answer table.

### Risks

- A test file name list can be long; on Windows a command line caps at 32767 characters.
- `{tests}` empty (no sibling, no changed test) would make `node --test` run the whole suite silently, the slow case this story removes.
- Focused tests kill fewer mutants than the full suite: the 11 survivors above may be killed by `store.test.mjs` or `watcher-hosts.test.mjs`; a focused gate can report survivors the full suite kills, sending extra work to a test author.
- Concurrent test runners and tests that open ports or temp databases can collide.
