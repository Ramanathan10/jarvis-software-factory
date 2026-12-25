# PROFQ-1: The setup interview asks fewer questions, each in the right place

Work item: none (the owner's feedback in the Jarvis chat on 2026-12-24; the pull request closes nothing). Branch `story/profq-1-setup-interview-owner-feedback`, base `b78218a`. Spec: `docs/specs/story/profq-1-setup-interview-owner-feedback.md`.

## Problem

The setup interview asks two repository questions as if they applied to the whole machine, so one repository's port and database are reported for every other. It offers "ask me each story" but no way to let the planner decide. It asks about worker permissions, which the owner does not want asked, and about models for a harness that is not in use.

## Settled decisions

1. **Full control by default, never asked.** `profq-worker-access`: "Use auto. => Full control by default"; `profq-worker-permissions`: "remove this question from the profile". Read as: a profile that saves no `workerPermissions` gives workers `unrestricted`, for every user of the factory. **This is a security change:** today such a profile gives `restricted`. A saved `restricted` is still obeyed.
2. Shared resources and Verification environment become repository questions 12 and 13. `profq-drop-both`.
3. `auto` replaces `ask` for Before and after and Architecture diagram. A saved `ask`, or no answer, acts as `auto`. `profq-auto-replaces-ask`.
4. `auto` rules: before and after when the story changes what a person sees on a screen; a diagram when it adds or removes a component or changes which components talk to each other. `profq-auto-rule`.
5. The planner picks the capture method, screen, environment and before reference, under `always` and `auto`, and states them in the plan. `profq-capture-method`.
6. Setup asks about models only for the harness it runs in. `profq-models-harness`.
7. The machine list is renumbered 1 to 8 with no gaps. `profq-numbering`.
8. No before and after for this story. `profq-evidence`.
9. No diagram: the owner asked for the `auto` rule here, and no component changes. `profq-diagram`.
10. The test gate stays the profile's `node affected-tests.mjs`, although `CONTRIBUTING.md:24` gives `node --test`. `cost7-gate-mismatch`, the same line.

Settled by the planner without asking; overrule any at approval:

11. The old machine-wide shared resources and verification environment still pass the check but are no longer used. The warning that asks questions 12 and 13 quotes the old value, so it can be offered. The owner answered `profq-old-answers` with "Remove this question also", which picks neither option.
12. A story sees only its own repository's shared resources. `profq-other-repos` got the same reply, so nothing is added. A port or database that two repositories use must be listed in both; question 12 and the runbook say so.
13. Because nobody is asked any more, setup's closing report, `README.md` and `SECURITY.md` say that workers started from the command line have full control, and how to restrict them. An existing profile with no saved value changes from restricted to full control at its next worker turn, with no other notice. The pull request description says so.
14. With no profile file, or an invalid `workerPermissions` value, workers stay `restricted`: the owner's choice is then unknown.
15. An ADR records decisions 1 and 11.

## Design

### `skills/ai-sdlc-setup/scripts/preflight.mjs`

- `questions.machine`: 1 Name, 2 Cross-model sharing, 3 Implementation level, 4 Review round limit, 5 Before and after, 6 Architecture diagram, 7 Models. `answers` adds `phaseTiers` at 7 and Missing components at 8.
- `questions.repository` gains 12 Shared resources (`sharedResources`) and 13 Verification environment (`defaultVerificationEnvironment`). 1 to 11 keep their numbers.
- `check` moves both values from the top level of its output into `repo`, read from the repository's section only: `[]` and `''` when not saved.
- `check` and `answers` give `auto` for a saved `ask`. `check` gives `auto` when nothing is saved. `answers` maps those two rows only; every other row prints as saved.
- `check` gives `workerPermissions` by the rule in `adapters/harnesses.mjs` below.
- The unanswered-question warning for 12 and 13 adds "The profile's old machine-wide answer was <value as JSON>; offer it." when the top level holds a value that is not empty.
- `permissionWarning` shows only when that rule gives `restricted`. Its last sentence becomes "Set the app's own approvals, or remove workerPermissions from the profile to accept that."

### `skills/ai-sdlc-setup/assets/`

- Schema: the repository section gains both fields. The top-level ones stay, described as "Accepted from older profiles and not used". Both `enum`s become `always`, `never`, `auto`, `ask`, with `ask` described as "saved by older profiles; means auto". `workerPermissions` stays, with "Default: unrestricted. Setup does not ask it."
- Example: both fields move into the repository, `ask` becomes `auto`, and `workerPermissions` goes.

### `adapters/harnesses.mjs`

`workerSettings`: a profile with no `workerPermissions` field gives `unrestricted`. The value `unrestricted` gives `unrestricted`. No profile file, `restricted`, `null` or any other value gives `restricted`. A profile that does not parse still throws.

### `skills/ai-sdlc-setup/SKILL.md`

The interview matches the new lists. Questions 5 and 6 offer `always`, `never` or `auto`, recommend `auto`, and point to `ai-sdlc` for the rules. Models asks only for the harness the session runs in, on a redo too, and leaves other harnesses' saved models alone; a harness with no model option saves `models` as it is, or `{}`. Questions 12 and 13 offer the old answer the warning quotes. The table of what each part holds and the closing report change to match. Verify (113) says the warning that a harness "cannot hold a worker" is told to the owner once, and that nothing is installed for it. Save says that when a profile exists, every saved field setup did not ask about stays as it is, including `workerPermissions`.

### `skills/ai-sdlc/SKILL.md`

- Preflight: shared resources and verification environment move to the repository's part of the list of settings (41). Line 39 handles the "cannot hold a worker" warning as setup does, by pointing there.
- One worktree per story: "the repository's shared resources in the profile".
- Settle the run decisions: the two rules of decision 4 are stated here and nowhere else. The planner decides both and states each choice with its reason; owner checks are still asked. The section's intro says the same, so only the owner checks join the frontier.

### Other text

- `skills/jarvis/RUNBOOK.md`: Worker permissions (73, 104), Decision handling (198, 200, 202).
- `README.md:122`: the two moved settings, and the full-control default with how to restrict it. `README.md:21` no longer says workers run "with the permissions you grant".
- `SECURITY.md`: line 18 tells the reader to review what a worker may do before raising its permissions. It will say that workers have full control by default and how to restrict them before the first story. Line 12 ("more permission than the profile grants") will say it covers a worker that exceeds a saved `restricted`.
- ADR 0007 line 13 states the default and points to the new ADR. The new ADR takes the next free number, with its row in `docs/adr/README.md`.
- `e2e/scenarios/story-to-pull-request.mjs`: its profile holds the moved fields under the repository. `e2e/rig.mjs` still saves `restricted` and does not change.

### After the merge

The next story in each repository warns that questions 12 and 13 have no answer, and Jarvis asks them once. No profile stops passing the check.

## Acceptance criteria

1. `check` and `answers` number the machine questions 1 to 8 and the repository questions 1 to 13, as Design lists them. The numbers in `SKILL.md` and in every warning match the code.
2. A repository without the two moved fields gets one warning for each, naming repository question 12 or 13, and `ok` stays true. The warning quotes the old top-level value when there is one that is not empty. `[]` and `""` count as answers. `null` is a schema problem, not an unanswered question.
3. `check` prints both values under `repo`, from that repository's section. Old top-level values cause no problem and appear nowhere in its output except the warning in criterion 2.
4. `beforeAndAfter` and `architectureDiagram`, tested separately: missing and `ask` both print `auto` from `check`; `always`, `never` and `auto` print as saved. `answers` prints `auto` for a saved `ask`, and still shows a missing one as unanswered. `null` and an unknown value stay schema problems.
5. A profile saved before this story, with every old field and `ask` twice, has no problems.
6. `workerSettings` and `check` agree on worker permissions in each case: field missing gives `unrestricted`; `unrestricted` and `restricted` give themselves; no profile file, `null` and an unknown value give `restricted`. For `null` and an unknown value, `check` also reports a problem.
7. With no `workerPermissions` saved, a Claude Code worker starts with `--permission-mode bypassPermissions` and a Codex worker with `--dangerously-bypass-approvals-and-sandbox`. With `restricted` saved, both start as today.
8. A profile with no `workerPermissions` gets no unanswered-question warning and no row in `answers`. In the GitHub Copilot app, `permissionWarning` shows in each case where criterion 6 gives `restricted` from a profile file, and in no other, with the sentence in Design and no question number.
9. The setup skill has no Worker permissions question, asks Models for the session's harness only, says other harnesses' saved models stay, and says in the closing report that workers started from the command line have full control unless the profile saves `"workerPermissions": "restricted"`, and that in the GitHub Copilot app a worker has the Jarvis chat's permissions instead. Question 12 says a resource two repositories use is listed in both. Both skills say how the "cannot hold a worker" warning is handled.
10. `skills/ai-sdlc/SKILL.md` states both `auto` rules and says the planner picks the method, screen, environment and before reference without asking. Its diagram sentence reads "`always` sends it, `auto` sends it when the rule says yes, `never` leaves it out." No skill, README or template still offers `ask` as a choice.
11. `skills/jarvis/RUNBOOK.md`, `README.md`, `SECURITY.md`, ADR 0007 and the new ADR give `unrestricted` as the default. The runbook names shared resources as the repository's, and says a resource two repositories use is listed in both. Its sentence that Azure DevOps stories need `unrestricted` workers stays.
12. The example profile passes the schema and uses no old field and no `ask`.

## Test level

Unit tests for the script, schema and worker settings; text tests for the skills and docs. No page changes. Tests to write first:

- `skills/ai-sdlc-setup/scripts/preflight.test.mjs`: criteria 1 to 5.
- `skills/ai-sdlc-setup/scripts/model-choice.test.mjs`: criteria 1, 2, 6, 8, 9 and 12. `workerPermissions` and the two old top-level fields join its "not asked" list, and the test of a missing answer uses another field.
- `adapters/harnesses.test.mjs`: criteria 6 and 7.
- `skills/ai-sdlc/planned-diagram-docs.test.mjs` and a new `skills/ai-sdlc-setup/interview-docs.test.mjs`: criteria 9 to 11.

Criterion 3 includes a profile whose old and new values differ. The test author updates the tests that pin the old numbers, `ask` and `restricted` in the same commit.

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs skills/ai-sdlc-setup/scripts/model-choice.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs skills/ai-sdlc-setup/interview-docs.test.mjs skills/ai-sdlc/*.test.mjs adapters/harnesses.test.mjs`
- Full: `node affected-tests.mjs`
- Final check in publishing: `node e2e/run.mjs`, in full, because the story changes how workers start. The rig saves `restricted`, so criterion 7's unit tests, not this run, cover the new default.

## Run decisions

- Before and after: none (`comparison: false`), `profq-evidence`.
- Architecture diagram: none, decision 9.

## Out of scope

- The story store, the phases and the lifecycle model.
- Removing old fields from anyone's saved profile.
- Specs of finished stories, which keep the old names.
- COST-7 (in gates) and COST-8 (in building). Both edit files this story touches. This story rebases onto whichever has merged, takes the next free ADR number, and searches again for "machine question", "verification environment" and "`ask`". If COST-8's size limit for a section of `ai-sdlc` is reached, this story raises it and says why.

## Plan critique

Two reviewers from one provider read the plan separately; the profile does not allow a second provider, so none reviewed it. They reported 13 findings, several of them the same. All were checked against the code.

- **Fixed in the plan:** `SECURITY.md` and `README.md:21` were missing; the closing report was wrong for the GitHub Copilot app; nothing showed setup the old answers; two skills would have answered the permissions warning with an install offer; the permissions warning and several missing or invalid values had no single expected result; `e2e/rig.mjs` needs no change.
- **Left for the owner to accept:** existing profiles with no saved permissions change to full control without a prompt (decision 13), and a story does not see another repository's shared resources (decision 12).

## Context pack

### Files and entry points

**The interview and its data (main change)**

- `skills/ai-sdlc-setup/SKILL.md`: machine questions at 52-62 (3 at line 54, 4 at 55, 7 at 58, 8 at 59, 9 at 60, 10 Models at 61), repository questions 1-11 at 66-76. Lines 12-16 say what each part of the file holds. "Change an answer" has the dependents table.
- `skills/ai-sdlc-setup/scripts/preflight.mjs`
  - 216-230 `questions`: `[number, name, field]` for each scope. Drives `unanswered`, its warnings, and the `answers` table.
  - 246-252 `modelWarning`; 254-257 `permissionWarning`, whose text names "machine question 9".
  - 267 and 281: "repository question 11" (Work tracker) in warning text.
  - 336-338 `check` builds the warnings; 351-357 output the six settings with defaults (`ask`, `ask`, `restricted`); 364-373 is the `repo` block of the output.
  - 394 `answers` adds rows for machine 10 `phaseTiers` and 11 `declinedComponents`; 395 for repository 2 and 7.
- `skills/ai-sdlc-setup/assets/profile.schema.json`: `sharedResources` 12, `defaultVerificationEnvironment` 13, `beforeAndAfter` 17, `architectureDiagram` 18, `workerPermissions` 20. Both the top level and each `repos` entry set `additionalProperties: false`.
- `skills/ai-sdlc-setup/assets/profile.example.json`: 5, 6, 9, 10, 11.

**Who reads each setting**

| Setting | Code | Skill or doc text |
|---|---|---|
| `sharedResources` | `preflight.mjs:351` only | `ai-sdlc/SKILL.md:41` ("the machine's shared resources and default verification environment"), `:51`; `jarvis/RUNBOOK.md:200`, `:202` |
| `defaultVerificationEnvironment` | `preflight.mjs:352` only | `ai-sdlc/SKILL.md:41`, `:71`; `jarvis/RUNBOOK.md:198` (asked once on the first story, routed to every story it covers) |
| `beforeAndAfter` | `preflight.mjs:355` only | `ai-sdlc/SKILL.md:41`, `:71`; `README.md:122`; `jarvis/SKILL.md:77` and `jarvis/BACKGROUND.md` ("the profile or approved spec") |
| `architectureDiagram` | `preflight.mjs:356` only | `ai-sdlc/SKILL.md:41`, `:72`; `pull-request/SKILL.md:28` (only `always`); `jarvis/SKILL.md:78`; `README.md:122` |
| `workerPermissions` | `preflight.mjs:338`, `:357`; **`adapters/harnesses.mjs:176`**, applied at `:314` to every worker start and message | `ai-sdlc/SKILL.md:41`; `jarvis/RUNBOOK.md:73`, `:104`; ADR 0005 line 15; ADR 0007 line 13; `README.md:122` |

The store never reads the profile. The planner sends `comparison` (true or false, required) and `diagram` (a scope, or left out) on `plan`, so "auto" needs no store, phase or lifecycle model change.

**Tests that pin today's behaviour**

- `scripts/model-choice.test.mjs`: 20-26 fixture; 43-44 fields "not asked"; 149-160 use `workerPermissions` as the sample missing answer and expect "machine question 9"; 168 expects "machine question 10"; the test "every profile field is either asked by setup or marked as not asked"; the test at 238 that finds the Models step with `/^10\. \*\*Models\.\*\*/`; the two `permissionWarning` tests (from 250).
- `scripts/preflight.test.mjs`: 74-87 defaults and saved values; 298-299 fixture; the `answers` tests expect questions 1-11 in both sections, `reviewRoundLimit` as 6, `phaseTiers` as 10, `declinedComponents` as 11.
- `skills/ai-sdlc/planned-diagram-docs.test.mjs:13-22`: "`always` sends it, `ask` sends it on the owner's yes, `never` leaves it out", and the `pull-request` sentence.
- `adapters/harnesses.test.mjs:122`, `:153`: `unrestricted` read from the profile, and an unreadable profile.
- Fixtures that hold these fields: `e2e/rig.mjs:55` (`restricted`, does not change), `e2e/scenarios/story-to-pull-request.mjs:68-74`, `mission-console/profile.test.mjs:29,35`, `command-center/serve.test.mjs:1143`, `readiness-sync/check-story.test.mjs:32`.

Specs under `docs/specs/story/` also name these fields. They record finished stories; leave them.

### What the feedback meets in the code

**1 and 2. Shared resources and Verification environment**

- The owner's profile shows the fault: the saved values are one web application's dev server and database, and `check` reports them for this repository too, where they are wrong.
- `check` emits both at the top level of its output, not under `repo`. Skill text reads them as machine settings.
- The two saved values cannot be assigned to a repository by code: the profile has two repository sections and nothing says which one they describe. A fallback to the top-level value while a repository has no answer keeps old profiles working; the new repository question can then offer the old value.
- Settled: the old values are not used as a fallback. The warning for repository question 12 or 13 quotes them, and a resource two repositories use is listed in both.
- Counterpoint for the planner: a port or database is contended across the whole machine. If each repository lists only its own, a worker in repository A does not see that repository B's story holds the same port. Jarvis would have to compare lists.
- New repository questions numbered 12 and 13 leave the existing repository numbers alone. Inserting them earlier changes "repository question 11" in two code strings and in the tests.

**3. "Auto"**

- Today's schema refuses `auto` (probed). The default for an unset value is `ask` in `preflight.mjs:355-356`.
- The owner's saved values: `beforeAndAfter` is `always`; `architectureDiagram` is still `ask`. Any profile with `ask` must stay valid or be migrated.
- Settled: `auto` replaces `ask`, a saved `ask` acts as `auto`, and the planner picks the capture method under `always` too.
- The words were "Another option to consider is - Auto Instead of ask per story". Jarvis reads that as replacing `ask`; it could also mean adding a fourth choice.
- `always` does not stop all questions: `ai-sdlc/SKILL.md:71` still has the owner decide the method, screen, environment and before reference. The planner should settle whether `auto` decides those too, or the owner still gets a question whenever `auto` says yes.
- No rule exists for when a story warrants a comparison or a diagram. `auto` needs one in `ai-sdlc/SKILL.md:71-72`. The plan template already says a decision the planner settled without asking says so (`plan-template.md:30`, `:82`), so the owner can overrule it at approval.
- `auto` for a comparison that turns out true still adds one owner stop, the Accept or Request changes question.

**4. Worker permissions**

- With no saved value, `harnesses.mjs:176` gives `restricted` (probed). The owner's value is `unrestricted`. Removing the field without settling this silently changes what their workers may do.
- `restricted` on Claude Code: `--permission-mode acceptEdits`, Bash limited to `git`, `gh`, `node` and the first word of each gate and check command, plus read access to `commandCenterPath`. On Codex: `workspace-write` sandbox with network. `unrestricted`: `bypassPermissions`, or `--dangerously-bypass-approvals-and-sandbox`.
- `RUNBOOK.md:73`: a story on Azure DevOps needs `unrestricted`, because a restricted Claude Code worker may not run `az`. Always-restricted would block that case.
- `RUNBOOK.md:104` and `permissionWarning`: the GitHub Copilot app cannot restrict workers, and the warning tells the owner to answer machine question 9. With no question, that warning has no answer to point to.
- Settled: the owner answered "Full control by default". No saved value gives `unrestricted`; a saved `restricted` is obeyed; no profile file or an invalid value gives `restricted`. `SECURITY.md:12,18` and `README.md:21` also describe permissions and change.
- Outcomes offered to the owner before that answer: (a) stop asking, keep honouring a saved value, `restricted` when unset; (b) always `restricted`, saved value ignored; (c) always `unrestricted`. (a) changes nothing for existing profiles and keeps the safer default for new ones. (c) gives every new user's workers full access without being asked.
- The e2e rig runs its workers `restricted`.

**5. Models**

- The answer to the owner's question: `SKILL.md:61` says "Ask for each harness the owner runs stories in that takes a model option". Nothing in it limits that to the harness in use, and the owner's profile already has a `codex` entry, so a redo asked about it. The text does not literally say "each harness the profile names"; that is how the brief describes the effect.
- The code already judges one harness: `check <repo> <harness>` warns only about the harness named (probed: a profile with only `codex` warns in a Claude Code session and is silent in a Codex one). So a harness skipped at setup is asked at its first story. Asking only for the session's harness needs text only.
- A skipped harness's saved models must stay as they are. The `answers` table shows the whole `models` object in one row.
- `model-choice.test.mjs` has a test titled "setup asks deep and standard for each harness".

**Numbering**

Dropping machine 3, 4 and 9 renumbers the machine list (Models 10 becomes 7, Missing components 11 becomes 8) in `questions`, `answers`, the skill and the tests above. Leaving gaps avoids the churn but shows the owner a list that skips numbers.

### Rules that apply

- `AGENTS.md`, "Changing the factory". The ones that bear on this story:
  - Keep the repository free of owner names and real work details; skills say "the owner". `private-details.test.mjs` checks it. Do not commit the owner's saved values as examples.
  - No comments in source (`comment-ratchet.json`); reasons go in an ADR with a row in `docs/adr/README.md` (`adr-index.test.mjs`). The next free number is 0060, and COST-7 and COST-8 may each take it first.
  - A rename or renumber greps the old name after every rebase onto main.
  - Stage new files before running the tests, since `install.mjs` copies tracked files only.
  - Anything specific to one harness stays under `adapters/`.
- `ai-sdlc` section 1: keep one statement of each rule, and name every file that restates changed behaviour in an acceptance criterion.
- ADR 0014 (a repository's section lives in the machine profile), ADR 0005 and 0007 (`workerPermissions`), ADR 0009 (skill scripts stand alone; preflight loads harness rows only when a harness is named). ADR 0005 and 0007 need an edit if item 4 changes what they say.
- Team rule from the profile: reply to every pull request comment before resolving it.
- Profile: no cross-model sharing, review limit 3, before and after `always`, diagram `ask`, spec in `docs/specs`. The owner chose to skip the before and after for this story, so its plan sends `comparison: false`.

Gate mismatches with the profile:

- `CONTRIBUTING.md:24` gives `node --test` as the first test after cloning; the profile's `test` gate is `node affected-tests.mjs`. `CONTRIBUTING.md:27` and `AGENTS.md` name the profile's command. The owner answered this for the same line on COST-7 (`cost7-gate-mismatch`): keep the profile's command.

### Commands

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs skills/ai-sdlc-setup/scripts/model-choice.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs skills/ai-sdlc/*.test.mjs adapters/harnesses.test.mjs`. On the base: 346 passed, 0 failed, 33 s.
- `test`: `node affected-tests.mjs`
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Declined: `lint`, `typecheck`, `build`, `dependencies`, `staticAnalysis`. No quick checks.
- Final check, in publishing: `node e2e/run.mjs`. Required pipeline: Tests (Windows, macOS and Linux; runs on every pull request).

### Similar earlier changes

- `docs/specs/story/models-1-explicit-model-choice.md`: added the `questions` list, `unanswered`, `modelWarning` and the test that every schema field is asked or marked not asked. Its decision 3a, that setup asks every question it has no answer for, came from the owner's feedback, so a field that is no longer asked must be marked not asked.
- `docs/specs/story/setup-1-rerun-setup-changes-answers.md`: the `answers` table and "Change an answer".
- `docs/specs/story/gstage-1-setup-quick-and-final-gates.md`: added a repository question; the closest pattern for 1 and 2.
- `docs/specs/story/diag-2-pr-needs-planned-diagram.md`: how `always`, `ask` and `never` become the `diagram` field.
- `docs/adr/0052-...md`: a profile section moves only on the owner's yes, after a backup. A precedent if values are migrated rather than read through a fallback.

### Risks

- **A stricter schema stops every story.** An unknown field is a `problem`, and a problem blocks each story. On this machine the installed skills are links into the primary checkout, so the new schema applies to all running stories once that checkout is updated. Deleting `workerPermissions`, `sharedResources`, `defaultVerificationEnvironment` or `ask` from the schema would block every profile saved before the change. Probed the reverse too: today's schema refuses `auto` and refuses either field inside a repository section, so no profile can take the new values until the change is installed.
- **Item 4 is a security choice.** Settled by the owner; see above.
- **Files COST-7 and COST-8 are likely to change too.** COST-7 has since reached gates and COST-8 building. COST-8 now keeps `ai-sdlc` as one file, adds a list of sections per role to the runbook, and limits each section's size, so the table's COST-8 column is out of date.

| File | This story | COST-7 (round limit in code) | COST-8 (split `ai-sdlc` by phase) |
|---|---|---|---|
| `skills/ai-sdlc/SKILL.md` | 41, 51, 71, 72 | review section (157) | moves most of its text into `skills/ai-sdlc/phases/`, if the owner agrees |
| `skills/ai-sdlc/planned-diagram-docs.test.mjs`, `planned-comparison-docs.test.mjs` | the `ask` sentence | no | reads the moved text |
| `skills/ai-sdlc-setup/scripts/preflight.test.mjs` | yes | no | reads `ai-sdlc/SKILL.md` text |
| `skills/jarvis/RUNBOOK.md` | 73, 104, 198-202 | 149 | possible pointers |
| `skills/jarvis/SKILL.md` | 77, 78 at most | 76 | possible pointers |
| `skills/ai-sdlc-setup/SKILL.md` | the interview | 57, if the limit's wording changes | 71 (names a section of `ai-sdlc`) |
| `skills/ai-sdlc-setup/assets/profile.schema.json` | yes | 16, if the wording changes | 135 (same reason) |
| `skills/ai-sdlc-setup/scripts/preflight.mjs` | yes | 354 possible, the only place the default limit of 3 is applied | no |
| `docs/adr/README.md` and the number 0060 | if an ADR is added | if an ADR is added | plans to add one |

  COST-8 no longer moves `ai-sdlc` text. If it lands first, this story's edits may pass one of its section size limits and must raise that limit with a reason.
- **Unverified:** that a `restricted` Claude Code or Codex worker can finish a whole story in this repository. The e2e rig uses scripted workers, so it does not show this, and the owner's real stories run `unrestricted`. Source: `harnesses.mjs` arguments and `RUNBOOK.md:73`.
