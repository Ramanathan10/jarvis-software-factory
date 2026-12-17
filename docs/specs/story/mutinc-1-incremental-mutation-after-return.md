# MUTINC-1: after a passing quick gate, the next mutation run covers only the story's lines changed since that pass

Work item: #299. Branch `story/mutinc-1-incremental-mutation-after-return`, base `9d1171b`. Spec: `docs/specs/story/mutinc-1-incremental-mutation-after-return.md`.

## Problem

Every mutation run covers every line the story changed since its base, however little changed since the last passing run. A two-line review fix, or the quick gate rerun in publishing step 4 on an unchanged head, repeats the whole Stryker run (GSTAGE-1's fourth and fifth passes reran about 120 mutants with no production change). Gates take about 70% of worker time, and every return from gates since 11 December was for surviving mutants. Measured in the console history and with `git merge-base --is-ancestor`: of 23 gates runs since then that followed an earlier pass, 18 still had the last pass as an ancestor, so they could have been incremental; 5 had been rebased.

## Settled decisions

1. mutinc-rebase: when the last pass is not an ancestor of HEAD (`git merge-base --is-ancestor`), run every changed line.
2. mutinc-test-only: mutate only production lines changed since the last pass; for a test-only change, apply phase 4's existing rule: break by hand the behaviour each changed test guards and confirm it fails.
3. mutinc-full-run: per story, the owner asks Jarvis in chat or in an answer; Jarvis says so in the next gates or publishing kickoff, and that worker runs every changed line and names the request as the reason. Outside the Command Center, the owner tells the agent.
4. mutinc-pass-record: a per-worktree git ref, `refs/worktree/ai-sdlc/mutation-pass/<branch>`, moved to HEAD only after a quick gate passes. No store change.
5. mutinc-script: a script in the `ai-sdlc` skill folder prints the reason and the raw line ranges; the worker still grows ranges to whole statements and picks `{tests}`. Unit tested on throwaway repositories and mutated.
6. mutinc-run-decisions: before-and-after as command output, plus a diagram of the pass record and the full-or-incremental choice.
7. Planner, from the code: nothing reads a gates handoff's `detail` (`git grep -n "event.detail"`), so a longer mutation line breaks no reader. The Jarvis phase table row stays as it is; the lifecycle model is not involved.
8. Planner, from the code: Jarvis writes gates and publishing kickoffs (`command-center/serve.mjs` line 196), so decision 3 needs only the RUNBOOK.

9. mutinc-test-changes: every test file changed since the last pass, including a removed line or a deleted file, gets phase 4's hand-break check, whether or not production lines changed too.
10. mutinc-ref-scope: keep `refs/worktree/`; where a worker gets a new worktree (the GitHub Copilot app chooses one per session), the run is full with reason `no last pass`, and the ADR says so.

## Design

### `skills/ai-sdlc/scripts/mutation-ranges.mjs` (new)

Shaped like `skills/ai-sdlc-setup/scripts/preflight.mjs`: exported functions, a main guarded by `isMain` that only parses arguments and prints what an exported `format` function returns, so tests assert every printed word in process. Run as `node <this skill>/scripts/mutation-ranges.mjs ...` in the story's checkout.

`ranges <base> [--full <reason>]` prints:

- `run: full (<reason>)` or `run: incremental from <last pass> to <head>`, heads as full 40-character SHAs. Reasons: `no last pass`; `last pass <sha> is not a commit`; `last pass <sha> is not an ancestor of <head>`; `no branch checked out`; the `--full` text.
- `ranges: <path:start-end,...>`. Full: every added or changed line of `git diff -U0 -M <base>...HEAD`. Incremental: every line that either `git blame HEAD ^<last pass> ^<base>` names (a commit after the last pass that the base does not hold) or `git diff -U0 -M <last pass> HEAD` adds and `git blame HEAD ^<base>` attributes to the story, so lines a merge of main brought in never appear and a file that repeats lines, where blame and the diff place a new copy on different lines, never loses one; and where a removal since the last pass sits next to a story line by the diff against the base or by blame, that line, so a deletion inside a statement the story added brings the statement back. Every file; the worker keeps the production files. Both ends written, as `path:20-20`.
- `lines: <count>` of those raw ranges.
- `removed: <path:after-line,...>`: removal-only hunks of the story (full), or removals since the last pass next to a story line (incremental). A removal of main's never appears.
- `changed: <paths>` (incremental): every file with a hunk since the last pass whose own story patch differs between the last pass and HEAD (the added and removed lines of `<base>...<last pass>` and `<base>...HEAD` for that file, line numbers left out). Any story edit since the pass counts, including a removal, a deleted file and an edit to a file main also touched; lines main alone brought in leave a file out.

`record` moves the ref to HEAD with `git update-ref`; the ref name lives only in this file. A `<base>` that is not a commit exits non-zero and prints no ranges.

Probe (git 2.55, throwaway repository; a critique seat repeated it from the main worktree): a `refs/worktree/` ref is invisible from other worktrees, keeps its commit through `git gc --prune=now`, and goes away with `git worktree remove`.

### `skills/ai-sdlc/SKILL.md` phase 4

- New sub-bullet after the placeholders one: run `node <this skill>/scripts/mutation-ranges.mjs ranges {base}` (`--full "<reason>"` when the owner asked for a full run) and take `{ranges}` from its `ranges:` line. The "To work out `{ranges}`" sentence keeps its rules (no path filter, `+start,count`, count 0 listed, growing, both ends, quoting), reworded so the script does the hunk arithmetic and the worker the growing and quoting.
- `{files}` names the production files on the `ranges:` line; with `{files}`, only survivors on the `ranges:` lines count.
- `{tests}` keeps today's rule: the test beside each production file in `{ranges}` and every test file the story changed.
- Decisions 2 and 9: every test file on the `changed:` line, including one that lost lines or was deleted, gets the hand-break check of the not-applicable sub-bullet, whether or not production lines changed too.
- Results of an incremental run: nothing on `changed:` and nothing on `ranges:` reports "passing: nothing changed since the last pass <sha>, at <head>"; a production file on `ranges:` runs the command on those files, and the result follows its survivors and the hand-breaks, with a removal in another file only listed; with no production file on `ranges:` the command never runs, a passing hand-break on `changed:` is passing, and with no test file on `changed:` but a production file on it (a removal) mutation is not applicable and nothing records; only files that are neither production nor test code on `changed:` (docs, skill text) report "passing: no code changed since the last pass <sha>, at <head>". A passing result is recorded.
- After every gate in a quick gate passes, in phase 4 or publishing step 4, run `mutation-ranges.mjs record` before the handoff. A survivor not explained under the equivalent-mutant rule (line 139), a failing gate, a gate not run, or mutation reported not applicable moves nothing. Explained survivors and caught hand mutations count as passing. `record` stores HEAD when it runs, so the worker notes `git rev-parse HEAD` before running `ranges` and records only while HEAD is still that head; after a later commit, such as a dead-code removal, `ranges` and the mutation run again first.
- Line 143: the mutation result also says full or incremental, both heads or the full run's reason, how many lines `{ranges}` held after growing, and the minutes the mutation run took.

### `skills/pull-request/SKILL.md` step 4

"The quick gate is the profile's required gates and quick checks." gains ", run as phase 4 of `ai-sdlc` says, including recording a pass".

### `skills/jarvis/RUNBOOK.md` kickoff template

New bullet: when the owner asks for a full mutation run, Jarvis records it as an `activity` if it came in chat, and every gates and publishing kickoff quotes it and tells the worker to pass it as `--full`, until a `handoff` or `pr-opened` reports a passing full run for that request.

### `docs/adr/` (number at publish time; 0051 free today)

Why the last pass is a git ref and not a store field or handoff text, and its scope: per worktree, so a worker given a new worktree, as on the GitHub Copilot app, runs in full with reason `no last pass` (decision 10).

### Files that keep their text

The phase still ends with `handoff`, `return-to-build` or `return-to-testing`. Unchanged, pointing to phase 4: `skills/jarvis/SKILL.md` line 75 ("naming the stage and head"), `skills/jarvis/BACKGROUND.md` line 11 ("check its evidence against that phase's gate in the `ai-sdlc` skill"), `mission-console/README.md` line 151. `skills/ai-sdlc-setup/SKILL.md` line 68 and the `gates` description in `skills/ai-sdlc-setup/assets/profile.schema.json` define the placeholders ("`{ranges}` with the lines changed in them"); which lines is phase 4's to say, so they stay. `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md` do not describe mutation ranges.

## Acceptance criteria

1. With no ref, `ranges <base>` prints `run: full (no last pass)` and the lines `git diff -U0 -M <base>...HEAD` gives, a renamed file's changed lines only.
2. After `record` at H1 and a commit changing one more line, it prints `run: incremental from <H1> to <HEAD>` with only that line.
3. After a merge of the base that adds and removes lines, none of the base's lines appear on `ranges:`, `removed:` or `changed:`.
4. A rebased branch gives `run: full (last pass <sha> is not an ancestor of <head>)`; a ref naming a non-commit gives `run: full (last pass <sha> is not a commit)`; a detached HEAD gives `run: full (no branch checked out)`.
5. `--full "<reason>"` gives `run: full (<reason>)` with a valid last pass.
6. A ref recorded for one branch is never read on another; branch names with `/` work.
7. HEAD equal to the last pass gives an incremental run with empty `ranges:` and `changed:` and `lines: 0`.
8. A test file changed, losing a line, or deleted since the last pass is on `changed:`.
9. A line deleted since the last pass inside lines the story added brings its neighbouring story lines onto `ranges:` and the hunk onto `removed:`.
10. A base that is not a commit exits non-zero and prints no ranges.
11. Phase 4 states the script call, `{files}`, `{tests}`, the `changed:` hand-break, the nothing-changed passing result and the `record` rule as in Design, each pinned in `mutation-gate-docs.test.mjs` and shown to fail when its passage is reverted. The reworded "To work out `{ranges}`" pin is updated in the same commit.
12. Line 143 asks for full or incremental, both heads or the reason, the line count and the minutes.
13. `skills/pull-request/SKILL.md` step 4 and the RUNBOOK carry the wording in Design.
14. Guards, green on the base: the files under "Files that keep their text" keep the quoted text; the new files carry no comments and are staged before tests run.

### Routes back into the quick gate

| Route | Last pass |
|---|---|
| `return-to-testing` from gates (survivors) | kept; the failed run does not move it |
| `return-to-build` from gates (failing gate) | kept |
| `return-to-build` from review, comparison, publishing, ci, merge, pr-review | kept; full when the build rebased past it |
| `replan` | kept |
| Publishing step 4, head unchanged | kept; "passing: nothing changed" |
| Publishing step 3 merged | kept, still an ancestor: incremental, main's lines left out |
| Publishing step 3 rebased | kept, not an ancestor: full |
| Owner asks for a full run | kept; `--full` until a full run passes |

Each route is a test in `mutation-ranges.test.mjs`, by the git state it leaves.

## Test level

Unit tests in `skills/ai-sdlc/scripts/mutation-ranges.test.mjs`, calling exported functions in process (phase 2: a child process hides code from Stryker) against throwaway repositories in `mkdtemp` folders, removed in one `t.after` hook, committing as "Factory Test" with `-c user.name -c user.email` as `preflight.test.mjs` does. One per criterion 1-10 and route; one runs the main through `node` only to check it wires `format`. Docs tests in `skills/ai-sdlc/mutation-gate-docs.test.mjs` for 11-14. Focused: `node --test skills/ai-sdlc/scripts/mutation-ranges.test.mjs skills/ai-sdlc/mutation-gate-docs.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs skills/pull-request/final-gate-docs.test.mjs`. Quick gate: `node affected-tests.mjs`, gitleaks, Stryker on the script's ranges. Local final check in publishing: `node e2e/run.mjs`, then the Tests pipeline.

## Run decisions

- Before and after (`comparison` true): command output on this machine. A throwaway story repository: a base, a story commit changing lines 5 and 20 of one file, a pass at that head, then a fix changing line 20 again. Before, captured right after approval from base `9d1171b`: today's phase 4 procedure, `git diff -U0 -M <base>...HEAD`, gives lines 5 and 20. After: `mutation-ranges.mjs ranges <base>` prints `run: incremental` with line 20 only; a rebased copy prints `run: full`.
- Architecture diagram: the pass record (recorded after a passing quick gate, kept on every route back) and the full-or-incremental choice (no last pass, not a commit, not an ancestor, owner asked, otherwise incremental).

## Out of scope

- The survivor loop before a story's first pass: a failed run never counts, so those runs stay full.
- `e2e/run.mjs` (SUMM-1) and `command-center/*.browser.test.mjs` (HOOKS-1).
- The store, `roles.mjs`, the Jarvis phase table, the profile schema and setup.
- Past Stryker run times, which no handoff recorded.

## Plan critique

Two Claude seats, each given the issue's Done-when list, the constraints and this plan separately (cross-model review is off; no second provider reviewed it). Changed after their findings:

- Both: explained survivors count as a pass; "survivors" alone blocked `record` forever.
- Both: nothing changed since the pass is a passing result, not "not run", which phase 4 and the publishing gate read as not passing.
- Both: tests that lost lines or were deleted since the pass were invisible; `changed:` now lists them. The owner chose the hand-break check for each of them (decision 9).
- Seat A: incremental `{tests}` keeps every test the story changed, so a test changed before the pass still runs.
- Seat A: removals of main and removals inside a story statement (criteria 3, 9).
- Seat A: GitHub Copilot app sessions get their own app-chosen worktree, so a per-worktree ref may not reach the next worker; the owner accepted full runs there (decision 10).
- Both: the owner's full-run request lasts until a full run passes.
- Seat B: `{files}` commands get an incremental rule; formatting is an exported function so Stryker sees it; the reworded pin is listed; tests set a commit identity.
- Not changed: seat B asked to diff against the old commit after a rebase; decision 1 settled that.

## Context pack

Story: GitHub issue #299, "Mutation runs after a return cover only the lines changed since the last pass". Branch `story/mutinc-1-incremental-mutation-after-return`, base origin/main `9d1171b`. Scouted read-only on that base, 13 December 2026.

### Summary

- No code computes `{ranges}` or `{tests}` today. Each worker works them out by hand from the text of `skills/ai-sdlc/SKILL.md` phase 4 (lines 131-137): `git diff -U0 -M {base}...HEAD`, hunk headers turned into `path:start-end`. Every run covers every line the story changed since its base, whatever passed before.
- Stryker runs in the `gates` phase, not the `mutation` phase. The gates worker runs test, secrets and mutation in one turn and puts the Stryker result in the gates `handoff` (gates to mutation). The `mutation` phase turn takes about a minute and only cites that handoff ("Mutation covered by the gates handoff (event N), head X"). Across 30 stories since 4 December, the mutation phase took 0-6 minutes per run except one 53-minute STEPS-1 run.
- A passing run leaves two events that name a head, both as free text in `detail`: the gates `handoff` (event `phase` = `mutation`) and the mutation `handoff` (event `phase` = `review`). The store keeps no head on either: the field list gives `handoff: ['detail', 'command', 'seen']` (`mission-console/store.mjs` line 70), and the case at 554-556 keeps only `detail` as the event text. A failed run leaves `return-to-testing` (survivors) or `return-to-build` (failing gate) from `gates`, and no head.
- A worker sees only the last 10 events in `handover` (`store.mjs` 855, `withHistory(story, 10)`) and 40 per story in `snapshot` (`withHistory(story, 40)`). After a review return the last passing handoff is usually more than 10 events back, and after several returns it can be more than 40. The full history is readable through `GET /api/history?story=ID` on the Command Center (`command-center/console-service.mjs` 242-243) and `store.history(id)`; the console CLI (`mission-console/jarvis.mjs`) has no history command.
- Workers already notice the waste: GSTAGE-1's fourth and fifth gates handoffs say "No production code changed since the previous pass on b37634e" and still reran all ~120 mutants.

### How a return reruns mutation today (unchanged code)

Phases: building, gates, mutation, review (`store.mjs` transitions 16-17). Routes back into gates:

| Route | Event | Next mutation run today |
|---|---|---|
| Survivors on the gates run | `return-to-testing` from gates or mutation | test author adds tests, red, build, gates: full rerun on every story line |
| Failing gate (test, secrets) | `return-to-build` from gates | build, gates: full rerun |
| Review findings | `return-to-build` from review (counts `reviewRounds`) | build, gates: full rerun; a review return also rebases onto origin/main when it moved (phase 3, line 121) |
| Comparison, publishing, ci, merge, pr-review findings or conflicts | `return-to-build` | build, gates: full rerun |
| Replan | `replan` | planning onward: full rerun |

Gates runs per story since 11 December (minutes in `gates`, P = handoff, T = return-to-testing, B = return-to-build), read-only from the live console database:

- BLAUNCH-1: T60 P147 P185 T42 P137 T73 P99 P108 T52 P195 P177
- ADOPIPE-1: T37 T108 P23 T83 P71 P77 P20 P20 P21
- RELOAD-1: T346 T363 P185 P196
- EPERM-1: T91 P121 P178 P154
- GSTAGE-1: B30 P84 T26 P56 P55 P45 P45 P25
- OWNANS-1 P234 P44 P114; STALEW-1 P58 P85 P46; HWAKE-1 P232

Those times include `node affected-tests.mjs --e2e`, which GSTAGE-1 has since moved to the final gate. How much of each is Stryker is not recorded anywhere; see Risks.

Of 11 survivor returns (T) above, 5 come after an earlier pass (BLAUNCH-1 T42, T73, T52; ADOPIPE-1 T83; GSTAGE-1 T26). Only those would shrink under the issue's rule that a failed run never counts as the last pass. The other 6 have no earlier pass and stay full runs.

### Files and entry points

- `skills/ai-sdlc/SKILL.md` phase 4, line 131 (the `mutation` bullet) and line 132-133 (`{files}`, `{ranges}`, `{tests}` and how to work out `{ranges}`); line 134 (not-applicable cases); line 143 (what the handoff names: stage and head). The only statement of how ranges are chosen.
- `skills/ai-sdlc/mutation-gate-docs.test.mjs`: pins phase 4 sentences word for word (`says(skill, ...)` with whitespace collapsed). Any rewording of lines 131-137 must update these pins in the same change.
- `skills/ai-sdlc-setup/gate-stages-docs.test.mjs`: pins the phase 4 section ("## 4. Required gates and mutation testing") for the quick-gate split.
- `skills/jarvis/SKILL.md` line 75: phase table row for gates and mutation ("`handoff` with each gate's and quick check's command and result in the detail, naming the stage and head"). Backticked words there are read as store events by the lifecycle model.
- `skills/jarvis/BACKGROUND.md` line 11: background Jarvis checks a handoff's evidence against the phase's gate in `ai-sdlc`.
- `mission-console/store.mjs`: `handoff` (554-556) keeps `detail` and `command`; `handover` (848-856) returns 10 events; `history` (822-826) returns all.
- `mission-console/jarvis.mjs`: CLI commands `serve|record|snapshot|pending|handover|ack|watch|watch-once|wait|wait-any`; no `history`.
- `command-center/console-service.mjs` 242-243: `GET /api/history?story=ID`.
- `mission-console/README.md` line 151: `handoff` row ("Provide `command` for verified red, build, gate, or mutation checks, and put each result in `detail`").
- `skills/ai-sdlc-setup/SKILL.md` line 68 and `assets/profile.schema.json`, `assets/profile.example.json`: where `{ranges}` is introduced to the owner. The profile command for this repository already uses `{ranges}` and `{tests}`; it needs no change.
- Readers of `event.detail` (AGENTS.md rule): coordinator, supervisor, `serve.mjs`, `clear.mjs`, dashboard. None reads a gates or mutation handoff's detail today (`git grep -n "event.detail"` to confirm at build time). A new fixed phrase in that detail would have a new reader (the next gates worker), not change an old one.

### Rules that apply

- AGENTS.md: no comments in source (comment ratchet); `node affected-tests.mjs` before committing, never bare `node --test` as the gate; `git add` new files under a skill before tests; harness-neutral store and Command Center; a store, `roles.mjs` or Jarvis phase table change goes through the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); a change to how a phase ends updates every file AGENTS.md lists together; a change to event `detail` text is checked against its readers; private details test.
- An event's `phase` is the phase after the event: the gates pass is a `handoff` with `phase: 'mutation'`, the mutation pass a `handoff` with `phase: 'review'`.
- `skills/ai-sdlc/SKILL.md` phase 1: a criterion that depends on an absent value lists every form (no earlier pass, head not in history, malformed head, skipped run); added state kept across steps lists every route back and whether it is kept or cleared (the table above).
- Kickoff: prefer reading the last passing head from existing handoff events over a new store field; ADR only if the change needs a reason the code cannot show, numbered at publish time (next free today: 0051).
- Profile: quick gate `node affected-tests.mjs`, gitleaks, Stryker with `{ranges}` and `{tests}`; final gate `node e2e/run.mjs` then the Tests pipeline; review seats Claude only; review round limit 3; reply to every PR comment before resolving.
- Repository merges by squash or rebase only.

### Commands

- Focused: `node --test skills/ai-sdlc/mutation-gate-docs.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs` (plus the test file of any script or CLI the story adds).
- Quick gate: `node affected-tests.mjs` (foreground), `gitleaks git --no-banner --log-opts=origin/main..HEAD`, Stryker as the profile gives.
- Final gate: `node e2e/run.mjs`, then the Tests workflow.
- Lifecycle model only if `store.mjs`, `roles.mjs` or the Jarvis phase table change: see `.agents/skills/verify-story-lifecycle/SKILL.md` (slow; memory says reproduce transitions with a throwaway `openStore` script first).

### Probes

- Git, throwaway repository (scratchpad, not the factory): story commits change lines 5 and 20; pass recorded at H1; a later commit changes line 20 again. `git diff -U0 H1 HEAD` shows only `@@ -20 +20 @@`. After main changes line 1 and the story rebases, `git merge-base --is-ancestor H1 HEAD` fails, `git cat-file -e H1` still succeeds, and `git diff -U0 H1 HEAD` shows `-1 +1` (main's line) and `-20 +20`. Intersecting with the story's own hunks (`main...HEAD`: 5 and 20) leaves 20. So: "head in history" is testable with `merge-base --is-ancestor`; after a rebase the old head's tree is usually still readable, and intersecting with `{base}...HEAD` keeps main's lines out. Both diffs' `+start,count` refer to HEAD's line numbers, so the intersection is per file, per line.
- Stryker 10.1.1 is installed (`npx stryker --version`).

### Similar earlier changes

- GSTAGE-1 (#295, PR #300): split the quick and final gates; rewrote phase 4's opening and the gate-stages docs tests. It left incremental mutation out at the owner's choice.
- Mutation ranges (`{ranges}`) were added earlier with `mutation-gate-docs.test.mjs`; the setup skill and profile schema describe them.
- STAGE-1 lesson in AGENTS.md: find events by the phase after the event.
- HFLD-1 lesson: adding text to an event's `detail` broke a reader that matched its start.

### Risks

1. A rebase makes the next run full under the issue's rule: phase 3 (line 121) rebases a story returned from review whenever origin/main moved, and publishing step 3 rebases too. Measured by the planner (console history and `git merge-base --is-ancestor`): of 23 gates runs since 11 December that followed an earlier pass in BLAUNCH-1, ADOPIPE-1, GSTAGE-1, RELOAD-1 and EPERM-1, 18 still had the last pass as an ancestor and 5 had been rebased, so most later runs would be incremental. The owner kept the issue's rule (mutinc-rebase): a rebased story runs in full.
2. The survivor loop is not helped. 6 of 11 survivor returns since 11 December had no earlier pass, so the rerun after the test author's fix stays a full run. Narrowing it would need a failed run to count, which the issue rules out.
3. A test-only change since the last pass can weaken a test and let a mutant that was killed survive. If the incremental set holds only production lines changed since the last pass, a test-only fix gives an empty set and no mutation run. Settled by mutinc-test-only: hand-break per phase 4; mutinc-test-changes extends it to every test file changed since the last pass, whether or not production lines changed too.
4. A worker cannot rely on seeing the last passing handoff: `handover` shows 10 events and `snapshot` 40 per story. It needs the full history: the Command Center's `/api/history` (needs the port, which a worker kickoff may not carry), a new CLI `history` command, or a store field. The kickoff prefers reading over a new store field. Settled by mutinc-pass-record: the last pass is a per-worktree git ref, so no history read is needed.
5. The head in a handoff's detail is free text written several ways today ("head eaf6398", "on head 2efa7bf", "Gates at head 35b8542", short SHAs of 7-12 characters). Reading it back needs one fixed phrase, a full 40-character SHA, and a rule for a detail that has none (treat as no pass). Settled by mutinc-pass-record: the head is read from the ref, not the detail.
6. Hand intersection of two sets of hunks is error-prone; GSTAGE-1's runs already show the same story's ranges written differently across passes. A small script that prints `{ranges}` and `{tests}` would make it repeatable but adds code, tests and its own mutation run. Settled by mutinc-script: a script prints the ranges.
7. Unverified: how long Stryker itself took in any run. Handoffs give mutant counts (GSTAGE-1: 116-138 mutants at concurrency 6) but no duration, and gates time includes the full test and e2e run. Source: the console history. The story's own handoffs will record duration and line count, as Jarvis asked.
8. Unverified: whether a commit object survives `git gc` long enough. Unreachable objects are kept for 2 weeks by default (`gc.pruneExpire`) and reflogs 90 days; a story spans days, so it should hold. Source: git defaults, not probed here.
