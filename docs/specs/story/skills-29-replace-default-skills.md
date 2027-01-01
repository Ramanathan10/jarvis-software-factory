# SKILLS-29: A person can replace a default factory skill with their own

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/29. Branch `story/skills-29-replace-default-skills`, base `4753862`. Spec: `docs/specs/story/skills-29-replace-default-skills.md`.

Mode: Standard (owner, question `mode`). Touches risky code: yes. It changes which instructions a worker follows, how the saved profile is read and what a restricted worker may read.

## Problem

Each `ai-sdlc` phase names its skill directly, so a person with their own implementation or testing workflow cannot use it without editing the factory.

## Settled decisions

1. Six phases can be replaced: plan interview, test-first, implementation, review, before-and-after, diagram (`phases`).
2. Replacements are declared in the profile: one map for the machine and an optional map per repository that wins phase by phase; a repository can set a phase back to the default (`where`).
3. A replacement is found by the name of an installed skill in the harness's own skills folder, different from every factory skill. Skills from plugins are not covered (`found`).
4. A declared replacement that is not installed gets a warning, and the default is used (`missing`).
5. An invalid declaration also gets a warning and the default (`bad-name`).
6. A replacement review skill meets the same bar as the default (`review-panel`).
7. The first-run interview does not ask; the owner sets it by changing setup (`setup`).
8. Dashboard role labels stay; a follow-up issue covers them (`labels`).
9. The guided skill for writing a replacement is a follow-up story (`setup`).
10. A review replacement stands in for `adversarial-code-review` only, which is the full panel (`review-scope`). The Fast self-review and the one independent reviewer stay as today, so a Standard story reviewed by one independent reviewer does not run it.
11. A plan interview replacement covers feature and bug stories (`bug-interview`).
12. Planner's choice: the field is `replacementSkills`, with keys `planInterview`, `testFirst`, `implementation`, `review`, `beforeAndAfter`, `diagram`.

## Design

### skills/ai-sdlc-setup/assets/profile.schema.json and profile.example.json

`replacementSkills`, an object, at the top level and in `repos.<slug>`. The schema does not restrict its keys or values, because decision 5 makes a bad entry a warning. A `replacementSkills` that is not an object stays a schema problem.

### skills/ai-sdlc-setup/scripts/preflight.mjs

- The effective declaration for a phase is the repository's when its map has the key (`null` included), otherwise the machine's. `null` and an absent key mean the default, with no warning.
- A declaration is used when the key is one of the six, the value is a skill folder name (letters, digits, `.`, `_` and `-`, starting with a letter or digit), it is not a factory skill name (compared without regard to case), and `<harness skills folder>/<name>/SKILL.md` is a file, following symlinks. A path that cannot be looked up (too long, unreadable, a link loop) counts as no file. The harness skills folder comes from `folders()` in `adapters/harnesses.mjs`.
- `check` returns `replacements`: `{ "<phase>": { "skill", "path" } }`, `path` being the full path of `SKILL.md`. It holds only used declarations and is `{}` otherwise.
- Every other effective declaration adds one warning naming the phase, the value, the reason and that the default is used. A key outside the six warns from either map. Without a harness argument each declaration warns that it was not looked up. The Command Center that supplies the harness can be older than the setup skill; when it names no skills folder, each declaration warns so and the check still passes.
- These warnings never fail the check and do not make `nextSteps` suggest installing a component.
- A `factorySkills` list in the script, with a test that it equals the folders under `skills/` that hold a `SKILL.md`. A copy install cannot list them: its skills folder also holds the owner's skills.
- `answers` adds a row "Replacement skills" to the machine table (question 9) and the repository table (question 14), valued `{}` when unset. Neither counts as unanswered.

### skills/ai-sdlc/SKILL.md

New `### Replacement skills` under `0. Preflight`, before `Models`. It is the only statement of the rule:

- The profile field, its six keys and the phase each covers, and that machine and repository maps merge as the check reports them.
- The worker that runs the phase, or the subagent it starts for it, runs the preflight check that turn. When `replacements` has the phase, it reads the file at `path`, never a skill found by name, and follows it instead of the default skill. For `testFirst`, which has no default skill, it follows it for how tests are written.
- It records `activity` naming the replacement and phase, or the warning when a declared one was not used.
- **Contract.** A replacement does only the phase's work. Everything `ai-sdlc` says about the phase still applies and wins over the replacement: console events, questions, handoffs, releases, gates, the owner's approvals, evidence, scope and the separation of test author and implementer. It never pushes or opens a pull request. Per phase:
  - `planInterview`: asks the owner only as `ai-sdlc` asks, leaves every decision to the owner and edits nothing before approval. The planner writes the plan with the template.
  - `testFirst`: tests and fixtures only, valid red.
  - `implementation`: the spec is the scope; it is given the profile's implementation level; it never weakens a test.
  - `review`: used only where `adversarial-code-review` is, for the full panel; the story mode picks the review method and the skill cannot change it; reviewers are read-only and outside the implementing session; the panel uses two distinct model classes with unanimous sign-off; code goes to another provider only when authorized; verdicts, findings and the round limit are as in section 5.
  - `beforeAndAfter`: captures and reports; only the owner accepts.
  - `diagram`: produces a form the pull request description can render.

`Feature lane`, `Bug lane` and sections 2, 3, 5, 6 and 7 each gain one pointer: when `replacements` has the key, follow `Replacement skills`. `Bug lane`'s "Grill Me's frontier format" becomes the plan interview skill's format. Section 5's pointer is on the full panel only. `Models` names the replacement where it names `adversarial-code-review`. The Preflight paragraph on warnings says a replacement warning is not a missing component: the owner is told once and the default is used, with nothing to install.

### command-center/serve.mjs

The test author's kickoff says "Read only the ... sections, and any passage they send you to", so the pointer in section 2 can be followed. `testAuthorSections` does not change.

### adapters/harnesses.mjs

For a `restricted` worker on a harness that takes read rules (Claude Code), add read access to each declared replacement's folder that exists in that harness's skills folder: the link path and its target, both of which a probe showed are needed. Any declaration in the machine or a repository map whose value passes the same name rule counts. Any other value, such as `*` or a path, grants nothing, and a skill that is not installed adds no rule and does not stop the start. Unrestricted workers and Codex need nothing.

### Docs

- `skills/ai-sdlc-setup/SKILL.md`: machine question 9 and repository question 14, "Replacement skills", asked only when the owner asks to change them, also not on a redo. Offer the installed skills that are not the factory's; `null` in a repository returns a phase to the default. Points to `Replacement skills`.
- `skills/jarvis/RUNBOOK.md` permissions paragraph and the schema's `workerPermissions` description: a restricted worker also reads the declared replacement skills.
- `skills/jarvis/SKILL.md` persona table: one sentence saying the column names the default and pointing to `Replacement skills`.
- `README.md`: one sentence after the skills table pointing to `Replacement skills`.
- `docs/adr/0069-a-profile-can-replace-a-phase-skill.md` and its index line: why the profile, by name, read by path.

## Acceptance criteria

1. With no `replacementSkills`, `check` returns `replacements: {}` and the same warnings as before.
2. A valid, installed machine declaration appears in `replacements` with the name and the full `SKILL.md` path under the named harness's skills folder, for each harness, honouring `CLAUDE_CONFIG_DIR`.
3. A repository declaration wins over the machine's for that phase only; repository `null` gives the default with no warning; an invalid or missing repository value gives the factory default, not the machine's.
4. Each of these gives one warning and no entry, with `ok` still true: not installed; folder without `SKILL.md`; factory skill name in any case; a path, `.`, `..`, `*`, empty or non-string value; unknown phase key; no harness argument.
5. A `replacementSkills` that is a string or array makes `check` fail.
6. `factorySkills` equals the skills the repository ships.
7. `answers` shows the two rows; `unanswered` never lists them.
8. A restricted Claude Code worker's command line holds a `Read` rule for a declared replacement's link path and target. A value that fails the name rule, or a skill that is not installed, adds none and the command is still built. Unrestricted command lines are unchanged.
9. The test author's kickoff allows passages its sections send it to.
10. `Replacement skills` states the field, keys, reading by path, the fallback, the activity and the contract above. Each of `Feature lane`, `Bug lane` and sections 2, 3, 5, 6, 7 points to it; no other file restates the rule. Section 5 applies a replacement to the full panel only, and the bug lane asks in the replacement's format after reproducing the bug.
11. The setup skill, runbook, schema description, Jarvis persona table, README and ADR say what Docs lists.
12. The Preflight paragraph on warnings says a replacement warning names nothing to install.
13. Existing role size limits in `kickoff-sections-docs.test.mjs` still hold.

## Test level

Unit tests on `check` and `answers` with temporary profile and skills folders, and on the worker command line in `adapters/harnesses.test.mjs`. Text tests for the skill wording. Red first: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs adapters/harnesses.test.mjs command-center/testing-kickoff.test.mjs skills/ai-sdlc/replacement-skills-docs.test.mjs`. Quick gate: `node affected-tests.mjs`. Local final check in publishing: `node e2e/run.mjs`.

## Run decisions

- Before and after: no. Nothing on a screen changes (`comparison: false`).
- Architecture diagram: none. No component is added and none talks to a new one.

## Out of scope

- Replacing `pull-request`, `greploop`, `learnings`, `self-improvement` or scouting.
- Dashboard labels and the guided skill (follow-up issues).
- Replacements committed in a target repository, given by path, or supplied by a plugin.
- What the factory writes into a repository (WRITES-28, which also edits the schema, preflight and setup skill).

## Plan critique

One reviewer, a Claude subagent on the authorized provider. No second provider reviewed: the profile does not authorize cross-model sharing. It read the code and ran no tests.

1. Replacement warnings would be treated as missing components (high). Checked, real: the Preflight paragraph says every other warning names one. Fixed in Design and criterion 12.
2. An uninstalled declared skill could throw while building a restricted worker's command (medium-high). Checked, real for the target lookup. Fixed: only existing folders get rules (criterion 8).
3. Section 5 did not say which reviews a replacement covers (medium-high). Real. Owner decided: decision 10.
4. The bug lane would keep Grill Me (medium). Real. Owner decided: decision 11.
5. A value such as `*` would widen the read rule (low-medium). The wildcard's effect was not probed. Fixed with the name rule.

## Context pack

Base `4753862` (origin/main). Issue #29 findings rechecked against it: all hold.

### Files and entry points

- `skills/ai-sdlc/SKILL.md`: names each phase skill by name. `Feature lane` (line 79, `grill-me`), section 2 (test-first, no skill; line 119), section 3 (line 137, `ponytail`), section 5 (lines 177-179, `adversarial-code-review`), section 6 (line 185, `before-and-after`), section 7 (line 191, `diagram-design`), section 8 (line 195, `pull-request`), section 9 (lines 201-202, `learnings`, `self-improvement`). `skills/pull-request/SKILL.md` line 20 names `greploop`.
- `skills/ai-sdlc-setup/assets/profile.schema.json`: profile schema, `additionalProperties: false` at the top level and in `repos.<slug>`. `profile.example.json` is validated by `preflight.test.mjs:40`.
- `skills/ai-sdlc-setup/scripts/preflight.mjs`: `check()` (line 294) builds the run configuration; `validate()` (line 21) supports type, enum, minLength, items, required, properties, additionalProperties, not patterns. The CLI (line 463) loads the harness row from the Command Center's `adapters/harnesses.mjs` only when a harness is named. `answers()` (line 385) feeds the setup change table.
- `adapters/harnesses.mjs`: `folders(row, home, env).skills` gives each harness's skills folder (line 319). `workerSettings()` (line 171) gives restricted workers read access to `commandCenterPath` only. Claude Code workers keep the `Skill` tool (line 76).
- `command-center/serve.mjs`: `testAuthorSections = ['2. Test-first handoff', 'Gates']` (line 19); `testingKickoff` (line 156) tells the test author to read only those sections.
- `skills/jarvis/RUNBOOK.md` "Sections each role reads" (line 160): which `ai-sdlc` headings each role reads. Pinned by `skills/jarvis/kickoff-sections-docs.test.mjs`.
- `skills/jarvis/SKILL.md` persona table (lines 104-115) and `mission-console/roles.mjs` (lines 5-34) name the default skills as labels shown on the dashboard.
- `install.mjs` line 65 installs every `skills/*` folder with a `SKILL.md`; a same-named skill of the owner's is `blocked` (link harness) or moved aside (copy harness). ADR 0008.
- Factory skill names: adversarial-code-review, ai-sdlc, ai-sdlc-setup, before-and-after, diagram-design, explainer, greploop, grill-me, jarvis, learnings, ponytail, pull-request, self-improvement. On a copy harness the skills folder also holds the owner's own skills, so preflight cannot list factory skills from the folder beside it.

### Rules that apply

- `AGENTS.md`: keep the store and Command Center harness-neutral; `git add` new installed files before tests; no source comments (`comment-ratchet.mjs`); no real names or work details; a skill rule change is traced to every file that restates it; ADRs under `docs/adr/` (next free number 0069, recheck at commit).
- Issue constraint: state the replacement rule once and point every other file to it; `ai-sdlc` keeps story events, handoffs, gates and test-author/implementer separation, and that contract is written down.
- Team rule: reply to every pull request comment before resolving it.
- No gate or check mismatch between `AGENTS.md` and the profile.

### Commands

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs skills/jarvis/kickoff-sections-docs.test.mjs command-center/serve.test.mjs`
- test gate: `node affected-tests.mjs`
- secrets gate: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- mutation gate: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Final check End-to-end: `node e2e/run.mjs`. Required pipeline: Tests.

### Similar earlier changes

- `docs/specs/story/models-1-explicit-model-choice.md`: a profile field with schema, preflight warning and setup wording.
- `docs/specs/story/gprec-1-profile-gates-win-scout-flags-mismatch.md`: one rule stated in Preflight, other places point to it.
- ADR 0045: `pull-request` split into its own skill.

### Risks

- Story WRITES-28 (issue #28, planning) is likely to edit `profile.schema.json`, `preflight.mjs` and `ai-sdlc-setup/SKILL.md`. Both issues recommend the machine profile, so neither needs a committed manifest.
- Probed 2027-01-01 with headless `claude -p --permission-mode acceptEdits --setting-sources ""`: reading a skill under `~/.claude/skills` that links elsewhere is DENIED with no rule, DENIED with a `Read` rule on the link path only or the target only, and succeeds with rules on both.
- Pinned text: `skills/jarvis/kickoff-sections-docs.test.mjs` fixes each role's sections and a byte limit per role (Test author has 489 bytes left: 8511 of 9000); `command-center/testing-kickoff.test.mjs` and `serve.test.mjs` read the test author's kickoff.
- A replacement skill's instructions are the owner's; the contract can state limits but nothing enforces them beyond the story store.
