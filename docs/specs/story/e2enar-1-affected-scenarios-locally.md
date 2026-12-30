# E2ENAR-1: publishing runs only the local end-to-end scenarios a story affects

Work item: #26. Branch `story/e2enar-1-affected-scenarios-locally`, base `a642ffd`. Spec: `docs/specs/story/e2enar-1-affected-scenarios-locally.md`.

## Problem

The end-to-end suite runs twice before a pull request is ready: locally in publishing, then in the `Tests` pipeline on Windows and Linux. The current rule says to narrow the local run when the profile lists required pipelines, but gives no way to choose, so two of three recent stories ran all of it (about 18 minutes of publishing against under 3).

## Settled decisions

1. The publisher picks the affected scenarios from the final diff by one written rule; no file-read tracing (`selection-method`).
2. Every publish reads the whole story diff against its base (`diff-scope`).
3. The `pr-opened` detail carries both what ran and why a run was full or empty (`reason-location`).
4. The generic rule lives under Gates in `ai-sdlc`; this repository's specifics live in `e2e/README.md` (`rule-home`).
5. A scenario the story adds that fails is the story's failure, with no rerun on `origin/main` (`new-scenario-failure`).
6. Planner: a check whose command cannot run chosen parts runs in full, and the detail says so.
7. Planner: a spec naming no local final checks still takes every final check in the profile; with a required pipeline each is narrowed by the same rule.
8. Planner: a new ADR records why selection is the publisher's judgment and not tracing.

## Design

### `skills/ai-sdlc/SKILL.md`

Add `### Affected final checks` under `## Gates`. It is the only statement of the rule:

- Narrowing applies only when the profile lists required pipelines. Without them, each local final check runs its full command.
- On every narrowed publish, read the story's whole diff against its base.
- A check's parts are what its command can run alone, such as named scenarios or test files. A part is affected when the diff adds or changes it, when it imports one that is affected, or when the diff changes behavior it covers. The repository's docs may say where parts are described and which shared files affect every part.
- Run the full command when the affected parts cannot be determined: the command cannot run chosen parts, a shared file affects every part, or what a changed file affects cannot be told.
- When no part is affected, run nothing for that check.
- On every publish, with or without required pipelines, the `pr-opened` detail says for each check which parts ran, or that the run was full and why, or that none ran and why.
- A part the story adds that fails is the story's failure; do not rerun it on the default branch.

The "final gate" bullet keeps "The pipelines always run in full" and points to this subsection instead of restating narrowing. The Preflight mention of "a narrowed final check" names the subsection.

### `skills/pull-request/SKILL.md`

- Step 4: choose what each local final check runs as `ai-sdlc` Gates, Affected final checks, says. The spec, or the profile when the spec names none, still says which checks. A failure reruns on `origin/main` only the failed parts, or the failed command when the failure names no part, leaving out any part the story adds.
- Step 7: `pr-opened` carries the `detail` that subsection asks for.

### `skills/ai-sdlc/references/plan-template.md`

Both Test level sections name each local final check as its exact command, in full, and say publishing narrows it under Affected final checks.

### `e2e/README.md`

New section "Which scenarios a story affects":

- The parts are the files in `e2e/scenarios/` and `in-app-story-to-merge`. `node e2e/run.mjs --list` gives each scenario file's title, which says what it covers; the Scenarios table adds detail but omits four of them. The `in-app-story-to-merge` paragraph under Run it covers that one.
- A change to `e2e/run.mjs`, `rig.mjs`, `daemon.mjs`, `scripted.mjs` or `gh-stand-in.mjs` affects every scenario.
- A change to `e2e/in-app.mjs` affects `in-app-story-to-merge`.
- `draft-until-pipelines-pass` imports `story-to-pull-request`.
- Run the chosen ones with `node e2e/run.mjs <scenario ...>`.

### `docs/adr/0065-publishing-runs-the-affected-final-checks.md`

The decision, the probe that ruled out tracing, and the cost: a missed break shows up only in the pipeline. Add its row to `docs/adr/README.md`, which `adr-index.test.mjs` requires.

## Acceptance criteria

1. With a required pipeline, the publisher's instructions run the affected parts of each local final check, not the whole suite.
2. The selection rule is stated only in `ai-sdlc` Gates, Affected final checks. Publishing step 4, both plan skeletons, the final gate bullet and the Preflight mention point to it.
3. When the affected parts cannot be determined, the full command runs and the `pr-opened` detail says why.
4. When no part is affected, nothing runs for that check and the `pr-opened` detail says so with the reason.
5. Without a required pipeline, the full local command runs.
6. The `pr-opened` detail names the scenarios that ran, or says the run was full.
7. `.github/workflows/test.yml` and `e2e/run.mjs` are unchanged.
8. `e2e/README.md` states this repository's parts, shared files and importer.
9. A failing part the story adds goes back to build without a rerun on `origin/main`.

## Test level

Docs tests on the text, written first by a separate subagent: a new `skills/pull-request/affected-checks-docs.test.mjs` for criteria 1 to 6, 8 and 9. The same author updates the assertions that pin the old wording in `skills/pull-request/final-gate-docs.test.mjs` and `skills/ai-sdlc-setup/gate-stages-docs.test.mjs` (step 4 and the spec-names-no-checks sentence), and keeps `skills/ai-sdlc/profile-gate-precedence-docs.test.mjs` passing.

- Focused: `node affected-tests.mjs skills/pull-request/affected-checks-docs.test.mjs skills/pull-request/final-gate-docs.test.mjs skills/ai-sdlc-setup/gate-stages-docs.test.mjs skills/ai-sdlc/profile-gate-precedence-docs.test.mjs`
- Full: `node affected-tests.mjs`
- Local final check: `node e2e/run.mjs story-to-pull-request draft-until-pipelines-pass`. No code changes; these two cover publishing and `pr-opened`.

Risk is low: text only, no state, permission, concurrency or data code. Mutation does not apply for lack of production code; instead each guarded passage is reverted on a scratch copy to confirm its test fails.

## Run decisions

- Before and after: none. No screen changes (`comparison: false`).
- Architecture diagram: none. No component or connection changes.

## Out of scope

- Issue #27's changes to the gate instructions.
- The pipeline, `affected-tests.mjs` and the end-to-end runner.
- Quick gates and mutation.

## Plan critique

One independent reviewer, a Claude Sonnet subagent. No second provider reviewed the plan: the profile does not authorize cross-model sharing. All four findings were accepted:

- Four scenarios have no README table row, so selection reads titles from `--list`.
- The new ADR needs an index row.
- `gate-stages-docs.test.mjs` is a definite edit, and the templates keep "exact command".
- The `pr-opened` detail rule applies with or without required pipelines.

## Context pack

Issue: https://github.com/Ramanathan10/jarvis-software-factory/issues/26. Base `a642ffd`. Story mode standard. Issue #27 changes the same gate text and waits for this story; leave its scope alone.

### Files and entry points

Every statement of the current rule (grep for narrow / local final check / e2e/run.mjs):

- `skills/ai-sdlc/SKILL.md:194` (Gates): "a local check is narrowed to what the story changes only when the profile lists required pipelines, otherwise the spec names its full command." `:41` allows "a narrowed final check" as a permitted change to a profile command. `:131` final checks run only in publishing.
- `skills/ai-sdlc/references/plan-template.md:44` (feature) and `:96` (bug), Test level: each local final check "as its exact command, narrowed ... only when the profile lists required pipelines; otherwise the full command".
- `skills/pull-request/SKILL.md:31` (Publishing step 4): runs the checks "the spec's Test level names ... run as given"; a spec naming none runs every profile final check in full. `:10` intro says PR description gives final gate results. `:34` (step 7) records `release-worker` then `pr-opened`.
- `e2e/run.mjs`: already takes scenario names (`node e2e/run.mjs [harness] [scenario ...]`, lines 21-25, 56-62, 78). `--list` prints names and titles. No selection logic. The app scenario `in-app-story-to-merge` lives in `e2e/in-app.mjs`, selected by that name, not a file under `e2e/scenarios/` (49 files there).
- `affected-tests.mjs`: `--e2e` (lines 273, 298-309) runs all of `e2e/run.mjs` or nothing, keyed on one saved read record for `e2e/run.mjs`. `affected-tests-trace.mjs` records files read per process tree. ADR 0040, 0041.
- `e2e/README.md`: how to run and the scenario table. Step 5 already requires running a new or changed scenario with no harness name.
- `mission-console/store.mjs:76` `eventFields['pr-opened']` is `url`, `requiredPipelines`; every type also accepts `detail` (ADR 0046, `store.mjs:331`, appended after the type's own text with " · "). So the `pr-opened` detail criterion needs no store change.
- `.github/workflows/test.yml:27,33` runs `node --test` and `node e2e/run.mjs`; stays unchanged.
- Restatements to check if wording changes: `AGENTS.md:25,28`, `CONTRIBUTING.md:27`, `.github/PULL_REQUEST_TEMPLATE.md:8`, ADR 0041:16.

Docs tests that pin the current wording (planner: a reword must keep or update them):

- `skills/pull-request/final-gate-docs.test.mjs:28-35` (step 4 order) and `:238-250` (both template skeletons, the Gates sentence, and the step 4 "spec names each local final check as the full command" sentence, matched by regex).
- `skills/ai-sdlc-setup/gate-stages-docs.test.mjs:75-86`.
- `skills/ai-sdlc/profile-gate-precedence-docs.test.mjs:35,62-68` (phrase "each local final check the profile lists to run in publishing", exactly twice).

### Rules that apply

- `AGENTS.md`: skills say "the owner"; no code comments (`comment-ratchet`); update every file that restates a phase-end rule; `git add` new files under copied folders before tests; one statement per rule (ai-sdlc spec section).
- Team rule: reply to every PR comment before resolving it.
- Gate mismatches: none found. `AGENTS.md:25` names `node affected-tests.mjs` as quick test and `node e2e/run.mjs` as a publishing final check, matching the profile.

### Commands

- Focused: `node affected-tests.mjs <test file>`, or `node --test skills/pull-request/final-gate-docs.test.mjs`.
- Quick gate `test`: `node affected-tests.mjs`. `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"` (optional in standard mode; assess risk in the plan).
- Final check "End-to-end": `node e2e/run.mjs`. Required pipeline: `Tests`.

### Similar earlier changes

- GSTAGE-1 (#300): split quick and final checks and added the narrowing rule and its docs tests.
- SLOT/ADR 0041 and ADR 0040 (read-trace selection for test files).

### Risks

- Read-trace selection per scenario is coarse (probed: traced `worker-keeps-assignment` and `failed-check-on-ready-pr` under `affected-tests-trace.mjs`). Both read the same core: `command-center/*` (incl. `ui/*`), `mission-console/*`, `adapters/harnesses.mjs`, `e2e/{daemon,scripted,rig,run,in-app,gh-stand-in}.mjs`. They differ only by their own scenario file, plus, for the second, `skills/{ai-sdlc,jarvis,pull-request}/**` and a `w` (git in the repository, meaning "every file changed"). So trace-based selection picks all scenarios for any core change, and some scenarios are affected by any change at all. This limits the saving the issue expects; a hand-chosen list (by plan or publisher) does not have this limit but needs a stated rule.
- Tracing per scenario needs one trace per scenario: today one `affected-tests.mjs` run traces the whole suite under owner `e2e/run.mjs`. Records exist only after a pass on this machine.
- A full run takes about 16 minutes; one scenario on both command-line harnesses took 6-8 s.
- Scenario imports: only `draft-until-pipelines-pass` imports another scenario (`story-to-pull-request`). A changed helper scenario affects its importer.
- AC3/AC4 say "the handoff says why", but publishing has no `handoff`: it ends with `release-worker` then `pr-opened`, both of which accept `detail`. The plan must name which carries the reason.
- `pr-opened` is not the only publishing run: a story returned to build publishes again; the selection rule must say whether it is the whole story diff against the base (the issue says "the story affects").
- Publishing step 4 reruns a failed local check on `origin/main`; a newly added scenario does not exist there.
- The publisher reads skills from the main checkout (`commandCenter.path`), so this story's new rule applies only after merge.
- `e2e/README.md`'s Scenarios table has no row for `fast-editorial`, `strict-workflow`, `released-scout-keeps-planning` or `unstaffed-story-asks-owner-then-holds`.
- A new ADR needs a `docs/adr/README.md` row (`adr-index.test.mjs`).
- Unverified: the timings and costs in the issue's table (from the issue body).
