# GPREC-1: The profile's gate and check commands win over a repository's agent instruction files, and the scout lists any mismatch for the owner

Work item: #312. Branch `story/gprec-1-profile-gates-win-scout-flags-mismatch`, base `bd23db4`. Spec: `docs/specs/story/gprec-1-profile-gates-win-scout-flags-mismatch.md`.

## Problem

A story reads gate commands from two places: the profile, which `ai-sdlc` says to use as given, and the repository's agent instruction files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules`, Copilot instructions), which the Scout section says to take "as given". Nothing says which wins when they disagree, so a worker that read an instruction file can run a gate command the owner moved or replaced in the profile, on every gate pass, and nobody is told. In a repository the owner does not control, the team can edit its instruction file while the profile stays put. This affects every owner running stories in a repository with its own instruction files.

## Settled decisions

1. The planner asks about a mismatch in one console question in phase 1, listing each mismatch with its file and line; outside the Command Center it goes in chat with the rest of the Grill Me frontier. The scout only lists the mismatch in the context pack (`gprec1-ask-route`).
2. When the owner answers "change the profile", the story keeps running: the planner records the answer as a settled decision and tells the owner to run `change AI SDLC setup` in a chat; later worker turns pick up the saved change (`gprec1-change-profile`). The skills do not yet make each worker rerun the preflight check, so Design adds that for every worker that runs a gate or check.
3. The owner is asked once per story: each story's scout checks again and its planner asks again while the mismatch remains. No stored state; skill text only (`gprec1-ask-once-scope`).
4. No before-and-after comparison (`gprec1-before-after`).
5. No architecture diagram (`gprec1-diagram`).
6. Planner: the rule covers the profile's `gates` and `checks` only, as #312's Expected section says, including a gate or check an instruction file requires that the profile lacks or the owner declined. Pipelines, spec location and branch pattern are left out.
7. Planner: the one statement of the rule is the Preflight profile-reading paragraph of `skills/ai-sdlc/SKILL.md`; every other edit points to it. Phase 4 and `skills/pull-request/SKILL.md` step 4 are not edited: they already run the profile's commands and the spec's final checks, and MUTINC-1 (#299) is editing both.
8. Planner: outside the Command Center the planner is the owner's own chat, which can run `ai-sdlc-setup` itself, so the "worker cannot change the profile" sentence applies under the Command Center only.

## Design

### skills/ai-sdlc/SKILL.md, Preflight profile-reading paragraph

Append to the end of the paragraph that lists the check's output (after "When a later phase needs an answer the profile lacks, ask that one question through `ai-sdlc-setup` and continue."):

"For gate and check commands, the profile wins over the repository's agent instruction files. Every phase runs each gate and check with the profile's command, changed only as this skill allows, such as a narrowed final check or a timeout rerun's flags, and never runs a gate or check that an instruction file or a team-rule source requires but the profile lacks or the owner declined. The instruction files still govern how code is written and every other way of working they describe. A mismatch is an instruction file or a team-rule source naming a command for a gate or check that runs a different tool, script or set of tests than the profile's (the profile's placeholders and narrowing are not a difference), or requiring a gate or check the profile lacks or declined. The scout lists each mismatch in the context pack, and the planner asks the owner about them once per story, in one phase 1 question that lists each with its file and line: keep the profile's commands, or change the profile. Under the Command Center a story worker cannot change the profile, so on "change the profile" the story continues: the planner records the answer as a settled decision and tells the owner to run `change AI SDLC setup` in a chat. Outside it, the planner makes the change through `ai-sdlc-setup` with the owner before posting the plan. A worker that runs a gate or check runs the preflight check in that turn first and uses its commands, so a change saved mid-story applies from that turn."

### skills/ai-sdlc/SKILL.md, Scout paragraph

- Change "and take each written instruction as given)" to "and take each written instruction as given, except a gate or check command, which the profile decides as the Preflight section says)".
- Insert before "When the story corrects a stated fact or rule": "List each gate or check mismatch the Preflight section defines under Rules that apply, with its file and line and the profile's command, and give the profile's command for each gate and check under Commands."

`skills/ai-sdlc/layout-test-docs.test.mjs` pins text from "When the story corrects" on; it is unchanged.

### skills/ai-sdlc/SKILL.md, Settle the run decisions

The sentence ending "are already answered by the profile; do not ask them again." becomes "... are already answered by the profile; do not ask them again, except a gate or check mismatch the context pack lists, which the Preflight section says to ask once." Without it the planner reads "required gates ... do not ask them again" and skips the question.

### skills/ai-sdlc/SKILL.md, Gates

The first bullet becomes: "A story starts only on a passing preflight check, and every setting the profile answers is used as saved; the Preflight section says what runs when an agent instruction file names a gate or check differently."

### skills/ai-sdlc/references/plan-template.md

- Context pack "Rules that apply": "Conventions, agent instruction files, team rules and gates, and each gate or check mismatch with an instruction file or a team-rule source, with its file and line."
- Context pack "Commands": "The focused and full test commands; for each gate and check, the profile's command."
- Both Test level paragraphs: "each local final check to run in publishing" becomes "each local final check the profile lists to run in publishing", so the spec never carries an instruction file's final check to `pull-request` step 4. `skills/pull-request/final-gate-docs.test.mjs` splits the template on "each local final check" and matches "as its exact command ... narrowed ..."; both still hold.

### skills/ai-sdlc/profile-gate-precedence-docs.test.mjs (new)

A doc test in the style of `spec-location-docs.test.mjs`: reads the files with CRLF normalised and whitespace collapsed, picks paragraphs by heading, and asserts the text above. It imports nothing from story code, so it loads on the base and each test shows its own red.

### Files checked and left unchanged

- `skills/pull-request/SKILL.md` :8 applies the preflight profile and `ai-sdlc`'s Gates; :31 runs the profile's gates and the spec's final checks, which now come from the profile. MUTINC-1 owns :31.
- `skills/ai-sdlc-setup/SKILL.md` :28 and repository question 1 read instruction files to suggest commands for the profile: the "change the profile" route.
- `skills/jarvis/RUNBOOK.md` kickoff has no gate-command line; `skills/jarvis/BACKGROUND.md` checks gate evidence against `ai-sdlc`'s phase gate, so the rule reaches it there.
- `skills/ai-sdlc/SKILL.md` retro already says "A gate or command that proved wrong is a profile change through `ai-sdlc-setup`".
- `skills/adversarial-code-review/SKILL.md` flags changed lines that break instructions, not which gate ran.

A team-rule source (a web address or file in the profile's team rules) counts with an instruction file in the mismatch definition, the "requires" clause and the template Rules line, so a gate named only in a team rule is listed and asked about (review round 1, F2). The Scout exception already covers team rules.

## Acceptance criteria

1. The Preflight paragraph containing "Use these values as given" ends with the paragraph of sentences in Design, word for word, starting "For gate and check commands, the profile wins over the repository's agent instruction files." and ending "so a change saved mid-story applies from that turn."
2. The Scout paragraph contains "take each written instruction as given, except a gate or check command, which the profile decides as the Preflight section says)" and the inserted sentence in Design, and no longer contains "take each written instruction as given)".
3. The Settle the run decisions sentence ends "do not ask them again, except a gate or check mismatch the context pack lists, which the Preflight section says to ask once."
4. The first Gates bullet reads as in Design.
5. The plan template's Rules that apply and Commands lines read as in Design, and both Test level paragraphs contain "each local final check the profile lists to run in publishing".
6. Across `skills/**/*.md`, every sentence that mentions an instruction file together with "wins", "precedence", "overrides" or "instead of the profile" is in the Preflight paragraph; "wins over the repository's agent instruction files" appears exactly once.
7. The inserted sentences (criteria 1 to 5) name no repository, story id, or command of this repository: checked by the test on the extracted new text, not the whole paragraph.
8. Existing doc tests, including `layout-test-docs.test.mjs`, `critique-recheck-docs.test.mjs` and `skills/pull-request/final-gate-docs.test.mjs`, still pass.

## Test level

Doc test over skill text: the change is text only. The test author writes `skills/ai-sdlc/profile-gate-precedence-docs.test.mjs`, one test per criterion 1 to 6, each red on base `bd23db4`. Criterion 7 runs on the extracted text, so it fails on base because the text is missing, and guards the wording after. Criterion 8 is the existing tests.

- Focused: `node --test skills/ai-sdlc/profile-gate-precedence-docs.test.mjs`
- Neighbours: `node --test skills/ai-sdlc/*.test.mjs skills/pull-request/*.test.mjs skills/ai-sdlc-setup/*.test.mjs`
- Quick gate (profile): `node affected-tests.mjs`; `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: not applicable (no production code); per phase 4, revert each guarded passage in a scratch copy and confirm its test fails. Each gate run's duration goes in the handoff.
- Final checks in publishing: `node e2e/run.mjs` in full (it takes no narrowing), then the Tests pipeline. If a billing block refuses CI, say so and report the local runs.

## Run decisions

No before-and-after (`comparison` false). No architecture diagram.

## Out of scope

- This repository's own `AGENTS.md` gate line: AGATE-1 (#311).
- Phase 4 of `skills/ai-sdlc/SKILL.md` and `skills/pull-request/SKILL.md` step 4: MUTINC-1 (#299). Take `origin/main` by rebase before publishing (no merge commits) and check the edited sentences again after it.
- Remembering an answer across stories, and any profile field or code change.
- Pipelines, spec location and branch pattern named in instruction files.

## Plan critique

Cross-model review is off, so two Claude seats reviewed the packet separately; no second provider reviewed the plan. Changes made:

- Both seats: nothing made a worker rerun the preflight check each turn, which the "change the profile" answer relied on. A worker that runs a gate or check now reruns it first (Design, Preflight; decision 2).
- Both seats: the context pack's Commands section and the spec's Test level could still carry an instruction file's command into later phases. Commands and Test level now take the profile's commands (plan template).
- Both seats: a gate the instruction file requires but the profile lacks or declined was not covered. It is now a mismatch and does not run.
- Seat B: "every phase runs the profile's command" contradicted allowed narrowing and timeout flags, and placeholders would always look different. Both are now named as allowed, and a mismatch is defined by tool, script or tests run.
- Seat A: "a worker cannot change the profile" is true under the Command Center only (decision 8).
- Both seats: criterion 6 counted one phrase and could not catch a restatement in other words; criterion 7 could not be red on base. Both are now tested on extracted text with defined patterns.
- Checked and unchanged: retro (already routes command lessons to setup), adversarial review, Jarvis BACKGROUND (points to `ai-sdlc`'s gate).

## Context pack

Story: Profile gate commands win over a repository's instruction files, and the scout flags a mismatch (issue #312). Branch `story/gprec-1-profile-gates-win-scout-flags-mismatch`, base `origin/main` bd23db4. Scouted read-only on 2026-12-14.

### What the unchanged skills do today

- `skills/ai-sdlc/SKILL.md:41` (Preflight, profile-reading paragraph) lists the profile values, including required gates, declined gates and `repo.checks.quick`/`repo.checks.final`, and says "Use these values as given; do not substitute a default of your own." It does not mention a repository's instruction files, so it does not say which wins when one names a different gate command.
- `skills/ai-sdlc/SKILL.md:57` (Scout) tells the scout to read agent instruction files for any harness (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules`, `.github/copilot-instructions.md`) and the team rules, "and take each written instruction as given". Read literally, a gate command in `AGENTS.md` is a written instruction the scout takes as given. Nothing asks the scout to compare it with the profile's gates or checks.
- `skills/ai-sdlc/SKILL.md:125` (phase 4) runs every required gate and quick check "with the command the profile gives"; `:129` "each entry of `repo.checks.quick`, with its command as given"; `:143` "Do not add a gate's tool or change a gate's command on your own ... that is a profile change through `ai-sdlc-setup`." `:178` (Gates) "every setting the profile answers is used as saved." So phase 4 already implies the profile's command, but never says what to do when an instruction file disagrees, and a worker that read the instruction file in the same session follows it (MUTINC-1, per #312).
- `skills/ai-sdlc/SKILL.md:39` says a story worker under the Command Center cannot write the profile; profile changes go through `ai-sdlc-setup` (`change AI SDLC setup`), run in a chat with the owner.
- Live example (this repository, not to be named in the skill): `AGENTS.md:25` says "a story's `test` gate here is `node affected-tests.mjs --e2e`", while the profile's quick `test` gate is `node affected-tests.mjs` and `node e2e/run.mjs` is a final check. #311 (AGATE-1) fixes that line; its worktree has no changes yet.

### Files and entry points

- `skills/ai-sdlc/SKILL.md` lines 41 and 57: the two paragraphs the story edits.
- `skills/ai-sdlc/references/plan-template.md:124`: Context pack "Rules that apply" reads "Conventions, agent instruction files, team rules and gates." A natural place to name the mismatch list in the shape the scout fills.
- New doc test beside `skills/ai-sdlc/*-docs.test.mjs`. Existing pattern: read `SKILL.md`, collapse whitespace with `.replace(/\s+/g, ' ')`, `assert.match` a phrase (`owner-answer-recheck-docs.test.mjs`), or split by heading and pick a paragraph (`spec-location-docs.test.mjs`).

### Files that restate gate handling (grep results)

None restates "which wins"; each names the profile as the source of the gate commands:

- `skills/pull-request/SKILL.md:31` step 4: "The quick gate is the profile's required gates and quick checks. The local final checks are the ones the spec's Test level names, each as its exact command, run as given". MUTINC-1 edits this same sentence (adds "run as phase 4 of `ai-sdlc` says, including recording a pass").
- `skills/pull-request/SKILL.md:8`: phase 8 already says the preflight profile and `ai-sdlc`'s `## Gates` apply.
- `skills/ai-sdlc-setup/SKILL.md:28` (Detect): setup reads "the repository's contribution guide and agent instruction files, for the commands the project already uses", and `:66`/`:69` suggest quick and final checks from what it finds. This is where an instruction file's command legitimately enters the profile; it is the "change the profile" route.
- `skills/jarvis/RUNBOOK.md:138-157` (kickoff template): no gate-command line; the "Gates:" bullet is about ordering (no code before approval). `RUNBOOK.md:73` mentions "the programs the profile's gates use" for permissions only.
- `skills/jarvis/SKILL.md`, `skills/jarvis/BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md`: no gate-command handling found.
- `skills/adversarial-code-review/SKILL.md:120`: reviewers flag lines that break the repository's agent instructions. Not gate commands, but a reviewer could raise "the story ran the profile's test command, not AGENTS.md's"; out of scope unless the planner wants a pointer.

### Rules that apply

- `AGENTS.md`: skills say "the owner", name no person or repository; keep harness-neutral; source files carry no comments (`comment-ratchet.mjs`); a change that moves or renames a skill section greps old references after every rebase; a change to how a phase ends updates the listed files together (this story does not change how a phase ends).
- AGENTS.md line 25 is the bug #311 fixes; this story's gates follow the profile (kickoff).
- Memory/process: scout releases then hands off; `draft-plan` and questions belong to the planner. Review phase cannot ask questions.
- Docs-test regexes span neighbouring sentences: inserting text between pinned sentences breaks other tests. Sentences pinned near the edit points: check `grep -l "take each written instruction as given\|Use these values as given" skills/**/*.test.mjs` before editing (none found by name in this scout; the planner should rerun it).
- Team rule: reply to every pull request comment before resolving it.

### Commands

- Focused: `node --test skills/ai-sdlc/<new>-docs.test.mjs`, plus `node --test skills/ai-sdlc/*.test.mjs skills/pull-request/*.test.mjs skills/ai-sdlc-setup/*.test.mjs` for neighbouring doc tests.
- Quick gate (profile): `node affected-tests.mjs`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation only if production code changes (expected: none, so hand-revert each guarded passage per phase 4).
- Final gate: `node e2e/run.mjs`, then pipeline "Tests".

### Similar earlier changes

- PROBE-1 (#306): added a sentence to the same Scout paragraph (`:57`, probe and Unverified rule) with a doc test; the shape to follow.
- Gate split (#295): introduced `repo.checks.quick`/`final` and the "Use these values as given" sentence's current list.
- `skills/ai-sdlc-setup/gate-stages-docs.test.mjs`, `skills/pull-request/final-gate-docs.test.mjs`: doc tests pinning gate wording.

### Open decisions for planning (not settled by the issue)

All four are settled in the plan's Settled decisions: (1) planner console question in phase 1, one per story; (2) the story keeps running and the owner runs `change AI SDLC setup`; a worker that runs a gate or check reruns the preflight check first, since nothing made workers do so before (both plan critique seats); (3) phase 4 is not edited; (4) gate and check commands only, including a gate an instruction file requires that the profile lacks or declined. The list below is kept as the scout wrote it.

1. How the owner is asked about a mismatch: a console `question` from the planner in phase 1 (the scout cannot ask), with options "Keep the profile's command" and "Change the profile through `ai-sdlc-setup`". Outside the Command Center, asked in chat with the rest of the frontier.
2. What happens on "change the profile": a worker cannot write the profile, so the story continues on the profile as it stands and the owner (or Jarvis in chat) runs `change AI SDLC setup`; or the story holds until the profile changes. Also whether later stories are asked again while the mismatch persists ("asked once" per story or per repository).
3. Whether to tell workers in later phases explicitly (phase 4 sentence) or rely on the one statement at `:41` plus the existing `:143` sentence.
4. Whether the mismatch check covers only gate and check commands, or also required pipelines and spec location.

### Risks

- MUTINC-1 (#299) is in gates and edits `skills/ai-sdlc/SKILL.md` phase 4 (lines 131-148) and `skills/pull-request/SKILL.md:31`. The plan edits `:41`, `:57`, the run-decisions sentence (`:75`), the first Gates bullet (`:180`) and the plan template's Rules that apply, Commands and both Test level lines, none of which MUTINC-1 touches; any pointer added in `pull-request` step 4 would collide with MUTINC-1's edit. Rebase onto main before publishing.
- AGATE-1 (#311) edits `AGENTS.md:25` only; no overlap.
- "Take each written instruction as given" (`:57`) and the new rule contradict unless the new wording carves gate and check commands out of it explicitly.
- Unverified: whether any other harness's instruction file format (`.cursor/rules` directory, `.github/instructions/*.instructions.md`) is in common use for gate commands; source: the issue's list. The rule should name the class ("agent instruction files"), not every file.
