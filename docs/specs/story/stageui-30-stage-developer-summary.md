# STAGEUI-30: each stage in the story window shows what it produced, what the owner must act on, and the log

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/30. Branch `story/stageui-30-stage-developer-summary`, base `4753862`. Spec: `docs/specs/story/stageui-30-stage-developer-summary.md`.

Mode: Standard (owner, `stageui30-mode`). Touches risky code: yes, the store saves a new event field and the PR watcher saves new state.

## Problem

Most stage panes lead with the agent's closing message, written for the next agent: event numbers, commit hashes, assignment wording. A developer cannot see quickly what the stage produced.

## Settled decisions

1. Standard mode (`stageui30-mode`).
2. The store accepts a stage-ending event without a summary; that stage shows today's pane (`stageui30-required`).
3. A summary has named fields for each stage (`stageui30-shape`).
4. The PR watcher records every check by name with its result (`stageui30-ci`).
5. Planner: the five-line limit is on the prose the worker writes. Check rows, findings, threads, files and CI checks are data tables and are not counted.
6. Planner: the store refuses a commit hash or an event number in `summary`, `notes`, and the `notRun` or finding text sent with them. The rest of the wording rule (assignment, handoff, background commands, skill extraction) is in the skills only.
7. Planner: answered questions, plan versions, produced documents, earlier agents and the agent's messages move into the Stage log. Open questions, approvals, alerts and the return reason stay above. Captures and the diagram are part of the summary.
8. Planner: a stage running again shows today's pane until its new pass records a summary, so an older summary is never shown as current.
9. Planner: the Plan pane takes the new order for every story, with or without `notes`. Its content is what it shows today.
10. Planner: a return with no summary of its own (`return-to-testing` from building; `return-to-build` from comparison, publishing, ci or merge) adds none; the stage reads "Sent back" as today.

## Design

### mission-console/store.mjs

`summary` (object) and `notes` (0 to 3 strings, 300 characters each) on the events below. Every text field is at most 300 characters. A wrong shape is refused with a message naming the correct shape for that phase. Both are kept on the event, never on the story (ADR 0054). `notes` without `summary` is refused, except on `plan`. A `return-to-build` from gates and a `return-to-testing` from gates or mutation also take `counts` or `notRun`, so a failed run shows its own numbers. `handoff` also takes `findings`, which it refuses today.

| Event and phase | `summary` fields (all required unless marked) |
|---|---|
| `handoff` scout | `touches`, `finding`, `risks` |
| `plan` | none; `notes` only |
| `handoff` testing | `new`, `updated` (whole numbers), `types` {`unit`, `integration`, `e2e`, `docs`} adding up to new + updated, `covers`, `notCovered` (optional) |
| `handoff` red | `asExpected` (boolean), `reason` |
| `handoff` building | `changed`: 1 to 3 strings |
| `handoff`, `return-to-build` or `return-to-testing` gates | `checks`: 0 to 8 of {`name`, `result` passed, failed or not-run, `note`}. Tests and mutation are not listed: `counts`, `notRun` and `reusedPass` give their rows. `note` is required unless passed |
| `handoff` or `return-to-testing` mutation | `{}` |
| `handoff` or `return-to-build` review | `verdict`: CLEAN, APPROVE or ACCEPTED on `handoff`; CONCERNS or BLOCK on `return-to-build` |
| `handoff` comparison | `differs` |
| `handoff` diagram | `shows` |
| `pr-opened` | `draft` (boolean) |
| `handoff` or `return-to-build` pr-review | `feedback` |
| `handoff` retro, or `release-worker` in a merged retro | `lessons`: 0 to 5, `followups`: 0 to 5 (follow-ups not yet filed) |

A finding takes an optional `severity`: critical, high, medium or low. On a review `handoff`, `findings` are the ones the owner accepted and left open, each with the path and summary it was first listed with; ACCEPTED is refused without at least one.

### mission-console/watcher.mjs and observePr

The observation takes `checks`: up to 30 of {`name` (100 characters), `result` passed, failed, running or skipped}, sorted by result, failed first, then by name, so the host's order never looks like a change and a cut never drops a failure; `moreChecks` counts the rest. GitHub names come from `name` or `context`; Azure DevOps from the policy's display name, build definition or status name, falling back to the policy type, for every enabled Build and Status policy, non-blocking ones included. A changed check list records a new observation but never wakes Jarvis by itself: it is compared apart from the fields that decide a wake. The status, failure list and readiness rules do not change.

### command-center/ui (stages.js, app.js, app.css)

A stage takes the new layout when an event of its latest visit carries `summary`; the newest one of each phase is read, so a later `pr-ready`, `merged` or Jarvis's closing `handoff` without one changes nothing. Pull request instead reads the newest `pr-opened` summary of the story, since ci, merge and PR review split its visits, until a `return-to-build` or `replan` follows it. Plan always takes the new order. Otherwise a stage renders as today. `release-worker` summaries count for Retro. The new layout, in order: header; blocked and failure alerts; open decisions; return reason; **Summary**; **Notes** (hidden when empty); **Stage log**, collapsed.

- The page words every row from the fields. Testing reads the `testing` and `red` events together; Gates reads `gates` and `mutation`.
- Plan: the full current plan as rendered markdown, open, then Notes, then the Stage log. No Summary heading.
- Building: the behaviour lines, then Files changed.
- Review: verdict, number of findings by severity ("unrated" when none was sent), each finding once (matched on path and summary across rounds) marked Fixed, Open or Left open (accepted). Fixed means a later round passed without listing it.
- Before and after, Architecture diagram: the captures or diagram and the one line.
- Gates: a reused mutation pass reads "unchanged since the last pass", without the commit.
- Pull request: link; state Draft, Ready or Merged (draft until `pr-ready` or the merge, when `pr-opened` said `draft`), or Closed without merge when the watcher saw it closed; each check by name and result, and required pipeline runs; when the observation has no check list and its status is failed or running, a "Checks:" line with that status and any failure names; "Waiting on you" derived from open questions, changes requested and the `merge` phase (the last two not once the pull request is merged or closed), else "Nothing".
- PR review: feedback line, count of threads by outcome, then the latest pass's threads without commit hashes. The Stage log lists every pass's threads with their commit hashes.
- Retro: lessons, lesson PR links, follow-ups not filed.
- The CI check list also shows in today's Pull request pane whenever checks were observed.
- A new pull request observation redraws only the pull request rows of an open pane, in both layouts, so an open Stage log stays open.
- The Stage log holds the agent's messages (loaded when it opens; the closing note where there is none; when only the newest agent has none, the closing note or "No message was kept." takes its place and the earlier agents stay), the "Verify red" and "Mutation" notes, answered questions, documents, plan history and the events.
- A stage whose latest turn failed or was lost, with no ending after it, says "This stage stopped" and why in the summary area, in both layouts. A failed turn's message is labelled "Last output before it stopped", never shown as the result.

### Skills and docs

- New `skills/ai-sdlc/references/stage-summary.md` is the one statement of the shapes and wording rules: plain words, no event numbers, hashes, assignment or handoff wording, background commands or skill extraction; send a summary and then keep the closing message to one or two lines.
- `skills/ai-sdlc/SKILL.md` (Scout, Write and approve the spec, sections 2 to 7 and 9, Gates), `skills/pull-request/SKILL.md` (Publishing step 7, PR review step 9) and `skills/jarvis/SKILL.md` phase table, `skills/jarvis/RUNBOOK.md` and `mission-console/README.md` point to it. RUNBOOK's "optional lists" line adds `summary` and `notes`. `skills/jarvis/BACKGROUND.md`, `e2e/README.md` and `verify-story-lifecycle` do not change: Jarvis's closing `handoff` needs no summary and no transition changes.
- `docs/adr/0070-a-stage-summary-is-recorded-on-the-event-that-ends-it.md` supersedes ADR 0055's pane order, extends 0054, and is indexed in `docs/adr/README.md`.

### demo/stories/LUMEN-12.json

The scripted events send summaries and notes, so the demo shows the new panes.

## Acceptance criteria

1. Plan, for any story: the rendered plan open, then Notes when there are any, then the collapsed Stage log. Every other stage with a summary: Summary, Notes when non-empty, Stage log. Alerts, open questions, approvals and the return reason stay above the Summary.
2. Every summary row comes from a recorded field or data the store already holds, never from `detail` or a message.
3. Writing tests shows new and updated counts, counts by type, what is covered, whether the red run failed as expected with the reason, and any criterion without a test.
4. With a summary, no separate "Verify red" or "Mutation" note, and no message, appears outside the Stage log.
5. The store refuses `summary` or `notes` text holding a 7 to 64 character hexadecimal word with both letters and digits, or "event" or "seq" followed by a number. Summary and Notes show no commit hash. The PR link stays.
6. The Stage log shows the agent's messages as today's pane does, and the closing note for a harness with no session record.
7. Each row of the shape table is accepted; a missing, extra, mistyped or oversized field, a summary from another phase, and `notes` alone (except on `plan`) are refused with the correct shape named.
8. After a stage runs twice, the summary is the latest pass's; earlier passes are in the log. While a second pass runs, no earlier summary shows.
9. A story with no summary fields renders every stage as it does today, except the Plan order, the CI check list and the stopped notice of criterion 10. Recorded evals replay unchanged.
10. A failed or lost turn is reported in the summary area; its text, such as a usage limit, is never the stage's result.
11. `stage-summary.md` gives each role's fields, with at most five prose lines; counts, findings, threads and files are not sent twice.
12. A story whose harness has no readable message shows the same Summary and Notes.
13. The Pull request pane lists every observed check with its result, on GitHub and Azure DevOps. A change only to the check list wakes nothing.
14. The summary and notes stay readable, with no overlap or horizontal scroll, at desktop and narrow widths, alone and beside alerts and decisions.

## Test level

Store and watcher: unit tests in `mission-console/stage-data.test.mjs`, `watcher.test.mjs`, `watcher-hosts.test.mjs`. Panes: `command-center/stage-data-ui.test.mjs` and `stages.test.mjs`, one case per stage plus old-story, second-pass and stopped cases. Layout: a new `command-center/stage-summary.browser.test.mjs` that measures the rendered page. Wording: a docs test beside the `ai-sdlc` ones. Existing assertions of today's order keep running on stories without summaries. Red first against the base. Existing tests that assert the old contract change with them: `stage-data.test.mjs` (refuses `severity`), `store.test.mjs` (the `handoff` field list), `watcher.test.mjs` and `watcher-hosts.test.mjs` (exact observations).

- Focused: `node --test mission-console/stage-data.test.mjs mission-console/watcher.test.mjs mission-console/watcher-hosts.test.mjs command-center/stage-data-ui.test.mjs command-center/stages.test.mjs command-center/timeline-page.test.mjs`
- Quick gate: `node affected-tests.mjs`; secrets scan; mutation on changed lines, by hand for `command-center/ui`.
- Publishing: `node e2e/run.mjs` (affected scenarios).

## Run decisions

- Before and after: yes (`comparison: true`), the story changes the story window. Screenshots of the Writing tests, Review and Pull request panes of demo story LUMEN-12, from `node demo/run.mjs` on the base checkout (before, captured right after approval) and on the story checkout (after), http://127.0.0.1:4180.
- Architecture diagram: none. No component or connection changes.
- Owner checks: none.

## Out of scope

- Tokens and cost per stage (COST-35, issue #35), built after this.
- Summaries for stories already recorded.
- The board, cards, whole-story view, and `detail` text readers.
- Making a summary mandatory.

## Plan critique

One reviewer, Claude Sonnet, a separate read-only session. No second provider reviewed: the profile does not authorize cross-model sharing. Ten findings, each checked against the code and fixed above: failed gates had no counts; a later `pr-ready`, `merged` or closing `handoff` hid the summary; Plan without notes kept the old order; the check list contradicted the old-story rule; a reused pass showed a commit hash; ACCEPTED without findings read as fixed; `handoff` refuses `findings` today; four existing tests assert the old contract; check order could look like a change; Azure non-blocking checks were unlisted.

## Context pack

### Files and entry points

- `command-center/ui/app.js`: `stagePane` (about line 1514) builds every pane. Order today: header, alerts, decisions, return reason, plan sections, gate counts, findings, captures, diagram, PR, changes button, threads, retro lessons, `messageSection` ("What the agent said", with a "Closing note" fallback), "Verify red" and "Mutation" `stepNote`, questions, changes, produced, Stage log. Also `planSections`, `stageFindings`, `stageThreads`, `pullRequestSection`, `retroSection`, `logOf`, `eventList`, `failureOf`.
- `command-center/ui/stages.js`: the 11 stages and their phases, `endingOf`, `returnsOf`, `gateResult`, `outcomeOf`.
- `command-center/ui/markdown.js`: the renderer the plan uses (`md()`); `cut()` folds long text.
- `mission-console/store.mjs`: `eventFields` (line 47 on; ADR 0046 refuses unknown fields), `countsOf`, `notRunOf`, `findingsOf`, `threadsOf`, `stageData` (line 398; only `handoff` and `return-to-build` keep data), `draft-plan`, `plan` (16000 cap), `pr-opened`, `pr-ready`, `release-worker`, `MAX_EVENT_BYTES` 32768.
- `mission-console/watcher.mjs` (lines 40-50 GitHub, about 237 Azure DevOps): `prObservation` holds `head`, `status`, `failedCount`, up to 10 `failures` names, `merge`, `review`. It keeps no passing check names and no draft flag.
- `command-center/console-service.mjs`: `/api/history`, `/api/message`; `command-center/serve.mjs` line 270.
- `adapters/harnesses.mjs`: `sessionSaid` (reads the session record; Claude Code lines whose model starts with `<`, its synthetic error messages, are skipped; `logSaid` returns the raw turn log for a single-turn harness with a prose log, which can hold an error text).
- `mission-console/README.md` lines 130-165: the event table.
- `skills/jarvis/RUNBOOK.md` line 154: "What the story window shows for a stage comes from optional lists..."; line 145-160 kickoff template.
- `skills/jarvis/SKILL.md` lines 64-83: phase table, "Events to record" (backticked words there must be store events).
- `skills/ai-sdlc/SKILL.md` line 173 (`counts`, `notRun`), 181 (`findings`), 244 (`reusedPass`); `skills/pull-request/SKILL.md` lines 34 (`pr-opened`), 49-51 (PR review handoff, `threads`).
- `demo/run.mjs`, `demo/stories/LUMEN-12.json` (12 scripted handoffs), `LUMEN-13.json`.

### Rules that apply

- `AGENTS.md`: no code comments (comment ratchet); a change to how a phase ends is traced through every file that restates it (`ai-sdlc`, `pull-request`, `jarvis` SKILL, RUNBOOK, BACKGROUND, `mission-console/README.md`, `e2e/README.md`, `verify-story-lifecycle`); a recorded story must still replay (`evals/replay.mjs`); `git grep "event.detail"` before changing event text; `private-details.test.mjs`; `git add` new files under `command-center`, `mission-console` or a skill before tests.
- Team rule: reply to every pull request comment before resolving it.
- ADRs: 0046 (unknown fields refused), 0054 (stage data on the ending event, never on the story), 0055 (message leads the pane; this story changes it), 0056 (one Plan stage). Next number: 0069.
- Cross-model review is not authorized by the profile.
- No gate or check mismatch found: `AGENTS.md` names `node affected-tests.mjs` as the quick `test` gate and `node e2e/run.mjs` in publishing, as the profile does.

### Commands

- `test`: `node affected-tests.mjs` (named files: `node affected-tests.mjs <file ...>`).
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`. `command-center/ui` lines are mutated by hand.
- Final: `node e2e/run.mjs`. Required pipeline: Tests (`.github/workflows/test.yml`).
- Focused: `node --test mission-console/stage-data.test.mjs command-center/stage-data-ui.test.mjs command-center/stages.test.mjs command-center/timeline-page.test.mjs`

### Similar earlier changes

- ADR 0054 / `mission-console/stage-data.test.mjs` and `command-center/stage-data-ui.test.mjs`: added `counts`, `findings`, `threads` and their panes. The UI test runs `app.js` against a stand-in DOM.
- Browser layout tests: `command-center/evidence.browser.test.mjs`, `notice-layout.browser.test.mjs`, `timeline.browser.test.mjs`.

### Risks

- Store and saved data change: risky code.
- Every harness installs the skills as copies; a worker on older installed skills sends no summary, so the fallback pane must stay.
- The snapshot keeps 40 events a story; the pane loads full history (ADR 0055).
- COST-35 (issue #35) changes the same panes and waits for this story.
- `stage-data-ui.test.mjs` and `timeline-page.test.mjs` assert today's pane order and text.
- Existing assertions of the old contract: `stage-data.test.mjs:155` (refuses `severity`), `store.test.mjs` about line 3642 (`handoff` field list), `watcher.test.mjs:189`, `watcher-hosts.test.mjs:93-98`, `store.test.mjs:378`.
- `handoff` refuses `findings` today (`store.mjs` line 71); `return-to-build` takes no `counts` (line 72); `return-to-testing` takes no data.
- `observePr` wakes Jarvis on a changed observation while checks pass; a check list compared with `current` would add wakes. `fitReview` measures the whole event against `MAX_EVENT_BYTES`.
- Unverified: Azure DevOps policy evaluations carry a readable name in `configuration.settings.displayName`, `context.buildDefinitionName` or `configuration.settings.statusName` (source: memory of the Azure DevOps REST shape; the policy type name is the fallback).

- Severity scale for findings: Critical, High, Medium, Low (`skills/adversarial-code-review/SKILL.md` line 188).
