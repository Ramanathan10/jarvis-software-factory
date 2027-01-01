# MODE-1: The story's mode decides which checks run, and the planner asks for it

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/27. Branch `story/mode-1-mode-decides-gates`, base `4c31f8b`. Spec: `docs/specs/story/mode-1-mode-decides-gates.md`.

Mode: Strict (named by the owner). Touches risky code: yes, story state and saved data.

## Problem

Fast, Standard and Strict barely change which checks run, and nothing asks the owner for a mode. A Standard story in a repository with a `mutation` command pays for mutation on every change.

## Settled decisions

1. The table, the mode question and the planning sequence come from issue 27.
2. This story runs as Strict (owner, at creation).
3. Fast widens to any low-risk change that touches no risky code; behaviour changes still get an independent review (`fast-scope`).
4. Publishing reads the pipeline definition and skips a local check only when it finds the same check there; otherwise it runs it (`pipeline-coverage`).
5. Planner: when unsure whether code is risky, it counts as risky, as Standard's "uncertain risk" does today.
6. Planner: before approval, a mode that stops fitting means asking the owner again. After approval, a Fast story that that turns out to touch risky code or to be more than low-risk upgrades to Strict with fresh approval, the only upgrade the store allows.
7. Planner: "Skip" for mutation includes mutating by hand and the hand-break checks.
8. Planner: the pipeline rule covers every local final check (end-to-end or functional), each judged on its own.
9. Planner: the store does not require a mode on `plan`, so stories and recordings without one still work.

## Design

### `skills/ai-sdlc/SKILL.md`

- New `### Checks by mode` under `## Story workflow`, the one statement of the table:

| Check | Fast | Standard | Strict, or no mode |
|---|---|---|---|
| Plan critique | Skip | Only when the plan touches risky code | Always |
| Tests and secret scan | Always | Always | Always |
| Mutation testing | Skip | Only for risky code | Always |
| Local final checks | Skip each one a required pipeline runs | Affected parts | Affected parts |
| Required pipelines | Always | Always | Always |

With it: risky code is code that handles state (such as story state), permissions, parallel work or saved data, and unsure counts as risky. A gate the owner declined stays declined in every mode. A skipped check is recorded as not run, with the mode and reason, never as passing: mutation as `notRun` on its handoff, the critique in the plan, a local final check in the `pr-opened` `detail`. A Standard story whose diff touches risky code the plan did not name runs mutation, and the handoff says why. A required pipeline runs a local check only when its definition on the story's head runs the same check on pull requests, unconditionally; one that triggers only on the default branch, or a definition that cannot be read or settled, does not count.

- New `### Planning sequence` under `## 1. Plan`, the one statement of the order: (1) scout; (2) draft, listing what is missing or needs a decision; (3) ask the owner, with the mode question in the first round unless the owner already named a mode or the story was approved before, and further rounds as answers raise decisions; (4) write the full plan and recheck the mode, asking again only if it no longer fits before the first approval, and upgrading to Strict after it; (5) when `Checks by mode` calls for it, one critic; (6) check each finding against the code and fix what is real; (7) submit, mode at the top. The mode question offers Fast, Standard and Strict, recommended first, with a one-line reason from the scout. When plan feedback changes the mode, or feedback or a replan makes a Standard plan risky, the planner adjusts the plan and runs the critique before submitting again if the mode now needs it.
- `Write and approve the spec` and `Plan critique`: the critique runs when `Checks by mode` says, with one critic. The provider rules stay.
- Phase 4: whether mutation runs is `Checks by mode`; what it runs on is unchanged.
- `Affected final checks`: apply `Checks by mode` first.
- Phase 5: Fast may use `focused` self-review only for prose and formatting; a behaviour or policy change needs at least an `independent` reviewer. Elevated risk still means `adversarial`.
- Phase 2, Fast editorial paragraph: its last sentence becomes "Stop for Strict replanning if the change affects behavior the plan did not include, or touches risky code."
- `Story workflow` Fast, Standard and Strict bullets:

| Case the old wording handled | New handling |
|---|---|
| Fast is prose and formatting only | Fast is a low-risk change that touches no risky code (decision 3) |
| Fast short plan, proof of the original issue, focused checks, one-line retro | Kept |
| Fast focused self-review replaces optional review passes | Kept for prose and formatting; behaviour or policy gets an independent review |
| Fast with executable behaviour or policy stops and replans Strict | Only when it touches risky code or is more than low-risk (decision 6) |
| Standard test-first, independent review, risk in the plan, explain omissions | Kept |
| Standard mutation for state, concurrency, permissions, data changes, uncertain risk | `Checks by mode` risky code (decision 5) |
| Strict full procedure | Kept |
| "Keep required profile checks in every mode" | Kept, except as `Checks by mode` skips |

### `skills/ai-sdlc/references/plan-template.md`

Both skeletons get, under the `Work item:` line, `Mode: <Fast, Standard, Strict or none> (<who chose it>). Touches risky code: <yes or no, and why>.` `## Plan critique` says, when skipped, that it was skipped and why.

### `mission-console/store.mjs`

- `question` takes `modeChoice: true`: only in planning and before any approval, options exactly Fast, Standard and Strict in any order, `recommended: 0`. Answering with an option sets `story.mode`; a typed answer leaves it unchanged.
- `plan` takes an optional `mode`, for a change the owner asked for in feedback or in a typed answer.
- `approve` marks the story approved; for a story stored before this change, an `approve` event in its history counts too, and `handover` returns `approved: true` for it without writing. Once approved, a mode may only change to `strict`. Before the first approval the mode stays the owner's to change, even after a `replan` to Strict.
- `replan` to Strict withdraws an open mode question, so a late answer cannot undo the upgrade.

### `mission-console/workflow.mjs`, `command-center/serve.mjs`

- Fast text: "For a low-risk change that touches no risky code. Use a short plan, targeted checks and a one-line retro. Write failing tests first for behavior changes and get an independent review of them; prose and formatting may use a focused self-review. If after approval the change touches risky code or is more than low-risk, stop and release the worker. Have Jarvis record replan with mode strict and the reason. Wait for fresh plan approval."
- Standard text: "Write failing tests first. Say in the approved plan whether the change touches risky code, and why. Get an independent review of changed behavior."
- The sentence every mode ends with says "required profile gates except those Checks by mode in ai-sdlc skips" in place of "required profile gates".
- The test author's Fast kickoff: tests and red for behaviour changes, editorial evidence for prose, Strict replanning for risky code.

### Other files that restate the rules

- `skills/pull-request/SKILL.md` Publishing step 4: points to `Checks by mode`.
- `skills/jarvis/SKILL.md` step 4: "Include lowercase `mode` on `create` only when the owner named one; otherwise the planner asks." The Fast sentence points to `Story workflow`.
- `skills/jarvis/RUNBOOK.md`: the Planner row adds `Planning sequence`; raise its byte limit in the test only as far as needed.
- `mission-console/README.md`: the `question` and `plan` rows name the new fields; the mode paragraphs say the planner asks when none was named, and point to `Checks by mode`.
- `mission-console/lifecycle-model.mjs`: inputs for the new fields; `approved` in the modeled state; `abstract` and `concrete` carry a question's `modeChoice` flag and options, or no explored answer would set a mode.
- `docs/adr/0068`: why the answer itself sets the mode, and why approval locks it.

## Acceptance criteria

1. The table is stated only in `Checks by mode`; phase 4, `Affected final checks`, Publishing step 4 and every `workflow()` text point to it.
2. A configured `mutation` gate runs as the table says; a declined gate is "not required" in every mode.
3. A Standard plan's `Mode:` line says whether the change touches risky code, and why.
4. A Standard story whose diff turns out risky runs mutation, and the handoff says why.
5. Every skipped check is recorded as not run with mode and reason, never as passing.
6. A local final check is skipped in Fast only when a required pipeline's definition runs it; otherwise it runs.
7. Strict and no-mode stories run mutation and the critique as today.
8. `workflow()` returns the texts above, no mode's text requires a gate `Checks by mode` skips, and no restating file still says Fast is editorial only.
9. The store accepts a `modeChoice` question only with the three options and `recommended: 0`, and the owner's answer sets the mode before `plan`.
10. The skill says the planner does not ask when a mode was named, and the plan shows it.
11. `plan` with `mode` changes it before first approval. After approval, the store refuses any change but to `strict`, and refuses a `modeChoice` question, including after `replan` and for a story approved before this change.
12. The critique runs never in Fast, in Standard only for risky plans, always in Strict and with no mode, with one critic.
13. A skipped critique is stated in the plan with its reason.
14. A Standard plan that becomes risky after feedback or replan gets the critique before resubmission.
15. Code review after the build does not depend on the critique.
16. The planning order is stated only in `Planning sequence`.
17. The mode is rechecked after the full plan, before the critique, and asked again only if it no longer fits.
18. The plan shows the mode at the top; a change in feedback is applied, with the critique if now needed.
19. `replan` to Strict withdraws an open mode question.

## Test level

Unit tests on the store and `workflow.mjs`, the lifecycle model, doc tests for the wording, and one e2e scenario.

- First: store tests for criteria 9, 11 and 19, covering each route back to planning (plan feedback, `replan`, `replan` to Strict), a story approved before this change and a typed answer; `workflow.test.mjs` for 8; doc tests for 1, 2 to 7, 10 and 12 to 18; `e2e/scenarios/mode-chosen-in-planning.mjs`: the owner answers the mode question over HTTP, the next worker's kickoff carries the mode, and a lower mode after approval is refused. Update the tests and scenarios that assert the old Fast text, role rows and template.
- Focused: `node --test mission-console/store.test.mjs mission-console/workflow.test.mjs plan-template.test.mjs skills/jarvis/kickoff-sections-docs.test.mjs` plus the new doc test.
- Full: `node affected-tests.mjs`.
- Local final check: `node e2e/run.mjs`.

## Run decisions

- Before and after: no (`comparison: false`). No screen changes; the mode question uses the existing question card and the mode label exists.
- Architecture diagram: none. No component or connection changes.

## Out of scope

- Issue 39 (validating PR review fixes once per batch); phase 4 keeps room for it.
- Issue 9 / COST-9 (resuming a role's session). It may edit the same store, server, runbook and skill files.
- A profile field naming which pipeline runs a check.
- Making the store enforce which checks ran.

## Plan critique

One reviewer in a separate session, on the same provider as the planner: cross-model sharing is not authorized, so no second provider reviewed the plan. It reported six findings, all checked against the code.

- Fixed: the planner would ask for a mode on an approved, mode-less story and be refused; the text ending every mode still required all profile gates; the Fast text forced Strict during planning instead of asking again; the lifecycle model dropped the question flag; stories replanned before this change had no approval mark.
- Kept as intended: a Strict upgrade before the first approval can still be lowered, because the owner may change the mode in plan feedback.

## Context pack

### Files and entry points

- `skills/ai-sdlc/SKILL.md`
  - `## 1. Plan` (l.53), `Scout` (l.55-59), `Settle the run decisions` (l.69-77), `Write and approve the spec` (l.79-85), `Plan critique` (l.87-93). l.81 runs the critique before every approval, unconditionally.
  - `## 4. Required gates and mutation testing` (l.131-155): l.139-149 mutation command; l.153 hand mutation; l.155 recording, `notRun`, "not required" for a declined gate.
  - l.159 `reviewMethod` by mode; l.217-225 `## Story workflow`: today's mode text (every mode keeps every required profile check; Standard "optional mutation" for state, concurrency, permissions, data changes and uncertain risk; Fast is prose and formatting only, else replan to Strict).
  - l.101 Fast editorial evidence in testing; l.190-215 Gates and `Affected final checks`.
- `skills/ai-sdlc/references/plan-template.md`: Feature (l.54) and Bug (l.106) skeletons with `## Plan critique`; no mode line. `plan-template.test.mjs` pins the section order.
- `skills/pull-request/SKILL.md` l.31 (Publishing step 4: local final checks), l.34 (`pr-opened` detail).
- `skills/jarvis/SKILL.md` l.45 (mode on `create`, Fast upgrade), l.67, l.77.
- `skills/jarvis/RUNBOOK.md` l.170-190 "Sections each role reads": no role reads `Story workflow`.
- `mission-console/workflow.mjs`: `policies` (mode text), `reviews`, the closing sentence at l.15 that requires "required profile gates" in every mode, `checkEvidence` (with a mode: gates need passing counts even in Fast; mutation needs counts, `reusedPass` or `notRun`).
- `mission-console/store.mjs`: `eventFields` l.50-95 (`create` takes `mode`; `plan`, `draft-plan` do not); `addQuestion` l.137; `answerQuestion` l.160; `draft-plan`/`plan`/`plan-feedback` cases; `replan` l.700-725 (only Fast/Standard to Strict, no worker, deletes plan); create validates mode l.1002; event copies `input.mode` l.1086.
- `command-center/serve.mjs` l.72 and l.98 append `workflow(story.mode)` to a worker kickoff only when the story has a mode at start; l.156-176 `testingKickoff` (Fast wording l.170-173). A planner started on a mode-less story gets no mode text.
- `command-center/ui/app.js` l.448 shows the mode label. `adapters/copilot/extension.mjs` l.89 mode enum on create_story.
- `mission-console/README.md` l.137 (create), l.157 (replan), l.194-198 (mode prose and review methods).
- `mission-console/lifecycle-model.mjs` l.14 `guarded` includes `mode`; l.89-95 inputs for `answer` and `plan`; l.175 `explore` takes a `mode`; `abstract` (l.28) keeps only a question's id and answer and `concrete` (l.61) rebuilds its options, so a question flag is lost between steps.
- `e2e/scenarios/fast-editorial.mjs`, `strict-workflow.mjs` assert the mode text in kickoffs.
- `.github/workflows/test.yml`: on every pull request, `node --test` and `node e2e/run.mjs` (Windows, Ubuntu). The profile's required pipeline `Tests` is this workflow, so it runs the local final check here.

### Rules that apply

- `AGENTS.md`: no source comments (`comment-ratchet.mjs`); run `node affected-tests.mjs` before commit, never `node --test` as the gate; a route/event guard change adds an e2e scenario with one refused and one accepted request; a store change is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); old recordings must keep replaying (`evals/replay.mjs`, `evals/revision.json`); a phase-ending or moved-section change updates every restating file and greps old names after each rebase; `git add` new files under `command-center`, `mission-console`; no personal or work details.
- A rule rewritten keeps every case the old wording covered (ai-sdlc "Write and approve the spec").
- Team rule (profile): reply to every pull request comment before resolving it.
- Declined gates: lint, typecheck, build, dependencies, staticAnalysis.
- Gate/check mismatches with instruction files: none found (`AGENTS.md` names `node affected-tests.mjs` and `node e2e/run.mjs`, as the profile does).
- Doc tests that pin wording: `skills/ai-sdlc/*-docs.test.mjs`, `skills/ai-sdlc-setup/interview-docs.test.mjs`, `skills/pull-request/*-docs.test.mjs`, `skills/jarvis/kickoff-sections-docs.test.mjs` (exact role rows and byte limits per role: Planner 20000, Gates worker and Publisher 23000), `mission-console/workflow.test.mjs`.

### Commands

- Focused: `node --test <files>`; e.g. `node --test mission-console/workflow.test.mjs mission-console/store.test.mjs skills/jarvis/kickoff-sections-docs.test.mjs`.
- test: `node affected-tests.mjs`
- secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- final check End-to-end: `node e2e/run.mjs`
- Required pipeline: Tests (https://github.com/Ramanathan10/jarvis-software-factory/actions/workflows/test.yml)

### Similar earlier changes

- E2ENAR-1 (df04eaf, ADR 0065): "Affected final checks"; narrowing only when required pipelines exist.
- COST-13 (a4e238e, ADR 0066): planning starts with scouting; added the Scout section and the replay rule.
- COST-8 (fae67c9): per-role section lists and byte limits.
- COST-7: store enforces the review round limit; a store-read question flag (`reviewLimit`) on `question`, the same shape as `comparison: true`, where the owner's answer changes story state.

### Risks

- COST-9 (issue #9, worktree `story/cost-9-resume-same-role-session`) had no changes against 4c31f8b when scouted. It may touch `store.mjs`, `serve.mjs`, `RUNBOOK.md`, `ai-sdlc` and the lifecycle model; expect conflicts.
- Issue #39 (validate PR review fixes once per batch) changes the same mutation rules; not started, out of scope.
- The profile names a required pipeline but does not say which local checks it runs.
- Planner, gates worker and publisher section lists are near their byte limits; adding the mode table to what they read likely needs higher limits.
- Stories stored before this change carry no approval marker; only their event history shows an `approve`.
- `evals/revision.json` and private recordings replay `create`/`plan`/`answer`; a new store refusal could break them.
