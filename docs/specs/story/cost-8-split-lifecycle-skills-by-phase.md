# COST-8: Each worker's kickoff names the only `ai-sdlc` sections it reads

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/8. Branch `story/cost-8-split-lifecycle-skills-by-phase`, base `b78218a`. Spec: `docs/specs/story/cost-8-split-lifecycle-skills-by-phase.md`.

## Problem

Workers read parts of `skills/ai-sdlc/SKILL.md` that belong to other roles. Over ten recent stories, 2,152 KB of it was read, and about 863 KB of that (40%) was outside what the reader's role needs. A scout read about 46 KB and needs about 10 KB.

Only the test author's kickoff names sections today. The runbook's template, which every other kickoff is written from, names none.

**Expected saving, estimated over the same ten stories (520M tokens in all):**

| If workers | `ai-sdlc` text read | All tokens |
|---|---|---|
| Stay inside the limit and read the rest as they do today | 1,289 KB, 40% less | 1.0% less |
| Read every listed section whole | 2,037 KB, 5% less | 0.3% less |

The second row is about what splitting the file would save (0.4%), and like the split it raises reading for gates workers, publishers, reviewers and implementers. So the kickoff sets a limit and does not tell workers to read whole sections. Workers can also ignore it: test authors already have such a limit, and 100 KB of the 216 KB they read was outside it.

## Settled decisions

1. Name each role's sections in the kickoff and do not split the file (`worth-it`). This replaces the shared file and phase folder chosen in `shared-rules` and `layout`.
2. Change what is read from `ai-sdlc` only. `pull-request` and Jarvis's own reading stay as they are (`scope`).
3. Prove it with a size limit per role, enforced by a test before merge, and a measurement of the next ten stories after merge, posted on issue #8 without holding this story open (`proof`).
4. No before-and-after step. The table of bytes per role goes in the pull request description (`before-after`).
5. No architecture diagram (`diagram`).
6. Every rule and gate keeps its meaning (story brief). No text in `skills/ai-sdlc` changes.
7. **Settled by the planner without asking:** an ADR records why the file stays whole, with the measurement, so the split is not proposed again without new numbers. You approved an ADR for the earlier layout; comment here if you do not want this one.
8. **Settled by the planner without asking:** the pull request says `Refs #8`, not `Closes #8`, so the issue stays open for the later measurement.
9. After review round 1, the owner answered `review-1-exceptions`: "Yes, add both exceptions". The limit gains two exceptions, for fixing a review finding and for finding the spec.

## Design

### `skills/jarvis/RUNBOOK.md`, "Story worker kickoff template"

One bullet joins the template's list, right after the Identity bullet:

> - What to read in `ai-sdlc`: give the full path of its `SKILL.md`, the role's row from "Sections each role reads" below, and the limit and exceptions quoted there. Give a session that runs several phases, as in the GitHub Copilot app, the row of every phase it will run, and tell it to move to a phase's row when it reaches that phase.

A subsection `### Sections each role reads` follows the list. It opens with these paragraphs, then the table:

> A name is a heading in `skills/ai-sdlc/SKILL.md` and covers the text up to the next heading of any level. "Opening" is the text between the frontmatter and the first `##` heading.
>
> The limit, quoted in the kickoff: "In `ai-sdlc`, stay within these sections, and read in them what your work needs. Open any other passage only when one of them sends you there or an exception below applies, and then read only that passage."
>
> The exceptions, quoted in the kickoff:
>
> - Before you use a profile setting or run a gate or check: `0. Preflight`.
> - Before you start a subagent: `Models`, and the paragraph of `2. Test-first handoff` that begins "Assign a separate subagent".
> - Before you create a worktree, or stop, replace or take exclusive use of a shared resource: `One worktree per story`.
> - When an owner's answer adds work to the story: the last paragraph of `Write and approve the spec`.
> - Before you fix a review finding: the paragraph of `5. Adversarial code review` that begins "Fix findings".
> - Before you look for or link the spec: the first paragraph of `2. Test-first handoff`.

| Role | Console phases | Sections |
|---|---|---|
| Scout | `scout` | Opening; `0. Preflight`; `Scout`; `Gates` |
| Planner | `planning` | Opening; `0. Preflight`; `Scout`; `Feature lane`; `Bug lane`; `Settle the run decisions`; `Write and approve the spec`; `Plan critique`; `Gates` |
| Test author | `testing`, `red` | `2. Test-first handoff`; `Gates` |
| Implementer | `building` | Opening; `3. Implement`; `Gates` |
| Gates worker | `gates`, `mutation` | Opening; `0. Preflight`; `4. Required gates and mutation testing`; `Gates` |
| Reviewer | `review` | Opening; `5. Adversarial code review`; `Gates` |
| Before-and-after verifier | `comparison` | Opening; `6. Before and after`; `Gates` |
| Diagram designer | `diagram` | Opening; `7. Architecture diagram`; `Gates` |
| Publisher | `publishing` | Opening; `0. Preflight`; `4. Required gates and mutation testing`; `Gates` |
| CI and PR review worker | `ci`, `pr-review` | Opening; `0. Preflight`; `Gates` |
| Retro worker | `retro`, `lessons` | Opening; `9. Retro`; `Gates` |

Background Jarvis already writes kickoffs from this template (`skills/jarvis/BACKGROUND.md`, step 3), and so does Jarvis in a chat, so neither file changes.

### `docs/adr/`, next free number, and its row in `docs/adr/README.md`

"The `ai-sdlc` skill stays one file, and each kickoff names the sections to read." Context: the measurements above. Decision: the table in the runbook. Consequences: a renamed section, a new worker phase or a section past its size limit fails a test. COST-7 may take 0060 first; whichever story lands second renumbers.

### `skills/jarvis/kickoff-sections-docs.test.mjs` (new)

The tests listed under Test level.

### Left as it is: `command-center/serve.mjs`

The test author's kickoff already names its two sections in `testAuthorSections`. The table repeats them for kickoffs Jarvis writes after a return to testing, and a test holds the two equal.

## Acceptance criteria

1. The kickoff template has the "What to read in `ai-sdlc`" bullet, and "Sections each role reads" has the definitions, the limit and the six exceptions, all as quoted in Design, word for word.
2. "Sections each role reads" has the 11 rows quoted in Design, with the same phases and sections.
3. The phases in the table are exactly the store's `workerPhases`, each in one row.
4. Every section named in the table or the exceptions, other than "Opening", is a whole heading that appears once in `skills/ai-sdlc/SKILL.md`. "Opening" is not empty. The four paragraphs the exceptions point to are where they say.
5. The Test author row equals `testAuthorSections` in `command-center/serve.mjs`.
6. Each row's sections stay within these limits, in bytes with each line ending counted as one byte:

| Role | Today | Limit |
|---|---|---|
| Scout | 10,020 | 11,500 |
| Planner | 18,142 | 20,000 |
| Test author | 7,949 | 9,000 |
| Implementer | 6,853 | 8,000 |
| Gates worker | 20,850 | 23,000 |
| Reviewer | 7,549 | 8,500 |
| Before-and-after verifier | 5,326 | 6,000 |
| Diagram designer | 4,531 | 5,000 |
| Publisher | 20,850 | 23,000 |
| CI and PR review worker | 8,023 | 9,000 |
| Retro worker | 6,891 | 8,000 |

   The failure names the role, its size and its limit. All of `SKILL.md` is 50,192 bytes. The limits do not count the exceptions, which a worker opens only when they apply.
7. `git diff origin/main...HEAD -- skills/ai-sdlc` is empty.
8. The ADR and its index row exist and give the measured numbers.
9. The pull request description has the table of bytes per role beside the 50,192 bytes of the whole file, and says `Refs #8`.
10. The retro reports the later measurement as a follow-up: run the saved script `measure-sections.mjs` over the first ten Claude Code stories that start after the merged change reaches the primary checkout, then post on issue #8 the KB read per story and the share outside each role's sections, beside today's 215 KB on average and 40%. The script reads only Claude Code records on this machine, so Codex and GitHub Copilot app stories are not counted. This happens after the story closes, and nothing in the factory starts it.

## Test level

Unit tests on the text, because the change is text. All go in `skills/jarvis/kickoff-sections-docs.test.mjs`, which imports `testAuthorSections` and `workerPhases`, both exported on the base, so each test fails there on its own.

- **Criteria 1 and 2:** the bullet, the definitions, the limit, each exception and each row, compared with the expected text.
- **Criteria 3 to 5:** read from the table. An empty or missing table fails and never passes for lack of rows.
- **Criterion 6:** sizes computed from `SKILL.md`. The same test also runs the check on made-up skill text at a limit and one byte over it, so the check is shown to pass and to fail. The real table is read first, so the test is red on the base.

Commands:

- Focused: `node --test skills/jarvis/kickoff-sections-docs.test.mjs adr-index.test.mjs private-details.test.mjs`
- `test` gate: `node affected-tests.mjs`
- `secrets` gate: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation` gate: no production code changes, so it is reported as not applicable. Each guarded passage is reverted by hand in a scratch copy, and its test must fail.
- Final check in publishing: `node e2e/run.mjs`

## Run decisions

- Before and after: none (`comparison: false`).
- Architecture diagram: none.

## Out of scope

- Splitting or rewording `ai-sdlc`, `pull-request`, or Jarvis's skill and background file.
- What subagents and background Jarvis read: 306 KB and 110 KB over the ten stories.
- The review round limit, which is COST-7. It may change section 5, whose row has about 950 bytes to spare.
- Issues #3, #5 and #9. A story that merges roles combines their rows.

## Plan critique

Two seats of the one authorized provider reviewed the draft separately. No second provider reviewed it. Every material finding was accepted, after checking it against the text:

- **Lost rules:** the first table hid rules that apply to several roles: waiting for subagents, adding work from an owner's answer, preflight before a gate, and shared resources. The four exceptions now cover them.
- **GitHub Copilot app:** a one-session worker would have kept only its first row. Its kickoff now carries every row.
- **Uneven comparison:** the draft compared this change's best case with the split's likely case, and its "read only these sections, before you start" would have raised reading. The wording is now a limit, and Problem shows both cases.
- **Measurement:** the first script used different section lists and picked the ten stories that finished first. The new one reads the table and orders stories by start.
- **Criteria:** "Opening" is not a heading, the explanatory text had no criterion, and the sizes were one byte off. All fixed.

## Context pack

Story COST-8, issue #8: each role reads only its own phase's instructions. The owner chose to name each role's sections in the kickoff instead of splitting the file; notes below about moving text describe the split that was set aside. Base `b78218a` (origin/main, unchanged when the scout ended). Issues #3, #5 and #9 wait for this story, so the change keeps every rule's meaning.

### Files and entry points

**The skill text.** `skills/ai-sdlc/SKILL.md` is 50,192 bytes and 199 lines; most paragraphs are one long line.

| Section (line) | Bytes | Who needs it |
|---|---|---|
| Frontmatter, overview, checklist, handover and scope rules (1-25) | 2,578 | every role |
| 0. Preflight (27) | 3,913 | every role runs the check; line 41's gate precedence rule matters to the scout, planner and any role that runs gates |
| Models (43), One worktree per story (47) | 1,620 | Models: roles that start subagents. Worktree: Jarvis and the planner |
| 1. Plan: Scout (55) | 1,997 | scout; the planner also relies on its probe rule |
| 1. Plan: lanes, run decisions, write and approve, critique (59-91) | 8,122 | planner |
| 2. Test-first handoff (93) | 5,676 | test author; its first paragraph (95) is the one spec-location rule, which the planner and publisher are pointed to |
| 3. Implement (115) | 2,743 | implementer |
| 4. Required gates and mutation testing (127) | 12,827 | gates worker, and the publisher for its quick gate |
| 5. Adversarial code review (153) | 3,439 | reviewer |
| 6. Before and after (159) | 1,216 | verifier |
| 7. Architecture diagram (165) | 421 | diagram designer |
| 8. Pull request (169) | 574 | pointer to the `pull-request` skill |
| 9. Retro (173) | 2,781 | retro worker |
| Gates (184) | 2,273 | every role |

The parts common to all roles, taken whole (overview, Preflight, Models, worktree, Gates), are 10,384 bytes.

Other files in play:
- `skills/ai-sdlc/references/plan-template.md` (4,778) and `skills/ai-sdlc/scripts/mutation-ranges.mjs`: named in the skill as `references/plan-template.md` and `<this skill>/scripts/...`, both relative to the skill folder. A phase file in a subfolder must keep them resolvable.
- `skills/pull-request/SKILL.md` (26,021): already split out as phase 8 (ADR 0045). It holds Publishing (line 24), PR review (36), the CI rules (14-18) and the lesson PR paragraph (50), which are different roles' turns. It sends its reader to `ai-sdlc` for the preflight, handover rule and `## Gates` (8), section 2's first paragraph (10) and phase 4 (31).
- `skills/jarvis/SKILL.md` (23,744), `RUNBOOK.md` (61,777), `BACKGROUND.md` (15,440): Jarvis's files. `BACKGROUND.md:5` already says to read the runbook or `ai-sdlc` only for the part needed.

**Code and text that send a reader to the skill:**
- `command-center/serve.mjs:18` `testAuthorSections` and `:160-166` `testingKickoff`: the only role kickoff written in code. It names two sections of `ai-sdlc/SKILL.md` and "section 2 of the skill".
- `command-center/serve.mjs:191,194` `jarvisKickoff`: gives background Jarvis the runbook and `ai-sdlc/SKILL.md` paths.
- `skills/jarvis/RUNBOOK.md:145` (kickoff template, Identity bullet): every other role's kickoff is written by Jarvis from this template, so this is where a role's phase file would be named.
- `skills/jarvis/BACKGROUND.md:5,7,10,11`; `skills/jarvis/SKILL.md:8,26,34,67,69,104-107`; `skills/jarvis/RUNBOOK.md:3,153`.
- `skills/ai-sdlc-setup/SKILL.md:71` and `assets/profile.schema.json:135`: "section 2 of `ai-sdlc`".
- `mission-console/README.md:54,79`; root `README.md:45,67,70,80`; `AGENTS.md` (the "how a phase ends" bullet lists `skills/ai-sdlc/SKILL.md`; the "moves or renames a skill section" bullet applies to this story).
- `THIRD_PARTY_NOTICES.md:8`: the critique guidance in `ai-sdlc` is MIT; its attribution (SKILL.md:87) moves with that section.

**Cross-references inside `ai-sdlc/SKILL.md`** that cross a likely file boundary: "Preflight section" (57, 75, 186), "Scout section" (79), "plan critique below" (79), "first paragraph of phase 2" (83), "phase 4" (121, 155), "phase 2 boundary" (147), "as the overview says" (157), "phase 3" (163), Publishing steps of the `pull-request` skill (95, 123, 125, 144), "return to phase 1" (25, 113, 119, 121, 125, 157). References within phase 4 ("the next bullet", "as below") stay valid if that section moves whole.

**Loading and installing:**
- `install.mjs` links or copies each skill's whole folder, git-tracked files only. A new file must be staged with `git add` before tests run.
- `adapters/harnesses.mjs:206-229` `skillsFingerprint` hashes every file under `ai-sdlc`, `jarvis` and `pull-request`, subfolders included, so files added inside those folders are covered. A new top-level skill folder is not, unless added to `fingerprinted`; it would also need a reinstall and `agents/openai.yaml` (ADR 0045).
- On this machine the Claude Code skills are links to the primary checkout, so the new layout applies to running stories once main is pulled.

### Rules that apply

- `AGENTS.md` is the only agent instruction file in the repository. Relevant bullets: keep the repository free of personal details; skills say "the owner"; a change to how a phase ends is traced through every file it lists; a moved section is grepped under its old name after every rebase; source files carry no comments; a new skill ships `agents/openai.yaml`; stage new files before testing.
- Keep one statement of each rule (`ai-sdlc` section 1, and ADR-style practice in `spec-location-docs` and `profile-gate-precedence-docs` tests): a phase file must point to shared text, not copy it.
- `ai-sdlc` keeps its phase numbers and headings (ADR 0045). README, the Jarvis phase table and tests rely on them.
- If the design is recorded as an ADR, the next number is 0060. COST-7 may take the same one; whichever story lands second renumbers.
- Team rule from the profile: reply to every pull request comment before resolving it.
- Gate or check mismatches: none found. `AGENTS.md` names the same quick `test` command and the same final check as the profile. Its instruction to leave `command-center/ui` files out of the mutation run narrows the profile's command and does not affect this story's likely files.

### Commands

- Focused: `node --test skills/ai-sdlc/*-docs.test.mjs plan-template.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs skills/pull-request/*-docs.test.mjs command-center/*-docs.test.mjs command-center/testing-kickoff.test.mjs`, and `node --test --test-name-pattern="test author" command-center/serve.test.mjs`.
- `test` gate: `node affected-tests.mjs` (never a bare `node --test`; run it in the background if it may pass 10 minutes).
- `secrets` gate: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- `mutation` gate: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`. It applies only if a production file changes, such as `command-center/serve.mjs`. If only text changes, each guarded passage is reverted by hand instead.
- Declined: lint, typecheck, build, dependencies, staticAnalysis.
- Final check (publishing): `node e2e/run.mjs`. Required pipeline: Tests.
- Measure: `node measure-skill-reads.mjs`, a script saved beside this file, outside the repository. It reads local Claude Code transcripts and prints the calls and bytes of lifecycle skill text for the ten most recently active earlier stories. COST-7 and COST-8 are filtered out by name.
- Profile settings that affect the plan: cross-model sharing not authorized; before and after `ask` (owner: none); architecture diagram `ask` (owner: none); spec in `docs/specs`; review round limit 3.

### Similar earlier changes

- PR #11 (`76af3f4`): changed the critique, review and retro text of `ai-sdlc/SKILL.md`. Issue #7 is partly done by it.
- PR #10 (`aab0e97`, ADR 0059): lean Claude Code workers; first call fell from 49.8K to 34.4K tokens. The skill split is separate from that saving.
- ADR 0045 and `skills/pull-request/pull-request-docs.test.mjs`: phase 8 moved out of `ai-sdlc`. The heading stayed with a one-paragraph pointer, and every pointer names the file by the preflight's `commandCenter.path`, with the installed skill as the GitHub Copilot app case, because that app's `commandCenter.path` holds no skills.
- CTX-1 (`docs/specs/story/ctx-1-lean-test-author-context.md`): the test author was limited to two sections of the one file, by name, with a heading test.
- NULLSPEC-1: the spec-location rule was put in section 2 only, because the test author reads nothing else.

### Risks

**Measured today** (probe over the transcripts of the ten most recently active earlier stories; bytes are tool results, so a truncated read counts only what came back):
- `ai-sdlc/SKILL.md` alone: 253 calls, about 1.5 MB, 108 sessions; the median session read 10.2 KB of it, the mean about 14 KB, the largest 85.6 KB. Most calls were shell slices (213 Bash, 28 Read, 12 Grep), so workers seldom read all 50 KB.
- Calls that read several skill files at once: about 1.4 MB, not attributable to one file.
- `jarvis/RUNBOOK.md`: about 1.2 MB. `pull-request/SKILL.md`: about 440 KB. `jarvis/SKILL.md`: about 90 KB. `BACKGROUND.md`: about 60 KB.

**Per story and role** (planner's probe, `plan/by-role.mjs` beside this file, same ten stories; it matches returned lines to skill lines, so it also counts shared calls and stories that worked on the skill itself): the median story reads 159 KB of `ai-sdlc/SKILL.md`, 121 KB of the runbook, 54 KB of `pull-request`, 17 KB of `jarvis/SKILL.md` and 15 KB of `BACKGROUND.md`. Phase 4's text alone is about 750 KB of the 2,104 KB total; at least 279 KB of it went to roles other than gates.

**Projected split** (`plan/prototype.mjs` and `plan/project.mjs`; assumes each worker reads its whole list once; Jarvis and subagents unchanged): `ai-sdlc` text falls from 2,171 to 2,017 KB over the ten stories, and all tokens from 519M to about 517M. Reading the skill is about 13.2M tokens, 2.5% of the total.

**Outside own sections** (`plan/measure-sections.mjs`, which reads the plan's table and replaces the earlier scripts): 2,152 KB read, 863 KB of it (5.5M of 13.2M tokens) outside what the role needs: scouts 306 KB, planners 113, retro workers 107, gates workers 105, test authors 100, implementers 87. If every worker read its whole row, the total would be 2,037 KB. Subagents and background Jarvis are in the total and not in the 863.

1. **The saving can vanish.** The median session already reads 10.2 KB, and the common parts taken whole are 10.4 KB before any phase text. If every role must read them all plus its phase, the scout reads 12.4 KB, the implementer 13.1, the reviewer 13.8, the retro worker 13.2 and the gates worker 23.2. The gain then comes only from fewer calls and no whole-file reads. The common file has to be smaller than today's common parts for the median to fall.
2. **The test author can get worse.** It is sent to 7.9 KB today (section 2 and Gates). Requiring the common parts as well would raise that.
3. **Scope of "lifecycle skills".** The issue body measures only `ai-sdlc`. The runbook costs nearly as much, but issue #5 would remove many of the Jarvis turns that read it. The owner kept the scope to `ai-sdlc`.
4. **31 test files read `ai-sdlc/SKILL.md`** and check its exact wording: 17 in `skills/ai-sdlc/`, 8 in `command-center/`, 3 in `skills/pull-request/`, 2 in `skills/ai-sdlc-setup/` (`gate-stages-docs`, `scripts/preflight.test.mjs`) and `plan-template.test.mjs`. They need new paths with assertions unchanged. Those that depend on structure, not just a phrase:
   - `test-author-isolation-docs`: slices from the section 2 heading to the section 3 heading.
   - `pull-request-docs:116-123`: slices from the phase 8 heading to the phase 9 heading, and wants one paragraph.
   - `spec-location-docs`: first paragraph under the section 2 heading, last paragraph of "Write and approve the spec".
   - `gate-stages-docs`: sections 0, 4, 5 and Gates by heading.
   - `profile-gate-precedence-docs`: the precedence rule sits once, in `SKILL.md`, across all Markdown under `skills/`; also Scout, run decisions and the first Gates bullet.
   - `plan-template.test.mjs`: four headings, each naming `references/plan-template.md`.
   - `serve.test.mjs:325-373` and `testing-kickoff.test.mjs:34-41`: the kickoff's file, headings and "section 2 of the skill" wording.
5. **Checks that would pass without checking.** Tests that assert wording is absent (`queued-reply-docs:37`) or present once (`critique-recheck-docs:21`) read one file. After a move they can pass while the phrase sits in another phase file, so they need to read every file of the skill.
6. **Lost or changed text.** A move across files is easy to get wrong and hard to review by eye. A one-off comparison of the old file's lines with the new files' combined lines would show every line that is not a pure move.
7. **A role that needs another phase's text**: the publisher needs phase 4 and section 2's first paragraph; a surviving mutant sends a gates worker to the phase 2 boundary; the planner needs the Scout probe rule; background Jarvis checks a handoff against the finished phase's gate and staffs the next. Each needs an explicit pointer.
8. **Runs without the Command Center** have one session run every phase, and the GitHub Copilot app keeps one session across phases. They must still find each phase's file from `SKILL.md`, in order, relative to the installed skill folder.
9. **Overlap with COST-7** (review round limit in code, same base, running now). Likely shared files: `skills/ai-sdlc/SKILL.md` section 5 (line 157), `skills/jarvis/RUNBOOK.md:149`, `skills/jarvis/SKILL.md:76`, `mission-console/README.md`, `skills/ai-sdlc/return-to-testing-docs.test.mjs:41`, and `docs/adr/README.md` if both add an ADR. If COST-7 lands first, its edit to section 5 must be carried into the moved text: git shows a conflict or a deleted block, not where the text went. COST-7's `mission-console/store.mjs` work should not overlap.
10. Unverified: whether Codex and the GitHub Copilot app load only `SKILL.md` when a skill starts and leave other files until asked. The repository already relies on this for `references/plan-template.md`, but it was not probed. Source: the existing skill layout.
11. Unverified: the issue's "322 times across ten stories". The probe found 253 single-file calls plus shared ones, over a set of ten stories that may differ. Source: issue #8.
