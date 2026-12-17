# ADOPIPE-1: On Azure DevOps a passed run of each required pipeline on the current head lets the story leave ci, and the card says what ci waits for

Work item: GitHub issue 245. Branch `story/adopipe-1-ado-required-pipeline-as-ci-evidence`, base `4fc294e`. Spec: `docs/specs/story/adopipe-1-ado-required-pipeline-as-ci-evidence.md`.

## Problem

A profile can list a pipeline as required (`requiredPipelines`). The worker runs it on the story branch and records the result, but on Azure DevOps Hawkeye counts only Build and Status policies as checks. When the PR has neither, Hawkeye reports `no-checks`, the store refuses `pr-ready`, and the story sits in `ci`. Every `ci` card says "Idle · waiting on pipeline checks", so the owner cannot tell what it waits for, or that the head has no required run.

## Reproduction

A throwaway `openStore` script on a temporary database: an Azure DevOps story in `ci`, `no-checks` observed on head H, a passed run on H recorded as `activity` `pipeline`; `pr-ready` on H prints `pr-ready REFUSED: 409 No checks reported on the observed head.`

## Root cause

1. `mission-console/store.mjs:599` accepts `pr-ready` only on `prObservation.status === 'passed'`, and `mission-console/watcher.mjs:157` counts only Build and Status policies, so a required pipeline outside PR policy always leaves the head at `no-checks`.
2. `store.mjs:357` keeps a run as one bare URL in `story.pipeline`: no pipeline name, run id, head or result, and the store holds no list of required pipelines.
3. `command-center/ui/app.js:243` gives `ci` one fixed idle reason.

## Settled decisions

1. The worker records, the store checks (`adopipe-required`). The publisher copies the profile's required pipeline names onto the story when it records `pr-opened`; the CI worker (or the publisher, for a run before the PR opens) records each run with name, run id, head, result and link. No profile read, no new `az` command.
2. Exact commit (`adopipe-head`). A run counts only when its head equals the head Hawkeye last observed (`prObservation.head`, Azure DevOps `lastMergeSourceCommit`). Runs on earlier heads stay on the story and stop counting.
3. Full gate on Azure DevOps (`adopipe-scope`). With a recorded required list, `pr-ready` needs each required pipeline passed on the head and no failed or running policy, even when policies passed. With no list, today's rule stays (`no-checks` refused). GitHub is unchanged.
4. Card (`adopipe-card`). The existing idle line names the wait; the detail panel lists each required pipeline's run. No new card element.
5. Before and after: yes, screenshots (`adopipe-before-after`).
6. No architecture diagram (`adopipe-diagram`).
7. Planner-settled: a required list is accepted only on an Azure DevOps PR, so a GitHub story can never carry one and GitHub behaviour cannot change.
8. Planner-settled: no event `detail` text changes, so no `event.detail` reader changes.

## Fix

### mission-console/store.mjs

- `eventFields`: `pr-opened` gains `requiredPipelines`; `activity` gains `run`.
- `pr-opened` with `requiredPipelines`: an array of 1 to 10 distinct non-empty names of at most 160 characters each. Refused with "Required pipelines are checked only on Azure DevOps pull requests." unless the PR URL is Azure DevOps. It sets `story.requiredPipelines`, replacing any earlier list; a `pr-opened` without it keeps the list.
- `activity` with `run`: `{ name, id, head, result, url }`; `name` 1-160 characters, `id` a string of 1-100 characters, `head` passes `validHead` (full lowercase hex, so an uppercase commit id is refused), `result` one of `passed`, `failed`, `running`, `url` an https URL of at most 500 characters. It upserts into `story.pipelineRuns` by (`name`, `head`), newest last, keeping the newest 50, each with `at`, and sets `story.pipeline` to `url` so the card's Run link keeps working. `run` and `pipeline` together are refused.
- `pr-ready`, when `story.requiredPipelines` is non-empty (which only an Azure DevOps PR can carry): the head and observation checks always run, even with no head and no observation, so a headless `pr-ready` is refused with "Supply the head this readiness decision covers." and one before any observation with "Hawkeye has not observed this pull request yet." The status check keeps today's refusals for `failed`, `running`, `merged` and `closed` (`labels[status]` + " on the observed head."); only `no-checks` changes, going on like `passed`. Then, per required name in list order, its newest run on `input.head` decides: none refuses "No run of <name> on the observed head.", `failed` refuses "CI failed: <name> on the observed head.", `running` refuses "<name> is still running on the observed head." The merge-conflict and review checks follow unchanged. Every other story keeps today's rule word for word.
- `requiredPipelines` and `pipelineRuns` are kept on every route: `return-to-build`, `return-to-testing`, `replan`, `pr-recheck`, `pr-review-start` and the return from `pr-review` to `ci`, a new observed head, `merged`. A new head needs no clearing because a run counts only on its own head.

### mission-console/lifecycle-model.mjs

The new `pr-ready` guard reads `requiredPipelines` and `pipelineRuns`, so both join `guarded`, carried by `abstract` and `concrete`, as `.agents/skills/verify-story-lifecycle/SKILL.md:49` requires. The model generates no Azure DevOps PR, so its state count does not change; the store tests cover the rule. The model is rerun and that skill's "Last confirmed" commit (line 74) moves forward. `mission-console/lifecycle-model.test.mjs:141` `notEvents` gains `run` and `requiredPipelines`, which the phase-table row now backticks.

### mission-console/store.test.mjs

`ownFields` (`:3303`) gains `run` on `activity` and `requiredPipelines` on `pr-opened`, in the same commit as the new tests.

### command-center/ui/app.js

`idleReason` for a `ci` story that is not conflicting, built from the story (head shown as its first 7 characters, `<h>`), first match wins:

1. No `prObservation`: "no Hawkeye observation of the PR yet" (also true for an unwatched host).
2. Status `merged`: "PR merged, waiting for Jarvis to record it"; status `closed`: "PR closed without merge".
3. Status `failed`: "CI failed on <h>".
4. Status `running`: "checks running on <h>".
5. A required list (only Azure DevOps stories carry one): the first required name without a passed run on the head gives "no run of <name> on <h>", "<name> failed on <h>" or "<name> running on <h>".
6. Status `no-checks` (no required list): "no checks reported on <h>".
7. `review.changesRequested` non-empty: "changes requested by <names>".
8. `review.unresolved` > 0: "1 unresolved review thread" or "<n> unresolved review threads".
9. Otherwise: "<names> passed on <h>, waiting for pr-ready" with a required list, else "checks passed on <h>, waiting for pr-ready".

The story detail panel adds a "Required pipelines" row under "Pipeline run", shown only with a required list: one line per name, "<name>: <result> · run <id> on <h7> · " plus a link to its URL for the newest run on the observed head, else "<name>: no run on <h>" (or "no observed head yet" before an observation). `ui/` files are mutated by hand.

### Docs

- `skills/pull-request/SKILL.md:14` holds the one statement, adding: "On Azure DevOps, record `requiredPipelines` (the profile's required pipeline names) on `pr-opened`, and record each run as `activity` with `run`: its `name`, run `id`, `head` (the commit it built), `result` and `url`. With a required list, `pr-ready` needs a passed run of each on the observed head; Build and Status policies may pass or be absent, never fail or run. Hawkeye does not observe these runs, so nothing wakes anyone when one finishes: when `pr-ready` is refused for "No run of" a pipeline, the CI worker looks for a run of it on the observed head and queues one on the story branch only when none exists; for "is still running", it watches the run in its turn; either way it records the run and sends `pr-ready` again. A CI worker that cannot wait out the run releases with the refusal and run link in its detail. "CI failed: <name>" is a failed check."
- `skills/jarvis/SKILL.md:77` (row 8): "`activity` with `pipeline` for a required pipeline run" becomes "`activity` with `run` for a required pipeline run (with `pipeline` off Azure DevOps)"; after the "Checks still running" branch add "when it is refused for "No run of" or "is still running", or a CI worker releases with either, staff a Hawkeye CI worker to find (queuing only when none exists) or watch that run on the observed head, record it and send `pr-ready` again (the `pull-request` skill's required-pipeline paragraph)".
- `skills/jarvis/BACKGROUND.md`: beside the failed-check bullet (line 13), the same "No run of" / "is still running" rule, pointing to the `pull-request` skill.
- `skills/jarvis/RUNBOOK.md:196`: "Hawkeye watches the run for the PR and reports the result and link to Jarvis." becomes "The CI worker watches each run and records it as the `pull-request` skill's required-pipeline paragraph says; on Azure DevOps Hawkeye sees only Build and Status policies, and the store counts the recorded runs."; its "Report the run with an `activity` event that includes `pipeline: <run URL>`" sentence points to that paragraph instead.
- `mission-console/README.md:34`: after "where only Build and Status policies count as checks" add "; a required pipeline outside policy counts through the runs the worker records (`pr-opened` `requiredPipelines`, `activity` `run`)". The `activity` row (`:150`) documents `run`; the `pr-opened` row documents `requiredPipelines`; the `pr-ready` row (`:161`) adds the Azure DevOps rule.
- `.agents/skills/verify-story-lifecycle/SKILL.md:25`: the `pr-ready` row adds "(an Azure DevOps story with a required list, which the model does not generate, is covered by the store tests)".
- `e2e/README.md`: a row for the new scenario.
- `skills/ai-sdlc/SKILL.md:174` ("reported ready only after its required pipelines succeed on the current head") and `profile.schema.json:106` stay true and unchanged.

### e2e/scenarios/azure-required-run-on-ready-pr.mjs

From `azure-conflict-on-ready-pr.mjs`: an Azure DevOps story in `ci` with `requiredPipelines: ['Release']`; the stand-in `az` returns no Build or Status policy; the watcher records `no-checks`. A `pr-ready` is refused with "No run of Release on the observed head."; after a passed `run` of `Release` on that head, `pr-ready` is accepted and the story reaches `merge`. Fails on the base commit.

## Acceptance criteria

1. The reproduction, with `requiredPipelines: ['Release']` on `pr-opened` and an `activity` `run` `{ name: 'Release', head, result: 'passed' }`, reaches `merge`.
2. On Azure DevOps with a required list, `pr-ready` is refused with the messages in Fix for: no run on the head; a passed run on an earlier head only; a passed run of a different name on the head; a failed or running run on the head; observation `failed` or `running` with all runs passed. It is accepted for observation `passed` or `no-checks` with every required name passed on the head.
3. Paired fields disagree both ways: a run whose `name` matches and `head` differs does not count, and one whose `head` matches and `name` differs does not count.
4. The newest run for a (name, head) decides: passed then failed refuses; failed then passed accepts.
5. With a required list and every run passed: a `pr-ready` with no head is refused with "Supply the head this readiness decision covers."; one with a head but no observation (after `return-to-build` cleared it) with "Hawkeye has not observed this pull request yet."; observation `merged` with "PR merged on the observed head." and `closed` with "PR closed without merge on the observed head."
6. With no required list, an Azure DevOps `no-checks` observation is refused with "No checks reported on the observed head." as today, even with a passed run recorded.
7. A GitHub story: `pr-opened` with `requiredPipelines` is refused with "Required pipelines are checked only on Azure DevOps pull requests."; a GitHub `no-checks` observation with a passed `run` recorded is refused with "No checks reported on the observed head."
8. Invalid `requiredPipelines` (empty, 11 names, a duplicate, a non-string, a name over 160 characters) and invalid `run` (missing field, short or uppercase head, unknown result, http URL, with `pipeline`) are refused, and a valid `run` sets `story.pipeline` to its URL.
9. Routes: after `pr-recheck`, after the return from `pr-review` to `ci`, and after `return-to-build` back to `ci` with the same head re-observed, a passed run on that head still satisfies `pr-ready`; after a new head is observed, the earlier run does not; a later `pr-opened` with a new list replaces it and one without keeps it.
10. The `ci` card's idle line reads each text of the nine rules in Fix (both texts of rule 2, all three of rule 5, both plurals of rule 8, both forms of rule 9) for a story built for it, and the conflicting card keeps "waiting for Jarvis to send it back to build".
11. The detail panel's "Required pipelines" row shows one line per name with result, run id, short head and link, or "no run on <h>", and is absent with no required list.
12. The docs in Fix carry the quoted wording, the eight phase-end files of `AGENTS.md` included; `skills/ai-sdlc/SKILL.md:174` and the schema description are unchanged.
13. The e2e scenario passes and fails on the base commit.

## Test level

Store contract tests in a new `mission-console/required-pipelines.test.mjs` (criteria 1-9, in the `pull-request-store.test.mjs` fixture style); card tests in `command-center/card.test.mjs` (10-11) through the existing DOM stub; a docs test for 12; the e2e scenario for 13. The idle line changes wording only and the detail row adds a row to an existing table, so no rendered layout test. Red first: criteria 1, 2, 10 and 13 fail on base; 6 and 7 guard today's behaviour and pass on base. The lifecycle model runs after the store change, per `.agents/skills/verify-story-lifecycle/SKILL.md`.

Focused: `node --test mission-console/required-pipelines.test.mjs mission-console/pull-request-store.test.mjs command-center/card.test.mjs`, then `node e2e/run.mjs azure-required-run-on-ready-pr`. Full gate: `node affected-tests.mjs --e2e`.

## Run decisions

- Before and after: yes (`comparison: true`). Screenshots of an Azure DevOps story's `ci` card and its detail panel in a throwaway Command Center (`serve.mjs start` on a temporary database, a non-git checkout, a non-command-line harness), seeded in `ci` with `no-checks` and a passed `Release` run recorded. Before: base `4fc294e`, captured right after approval, where the store refuses the new fields, so its seed records the run as `activity` `pipeline` the way workers do today; after: the story head, seeded with `requiredPipelines` and `run`. Captures named `<case>-before`/`<case>-after` in one folder.
- Architecture diagram: none.

## Out of scope

- Hawkeye reading the profile or pipeline runs (decision 1).
- GitHub required-pipeline handling; `merge` phase card text; legacy `mission-console/console.mjs` labels.
- STALEW-1, HWAKE-1 and other stories in flight touching `store.mjs`, `watcher.mjs` or `app.js`: merge `origin/main` before publishing.

## Plan critique

Two Claude seats, given the plan separately; cross-model review is not authorized here, so no second provider reviewed it. Fixed from their findings: a headless `pr-ready` skipped every check (criterion 5); nobody is woken when a run finishes, so the CI worker queues or watches it and the Jarvis docs say so; the new fields go in `guarded`; `merged` and `closed` get refusals and card text; rule 1 no longer claims Hawkeye will observe an unwatched host; uppercase heads are refused, not lowercased; `ownFields` and `notEvents` are named.

## Context pack

### Files and entry points

- `mission-console/watcher.mjs:157` `azureChecks` holds only `Build` and `Status`; `summarizeAzureChecks` (:172) returns `no-checks` when the PR has no such policy; `readAzurePr` (:240) reads `az repos pr show`, `pr policy list` and the threads. It never reads the profile.
- `mission-console/store.mjs:599` `pr-ready` needs `prObservation.status === 'passed'` on `input.head`, so `no-checks` is refused with "No checks reported on the observed head." `:357` `activity.pipeline` keeps one https URL in `story.pipeline`: no run id, head or result. `:185` status labels; `:196` `observePr`; `:59` `eventFields` allow-list (ADR 0046: unknown fields are refused).
- `command-center/ui/app.js:243` `idleReasons.ci` is "waiting on pipeline checks" in every `ci` state; `:423` card "Run" link; `:1093` detail "Pipeline run" row. `mission-console/console.mjs:20,90-103` legacy console status labels.
- The Command Center reads no repository profile. Only `mission-console/profile.mjs` `readProfile` reads the machine profile (`repos[].requiredPipelines` with `name`, `url`, `triggersOnlyOnDefaultBranch`), used by `adapters/harnesses.mjs` and `readiness-sync/check-story.mjs`.
- Docs that restate the rule: `skills/pull-request/SKILL.md:14` (required pipelines, queue on the story branch) and `:18` (Azure DevOps rerun by policy `evaluationId`); `skills/jarvis/RUNBOOK.md:196` Required pipeline bullet; `skills/ai-sdlc/SKILL.md:174`; `mission-console/README.md:34` ("only Build and Status policies count as checks") and `:150` activity row; `skills/ai-sdlc-setup/assets/profile.schema.json:106`.

### Rules that apply

- `AGENTS.md`: grep `event.detail` readers if a `pr-observed` or `pr-ready` detail changes; a new store field or event is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); a phase-end change updates the eight listed files together; a live-story bug gets an e2e scenario that fails without the fix; no source comments (comment ratchet); the store stays harness-neutral; stage new files with `git add` before tests.
- `command-center/ui` files are mutated by hand, not by Stryker.
- Gates: `node affected-tests.mjs --e2e` (test), gitleaks (secrets), Stryker on changed ranges (mutation). Cross-model review is not authorized for this repository.
- Team rule: reply to every pull request comment before resolving it.

### Commands

- Focused: `node --test mission-console/watcher-hosts.test.mjs mission-console/pull-request-store.test.mjs command-center/card.test.mjs`
- Full gate: `node affected-tests.mjs --e2e` (run detached; it can exceed one command's time limit).
- e2e pattern to copy: `e2e/scenarios/azure-conflict-on-ready-pr.mjs`.

### Similar earlier changes

AZMRG-1 (#120, `docs/specs/story/azmrg-1-*`), PRURL-1 (#108, added the Azure DevOps reader), RBMG-1 (#198), CIRB-1 and CIRR-1 specs (required pipeline docs).

### Risks

- Evidence must be tied to the current head: a run on an older head must not satisfy `pr-ready`, and a new head clears it.
- Nothing in the store says which pipelines are required today. A worker-recorded run is weaker evidence than Hawkeye's own read; the alternative, the watcher calling `az pipelines runs list --branch` for the profile's pipelines, adds az surface tested only against a stand-in.
- `pr-ready` with `no-checks` on GitHub must keep its current behaviour.
- STALEW-1, HWAKE-1 and other stories in flight may touch `store.mjs`, `watcher.mjs` and `app.js`; merge `origin/main` before publishing.
