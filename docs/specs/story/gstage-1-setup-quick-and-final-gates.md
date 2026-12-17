# GSTAGE-1: each repository's setup chooses a quick gate for every change and a final gate after review

Work item: #295. Branch `story/gstage-1-setup-quick-and-final-gates`, base `22017b1`. Spec: `docs/specs/story/gstage-1-setup-quick-and-final-gates.md`.

## Your comments

1. Test level, demo and end-to-end: the staged demo's LUMEN-12 now shows the quick gate, the final gate and a draft marked ready, pinned by `demo/docs.test.mjs`; a new end-to-end scenario runs the draft path, and the existing one becomes the no-CI path. See Test level, criteria 13-14. Changed after your comments.
2. Incremental mutation: tracked in original issue 299. Decision 9, Out of scope.
3. No CI opens a normal pull request: decision 2 and 13 changed; this replaces your earlier gstage3-no-pipelines answer ("Always open a draft"). Jarvis no longer marks a no-CI pull request ready.
4. Greptile only reviews an open pull request: now a stated fact, not unverified. Decision 15 and the GrepLoop bullet say when it runs.

## Problem

Every return to testing or build reruns every gate, including the slowest: end-to-end runs and, here, the lifecycle model. In ten stories started on 2026-12-11 about 68 of 95 worker hours went to gates, and every return from gates was a surviving mutant, none an end-to-end failure. The profile holds eight named gates that all run together, has no place for an owner-named check such as integration or functional tests, and can only require a pipeline after the pull request opens.

## Settled decisions

1. Two stages (gstage2-final-shape). Quick gate: after every build or return, the checks the owner picks. Final gate: local end-to-end and functional checks where they run on this machine, plus each full pipeline, always run in full. The final gate's pipelines are the required pipelines, asked once in setup.
2. Draft only when there is CI to wait for (gstage2-pipeline-timing; your comment 3 replaces gstage3-no-pipelines). When the profile lists final-gate pipelines, the PR opens as a draft and is marked ready after they pass. When it lists none, the PR opens ready for review: the publisher decides from the profile, since nothing is observed before the PR exists.
3. Marking ready (gstage3-mark-ready): whoever records `pr-ready` marks the draft ready right after the store accepts it; a failure is a question to the owner. No store change. A pipeline run is started only when none exists on that commit, including one started by hand.
4. Published stays published (gstage3-later-heads): never turned back into a draft; no pipeline started by hand when the host starts it on push.
5. Review comments (gstage4-pr-comments): no in-place fixes on the story's PR. Once every comment question of a pass is answered, all chosen fixes go back to build in one `return-to-build`, then the existing phases run.
6. Local selection (gstage2-local-selection): the spec's Test level names each local final check to run as its exact command, narrowed where it can be; a command that picks affected tests runs as is; with no pipeline in the profile, they run in full.
7. New heads (gstage2-final-rerun): every head publishing pushes runs the quick gate, then the local final checks.
8. `affected-tests.mjs --quick` (gstage2-quick-command); the live profile is not edited.
9. Old profiles (gstage2-old-profiles-mutation): an unanswered warning, gates run as today; their PRs follow decision 2. Incremental mutation: #299.
10. Planner: quick gate = `gates` and `mutation` phases; local final checks in Publishing step 4; pipelines in `ci`. No new phase: `store.mjs`, `roles.mjs`, the phase table's phases and the lifecycle model do not change.
11. Planner: when the spec names no local final checks (a story planned before this change), publishing runs every final check in the profile in full.
12. No before-and-after (gstage-comparison); no diagram, a table in the PR description (gstage-diagram).
13. Drafts the host refuses (gstage5-no-draft): create the PR ready and say so in `pr-opened`. No CI (comment 3): the PR opens ready; `pr-ready` stays refused for "No checks reported" (store.mjs accepts `no-checks` only with required pipelines), so the story waits in `ci`, Jarvis tells the owner the PR waits for their merge, and the merge observation leads to `merged` as today.
14. A head publishing did not push (gstage5-outside-head): the pipelines alone decide it, as today.
15. Review bots (gstage5-review-bot; comment 4): Greptile reviews only a PR open for review. On a draft it reviews once the PR is marked ready; its comments reach PR review from `merge` (the store accepts `pr-review-start` in `merge`) and go back to build per decision 5. A PR opened ready is reviewed at once, as today.
16. Skipped runs (gstage5-skipped-checks): a skill rule; a skipped run is not a pass. No code change.
17. Lesson PRs (gstage5-lesson-prs): keep in-place fixes as today.

## Design

### Profile schema and example

- `gates` unchanged: eight named gates, quick stage. Its and `requiredPipelines`' descriptions stay word for word (pinned by `required-pipelines-docs.test.mjs`).
- New optional `repos[*].checks`: array of `{ name, command, stage }`, `stage` `quick` or `final`, non-empty strings, no other keys. `[]` is a valid answer.
- `profile.example.json` adds one quick and one final check with invented names.

### Setup (`skills/ai-sdlc-setup/SKILL.md`, `scripts/preflight.mjs`)

- Question 1 becomes **Quick gate** (eight gates plus quick checks); question 4 **Final gate** (final checks plus required pipelines). Setup reads scripts, project files, test projects, pipeline files and the contribution guide; lists each check found with its command or pipeline, where found, and a suggested stage with a reason; says so when a stage has none; never invents a command. It saves `checks` once both questions are answered.
- `questions.repository`: gate rows named `Quick gate`, `requiredPipelines` row `Final gate`, new row `[1, 'Quick gate', 'checks']`. Old-profile warning: "The profile has no answer for the Quick gate question (checks). Ask ai-sdlc-setup repository question 1."; answering it asks question 4's final checks too.
- `check` returns `repo.checks: { quick, final }`, entries `{ name, command }`, empty lists when absent. Verify runs each command on the default branch. Change-an-answer gains the `checks` row. A problem names the entry and field, such as `repos.<slug>.checks[0].stage`.

### Worker permissions (`adapters/harnesses.mjs`)

`workerSettings()` also allows the first word of each `checks[*].command`.

### Gates and publishing

- `skills/ai-sdlc/SKILL.md`: section 0 lists `checks`; section 4 is the quick gate (gates and quick checks, never final checks) and its handoff names the stage and head; section 5 cites the quick gate result; Gates list gains "The final gate runs in publishing, after review" and keeps its pinned lines.
- `references/plan-template.md`: Test level in the Feature and Bug plans names the local final checks, each as its exact command.
- `skills/pull-request/SKILL.md`:
  - Intro: publishing runs the quick gate and the local final checks; the description includes phase 4 and final gate results, each with stage and head.
  - Step 4: quick gate, then the local final checks (decisions 6, 11), results naming stage and head; story-caused failure is `return-to-build`.
  - Step 6: with final-gate pipelines in the profile, `gh pr create --draft`, or `--draft true` on Azure DevOps beside the pinned command; with none, as today. When the host refuses a draft, create it ready and say so in `pr-opened`.
  - Required-pipeline paragraph: "only when none exists" covers runs started by hand; before `pr-ready`, each required pipeline has a completed, not skipped, run on the head. After `pr-ready` is accepted on a draft, `gh pr ready <n>` or `az repos pr update --id <id> --draft false`; a failure is a `question`.
  - GrepLoop paragraph: Greptile reviews only a PR open for review; on a draft, publishing records `activity` that it reviews once the PR is marked ready, and its comments come through PR review (decision 15).
  - PR review step 5: chosen fixes go to step 8 with every fix of the pass; replies without a change are posted and resolved. The lesson PR paragraph keeps in-place fixes. Step numbers kept.

### Jarvis and docs that restate it

`skills/jarvis/SKILL.md` rows 8 and PR review; `RUNBOOK.md` Required pipeline ("Open the PR only after the run succeeds" becomes the draft rule); `BACKGROUND.md` step 2; `mission-console/README.md` (incl. "applies the chosen fixes"); `e2e/README.md`; `.agents/skills/verify-story-lifecycle/SKILL.md`; ADR 0026 and ADR 0020 ("a fix pushes a new head"). Row 8 and RUNBOOK say: no CI means the PR waits in `ci` for the owner's merge (decision 13); a Greptile repository's merge-ready report says Greptile reviews after the PR is marked ready. No new backticked event names in the phase table.

### `affected-tests.mjs`

`--quick` leaves `mission-console/lifecycle-model.test.mjs`, `command-center/delivery-model.test.mjs` and the end-to-end run out: neither run nor recorded. `--quick` with `--e2e` or `--all` prints "--quick leaves out the models and the end-to-end run; drop --e2e and --all" and exits 1.

### Demo and end-to-end

- `demo/stories/LUMEN-12.json`: gates handoffs read "Quick gate passed on <head>"; the publishing turn runs the final gate and opens a draft; the ci turn says the pipelines passed and marks the draft ready for review. Detail text only, no added waits (the 75-105 s budget test stays). The plan text in the demo names a local final check in its Test level. `demo/README.md` beats 5 and 8 say the same.
- `e2e/gh-stand-in.mjs` gains `pr ready <n>`, which clears `draft`; `gh pr view --json isDraft` already reads it.
- New scenario `e2e/scenarios/draft-until-pipelines-pass.mjs`: a profile with one quick and one final check and required pipeline `Tests`; preflight lists both checks; the publisher's recorded start arguments allow the quick check's tool where the harness restricts tools (Claude Code); the scripted publisher runs the final check and `gh pr create --draft`; the PR is a draft; `pr-ready` is accepted, then `gh pr ready`, and the PR is no longer a draft.
- `story-to-pull-request.mjs` (`requiredPipelines: []`) asserts its PR is not a draft: the no-CI path.
- Scripted workers prove preflight, permissions, the stand-in and the store path; they do not prove a model follows the skill, which the docs tests pin.

## Acceptance criteria

1. A profile with one quick and one final check passes `check`, which lists them under `repo.checks.quick` and `repo.checks.final`.
2. A check with stage `slow`, an empty name, an empty command, or an extra key fails with a problem naming `checks[0].stage`, `.name`, `.command` or the key; a valid check passes (red on base: base refuses `checks` as unknown).
3. A profile without `checks` passes, returns the same `gates`, `skippedGates` and `requiredPipelines` as on base, empty `repo.checks` lists, and the Quick gate warning; `checks: []` gives none.
4. `workerSettings()` lists each check command's first word with the gate tools.
5. `node affected-tests.mjs --quick --list` exits 0, lists `affected-tests.test.mjs` and neither model file nor the end-to-end run; `--quick --e2e` and `--quick --all` print the message in Design.
6. Setup questions 1 and 4 are named Quick gate and Final gate, and say setup suggests checks only from what it finds, says so when a stage has none, and never invents a command.
7. Publishing step 4 runs the quick gate then the local final checks, falling back to every final check in full when the spec names none; results name stage and head; a story-caused failure is `return-to-build`.
8. Step 6 creates a draft on both hosts only when the profile lists final-gate pipelines, opens ready otherwise, and says what happens when the host refuses a draft; the paragraph marks the draft ready right after `pr-ready` is accepted, with a `question` on failure, and says a skipped run is not a pass; Jarvis row 8 says a no-CI PR waits in `ci` for the owner's merge.
9. PR review step 5 fixes nothing in place on the story's PR; step 8 covers every fix; the lesson PR paragraph still fixes in place.
10. ai-sdlc section 4's handoff names stage and head; section 0 lists `checks`; both plan-template skeletons name local final checks.
11. Gone: "rerun the gates the update affects" (pull-request intro), "Open the PR only after the run succeeds" (RUNBOOK), "a fix pushes a new head" (ADR 0020), "applies the chosen fixes" (mission-console README); each file in the Jarvis-and-docs list states the draft and stage rule.
12. Existing docs tests still pass: "Publishing step 3/4/7", "carry out from step 5", the pinned `az repos pr create` command, "only when none exists", "includes the gate results from phase 4", "becomes a follow-up story", and BLAUNCH-1's `failure-sweep-docs.test.mjs` pins.
13. The GrepLoop paragraph says Greptile reviews only a PR open for review and when it runs on a draft.
14. The demo's LUMEN-12 shows "Quick gate", the final gate in publishing, a draft opened and marked ready; README beats 5 and 8 match; the new scenario passes and fails if the publisher opens a ready PR or never marks the draft ready; `story-to-pull-request` fails if its PR is a draft.

## Test level

- Unit: `skills/ai-sdlc-setup/scripts/preflight.test.mjs` (1-3) and `model-choice.test.mjs`, whose complete fixtures gain `checks: []` and unanswered counts update; `adapters/harnesses.test.mjs` (4); `affected-tests.test.mjs` (5); `e2e/gh-stand-in.test.mjs` (`pr ready`).
- Docs: new `skills/pull-request/final-gate-docs.test.mjs` and `skills/ai-sdlc-setup/gate-stages-docs.test.mjs` pin 6-11 and 13; `demo/docs.test.mjs` gains the 14 demo pins; 12 is the existing tests. Changed after your comments.
- End-to-end: `node e2e/run.mjs` with the new scenario and the changed `story-to-pull-request` (14). Changed after your comments.
- Demo: `demo/run.test.mjs` and `staged-run.test.mjs` still pass with the new LUMEN-12 text.
- Focused: `node --test skills/ai-sdlc-setup adapters/harnesses.test.mjs affected-tests.test.mjs skills/pull-request skills/ai-sdlc demo e2e/gh-stand-in.test.mjs command-center/lesson-pr-questions-docs.test.mjs mission-console/pull-request-hosts-docs.test.mjs`. Full and local final check: `node affected-tests.mjs --e2e`, in full.

## Run decisions

- Before and after: none; `comparison` false.
- Diagram: none; the PR description holds a table of which checks run where.

## Out of scope

- Incremental mutation: #299.
- A store change for no-CI repositories: `pr-ready` on a no-checks head stays refused; the PR waits for the owner's merge (decision 13).
- The owner's live profile.
- ARTIFACTS-1 (#234) and BYOS-1 (#235) may add to the same repository section and setup questions; not designed for.
- Unverified: whether Azure DevOps build validation runs on drafts. It does not block: a missing run is refused "No run of", and the existing rule queues one when none exists.

## Risks

- origin/main gained BLAUNCH-1 after base: it edits ai-sdlc section 5's review paragraph and adds pins in `failure-sweep-docs.test.mjs`. This story edits section 5 too; rebase before building and keep its pinned sentences adjacent.

## Plan critique

Two Claude seats (cross-model review is off). Fixed: broken fixtures and pins, red tests that passed on base, stage and head in results, step 8 and lesson PRs, missing restating files, decision 11, old profiles. Owner settled 13-17. This revision: the no-CI merge path rests on the store's existing `no-checks` refusal, so no store change.

## Context pack

### Scout summary

- The profile has one flat `gates` object of eight fixed names (schema `additionalProperties: false`), all required before the PR; `requiredPipelines` is a separate list checked only after the PR opens. There is no place for an owner-named check (integration, functional) and no notion of stage.
- Today every gate runs in the `gates` phase after every build, mutation runs on every changed line each time, and publishing step 4 reruns every gate after taking origin/main. Every return to testing or build passes back through all of it.
- A final gate after review fits the existing `publishing` phase without a store change: publishing step 4 already reruns gates after review and before push, and a failure there is already `return-to-build`, which goes building -> gates -> mutation -> review -> publishing (the issue's "back through the quick gate and review"). The `gates` phase becomes the quick gate. No new phase, transition, roles.mjs lane or Jarvis phase-table row is needed if this holds; the lifecycle model is then not touched.
- The open points are the ones the issue lists (pipelines that only run on a PR; overlap with `requiredPipelines`; what re-triggers the final gate) plus three the scout found: where the final gate runs after a PR review fix (pr-review step 5 pushes without review), a quick test command for this repository (affected-tests always runs the lifecycle model), and incremental mutation.

### Files and entry points

- `skills/ai-sdlc-setup/SKILL.md`: repository questions 1-4 (Gates, Missing tools, Mutation testing, Required pipelines), "Change an answer" dependents table, 4. Verify (runs each gate on the default branch), 5. Hand off ("the gates that will run before a pull request").
- `skills/ai-sdlc-setup/assets/profile.schema.json`: `repos[*].gates` (8 fixed keys, string|null), `requiredPipelines`.
- `skills/ai-sdlc-setup/assets/profile.example.json`: example repo section.
- `skills/ai-sdlc-setup/scripts/preflight.mjs`: `questions.repository` (unanswered list and `answers` rows), `check()` builds `repo.gates`/`skippedGates`, `gateProblem()` checks each gate's tool on PATH, component `usedBy`. `detect()` lists package scripts, manifests, lockfiles, Stryker/gitleaks config, CI files.
- `skills/ai-sdlc-setup/scripts/preflight.test.mjs`, `model-choice.test.mjs` (iterates `repoSchema.properties.gates.properties`).
- `adapters/harnesses.mjs:161-171` `workerSettings()`: first word of every `repos[*].gates` value becomes an allowed tool for restricted workers. Breaks if a gate value becomes an object.
- `skills/ai-sdlc/SKILL.md`: section 4 (Required gates and mutation testing), section 5 (review cites phase 4 results), section 3 (returns), `## Gates` list ("Model review waits for every required gate to pass..."; "The pull request is reported ready only after its required pipelines succeed on the current head").
- `skills/pull-request/SKILL.md`: intro paragraph ("rerun the gates the update affects"), required-pipeline paragraph, Publishing step 4 ("Rerun the profile's required gates"), PR review step 5 ("run the required gates (`test` and `secrets` at least)").
- `skills/jarvis/SKILL.md:75` phase table row 4 and row 8 (publisher's `return-to-build` on a story-caused gate failure); `skills/jarvis/RUNBOOK.md:198` Required pipeline; `skills/jarvis/BACKGROUND.md` step 2 (handoff evidence: "gates list each command and result").
- `mission-console/store.mjs`: transitions (building->gates->mutation->review->comparison|publishing), `handoff` requires `command` in red/building/gates/mutation, `return-to-build` allowed from publishing. `mission-console/roles.mjs` phases and lanes. `mission-console/README.md:151-152,185`. `e2e/README.md`. `.agents/skills/verify-story-lifecycle/SKILL.md`.
- `affected-tests.mjs`: always sets `SF_MODEL_CHECK=1`; flags `--list --why --all --e2e`; pass records key on Node major and platform only.
- `.github/workflows/test.yml` ("Tests"): `node --test` with `SF_MODEL_CHECK=1` on three OSes, then `node e2e/run.mjs`; triggers on pull_request and push to main.
- `docs/adr/0026-hawkeye-opens-the-pull-request.md`: "The publisher merges origin/main, reruns the profile's gates, pushes, and opens the pull request".

### Rules that apply

- AGENTS.md: a change to how a phase ends changes together `skills/ai-sdlc/SKILL.md`, `skills/pull-request/SKILL.md`, `skills/jarvis/SKILL.md`, `skills/jarvis/RUNBOOK.md`, `skills/jarvis/BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md`. A store/roles.mjs/Jarvis phase table change is checked by the lifecycle model. Renaming a skill section or numbered step greps the old name after every rebase (tests pin "Publishing step 3", "Publishing step 4", "Publishing step 7").
- AGENTS.md: no comments in source (comment ratchet); no real organization, people or repository names (private-details.test.mjs); stage new files with `git add` before tests; no package dependencies; tests use their own `AI_SDLC_HOME`; stop only processes a test started.
- Docs tests pin wording: `command-center/ci-failure-docs.test.mjs` ("Publishing step 4"), `skills/pull-request/pull-request-docs.test.mjs` (Publishing step 3/4 references, runbook Required pipeline line), `required-pipelines-docs.test.mjs`, `skills/ai-sdlc/*-docs.test.mjs`. A wording change in those files must update or keep those phrases.
- ai-sdlc: setup questions are each their own question with a recommended answer; setup never invents a command (issue criterion), and "Do not add a gate's tool or change a gate's command on your own".
- Profile compatibility: a profile saved before this change must load and run as today; the owner's live profile is never edited.
- Team rule: reply to every pull request comment before resolving it.
- Gates for this story (today's): test `node affected-tests.mjs --e2e`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, mutation via Stryker on `{ranges}` with `{tests}`. Pipeline "Tests". Lint, typecheck, build, dependencies, static analysis declined.

### Commands

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs skills/ai-sdlc-setup/scripts/model-choice.test.mjs`, `node --test adapters/harnesses.test.mjs` (if present), `node --test skills/pull-request/*.test.mjs skills/ai-sdlc/*.test.mjs command-center/ci-failure-docs.test.mjs`.
- Full: `node affected-tests.mjs --e2e` (the story's `test` gate). Lifecycle model only if store.mjs, roles.mjs or the Jarvis phase table change (`SF_MODEL_CHECK=1`, 30+ minutes).

### Similar earlier changes

- MODELS-1 (`docs/specs/story/models-1-explicit-model-choice.md`, #37): added a setup question, an `unanswered` warning for a missing answer, and kept old profiles valid. Same shape as offering the new stage question to an existing profile.
- SETUP-1 (`docs/specs/story/setup-1-rerun-setup-changes-answers.md`): the `answers` table and the Change-an-answer dependents table.
- ADOPIPE-1 (`docs/specs/story/adopipe-1-ado-required-pipeline-as-ci-evidence.md`): required pipelines as CI evidence; `pr-opened` carries `requiredPipelines` on Azure DevOps.
- 5ae55b6 (#14): secrets gate scoped to `{base}..HEAD`; setup runs gates on the default branch.
- MUT-2 (1d261dd): mutation on changed lines only; a run with no mutants is not a pass.
- GCON-1: return-to-testing from gates.

### Risks

- Changing the shape of `gates` breaks `workerSettings()` in adapters/harnesses.mjs and `model-choice.test.mjs`, and old profiles; keep `gates` valid as saved.
- A quick test command for this repository that skips the lifecycle model would, through affected-tests' pass cache (keyed on Node and platform, not env), record the model test as passed and skip it in the final gate. Any quick mode must not share pass records with the full run.
- PR review step 5 pushes fixes without going back through review; with a final gate the PR's head can move past the head the final gate passed on, so "not ready until the final gate passed on the current head" needs a rule there.
- Publishing step 4's wording is pinned by docs tests ("Publishing step 4"); keep the step number.
- If the final gate needs its own phase, store.mjs, roles.mjs, the Jarvis phase table and the lifecycle model all change (30+ minute model run, ADR 0032 heap limit). Reusing `publishing` avoids that.
- Parallel stories: ARTIFACTS-1 (#234) and BYOS-1 (#235) are parked and may add to the same profile and setup; BLAUNCH-1 touches only command-center/browser-launch.mjs.
