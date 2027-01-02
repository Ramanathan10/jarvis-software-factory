# RETRO-46: the retro never waits for CI, and the Command Center follows checks left running at the merge

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/46. Branch `story/retro-46-retro-does-not-wait-for-ci`, base `4753862`. Spec: `docs/specs/story/retro-46-retro-does-not-wait-for-ci.md`.

Mode: Standard (owner, `retro46-mode`). Touches risky code: yes, it adds saved story state and background writes, some to closed stories.

## Problem

When a pull request merges before its CI run finishes, the retro worker can wait for the run, and the story sits in Retro with no sign of why. Nothing else reports the result: a merged pull request reads `merged` whatever its checks say.

## Settled decisions

1. Standard mode (`retro46-mode`).
2. A failed check shows as an Inbox notice card with a Seen button. It holds nothing up and wakes no agent (`retro46-alert`).
3. Only the agent stops waiting. The Command Center follows unfinished checks after the merge and gives up after 6 hours (`retro46-limit`, clarified by `retro46-after-merge`).
4. GitHub and Azure DevOps (`retro46-azure`).
5. Planner: a check is followed if it is unfinished at the first read of the merge, or finished after the merge time. A daemon that was down therefore loses no failure. A check that failed before the merge is not reported.
6. Planner: the 6 hours count from the host's merge time. A check reads as unknown when the limit passes, after one last read.
7. Planner: an unknown result shows in the story window and raises no card.
8. Planner: Clear refuses a shipped story whose merge is not yet read, whose checks are still followed, or whose failure is not marked Seen.
9. Planner: lesson pull requests are not followed.

## Design

### mission-console/watcher.mjs

- A merged read also returns `mergedAt` and `followed` (`checks` is already the check list every read carries): each `{ name, url, state, endedAt, id }`, with `state` one of `running`, `passed`, `failed`.
- GitHub: add `mergedAt` to `PR_VIEW_FIELDS`. Take checks from `statusCheckRollup`, named by workflow and check name, linked by `detailsUrl` or `targetUrl`.
- Azure DevOps: the merge time is `closedDate`. A check with a build (a Build policy's `context.buildId`, or a recorded pipeline run still `running` on the merged head) is read with `az pipelines runs show`, not from its policy. A Status policy is read from `az repos pr policy list`. Only blocking, enabled policies count, as today. `failed`, `canceled` and `partiallySucceeded` are failed.
- A build that cannot be read never fails the observation. A Build policy that ended by the merge time gives its own status. Any other unread build is `running` until a read succeeds or the limit passes. It does not replace a result already recorded, and a check the Azure DevOps reader built from a build keeps its stored name for the same build id. GitHub checks keep their own names, even when several share a `buildId` in their links.
- The watcher sends only followed checks, at most 30, failed first and then running, with links of at most 500 characters, so the event stays under the 32 KiB limit.
- Checks are identified by workflow and check name. Runs sharing one collapse to the worst state (failed, then running, then passed) with that run's link.
- `az pipelines runs show` takes `--project` with the project GUID as well as `--org`.
- `watchOnce` reads a story's own pull request while `store.watchTargets()` says it needs it, `lessons` and `closed` included. While the merge is not recorded on the story, a merged read is a `pr-observed`, as today. Once it is recorded, every read is a `merged-checks`, so it wakes nobody. Past the limit, a read that fails records the followed checks as unknown, or an unread merge as unreadable, and reads stop.

### mission-console/store.mjs

- `story.mergedChecks` is `{ head, mergedAt, read, checks }`. The `merged` event or the first merged observation creates it, for a GitHub or Azure DevOps pull request. It is never removed, since a merge cannot be undone. Stories merged before this change have none and are never read again.
- The first merged read, by `pr-observed` or `merged-checks`, fills it, with an empty list when nothing is followed. A `merged-checks` also sets `prObservation` to merged on that head.
- `merged-checks` also refreshes that observation's check list, so the story window does not keep showing a finished check as running. Once the merge is read and no followed check is running, that list keeps no running entry, whichever read wrote it and also when the limit passes.
- `merged-checks` then updates the states. It writes only when a state, link or the set of checks changes. A new unfinished check on the same head joins while others are still running. Nothing is written after every check has finished.
- `checks-seen` marks the current failures seen. A later failure is unseen.
- Both events are accepted on a closed, blocked or merged story, keep the phase, are never pending and never wake.
- The `pr-observed` detail and the `merged` detail name the checks still running and the head. When Jarvis records `merged` before Hawkeye has read the merge, the `merged-checks` detail that follows names them.
- `watchTargets` also returns a story, closed or not, whose `mergedChecks` is unread or has a running check. There is no age cut-off, so a daemon that was down for days still reads once and reports failures.

### command-center: coordinator.mjs, in-app.mjs, supervisor.mjs, console-service.mjs, clear.mjs

- `merged-checks` and `checks-seen` are nobody's activity. The coordinator's stall, Hold and release-wait checks and the in-app Hold check skip them. The in-app watch keeps its sent-message record when only they moved the revision, and that message is not treated as stale. The supervisor does not count them as something the worker recorded (`notTheWorker`).
- `/api/decision` accepts `checks-seen`. It delivers nothing and wakes nobody.
- Clear refuses as decision 8 says, naming the reason.

### command-center/ui: app.js, app.css, and the lifecycle model

- Story window, open or closed: "Merged before its checks finished" with each check's name, link and state (running, passed, failed, unknown).
- Inbox card for unseen failures: story, check names, run links, Seen. It counts in the "waiting on you" number, the tab title and the browser notification, and shows for closed stories. It does not change the story's owner, busy state or stage. Failed checks have their own browser notification and tag, keyed on each unseen check and its run and not on the story phase, so an open question or plan does not hide it and a phase change does not repeat it. The decision notification does not change with check results and fires only for a story waiting on a decision. The redraw key includes the unseen failed checks.
- `mission-console/lifecycle-model.mjs` classes `story.mergedChecks` so the model's guard test passes.

### Docs

- `skills/ai-sdlc/SKILL.md` section 9 gains: "The retro never waits for CI: do not wait for, watch or poll a check run. It finishes when its lessons are recorded and its questions are answered. The Command Center follows a check still running when the story's pull request merged and tells the owner if it fails."
- `skills/jarvis/BACKGROUND.md` step 3 and the kickoff template in `skills/jarvis/RUNBOOK.md` gain: "A retro kickoff never asks the worker to wait for, watch, poll or report a CI run; the Retro section of `ai-sdlc` says why."
- `skills/jarvis/RUNBOOK.md`, after "elsewhere only a merge or closure wakes Jarvis": "After the merge it also records the checks that were still running, which wakes nobody."
- `mission-console/README.md`: rows for `merged-checks` and `checks-seen`, and the `pr-observed` and `merged` rows.
- `e2e/README.md`: the new scenario. `docs/adr/0072`: why the daemon follows checks and why a failure is a card and not a question.

## Acceptance criteria

1. The Retro section of `ai-sdlc` carries the sentence quoted under Docs, and `BACKGROUND.md` and the runbook kickoff template carry theirs.
2. A merge with checks running records an event naming each running check and the 12-character head, in `pr-observed` and in a `merged` recorded after it.
3. With no worker or agent, later reads record each check's result, also after the daemon restarts and after the story closes. Reads stop once every check has finished.
4. A followed check that fails raises an Inbox card with its name and a link to the run, on an open or closed story, with a browser notification. The story's phase does not change. Seen removes the card; a later failure raises it again.
5. A passing result is recorded and creates no pending event, wake or card.
6. The story window says the pull request merged before its checks finished and shows each result when it arrives.
7. Six hours after the merge, a check still running reads as unknown, also when the last read fails, and reads stop.
8. A check that finished after the merge but before the first read is reported. One that failed before the merge is not.
9. A story with no check unfinished at the merge behaves as today.
10. `merged-checks` and `checks-seen` wake nobody, do not cancel the owner's Hold, do not make a stalled or dead worker look active, and do not make the in-app watch send a message again.
11. Clear refuses a story with an unread merge, a running followed check or an unseen failure.
12. Criteria 2 to 8 hold for Azure DevOps with builds and Status policies.
13. Tests cover a merge with checks running that later pass, later fail and never finish, with the store reopened in between.

## Test level

Unit tests first, red on the base:

- `mission-console/watcher.test.mjs` and `watcher-hosts.test.mjs`: GitHub and Azure merged reads, with fakes built from the recorded `gh` output.
- `mission-console/store.test.mjs`: the two events, detail text, `watchTargets`, closed story, Seen, limit, reopen.
- `command-center/coordinator.test.mjs`, `in-app.test.mjs`, `supervisor.test.mjs`, `clear.test.mjs`, `console-service.test.mjs`: criteria 10, 11 and the Seen route.
- A rendered-page browser test for the card and the story window section, measuring layout with the card alone and beside a question card and a plan card.
- A docs test for criterion 1.
- `e2e/scenarios/merged-with-checks-running.mjs`: merge while running, restart, one fails and one passes, card, Seen.

Focused: `node affected-tests.mjs <test files>`. Full: `node affected-tests.mjs`, which also runs the lifecycle model for the store change. Publishing final check: `node e2e/run.mjs`.

## Run decisions

- Before and after: yes (`comparison: true`), since the story window and Inbox change. Screenshots of the story window and Inbox on a throwaway Command Center on its own free port, seeded with a closed story whose pull request merged with a check running that then failed. Before reference: the base commit with the same seed, captured after approval.
- Architecture diagram: none. The daemon already reads pull requests; no component is added or rewired.

## Out of scope

- Blocking a merge while checks run, and fixing a failed check.
- Following lesson pull request checks.
- COST-5 and REPLY-33 change the daemon, watcher and store now; the implementer merges whichever lands first.

## Plan critique

One independent reviewer on Claude Sonnet. No second provider: the profile does not authorize sharing code across providers. All findings were checked against the code or accepted as safe to require, and fixed:

- A closed story's first merge read was refused, and could have left a pending wake: merged reads after a recorded merge are now `merged-checks`.
- Background events could cancel a Hold, hide a dead worker or repeat an in-app message: criterion 10.
- A 6-hour cut-off could lose failures on closed stories: unread merges are now marked, with no age cut-off.
- A long check list could exceed the event limit: capped in the watcher.
- The Azure build read lacked a project, a new failure might not notify, duplicate check names could flap, and the lifecycle model file was missing: all in Design.

## Context pack

### Files and entry points

- `mission-console/watcher.mjs`: `summarizePr` (18-47) returns `merged` whatever the checks say and keeps only failed names and counts. `PR_VIEW_FIELDS` (159) has no `mergedAt` or check links. `watchOnce` (334-367) stops reading the story PR once `prObservation.status` is `merged` (340).
- `mission-console/store.mjs`: `observePr` (268-329) refuses a closed story's PR (270) and stores head, status, failures. The `merged` case (819-839) writes the merge event detail. `watchTargets` (969-972) drops closed stories. `answerQuestion`/`addQuestion` (159-196) allow only `action-jarvis-` questions on a closed story.
- Readers of the watcher: `command-center/serve.mjs:432` (every `watchSeconds`), `command-center/in-app.mjs` (GitHub Copilot app), `mission-console/jarvis.mjs` (`watch`).
- `command-center/coordinator.mjs:76`: a `merged` or `closed` `pr-observed` is news for Jarvis.
- `command-center/ui/app.js`: `openQuestions` (267), `ciReason` (281), `pullRequestSection` (1426-1438), `wholeStory` (1555), `decisionCards` (826), `announce` (378), `renderCrew` (393) skips closed stories. `command-center/ui/stages.js:98-103` labels the merged retro.
- `command-center/clear.mjs` (200-215): Clear deletes a shipped story, so nothing can follow it afterwards.
- Docs that state the behaviour: `skills/ai-sdlc/SKILL.md` section 9 (197-206); `skills/jarvis/BACKGROUND.md` step 3; `skills/jarvis/RUNBOOK.md` lines 150-204 ("For the story's own PR, Hawkeye records review comments and check results only in `ci`, `merge` and `pr-review`"); `skills/jarvis/SKILL.md` lines 63, 81-85; `mission-console/README.md` rows `question` (141), `pr-ready, pr-recheck, merged` (164), `pr-observed` (165) and the Background PR observation row; `e2e/README.md`.

- `command-center/supervisor.mjs:29-38` (`notTheWorker`, `recordedSince`), `command-center/in-app.mjs` (`held` 97-100, `told` keyed on revision 248), `command-center/coordinator.mjs` (`stuck`, `stalled`, `releasing`, `owns`): each reads story events or revision, so background writes affect them.
- `command-center/console-service.mjs:21,295-309` (`humanDecisions`, `/api/decision`). `command-center/ui/app.js` `decisionKey` (1576, 1673) decides redraws.
- `mission-console/lifecycle-model.mjs:14-15` (`guarded`, `unguarded`) must class a new story field.

### Rules that apply

- `AGENTS.md`: no source comments (comment ratchet); no package dependencies; an ADR under `docs/adr/` (next free: 0069) for reasons code cannot show; a store change is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`) and must keep old recordings replaying (`evals/replay.mjs`); a phase-ending change is traced through every file that restates it; a daemon or wake change gets an `e2e/scenarios/` scenario; Stryker cannot run `command-center/ui`, so mutate those lines by hand; `git add` new `command-center` or `mission-console` files before tests.
- Team rule: reply to every pull request comment before resolving it.
- Gate and check mismatches with instruction files: none.

### Commands

- Test gate: `node affected-tests.mjs` (named files: `node affected-tests.mjs <file ...>`).
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`.
- Final check: `node e2e/run.mjs`. Required pipeline: `Tests` (runs `node --test` with the models, then `node e2e/run.mjs`, on Windows and Ubuntu).

### Similar earlier changes

- `docs/adr/0038-a-merged-retro-waits-in-lessons-for-its-lesson-prs.md`: the watcher keeps reading PRs after a merge.
- `e2e/scenarios/merge-during-retro-keeps-question.mjs`, `merged-retro-waits-on-lesson-pr.mjs`, `jarvis-fails-after-closing.mjs` (a question on a closed story).
- `mission-console/lesson-pr-store.test.mjs` (`watchOnce` tests with a fake `readPr`).

### Probes

- `gh pr view 43 --json state,headRefOid,mergedAt,statusCheckRollup` on a merged PR: returns `mergedAt`, and each check run with `name`, `status`, `conclusion`, `startedAt`, `completedAt`, `detailsUrl`. Checks that finished after the merge show their results (windows `FAILURE` 06:24:54, ubuntu `SUCCESS` 06:35:07, merge 06:07:27).
- On the same PR, `Greptile Review` started at 07:07, after the merge. A new check can appear on the head after the merge.
- `Tests` runs on 2027-01-01 took 39 to 80 minutes from creation to last update.

### Risks

- COST-5 (branch `story/cost-5-routine-handoffs-in-code`, in gates) records `merged` from code and changes the daemon. REPLY-33 (`story/reply-33-plain-pr-replies`, in gates) changes `store.mjs` `pr-ready`, the watcher and the `pull-request` skill. Both will need merging.
- Jarvis can record `merged` before Hawkeye has observed the merge, so following cannot depend on the observation coming first.
- Every background write bumps the story `revision`; write only when a result changes, or workers hit "Story changed" often.
- Unverified: whether Azure DevOps keeps updating policy evaluations after a pull request completes (no Azure pull request to probe; source `summarizeAzureChecks`, `watcher.mjs:217`).
- Unverified: the `statusCheckRollup` shape of a commit status (`StatusContext`) after merge; this repository has only check runs. It is expected to carry `targetUrl` and `startedAt` in place of `detailsUrl` and `completedAt`.
- Azure documentation (learn.microsoft.com, REST 7.1): evaluation status is `queued`, `running`, `approved`, `rejected`, `notApplicable`, `broken`, with `startedDate` and `completedDate`; a build has `status`, `result` (`succeeded`, `partiallySucceeded`, `failed`, `canceled`) and `finishTime`. The docs are silent on whether evaluations update after completion, whether a running validation build is cancelled then, and on `context.buildId`. All three are Unverified.
- Unverified: `az pipelines runs show` needing `--project`, and `partiallySucceeded` counting as a pass in a build policy (the plan treats it as failed).
