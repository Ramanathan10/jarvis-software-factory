# PREFX-1: Preflight reports quick and final checks whose tool is missing, and PR review step 5 has one no-fix route

Work item: #301. Branch `story/prefx-1-preflight-checks-tools-and-step5-route`, base `9d1171b`. Spec: `docs/specs/story/prefx-1-preflight-checks-tools-and-step5-route.md`.

## Problem

1. `preflight.mjs check` confirms the tool of every required gate but not of the quick and final `checks`. A check whose tool is not installed, or whose command is only spaces, passes preflight and fails later, in the quick gate or in publishing.
2. Step 5 of PR review in `skills/pull-request/SKILL.md` gives two routes when no answer asks for a fix: "run steps 6 and 7 for the threads that need no change" and "When no answer asks for a fix, go to step 9". Read literally, the second skips step 6, so threads answered without a change are left without a reply and unresolved.

## Reproduction

1. Preflight, on unchanged code (scout, base `9d1171b`): a throwaway profile with gates `{ test: 'git --version', secrets: 'no-such-scanner-xyz detect' }` and checks `Unit tests` (quick) `no-such-tool-xyz test` and `Functional tests` (final) `"   "`. `check()` returns one problem, `gate secrets needs "no-such-scanner-xyz", which was not found on PATH`, and lists both checks in `repo.checks` with no problem. Without the bad gate, `ok` is `true`.
2. Step 5, on unchanged code: `skills/pull-request/SKILL.md:44` ends "When no answer asks for a fix, go to step 9." `final-gate-docs.test.mjs:187` pins that sentence.

## Root cause

1. `check()` in `skills/ai-sdlc-setup/scripts/preflight.mjs` runs `gateProblem` (lines 119-125) only in the gates loop (lines 278-283). `repo.checks` (lines 331-332) filters `repoProfile.checks` by stage and copies `{ name, command }` with no tool check. The schema refuses `""` (`minLength: 1`) but accepts `"   "`.
2. GSTAGE-1 (#300) added the last sentence of step 5 as a shortcut and did not route it through steps 6 and 7.

## Settled decisions

1. Planner: the tool check reuses `gateProblem`'s logic with the subject as a parameter, so gate messages stay word for word (`gate <name> needs ...`, `gate <name> has an empty command`) and a check reads `check "<name>" (<stage>) needs "<tool>", which was not found on PATH` (or `in the repository` for a tool path containing `/` or `\`), and `check "<name>" (<stage>) has an empty command`.
2. Planner: the check runs only on entries `repo.checks` lists (stage `quick` or `final`), and only when `command` is a string. A non-string command (for example `5`) is listed today and `.trim()` would throw on it; the schema already reports it.
3. Planner: a missing check tool is a problem, as for a gate, so `ok` is `false`.
4. Planner: `skills/ai-sdlc-setup/SKILL.md` lines 113 and 115 say the check confirms "each gate's tool"; they change to name checks too, because they restate the behaviour this story changes.
5. Planner: none of `skills/jarvis/SKILL.md:80`, `RUNBOOK.md:151/166/172`, `BACKGROUND.md:14`, `mission-console/README.md:155`, `e2e/README.md` states step 5's no-fix jump; none changes. How PR review ends (`handoff` or `return-to-build`) does not change, so this is not a change to how a phase ends.
6. prefx-q1 (owner): name checks too. Setup question 2 "Missing tools" and the redo table cover a check's missing tool: install it, use an installed alternative, or drop the check.
7. prefx-q2 (owner): keep both. The tool check runs on every listed string command, so `""` gets the schema problem and `has an empty command`.
8. prefx-q3 (owner): no before and after (`comparison: false`) and no architecture diagram.
9. Planner: a check's tool is its command's first word, the same rule as a gate's and as `workerSettings` in `adapters/harnesses.mjs:163`, which already takes a check's first word as the tool a restricted worker may run. A command that starts with a shell builtin (`cd x && dotnet test`), an assignment (`CI=true npm test`) or a quoted path with spaces is reported as a missing tool; setup question 2 then has the owner correct the command. No special cases, so a check and a gate behave alike.
10. Planner: `e2e/scenarios/draft-until-pipelines-pass.mjs` saves the quick check `npm test` and its preflight step expects `ok`. The rig drops every PATH folder that holds `claude` or `codex`, so on a machine where npm sits beside them (nvm, Homebrew) the step would now fail. The scenario keeps `npm test`, because a later step checks a restricted worker may run `npm`, and runs that one preflight step with a folder holding `npm` and `npm.cmd` stand-ins first on PATH. The rig does not change.
11. Planner: `docs/adr/0014-what-preflight-treats-as-a-problem.md` line 12 says a gate's tool matters only when a required gate names it; it changes to cover checks.

## Fix

### skills/ai-sdlc-setup/scripts/preflight.mjs

`gateProblem(name, command, root, env)` becomes `toolProblem(subject, command, root, env)`, returning `${subject} has an empty command` or `${subject} needs "<tool>", which was not found ...`. The gates loop passes `gate ${name}`. `ok` is computed at line 305 from `problems.length`, so the stage lists that `repo.checks` returns are built once beside the gates loop, before line 305: each listed check with a string command gets `toolProblem(\`check "${name}" (${stage})\`, ...)` and its problem is pushed. The return uses the lists already built. Problems keep their order: schema and profile problems, gates, then checks, then components.

### skills/ai-sdlc-setup/SKILL.md

1. Line 67, question 2: "For a gate the owner wants whose tool is not installed, ask whether to install it now with the suggested command from detection, use an alternative that is installed, or leave the gate out." becomes "For a gate or check the owner wants whose tool is not installed, ask whether to install it now with the suggested command from detection, use an alternative that is installed, or leave the gate out or drop the check from `checks`." The rest of question 2 is unchanged.
2. Line 87, redo table: the Quick gate row's dependents become "Missing tools for that gate's tool and each new check's tool, and its run on the default branch; each new check's run on the default branch"; the Final gate row's become "Missing tools for each new check's tool; each new check's run on the default branch; `triggersOnlyOnDefaultBranch` for each new pipeline".
3. Line 113: "confirms each gate's tool exists" becomes "confirms the tool of each gate and of each check in `checks` exists"; "a missing tool that a required gate names" becomes "a missing tool that a required gate or a check names".
4. Line 115: "The check confirms each gate's tool exists, not that the gate passes." becomes "The check confirms the tool of each gate and check exists, not that it passes."
5. Line 82, Change an answer: "or, for a gate, save it as `null`." becomes "or, for a gate, save it as `null`, or, for a check, drop it from `checks`."

### docs/adr/0014-what-preflight-treats-as-a-problem.md

Line 12: "A gate's tool matters only when a required gate names it; then the profile promises a check the machine cannot run, which is a problem." becomes "A tool matters only when a required gate or a quick or final check names it; then the profile promises a check the machine cannot run, which is a problem." The rest of the bullet is unchanged.

### e2e/scenarios/draft-until-pipelines-pass.mjs

The step "the preflight check lists the quick and the final check" runs preflight with a folder the scenario makes under the rig's temporary root, holding `npm` and `npm.cmd` stand-ins, first on the PATH key `rig.env` uses. Its expectations are unchanged.

### skills/pull-request/SKILL.md

Step 5's last sentence becomes "When no answer asks for a fix, run steps 6 and 7, then go to step 9." Nothing else in step 5 changes.

### Tests

`skills/ai-sdlc-setup/scripts/preflight.test.mjs` gains the cases below. `skills/pull-request/final-gate-docs.test.mjs` line 187's pin matches the new sentence, the test name at 184 says "runs steps 6 and 7, then goes to step 9", and a new assertion refuses the old sentence (`doesNotMatch /When no answer asks for a fix, go to step 9/`). `skills/ai-sdlc-setup/gate-stages-docs.test.mjs` pins the five setup sentences above; no test pins them today.

## Acceptance criteria

1. The reproduction profile without the bad gate reports `check "Unit tests" (quick) needs "no-such-tool-xyz", which was not found on PATH` and `check "Functional tests" (final) has an empty command`, and `ok` is `false`.
2. A check whose tool is a repository path that does not exist (`./scripts/missing.sh run`) reports `check "<name>" (<stage>) needs "./scripts/missing.sh", which was not found in the repository`; a repository path that exists gives no problem.
3. A check whose tool is installed (`git --version`) gives no problem; the existing test "a profile with a quick and a final check passes and lists them by stage" passes unedited.
4. A check with a non-string command (`5`) gives the schema problem, does not throw and gives no `check "..."` problem.
5. A check with `command: ""` reports both `checks[0].command` and `check "Unit tests" (quick) has an empty command` (prefx-q2).
6. Gate messages are unchanged: the existing test "check reports a gate whose tool is not installed" passes unedited.
7. `skills/ai-sdlc-setup/SKILL.md` carries the five sentences in Fix word for word.
8. Step 5 ends "When no answer asks for a fix, run steps 6 and 7, then go to step 9." and no longer contains "When no answer asks for a fix, go to step 9".
9. The other restatements listed in decision 5 are unchanged.
10. ADR 0014 line 12 carries the wording in Fix.
11. `node e2e/run.mjs` passes, and the scenario's preflight step passes with no `npm` on the rig's PATH: shown once by hand with the stand-in folder removed (the step fails naming `npm`) and restored (it passes).

## Test level

Unit. Tests first in `skills/ai-sdlc-setup/scripts/preflight.test.mjs` beside the checks tests (around line 665), with `checkWith`: criteria 1 (a missing tool on a quick check and a whitespace command on a final check, one profile, no gate problem), 2 (missing and present repository path), 4 and 5. Docs pins as in Tests above. Red on `9d1171b`: criterion 1, the missing-path half of 2, the `has an empty command` half of 5, and every docs pin. Guards that pass on `9d1171b` and fail against a wrong fix: criterion 4 (a fix that calls `.trim()` on a non-string throws) and the present-path half of 2; criteria 3 and 6 are existing tests that stay green.

Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs skills/pull-request/final-gate-docs.test.mjs`. Quick gate: `node affected-tests.mjs`, gitleaks, Stryker on `preflight.mjs`'s changed ranges with tests `preflight.test.mjs`. Final local check in publishing: `node e2e/run.mjs` (one scenario changes, decision 10; this story touches no route or worker start), and the Tests pipeline.

## Run decisions

No before and after (`comparison: false`) and no architecture diagram (prefx-q3). The reproduction output above and the red-then-green tests show the change.

## Out of scope

- `components()`'s `usedBy` links a component to gates only, not to checks; not raised by #301.
- Whether a check passes (setup already runs each once on the default branch).
- Sections of `skills/ai-sdlc/SKILL.md` owned by MUTINC-1 and PROBE-1, and Jarvis docs PRWAKE-1 may touch: this story edits none of them.

## Plan critique

Cross-model review is off for every story, so two Claude seats reviewed the packet separately; no second provider reviewed the plan. Each finding was checked against the code.

1. Both seats: `e2e/scenarios/draft-until-pipelines-pass.mjs` saves `npm test` and expects preflight `ok`, while the rig drops PATH folders holding `claude` or `codex`, which can hold npm. Confirmed (`e2e/rig.mjs:58-69`). Fixed by decision 10.
2. Both seats: criterion 4 and the present-path half of criterion 2 pass on the base, so the plan's "each new assertion is red" was wrong. Fixed in Test level.
3. Both seats: ADR 0014 line 12 restates the rule. Added (decision 11).
4. Seat 1: setup's Change an answer bullet (line 82) offers only "for a gate, save it as `null`". Added as Fix item 5.
5. Seat 2: commands starting with a builtin, an assignment or a quoted path become missing tools. Accepted as one rule with gates (decision 9).

Both seats found the step 5 sentence sound with steps 6 to 9, no other restatement of either behaviour, no other reader of the gate text or `repo.checks` that breaks, and no existing preflight test that turns red.

## Context pack

PREFX-1 (issue #301). Scouted on origin/main 9d1171b. Two fixes the owner chose on #300's Greptile threads (preflight.mjs:332, thread 4906273348; pull-request/SKILL.md:44, thread 4906273354); #300 merged before the rebuild, so neither is in main.

### What the unchanged code does today

**Fix 1, preflight.** `check()` in `skills/ai-sdlc-setup/scripts/preflight.mjs` runs `gateProblem(name, command, root, env)` (lines 119-125) on every string gate (lines 278-283), but builds `repo.checks` (lines 331-332) by filtering `repoProfile.checks` on stage and copying `{ name, command }`, with no tool or empty-command check. The schema (`assets/profile.schema.json`, `checks.items.command`) has `minLength: 1`, so `""` is already a schema problem (`checks[0].command`), but `"   "` passes the schema.

Reproduced with a throwaway profile (`repro-preflight-before.txt` in this folder; script outside the repo): gates `{ test: 'git --version', secrets: 'no-such-scanner-xyz detect' }`, checks `Unit tests` (quick) `no-such-tool-xyz test` and `Functional tests` (final) `"   "`. Result: one problem only, `gate secrets needs "no-such-scanner-xyz", which was not found on PATH`; both checks are listed in `repo.checks.quick` / `.final` with no problem. Without the bad gate, `ok` would be `true`.

`gateProblem` already does what the fix needs: first word of the trimmed command is the tool; empty → `gate <name> has an empty command`; a tool containing `/` or `\` is looked up in the repository (`... which was not found in the repository`), otherwise with `onPath` (`... which was not found on PATH`). The issue's target text is `check "Unit tests" (quick) needs "dotnet", which was not found on PATH`.

**Fix 2, PR review step 5.** `skills/pull-request/SKILL.md:44` (step 5 of "### PR review") says, in one paragraph: "run steps 6 and 7 for the threads that need no change, then go to step 8 with every chosen fix, ..." and ends "When no answer asks for a fix, go to step 9." (saved as `repro-step5-before.txt`). Read literally, the last sentence skips steps 6 and 7 (step 6 replies to and resolves threads), so answered threads can be left unresolved. Target: "When no answer asks for a fix, run steps 6 and 7, then go to step 9."

### Files and entry points

- `skills/ai-sdlc-setup/scripts/preflight.mjs`: `gateProblem` 119-125, gate loop 278-283, `ok` computed from `problems.length` at 305 (before `repo.checks`), `repo.checks` 331-332.
- `skills/ai-sdlc-setup/scripts/preflight.test.mjs`: `workspace(t, …)` helper (lines 14-27); `check reports a gate whose tool is not installed` (148-153) is the pattern to copy; checks tests at 665-727 use `checkWith(t, checks)`, `quickCheck`/`finalCheck` (`git --version`), `completeMachine`, `checksRepo`, `withInstalledComponents`. Existing case `an empty command` (679) expects `/checks\[0\]\.command/`.
- `skills/pull-request/SKILL.md:44` step 5.
- `skills/pull-request/final-gate-docs.test.mjs`: line 184-188 test "GSTAGE-1: PR review step 5 withdraws a settled question before waiting and goes to step 9 when no answer asks for a fix" pins `/When no answer asks for a fix, go to step 9/` (187). Line 79 pins `/run steps 6 and 7 for the threads that need no change, then go to step 8/` (unchanged by this story). `step(n, '### PR review')` returns the flattened line.
- `skills/pull-request/pr-review-owner-answered-docs.test.mjs:47,50` pin step 2's "go to step 9" wording, which this story does not touch.

Restatements of step 5's jump, grepped (`step 9`, `steps 6 and 7`, `asks for a fix`, `no change`, `PR review`) in the files AGENTS.md lists:

- `skills/jarvis/SKILL.md:80` (phase 8 PR review row): lists `handoff` back to ci and, "when an answer asks for a fix", the reply and one `return-to-build`. Does not state the no-fix jump or skip steps 6-7. No change needed.
- `skills/jarvis/RUNBOOK.md:151, 166, 172`: PR review kickoff, owner-answered threads, readiness. No step 5 jump. No change needed.
- `skills/jarvis/BACKGROUND.md:14`: review wake. No step 5 jump. No change needed.
- `mission-console/README.md:155` (`pr-review-start` row): "replies and resolves the threads that need no change". Consistent with the fix. No change needed.
- `e2e/README.md:49,65`: scenarios only; no step 5 wording. No change needed.
- `.agents/skills/verify-story-lifecycle/SKILL.md`, `skills/ai-sdlc/SKILL.md:163`: no step 5 wording.
- `skills/ai-sdlc-setup/SKILL.md:113` ("confirms each gate's tool exists", "a missing tool that a required gate names") and `:115` ("The check confirms each gate's tool exists, not that the gate passes") restate what preflight checks; they change with fix 1. No test pins them; `skills/ai-sdlc-setup/gate-stages-docs.test.mjs` is where new pins go.
- Lesson PR paragraph (`skills/pull-request/SKILL.md:50`) runs steps 1 to 7 and replaces step 9; unaffected.

Related setup doc: `skills/ai-sdlc-setup/SKILL.md:67` repository question 2 "Missing tools" speaks of "a gate the owner wants whose tool is not installed" only. Once preflight reports checks too, setup's fix route for that problem names only gates (open decision below).

### Rules that apply

- AGENTS.md: no comments in source (comment ratchet); `node affected-tests.mjs` before committing; gate here is `node affected-tests.mjs --e2e`; keep the repo free of personal/work details; a change to how a phase ends is traced through all listed files (step 5 does not change how PR review ends: it still ends in `handoff` or `return-to-build`); store/roles/Jarvis-table changes need the lifecycle model (none expected).
- Skill docs tests pin adjacent sentences; change the one sentence in place.
- Profile: quick gate `node affected-tests.mjs`, gitleaks, Stryker on `{ranges}` (preflight.mjs is mutable; SKILL.md is not code). Final gate `node e2e/run.mjs` and the Tests pipeline. Team rule: reply to every PR comment before resolving it. Spec at `docs/specs/story/<branch>.md`.
- Tests that open temp folders: preflight tests use `workspace(t)` with `t.after(rmSync)`; no daemons, so no close-order hazard.

### Commands

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs skills/pull-request/final-gate-docs.test.mjs`
- Full: `node affected-tests.mjs --e2e` (quick gate `node affected-tests.mjs`).
- Mutation: Stryker with `--mutate "skills/ai-sdlc-setup/scripts/preflight.mjs:<changed lines>"`, tests = preflight.test.mjs.

### Similar earlier changes

- GSTAGE-1 (#300, 1948241) added `checks` and the step 5 wording this story corrects; its spec is `docs/specs/story/gstage-1-setup-quick-and-final-gates.md`.
- `gateProblem` and its test (preflight.test.mjs:148) are the existing pattern for the tool check.

### Risks

- Double report for `command: ""`: the schema already reports `checks[0].command`; running the tool check on it as well would add `check "<name>" (<stage>) has an empty command`. The owner chose to keep both (prefx-q2). The existing test at line 679 only needs the schema message.
- Entries the schema rejects (unknown stage, null entry, non-array `checks`) are already left out of `repo.checks`; the tool check should run only on the listed entries so it cannot throw on them.
- `components()`'s `usedBy` links a component to gates only, not to checks (e.g. Stryker named in a quick check). Out of scope; not raised by the issue.
- Live profile: this repository's final check is `node e2e/run.mjs` (node on PATH), so the fix does not newly fail this machine's preflight. Unverified for other repositories in the owner's profile.
- Parallel stories MUTINC-1 and PROBE-1 edit `skills/ai-sdlc/SKILL.md`, PRWAKE-1 may touch Jarvis docs; this story's edits are in different sections. Rebase before publishing.
- `e2e/scenarios/draft-until-pipelines-pass.mjs:23` saves the quick check `npm test` and expects preflight `ok` (line 53). `e2e/rig.mjs:58-69` drops PATH folders holding `claude` or `codex`, which can hold npm (nvm, Homebrew), so the scenario gets an `npm` stand-in for that step (plan decision 10).
- `docs/adr/0014-what-preflight-treats-as-a-problem.md:12` restates that only a required gate's tool is a problem; it changes with fix 1. `skills/ai-sdlc-setup/SKILL.md:82` (Change an answer) offers only "for a gate, save it as `null`"; it gains the drop-the-check route.
- A check command starting with a shell builtin, an assignment or a quoted path is reported as a missing tool, the same as a gate; `adapters/harnesses.mjs:163` already reads a check's first word as its tool.
