# CIRR-1: Hawkeye gets its own `pull-request` skill, and its CI worker reruns only the current head's run

Work item: #127. Branch `story/cirr-1-rerun-current-head-ci-only`, base `093f67e` (moves to main after DIAG-2 merges). Spec: `docs/specs/story/cirr-1-rerun-current-head-ci-only.md`.

## Problem

A CI worker staffed to rerun a failed check can rerun a run on an older head after a newer head was pushed. The rerun joins the workflow's concurrency group and cancels the current head's run, which Hawkeye then reports as failed, and a second worker has to undo it. Hawkeye's instructions also have no home of their own: every Hawkeye worker follows phase 8 of `skills/ai-sdlc/SKILL.md`, and the persona table maps Hawkeye to a list of jobs rather than a skill.

## Reproduction

PR #120 run history (`reproduction.txt`): run 46249765725 (head 9a99b75) attempt 2 started 10:18:24; run 46251618162 (current head c4350ca) attempt 1 was cancelled on ubuntu, windows and macos 7-18 s later. `.github/workflows/test.yml:11-13` cancels in-progress runs per workflow and ref; `mission-console/watcher.mjs:11` counts CANCELLED as failed.

## Root cause

`skills/ai-sdlc/SKILL.md:151`: "A CI worker staffed to rerun a check reruns it, reports the result and releases." Nothing names the head. The Jarvis copies that write the CI worker's kickoff (`jarvis/SKILL.md:77`, `RUNBOOK.md:168`, `BACKGROUND.md:13`) say only "rerun the check".

## Settled decisions

1. `older-head`: when the failed run is on an older head, the CI worker reruns the same workflow's run on the current head instead when that run has finished failed or cancelled; otherwise (running, queued or none yet) it reports the current head's run and its link, and releases.
2. `before-after`: none; the text tests show the change.
3. `diagram`: none.
4. `scope` through `scope-4`: grow this story. Create a skill for Hawkeye, move phase 8's Hawkeye work into it, and put the rerun rule there.
5. `skill-name`: `pull-request`. The persona table maps Hawkeye to it.
6. `diag-2-order`: building starts only after DIAG-2 (#138) merges; phase 8 moves from the updated main. Until then Jarvis holds the story after approval with no worker staffed.
7. What moves (planner, from `scope-4`): all of phase 8, from the line after `## 8. Pull request` to the line before `## 9. Retro`. The Hawkeye lines in `skills/jarvis/SKILL.md` stay with Jarvis, because they are its staffing decisions; they change only to point at the new skill.
8. How workers find the skill (planner, from critique): installs link one folder per skill, so a machine that installed before this change has no `pull-request` skill until `node install.mjs` runs again. Every pointer therefore names the skill and its file under the factory checkout: "the `pull-request` skill (`skills/pull-request/SKILL.md` in the factory checkout at the preflight check's `commandCenter.path`; on the GitHub Copilot app, the installed `pull-request` skill)". Amended after review round 1 (`pointer-copilot`): the Copilot extension folder holds no skills, and a Copilot install copies them. The Jarvis phase-table row writes the skill name without backticks. The PR description tells the owner to run `node install.mjs` after merging.
9. ADR (planner): a new ADR records why Hawkeye's work is its own skill and how workers find it, indexed in `docs/adr/README.md`.
10. No owner check (planner): no criterion asks the owner to act by hand.

## Fix

### skills/pull-request/SKILL.md (new)

- Frontmatter in the shape of the other skills: `name: pull-request`, and a description of publishing a story's pull request, watching its required pipelines and rerunning a check, and running PR review, for Hawkeye's workers under `ai-sdlc`.
- First paragraph: this skill is phase 8 of `ai-sdlc` and runs inside it. The preflight profile, the handover rule and the `## Gates` section of `ai-sdlc` apply; read them first when they are not already loaded.
- Body: phase 8 moved word for word. "Publishing" and "PR review" stay as sections with their step numbers.
- New rerun rule, after "otherwise tell the owner it has not run.", keeping the existing clause "reruns it, reports the result and releases" unchanged:
  - "Rerun only a run on the current head: a rerun of an older head's run can cancel the current head's run through the workflow's concurrency group, and Hawkeye reads a cancelled job as failed."
  - On GitHub, before rerunning, read the PR's head (`gh pr view <n> --json headRefOid`) and the failed run's head and workflow (`gh run view <id> --json headSha,workflowName,status,conclusion`).
  - When the failed run is on an older head, find the same workflow's run on the current head (`gh run list --commit <head> --workflow <name>`). Rerun that one if it has finished failed or cancelled. Otherwise report it and its link, or that none exists yet, and release.
  - After rerunning, read the PR's head again. If it moved, report that, so Jarvis waits on the new head's run.
  - On Azure DevOps (`azure-rerun`, after review round 1), make no commit comparison and never rerun a build by its id. Requeue the failed pipeline's `Build` policy evaluation (`az repos pr policy list`, then `az repos pr policy queue`) only when it is `rejected` or `broken`; otherwise report it and release. Read the PR's head (`az repos pr show`) before and after, and report a moved head. Decision `older-head` and the head comparison apply to GitHub only.

### skills/ai-sdlc/SKILL.md

- `## 8. Pull request` stays as a heading, so phase numbers hold. Its body becomes one paragraph: "Hawkeye's workers run this phase. Read and follow the `pull-request` skill (`skills/pull-request/SKILL.md` in the factory checkout at the preflight check's `commandCenter.path`; on the GitHub Copilot app, the installed `pull-request` skill): Publishing when Jarvis starts `publishing`, the required-pipelines and rerun rules in `ci` and `merge`, and PR review when Jarvis starts `pr-review`."
- Line 25 ("run through phase 8") and the Gates bullet about required pipelines on the current head stay as they are; the test author reads the Gates section.

### skills/jarvis/SKILL.md

- Line 3 and every other line saying `ai-sdlc` defines every phase (also `:8`, `:65`): "`ai-sdlc` and the `pull-request` skill it hands phase 8 to".
- Row 8 (`:77`): publisher kickoff `run "Publishing" in the pull-request skill`; the CI rerun phrase becomes "staff a Hawkeye CI worker to rerun the check under the `pull-request` skill's rerun rule (current head only), report and release".
- Persona table (`:110`): Hawkeye's cell names the `pull-request` skill.

### skills/jarvis/RUNBOOK.md and BACKGROUND.md

- `RUNBOOK.md:117` kickoff template: phase 8 goes through the `pull-request` skill. `:137`: `run "PR review" in the pull-request skill`. `:168`: "Publishing step 4 of the `pull-request` skill", and the same CI rerun phrase as row 8.
- `BACKGROUND.md:9`: a handoff from phase 8 is checked against the `pull-request` skill. `:13`: the same CI rerun phrase as row 8.

### Lists of restating files and skills

- `AGENTS.md:33`: add `skills/pull-request/SKILL.md` to the files that restate how a phase ends.
- `README.md` skills table: add a `pull-request` row; the `ai-sdlc` row says phase 8 is handed to it.
- `mission-console/README.md:81` (the persona map): Hawkeye maps to `pull-request`.

### docs/adr

New ADR, numbered next after the highest on main at build time, and its index line. ADR 0020's "PR review in phase 8" is history and stays.

### Tests

- Move to read `skills/pull-request/SKILL.md`, keeping their assertions: `command-center/ci-failure-docs.test.mjs:68-76` and `:91-95`; `mission-console/pull-request-hosts-docs.test.mjs:46-60`; and `skills/ai-sdlc/pr-review-grouping-docs.test.mjs`, which moves to `skills/pull-request/`.
- Unchanged, because their text stays outside phase 8: `queued-reply-docs`, `lesson-pr-docs`, `stalled-turn-docs`, `assigned-before-start-docs` and `merge-withdraws-docs`. The fixture string at `command-center/serve.test.mjs:738` is never read, and stays.
- New tests in a new `skills/pull-request/pull-request-docs.test.mjs`, written red first:
  - The rerun rule, the PR-head and run-head reads, the same-workflow lookup, the second head read, and the Azure DevOps requeue rule.
  - The skill's opening paragraph requires `ai-sdlc`'s preflight, handover rule and Gates.
  - `ai-sdlc` phase 8 holds only the pointer: no `### Publishing` or `### PR review` under it, and it names `commandCenter.path`.
  - Each Jarvis pointer above names `pull-request` and no longer says "phase 8 of", checked in the three Jarvis files only.
  - The three CI rerun phrases say "current head".
  - `AGENTS.md:33` names `skills/pull-request/SKILL.md`.
  - `install()` into a temporary home links `pull-request`, as `install.test.mjs` does for the others.

## Acceptance criteria

1. The reproduction is covered: `skills/pull-request/SKILL.md` holds the rerun rule. On GitHub, before any rerun the worker compares the failed run's head with the PR's head. On an older head it reruns the same workflow's current-head run only when that run finished failed or cancelled, and otherwise reports and releases. After a rerun it reads the PR's head again. On Azure DevOps it requeues the failed pipeline's `Build` policy evaluation only when `rejected` or `broken`, and otherwise reports and releases.
2. `skills/pull-request/SKILL.md` has frontmatter. It opens by requiring `ai-sdlc`'s preflight, handover rule and Gates, and holds phase 8's former text word for word, plus the rule.
3. `skills/ai-sdlc/SKILL.md` phase 8 is the one pointer paragraph naming the skill and its path under `commandCenter.path`, or the installed skill on the GitHub Copilot app.
4. The Jarvis files, `AGENTS.md:33`, `README.md` and `mission-console/README.md:81` name the `pull-request` skill as the Fix says, and each CI rerun phrase says "current head".
5. Every new test fails with its passage reverted in a scratch copy and passes with it; an install into a temporary home links `pull-request`.
6. `node affected-tests.mjs --e2e` passes; `gitleaks git --no-banner --log-opts=origin/main..HEAD` is clean.
7. The PR description tells the owner to run `node install.mjs` after merging.

## Test level

Text tests plus one install test, all written red first (listed under Fix). Moved assertions keep their wording and change only the file they read. Focused: `node --test skills/pull-request command-center/ci-failure-docs.test.mjs mission-console/pull-request-hosts-docs.test.mjs install.test.mjs`. Full: `node affected-tests.mjs --e2e`. No e2e scenario: the bug shows only in a model's choice of run, which AGENTS.md fixes in the skill. No mutation run: no production code changes; phase 4 reverts each guarded passage in a scratch copy instead.

## Run decisions

None: no before-and-after (`before-after`), no diagram (`diagram`).

## Review round 1

- `skills/pull-request/agents/openai.yaml` sets `allow_implicit_invocation: false`, as the other lifecycle skills do.

## Out of scope

- `mission-console/watcher.mjs` (CANCELLED stays failed), `.github/workflows/test.yml` concurrency, `command-center/serve.mjs` kickoffs, and a preflight check for missing skills.
- `mission-console/roles.mjs`: its Hawkeye entry lists display labels ("PR review", "Open pull request"), not skill names.
- Phase endings do not change: text moves, and no phase starts or ends differently.
- Shared files and order:
  - DIAG-2 (#138) edits phase 8 and the Jarvis files. Building waits for it to merge (`diag-2-order`).
  - WIN-1 (#22) edits `AGENTS.md`; ADRN-1 (#131) edits `docs/adr/README.md`; E2ED-1 (#126) is unaffected.
  - The story takes origin/main by rebase before publishing.

## Plan critique

Two separate Claude seats reviewed the draft. Cross-model review is not authorized, so no second provider reviewed it. Both seats found:

- **Old installs:** a machine installed before this change has no `pull-request` skill. Fix: pointers give the path under `commandCenterPath`, and the PR tells the owner to rerun the installer.

One seat each found:

- **Stale phase claims:** `jarvis/SKILL.md:3`, `:8` and `:65`, and `BACKGROUND.md:9`, still say ai-sdlc defines every phase. Now listed.
- **Restating-file lists:** `AGENTS.md:33`, the `README.md` skills table and the persona map in `mission-console/README.md` needed the new skill. Added.
- **install --check:** the criterion depended on the machine. Replaced with an install test into a temporary home.
- **"phase 8 of" test:** it would have caught the `serve.test.mjs` fixture. Scoped to the Jarvis files.
- **Test list:** the re-point list was vague. Now exact.
- **Azure DevOps:** the head comparison never matches there. Fixed by comparing source commits; review round 1 found no documented source for the build's commit, so `azure-rerun` replaced the comparison.
- **Which workflow:** "the current head's run" named none. Now the same workflow.
- **Push during a rerun:** a push between the check and the rerun brings the bug back. Fixed by reading the head again after rerunning.
- **ai-sdlc context:** a worker sent straight to the new skill skips ai-sdlc's preflight and Gates. The skill now opens by requiring them.
- **Rerun kickoffs:** the CI rerun kickoffs did not name the skill. They now do.
- **`ai-sdlc` line 25 and the Gates bullet:** left as they are, on purpose.

Rejected:

- **Changing `serve.mjs` to hand Jarvis the new path:** production code that the `commandCenterPath` pointer makes unnecessary.
- **A prefixed skill name:** the owner chose `pull-request`, and `install.mjs` already reports a same-named personal skill as blocked.
- **Editing `roles.mjs`:** its strings are labels, not skill names.

## Context pack

### Files and entry points

- `skills/ai-sdlc/SKILL.md:151`, phase 8 required-pipelines paragraph: "A CI worker staffed to rerun a check reruns it, reports the result and releases." Says nothing about which run. The issue's proposed sentence goes after "otherwise tell the owner it has not run." (the paragraph's last sentence).
- Restatements of the CI rerun (each one copy of the same rule):
  - `skills/jarvis/SKILL.md:77` (phase table row "8. Pull request"): "on Rerun staff a Hawkeye CI worker to rerun the check, report and release".
  - `skills/jarvis/RUNBOOK.md:168` (Required pipeline bullet): "On Rerun, staff a Hawkeye CI worker whose kickoff is to rerun the failed check, report its result and release".
  - `skills/jarvis/BACKGROUND.md:13` (failed-check bullet): "on Rerun staff a Hawkeye CI worker to rerun the check, report and release."
- No code holds rerun text: grep of `command-center`, `mission-console`, `adapters`, `e2e` `.mjs` files for "rerun" finds nothing outside tests. `mission-console/README.md`, `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md` do not mention CI reruns.
- `.github/workflows/test.yml:11-13`: concurrency group `${{ github.workflow }}-${{ github.ref }}`, `cancel-in-progress` on `pull_request`. A rerun of any run on the PR joins the group and cancels the in-progress run.
- `mission-console/watcher.mjs:11`: `CANCELLED` is in the failed set, so a cancelled current-head run reads as "CI failed". Intended; not changed here.
- Text tests: `command-center/ci-failure-docs.test.mjs` guards the phase 8 paragraph (`/reruns it, reports the result and releases/`) and the three Jarvis copies. The new rule's test goes there.

### Rules that apply

- AGENTS.md: skills say "the owner", no personal names or real repo/org details; no source comments (comment ratchet); no package deps; `node affected-tests.mjs --e2e` before committing.
- AGENTS.md: a change to how a phase ends is traced through every restating file. This story does not change how a phase ends (the CI worker still reruns, reports and releases), so the full list does not apply; the CI rerun's own restatements above do.
- ai-sdlc: a text-only bug fix still gets a red test on the text it adds; mutation gate is not applicable when no production code file changes, but phase 4 requires reverting each guarded passage in a scratch copy to confirm the test fails, with a phrase found only there.
- Profile: gates `node affected-tests.mjs --e2e`, `gitleaks git --no-banner --log-opts=origin/main..HEAD`; spec at `docs/specs/story/cirr-1-rerun-current-head-ci-only.md`, as earlier specs are named; merges by squash or rebase only.

### Commands

- Focused: `node --test command-center/ci-failure-docs.test.mjs`
- Full gate: `node affected-tests.mjs --e2e` (foreground, or detached and waited on)
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`

### Similar earlier changes

- CIRB-1 (`docs/specs/story/cirb-1-runbook-ci-return-to-build.md`): added the Rerun / Return to build / Hold decision and the "CI worker staffed to rerun" sentence to all four copies, with text tests in `command-center/ci-failure-docs.test.mjs`.

### Risks

- Parallel story DIAG-2 (#138) edits `skills/ai-sdlc/SKILL.md`, `skills/jarvis/SKILL.md`, `RUNBOOK.md` and `BACKGROUND.md` in other paragraphs. `jarvis/SKILL.md:77` and `RUNBOOK.md:168` are single very long lines, so any DIAG-2 edit to the same line conflicts textually. Take origin/main by rebase before publishing.
- E2ED-1 (#126) edits `e2e/README.md`; this story does not touch it.
- A failed run on an older head with no newer run to rerun: rerunning it is pointless and still cancels the current head's run. The rule must cover that case (report, do not rerun).
