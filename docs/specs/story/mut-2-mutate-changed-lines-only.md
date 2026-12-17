# MUT-2: The mutation gate mutates only the lines a story changed, and a run that proves nothing is not a pass

Work item: none (console story MUT-2). Branch `story/mut-2-mutate-changed-lines-only`, base `9700aae`. Spec: `docs/specs/story/mut-2-mutate-changed-lines-only.md`.

## Problem

Phase 4 passes whole changed files to the mutation tool, although only survivors on changed lines count. For LPR-1's change to `mission-console/store.mjs` that is 1970 mutants instead of 276. Two kinds of run also look like a pass and are not:

- A run with no mutants exits 0: a mistyped range, a list split by spaces, an empty list.
- A run of timeouts. Stryker counts a timeout as caught. Today's command on LPR-1's ranges reported 100% with 274 of 276 mutants timed out; with a 120 s limit, 39 of the 276 survived.

## Settled decisions

1. `mut2-placeholder`: a new placeholder `{ranges}` holds the changed lines; `{files}` still means whole changed files. The setup skill, profile schema and example define `{ranges}`, and setup recommends it for JavaScript and TypeScript.
2. `mut2-ranges-how`: the worker works the ranges out from `git diff -U0 {base}...HEAD`, by text in phase 4. No script.
3. `mut2-boundary`: a range grows to the whole multi-line expression or statement a changed line is in, never to a block or function body.
4. `mut2-survivor-line`: a survivor is on a changed line when its span covers one.
5. `mut2-zero`: a run with no mutants is never passing; four readings (acceptance criterion 5).
6. `mut2-unmutated-line`: the owner's command adds the `json` reporter. A changed line of code with no mutant is mutated by hand; a line holding only an import, an export or a declaration without a value is listed instead. With no such report, the worker says the check was not made.
7. `mut2-deletion`: a hunk that only removes lines is skipped and listed.
8. `mut2-timeouts`: every timed-out mutant is rerun with fewer runners and a limit at least three times the unmutated time. Only one that times out again counts as caught. Phase 4 allows those two flags without a profile change.
9. `mut2-command`: the owner's command sets a 120 s timeout and keeps the default runners.
10. `before-and-after`: none.
11. `diagram`: none.
12. `mut2-scope`: tests extend `skills/ai-sdlc/mutation-gate-docs.test.mjs`, no ADR; the hand-mutation paragraph, a Stryker config file, score thresholds and `{tests}` stay as they are.
13. `mut2-edges`: the seven follow-on cases.
   - a. Setup's recommended command and the example also name `clear-text,progress,json` reporters, following decision 6. No timeout is recommended there.
   - b. An empty `{ranges}` while `{files}` names a file means the story only removed lines or renamed files. It is reported as not applicable, with those hunks or files listed (from decisions 5 and 7).
   - c. If 0 mutants were made and every changed line of code is one that decision 6 only lists, the gate is not applicable.
   - d. A tool that cannot set runners or a time limit: the timed-out mutants are made by hand under the existing paragraph.
   - e. When looking for a changed line with no mutant, a mutant of a whole block or function body does not count as covering it. Otherwise a whole-file run would hide every such line.
   - f. A multi-line statement that holds a block grows only to the part outside the block, such as an `if` to its condition.
   - g. The story is checked by dry-running the new wording on LPR-1's store.mjs change (criterion 11).
14. `mut2-review-rewording`: the owner agreed to review fixes F1 to F5. Criteria 3, 6, 7 and 9 word decisions 2, 6, 8 and 13a as amended; where they differ, the criteria govern.
15. `mut2-r2-rewording`: the owner agreed, as worded, to the second review fixes: criterion 6 says how to hand-mutate a line with no operator, condition, literal or call (R2-1), and decision 14 records the amended wording (R2-2).

The command the owner saves in setup after merge (the owner's step; no worker writes the profile):

`stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --timeoutMS 120000 --mutate "{ranges}"`

Until then the saved command still says `{files}` and mutates whole files. Other repositories that use StrykerJS need the same step.

## Design

### skills/ai-sdlc/SKILL.md (phase 4)

The `mutation` bullet becomes a lead line and six sub-bullets, worded as in acceptance criteria 1 to 7. Two existing sentences move into them unchanged: the one defining `{tests}` and the one on reverting guarded wording. The closing paragraph of phase 4 gains the exception in criterion 8. The hand-mutation paragraph does not change.

### skills/ai-sdlc-setup/SKILL.md, assets/profile.schema.json, assets/profile.example.json

Define `{ranges}` beside `{files}` and recommend it for StrykerJS, worded as in criterion 9.

### skills/ai-sdlc/mutation-gate-docs.test.mjs

The assertions whose sentences change follow the new wording, and each new sentence gets one. No comments.

## Acceptance criteria

In `skills/ai-sdlc/SKILL.md`, phase 4, the `mutation` bullet says:

1. Lead: "`mutation`: run the profile's command on the lines this story changed, never lines a merge brought in. Commit the story's work first, because `git diff {base}...HEAD` sees only commits."
2. Placeholders: "Replace each placeholder the command contains. `{files}` is the production files the story changes, each whole, as `git diff {base}...HEAD` names them. `{ranges}` is the lines the story changes in those files, as `path:start-end` items separated by commas with no spaces, for a tool that takes line ranges, such as StrykerJS. With `{files}`, the tool mutates whole files and only the changed lines count." The `{tests}` sentence follows unchanged, then: "A command without `{tests}` is run on `{files}` or `{ranges}` alone."
3. Ranges: "To work out `{ranges}`, run `git diff -U0 -M {base}...HEAD` with no path filter, because naming only a renamed file's new path makes git show all of it as added, and read the hunks of the production files. A hunk header `@@ ... +start,count @@` gives `path:start-end`, where end is start + count - 1; a missing count means 1. A hunk whose count is 0 only removes lines: leave it out and list it in the verification notes. When a changed line is part of an expression or statement that spans several lines, grow the range to all of it, but never to a block or a function body; a statement that holds a block grows only to the part outside it, such as an `if` to its condition. A tool drops, without saying so, a mutant that is not wholly inside one range. Put the list in quotes: PowerShell turns unquoted commas into spaces, and the tool then matches no file."
4. Nothing to run: "When the story changed no production code file, `{files}` and `{ranges}` are empty and the gate does not apply: report mutation as not applicable, naming the changed files, never as passing. When `{files}` names a file and `{ranges}` is empty, the story only removed lines or renamed files: do not run a command containing `{ranges}`, and report mutation as not applicable, listing those hunks or files." The empty-`{tests}` sentence and the guarded-wording sentence stay as they are.
5. No mutants: "A run that made no mutants is never passing, whatever its exit code. When the tool warns that a pattern matched nothing, or instruments fewer files than the command names, the command is wrong: correct it and rerun, and until then report the gate as not run. When it made 0 mutants and every changed line holds no code, only comments or blank lines, report mutation as not applicable, naming the lines. When it made 0 mutants and a changed line holds code, mutate that line by hand as below, unless the next point only lists it."
6. Unmutated lines: "When the run writes a JSON report, use it to find each changed line of code that no mutant covers, not counting a mutant of a whole block or function body, and mutate that line by hand as below. A line that holds only an import, an export, a declaration without a value, or, with no operator, condition, literal or call, only punctuation, a block keyword such as `else` or `try`, or a function or class signature, is listed instead, because it holds nothing to change by hand or breaking it fails every test and shows nothing; when every changed line of code is such a line and the run made 0 mutants, report mutation as not applicable. A line to mutate by hand that holds no operator, condition, literal or call, such as `return total;` or `break;`, has its statement removed or one value replaced, in place of the change named below. With no JSON report, say in the verification notes that this check was not made."
7. Timeouts and survivors: "A tool counts a timed-out mutant as caught, but on a loaded machine unmutated code times out too. Rerun every mutant on a changed line that timed out, by its own lines where the tool takes them, with fewer runners and a time limit at least three times what the tests take unmutated with that many copies running (for StrykerJS, `--concurrency` and `--timeoutMS`). Of these, only a mutant that a test kills on the rerun or that times out again counts as caught, and until the rerun the run is not a result. When the tool cannot set these, make those mutants by hand as below. Read surviving mutants from the tool's clear-text output and list each one on a changed line, with its file, line and mutator, in the verification notes. A survivor is on a changed line when its span covers one, even if it starts on an unchanged line. No mutation score passes or fails a story."
8. Phase 4's last sentence reads: "Do not add a gate's tool or change a gate's command on your own, beyond the runner and time-limit flags of a timeout rerun; that is a profile change through `ai-sdlc-setup`."
9. Setup defines the placeholder in every file that restates `{files}`:
   - `skills/ai-sdlc-setup/SKILL.md`, question 3: "Recommend Stryker on what the story changed where it supports the language (`npx stryker run --reporters "clear-text,progress,json" --mutate "{ranges}"` for JavaScript and TypeScript, `dotnet stryker --mutate {files}` for C#). `{files}` is replaced with the changed production files at run time, and `{ranges}` with the lines changed in them, as `path:start-end` items separated by commas; use `{ranges}`, in quotes, only with a tool that takes line ranges."
   - `assets/profile.schema.json`, `gates`: "{files} is replaced with the changed production files, {ranges} with the lines changed in them as path:start-end items separated by commas (for a tool that takes line ranges), and {base} with the remote default branch the story was cut from, such as origin/main."
   - `assets/profile.example.json`: the mutation command is setup's recommended JavaScript command.
10. `skills/ai-sdlc/mutation-gate-docs.test.mjs` checks criteria 1 to 9, fails on base `9700aae` first, and each guarded passage reverted in a scratch copy makes it fail.
11. In a scratch clone at `423b5c6`, ranges worked out by criterion 3 for `mission-console/store.mjs` against `423b5c6^`, run with `--dryRunOnly`, instrument 1 source file with 276 to 349 mutants (whole file: 1970). The whole file is not run. The count goes in the verification notes. The scout's widened counts were 292 and 298.
12. `node --test` passes, comment ratchet included. No file under `command-center/` or `mission-console/` changes, and no profile is written.

## Test level

Unit tests on text, the lowest level that shows the change: no program reads the placeholders, agents substitute them. The test author extends `skills/ai-sdlc/mutation-gate-docs.test.mjs` first, red on base. Focused: `node --test skills/ai-sdlc/mutation-gate-docs.test.mjs`. Full: `node --test`, in the foreground. Required gates: `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: the story changes no production code file, so it is reported as not applicable, naming the changed files, with the guarded passages reverted as criterion 10 says.

## Run decisions

- Before and after: none (decision 10).
- Architecture diagram: none (decision 11).

## Out of scope

- The owner's profile, and the profiles of other repositories.
- A helper script, a Stryker config file, a score threshold, `{tests}`, an ADR.
- The hand-mutation paragraph, including its own "a timeout counts as caught".
- Faster tests: at run B's rate, all nine LPR-1 files would take about an hour (extrapolated).
- `dotnet stryker`'s `--since` and character spans: not installed here, not tried.
- Issue #55, which waits behind this story.

## Plan critique

The profile does not authorize cross-model sharing, so no second provider reviewed this plan. I checked each answer against a criterion: 1 in 2 and 9; 2 and 3 in 3; 4 and 8 in 7 and 8; 5 in 4, 5; 6 in 6; 7 in 3 and 4; 9 in the command above; 12 in 10 and Out of scope; 13 in 3, 4, 6, 7, 9 and 11. `git grep` finds `{files}` restated in skill text only in the files criteria 1 to 9 name; `preflight.test.mjs` uses it as sample data and stays.

## Context pack

### Files and entry points

Base 9700aae (HEAD = origin/main, clean). Measured 2026-11-30 on this machine (16 cores, Node 24.18.0, Stryker 10.1.1 global). Logs, JSON reports and analysis scripts are beside this file.

- `skills/ai-sdlc/SKILL.md:114`: the mutation bullet; `{files}` is whole changed files. Line 116: survivors on changed lines go to a test author. Line 118: hand mutation when the tool "cannot run or activate a mutant on a changed line"; there a timeout counts as caught. Phase 4's last paragraph: changing a gate's command is a profile change through setup.
- `skills/ai-sdlc/mutation-gate-docs.test.mjs`: pins that bullet's sentences verbatim, so a reworded sentence changes there too.
- `{files}` is also defined as "the changed production files" in `skills/ai-sdlc-setup/SKILL.md:66` and `assets/profile.schema.json:70`; `assets/profile.example.json:26` shows a Stryker command. No code substitutes or validates placeholders; the agent does.
- Profile gate today: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters clear-text,progress --mutate {files}`. It sets no concurrency, timeout or JSON reporter. Not written by this story.

### Rules that apply

- AGENTS.md: skills say "the owner"; no comments in source; no personal or work details; run `node --test` before committing.
- Profile: gates `node --test`, gitleaks, mutation. Cross-model review is not authorized. Spec in `docs/specs`. Before and after: ask. Architecture diagram: ask.

### Commands

- Focused: `node --test skills/ai-sdlc/mutation-gate-docs.test.mjs`. Full: `node --test`.

### Similar earlier changes

- Similar: MUT-1 (`docs/specs/story/mut-1-focused-mutation-tests.md`) added `{tests}` and left setup, schema and example alone (its decision 8). #143 added the `git diff {base}...HEAD` wording.

### Risks

- With today's profile command, timeouts can make the gate pass falsely with or without line ranges.
- Reading ranges by hand from `git diff -U0` is error-prone; the bullet should show the exact command and say to quote the list.
- Stricter wording can make a story's gate slower on this loaded machine (26 min for 276 mutants).

### Measured: LPR-1 (423b5c6) on mission-console/store.mjs

24 hunks, 24 ranges, 67 changed lines. Instrument counts: **276 mutants in the ranges against 1970 in the whole file** (14%). LPR-1's nine existing changed production files: 599 against 9597 (6%); its new e2e scenario is excluded.

| Run on the ranges; `{tests}` = store.test.mjs + lesson-pr-store.test.mjs | Time | Killed | Timeout | Survived |
|---|---|---|---|---|
| A: profile command as written (15 runners by default), plus the JSON reporter | 7 min 10 s | 2 | 274 | 0 |
| B: A plus `--concurrency 4 --timeoutMS 120000` | 25 min 57 s | 237 | 0 | 39 |
| C: A plus `--timeoutMS 120000` only (15 runners); planner, same clone head | 15 min 15 s | 210 | 27 | 39 |
| Whole file | not run | | | |

**Run A's 100% is false.** Stryker counts a timeout as caught. The limit was about 20 s (1.5 x the 10 s initial run + 5 s, Stryker's defaults). Control, unmutated: 22 s for one copy, 28 s for 4 in parallel, 29 s for 8, 42 s for 15. At 15 runners even unmutated code exceeds the limit. All 39 of B's survivors were timeouts in A.

Limits of these numbers: other stories' test and Stryker runs shared the machine. A and B differ in two settings; run C (planner) changes only the timeout. C's 39 survivors are exactly B's 39, and all 27 of its timeouts were killed in B; C's stall came early, at 17 of 276, while other work loaded the machine. Files: `c15-t120.json`, `gate-c15-t120.log`. Each is one run. `{tests}` is two files, not every test LPR-1 changed, so other tests may kill some of the 39; 23 are string literals. The brief's 37 s for store.test.mjs was 10 s here alone, 22 s for both files under load. Extrapolating B's rate, the whole file takes about 3 h.

### Facts for the interview

1. **Boundary.** A node is mutated only if it lies wholly inside one range (`shouldMutate` uses `locationIncluded`; traversal uses overlap). A mutant that starts inside a range and ends outside it is dropped silently. store.mjs: 26 mutants touch a changed line but are dropped; 7 start on a changed line (one multi-line `if` body, six from a two-line `&&`/`||` expression). coordinator.mjs: 22 dropped, 16 starting on line 100, a multi-line `&&` chain. Widening each range to cover mutants that start on its changed lines: 298 for store.mjs, 739 for the nine files (+23%). Widening only to mutants spanning 6 lines or fewer, excluding blocks and arrow bodies: 292 and 691 (+15%). Blocks are the expensive case (lifecycle-model.mjs: 105 to 182).
2. **Deletion-only hunks** (`@@ -2 +1,0 @@`) have count 0 and no new lines. `20-19` is refused with exit 1. Skip them; the removed behaviour needs a hand check. store.mjs has none in LPR-1; roles.mjs has one.
3. **No mutants, exit 0.** Imports (1-3), a bare `let` (686) and a range past the end of the file all give "Instrumented 1 source file(s) with 0 mutant(s)" and a dry run. A missing file, a range without `-` and a space-separated list give "Instrumented 0 source file(s)" plus a warning. All exit 0. Six of store.mjs's 67 changed lines had no mutant; five hold code (135, 152, 171, 686, 737), one is blank (133). Clear-text output does not list killed mutants, so telling a line with none from a line whose mutants were all killed needs the JSON reporter.
4. **Merge of main.** In a scratch repository, `git diff -U0 {base}...HEAD` gave only the story's hunks after main was merged and after main moved again. Two-dot against the old base also listed main's line. After `git mv` the hunks carry the new path.
5. **Command length.** 24 ranges are 807 characters. cmd.exe accepted 6479 (180 ranges) and refused 8999 (250); Git Bash and PowerShell accepted 32399. Stryker passes `{tests}` through cmd.exe too. No issue at LPR-1's size.
6. **PowerShell quoting.** An unquoted `a:1-1,b:2-2` becomes space-separated and matches nothing (0 source files, exit 0). Quoted, it worked.
7. **Other tools.** `dotnet stryker` takes character spans (`MyService.cs{10..100}`), repeatable `-m`, and `--since:<committish>` (docs read; not installed, not run). A tool without ranges needs whole files, with survivors filtered to changed lines.

### Questions for the interview (recommendation first)

1. `{files}`: add a separate placeholder for the ranges and keep `{files}` as whole files, so existing profiles stay correct; or redefine `{files}` by tool. A new placeholder needs the owner's profile command changed in setup, and the setup, schema and example text.
2. Boundary: widen each range to the whole statement or expression the changed line is in, and hand-mutate what still has no mutant. Alternative: exact changed lines plus hand mutation.
3. 0 mutants: not applicable only when the changed lines hold no code; otherwise hand-mutate them. "0 source file(s)" or a pattern warning is a broken command, never a pass.
4. Slow tests: when timeouts dominate, rerun at lower concurrency and a higher timeout before reading the score. This reaches beyond the brief's wording, so it needs the owner's answer; so does adding concurrency, timeout or the JSON reporter to the profile command.

### Scout side effects

- All Stryker runs used a clone in the session scratchpad; the worktree is clean.
- `dotnet tool list -g` triggered .NET's first-run step, which installed an ASP.NET Core HTTPS development certificate for this user. Not trusted, not removed; removing it is the owner's choice (`dotnet dev-certs https --clean` removes every such certificate).
- The store refused `assign-worktree` while this worker was assigned (it requires no worker). The recorded branch and path already match the worktree, so nothing was released to get around it.
