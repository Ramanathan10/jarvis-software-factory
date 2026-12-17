# DIAG-2: A pull request cannot open while the diagram the approved plan asked for is undrawn

Work item: #138. Branch `story/diag-2-pr-needs-planned-diagram`, base `093f67e`. Spec: `docs/specs/story/diag-2-pr-needs-planned-diagram.md`.

## Problem

When the approved plan asks for an architecture diagram, the store does not know it. In FAIL-1 the kickoff said no diagram was due, the publisher believed it, and the pull request opened and merged without the diagram. Every owner who chooses a diagram depends on a worker instruction alone.

## Reproduction

`node ~/.ai-sdlc/stories/DIAG-2/repro.mjs` from the worktree root, on a scratch store: `plan` (Run decisions ask for a diagram), `approve`, handoffs through review, `comparison-choice {run:false}`, `pr-opened`. After `approve` the story has no diagram field; `pr-opened` is accepted with `story.diagram` unset and the story moves to `ci`.

## Root cause

- `plan` (mission-console/store.mjs:231-238) keeps only `detail` text; `approve` (:239-242) only moves the phase.
- `pr-opened` (:505-519) checks the phase and the URL; nothing reads a diagram decision.
- Only ai-sdlc SKILL.md Publishing step 1 asks for the diagram, and a kickoff overrode it. The wording half landed in #140.

## Settled decisions

1. `plan` carries the decision, not `approve`. The planner sends optional `diagram` (the scope) with `detail`; the owner approves that plan unchanged, so the store holds it from approval on. `approve` would change command-center/console-service.mjs and coordinator.mjs, DLVF-1's files, and the owner's approve button. Planner, no question.
2. The story field is `diagramRequested` (the scope string), beside `comparisonRequested`. `story.diagram` stays the work record. Planner, no question.
3. The field is optional. Issue criterion 3 treats "no decision" as a valid state, live stories have none, and requiring it would change `plan` calls in DLVF-1's and CLR-1's test files (console-service, coordinator, serve, clear). `diagram` absent, `null` or `false` means none; a non-empty string up to 1000 characters is the scope; anything else is refused with 400. Planner, no question.
4. The store never reads the profile. The planner turns `architectureDiagram` into the field: `always` sends `diagram` with the scope; `ask` sends it only on the owner's yes; `never` (off) leaves it out. Each gets a test of the skill text and the store case it produces. Planner, no question.
5. Refusal: 409, "The approved plan asks for an architecture diagram: <scope>. Record diagram-start with that scope; Rocket draws it before pr-opened." It is checked after the phase check, before the URL checks. Planner, no question.
6. Publishing step 1 keeps the committed spec and the profile's `always` as sources beside the field, because the field is optional and stories planned before this change have none. Planner, no question.
7. No before-and-after: the owner's answer to `run-comparison` (No comparison).
8. An architecture diagram in the pull request description: the owner's answer to `run-diagram`, scope "plan to pr-opened with the new guard and the diagram route". This plan sends it as `diagram` on its own `plan` event; the store before the fix ignores the field, so Publishing step 1 reads it from this spec.

## Fix

### mission-console/store.mjs

- `plan`: validate `input.diagram`; set `story.diagramRequested` to the scope, or delete it when absent or `false`.
- `plan-feedback` and `replan`: delete `diagramRequested`.
- `pr-opened`: after `samePhase`, refuse (409, decision 5) while `story.diagramRequested` is set and `story.diagram?.completedAt` is not.

### Routes out of and back into the state

| Route | Field | Test |
|---|---|---|
| `plan` with `diagram` | set | approve keeps it on the story |
| `plan` without `diagram`, or `false` | cleared | second plan after feedback drops it |
| `plan` with an invalid `diagram` (number, empty, over 1000) | refused 400 | each value |
| `plan-feedback` | cleared | field gone in planning |
| `approve` | kept | as above |
| `return-to-testing` (from mutation), `return-to-build` (from review, gates, comparison, publishing) | kept | refused `pr-opened` after the return |
| `comparison-choice` true or false | kept | refused `pr-opened` after each |
| `blocked`, `resume` in publishing | kept | refused after resume |
| `diagram-start` from publishing | kept | still refused if Rocket's handoff never lands |
| diagram `handoff` (sets `completedAt`) | kept | `pr-opened` accepted after it |
| second `pr-opened` after a return to build from ci | kept | accepted, diagram already complete |
| `diagram-start` again from ci after completion | kept | store.test.mjs: due again in diagram, the handoff completes it; the model does not abstract it |
| `merged` from publishing, diagram or ci, retro, `lessons`, `closed` | kept, no effect | the model's merge property still holds |
| `replan` from any open phase | cleared | next `plan` decides again |
| live story with no field | absent | `pr-opened` accepted as today |

### mission-console/lifecycle-model.mjs and lifecycle-model.test.mjs

- `diagramRequested` joins `guarded`. `abstract` keeps one flag, `diagramDue: true`, only while it can gate a `pr-opened`: the field is set, the diagram is not complete, no diagram started from ci or merge is running, `retro.mergedAt` is unset and the story is not closed or waiting on lesson PRs. `concrete` rebuilds `diagramRequested: 'Scope.'` from it, with `story.diagram` lacking `completedAt`. Two raw fields would grow the state count more.
- `eventInputs` adds one `plan` with `diagram: 'Scope.'` beside the one without; `false` and `null` reach the same state, so store.test.mjs covers them. `concrete` strips `diagramDue` from the spread state so it never lands on the story.
- New property: no `pr-opened` edge leaves a state with `diagramDue`; from every publishing state with `diagramDue`, no blocker and no cleanup, `release-worker` (when assigned), `diagram-start`, then the diagram `handoff` with no worker assigned, reach a state that accepts `pr-opened`.
- The flag can roughly double the states from approval through publishing. If the run exceeds 600,000, follow verify-story-lifecycle: drop a field no guard reads first, then raise the limit and update its numbers. Stop condition: if the new count does not pass under the Tests workflow's 4 GB heap (ADR 0032), or the run passes 70 minutes, the builder returns to planning rather than narrowing the property. The model runs detached, past the 10-minute command limit, and the limit and the skill's numbers change in the same commit.

### e2e/scenarios/pr-opened-needs-planned-diagram.mjs

A live-story bug gets a scenario that fails without the fix: a seeded story whose `plan` carries `diagram`, run to publishing; the scripted publisher records `release-worker`, its `pr-opened` is refused naming `diagram-start`, and it records `diagram-start`; Rocket is staffed, releases and hands off; the restaffed publisher releases and its `pr-opened` is accepted, reaching `ci`.

### e2e/scripted.mjs and its test

`record` fails the turn on any refusal. Add a step that expects one, such as `{ refused: { type: 'pr-opened', … }, match: 'diagram-start' }`, failing when the event is accepted or the message does not match. `match` is required, a non-empty string read as a regular expression; the turn fails without it. Tests cover each. e2e/README.md documents the step.

### Restating files, with new wording

1. skills/ai-sdlc/SKILL.md, Settle the run decisions, Architecture diagram: add "When it needs one, the planner sends the scope as `diagram` on the `plan` event; the store then refuses `pr-opened` until the diagram is drawn. `always` sends it, `ask` sends it on the owner's yes, `never` leaves it out."
2. skills/ai-sdlc/SKILL.md, Publishing step 1: "If a diagram is due, because the story's `diagramRequested` is set, the committed spec's Run decisions ask for one, or the profile's `architectureDiagram` is `always`, and `story.diagram.completedAt` is not set: record `release-worker`, then `diagram-start` with that scope, and end the turn. … The store refuses `pr-opened` while `diagramRequested` is set and no diagram is complete. Decide this from the story and the committed spec, even when the kickoff says whether a diagram is due."
3. skills/ai-sdlc/SKILL.md, phase 7: "Run only when the story's `diagramRequested` is set or the spec says the PR description needs one." Publishing step 6: "When the story returned to build, or a diagram was drawn, after the description was written, update it with `gh pr edit --body`…" (a publisher that skipped step 1 has already created the pull request when `pr-opened` is refused).
4. skills/ai-sdlc/SKILL.md, Gates: "Before-and-after and the architecture diagram run only when the spec says so, and both finish before the pull request opens; the store refuses `pr-opened` while a planned diagram is undrawn."
5. skills/jarvis/SKILL.md phase 1 row: "`plan`, carrying `diagram` with the scope when its Run decisions ask for an architecture diagram"; phase 7 row: "When `story.diagramRequested` is set, or the profile or the spec asks for one: the publisher records `diagram-start` with the scope as its first step; the store refuses `pr-opened` until Rocket's `handoff`…".
6. skills/jarvis/RUNBOOK.md:125: "…only by quoting the plan's Run decisions, `story.diagramRequested`, or the owner's recorded answer."
7. skills/jarvis/BACKGROUND.md: unchanged; it states neither the diagram nor `pr-opened`.
8. mission-console/README.md: `plan` row adds "Optional `diagram` is the architecture diagram scope its Run decisions ask for; the story keeps it as `diagramRequested` until `plan-feedback`, `replan`, or a `plan` without one." `pr-opened` row adds "Refused, naming `diagram-start`, while `diagramRequested` is set and `diagram.completedAt` is not." `replan` row adds that it clears `diagramRequested`.
9. skills/ai-sdlc/references/plan-template.md:48 and :100: "architecture diagram (scope, also sent as `diagram` on the `plan` event), or none."
10. e2e/README.md: a row for `pr-opened-needs-planned-diagram`, and the `refused` step.
11. .agents/skills/verify-story-lifecycle/SKILL.md: a property row "`pr-opened` is refused while a planned diagram is undrawn, and the diagram route lets it through | A PR opens without the diagram the owner chose | DIAG-2 #138: FAIL-1 merged without its diagram", and the state count if it moves.

## Acceptance criteria

1. The reproduction no longer passes: `pr-opened` after a `plan` with `diagram` is refused 409 naming `diagram-start`.
2. A story whose `plan` carried `diagram` has `story.diagramRequested` equal to the scope after `approve`.
3. `pr-opened` is accepted once the diagram `handoff` sets `story.diagram.completedAt`.
4. A story with no `diagram` on its plan, or `false`, or no field at all (a live story), opens its pull request as today.
5. A second `plan` without `diagram`, `plan-feedback` and `replan` clear the field; every route in the table has its test.
6. The lifecycle model passes with the new property; the e2e scenario fails on 093f67e and passes with the fix.
7. Each restating file carries the wording above; `private-details` and `comment-ratchet` pass.

## Test level

Unit tests in `mission-console/store.test.mjs` with the `writer`, `toBuilding`, `toDiagram` helpers, one per route; the lifecycle property; the e2e scenario; text tests for the skill wording (always, ask, off). Red: the store tests and the scenario on unchanged code. Focused: `node --test mission-console/store.test.mjs`, `node e2e/run.mjs pr-opened-needs-planned-diagram`. Model: `node --test mission-console/lifecycle-model.test.mjs`. Gate: `node affected-tests.mjs --e2e`.

## Run decisions

- Before and after: none (`run-comparison`).
- Architecture diagram: plan to pr-opened with the new guard and the diagram route (`run-diagram`). One flow from `plan` (setting `diagramRequested`) through `approve` to publishing, showing `pr-opened` refused while the diagram is due, the `diagram-start` and Rocket `handoff` route that sets `diagram.completedAt`, `pr-opened` accepted, and the routes that clear the field (`plan-feedback`, `replan`, a `plan` without `diagram`). Drawn by Rocket from publishing before the pull request opens.

## Out of scope

- Showing the decision on the console card (console.mjs Diagram step).
- Recording the decision on `approve`, and every command-center file: DLVF-1 owns serve.mjs, console-service.mjs and coordinator.mjs; CLR-1 owns clear.mjs. No running story changes a file this plan changes.
- `diagram-start` from ci resetting a completed diagram.
- The backstop's window: a publisher that skips step 1 has run `gh pr create` before `pr-opened` is refused. `story.pr` stays unset through the diagram, so Hawkeye does not watch that PR and a merge then goes unseen. Step 1 remains the first defense; closing the window would need an event before `gh pr create`.

## Plan critique

Two Claude seats (general-purpose subagents), each given the issue, AGENTS.md, the code and this draft separately. No second provider reviewed the plan: cross-model review is off in the profile. Findings and changes:

1. Both: the scripted worker fails its turn on any refusal, so the scenario could not pass. Added a `refused` step in e2e/scripted.mjs with a test, and the `release-worker` before `diagram-start`.
2. Both: the property route needs no assigned worker at the diagram `handoff`, and must skip publishing states awaiting cleanup. Fixed.
3. Both: `diagramDue` survived a completed-then-restarted diagram and leaked into merged retro and closed states. The flag is now abstracted only where it can gate `pr-opened`; the redraw from ci moved to store.test.mjs.
4. Seat A: the new wording dropped the profile's `always` as a source. Kept it in step 1 and the Jarvis row.
5. Seat A: phase 7 in ai-sdlc SKILL.md restates when the diagram runs. Added.
6. Seat B: `return-to-testing` leaves only mutation. Table fixed.
7. Seat A: the state budget. The stop condition now says how the model runs and what changes with the limit.

## Context pack

Work item: GitHub issue #138, "The store lets a pull request open without the diagram the approved plan asked for". Bug lane.

### Reproduction (unchanged code, 093f67e)

Script: `~/.ai-sdlc/stories/DIAG-2/repro.mjs`, run from the worktree root; output in `repro-output.txt` beside it. It opens a throwaway store with `openStore(<temp db>)`, records `create`, the scout `handoff`, a `plan` whose Run decisions ask for an architecture diagram, `approve`, the handoffs through review, `comparison-choice {run:false}`, then `pr-opened`.

Result: after `approve` the story carries no field about the diagram (no key matching /diagram|comparison/), and `pr-opened` is accepted in `publishing` with `story.diagram` unset. The story moves to `ci`. Reproduced.

### Root cause

- `plan` (mission-console/store.mjs:231-238) stores only `detail` text; `approve` (:239-242) only moves to `testing`. The diagram decision exists only as plan prose.
- `pr-opened` (store.mjs:505-519) checks only `samePhase(story, 'publishing')` and the URL. Nothing reads the diagram.
- The only check is a worker instruction: ai-sdlc SKILL.md:161 (Publishing step 1). In FAIL-1, Jarvis's kickoff said no diagram was due, the publisher believed it, and no store guard caught it. The wording half (RUNBOOK.md:125 "State a run decision ... only by quoting the plan's Run decisions"; SKILL.md:161 "Decide this from the profile and the committed spec, even when the kickoff says ...") landed in #140 (6a8bd39). This story is the store half.

### Open decisions for the planner (the reproduction does not settle them)

1. **Which event carries the decision.**
   - On `plan` (a worker event): the planner sends, for example, a `diagram` scope string (or a boolean) alongside `detail`. No UI change. The owner approves a plan whose field they cannot see in the console unless the card shows it.
   - On `approve` (the owner's browser event): touches console.mjs's approve button, `browserEvents` in mission-console/jarvis.mjs:9, `humanDecisions` in command-center/console-service.mjs:18 and `decisions` in command-center/coordinator.mjs:8. Those two command-center files are in DLVF-1's area (running in parallel).
   - The issue's "as it records the before-and-after choice" is loose: `comparisonRequested` is set by `comparison-choice` after review (store.mjs:499-504), not at approval. It is the shape to copy, not the timing.
2. **Field name.** `story.diagram` is already the work record (`returnPhase`, `startedAt`, `completedAt`, `detail`, set by `diagram-start` :430-434 and the diagram `handoff` :376-382). The decision needs its own field, for example `diagramRequested` (scope string) beside `comparisonRequested`.
3. **Routes in and out of the new state** (ai-sdlc: each gets keep or clear, and a test):
   - `plan` sets it; a second `plan` (after `plan-feedback`) replaces it, and a plan without it clears it (issue criterion 4).
   - `plan-feedback` (:243-258): moves the plan to `draftPlan` and the story to planning. Keep or clear until the next `plan`?
   - `approve`: keeps.
   - `replan` (:463-479): deletes `diagram` and `comparisonRequested` today; the new field is cleared there too (or replaced by the next `plan`).
   - `return-to-build`, `return-to-testing`: keep.
   - `diagram-start` and the diagram `handoff` (sets `diagram.completedAt`): keep; completion satisfies the guard.
   - A second `pr-opened` on an existing PR (publishing again after a return to build): guard applies the same way; with a completed diagram it is accepted.
   - `merged` into retro, `lessons`, `closed`: no `pr-opened` follows; keep, no effect.
   - Stories already in flight in the live database have no field: they open their PR as today (issue criterion 3).
4. **Refusal message and status.** Issue criterion 2: names `diagram-start`. Likely 409 like other phase refusals, for example "The approved plan asks for an architecture diagram. Record release-worker, then diagram-start with its scope, before pr-opened."
5. **The profile.** The store never reads the profile. `architectureDiagram` `always`/`ask`/`never` (preflight.mjs:273 default `ask`; ai-sdlc SKILL.md:72; plan-template.md:48 and :100) is turned into the field by the planner: `always` sets it, `ask` sets it on the owner's yes, `never` leaves it unset. The store's own cases are only: unset, set and not completed, set and completed. Publishing step 1 still names the profile; it should name the field as the source.

### Files and entry points

- mission-console/store.mjs: `plan` :231, `approve` :239, `plan-feedback` :243, diagram `handoff` :376, `diagram-start` :430, `replan` :463 (deletes `diagram`, `comparisonRequested` at :475/:478), `comparison-choice` :499, `pr-opened` :505. `workerEvents.publishing` :31.
- mission-console/lifecycle-model.mjs: `guarded`/`unguarded` :14-16 (`comparisonRequested` is unguarded; `diagram` guarded); `abstract` :40 keeps only `diagram.returnPhase`; `concrete` rebuilds no `completedAt`; `eventInputs` :94 sends one `plan {detail}` and `diagram-start`. `explore` limit 600000 at :146.
- mission-console/lifecycle-model.test.mjs: properties table; the "every field a guard reads is modeled" property.
- mission-console/store.test.mjs: helpers `start`, `writer`, `toCi`, `toBuilding`, `toDiagram`, `backInCi` (:1410-1424); diagram tests :638-657, :1390; `pr-opened` refusal :198.
- mission-console/roles.mjs: phases table (no phase change expected; `diagram` row :55).
- mission-console/console.mjs:254-258: the Diagram step shows "Rocket · when needed" when `story.diagram` is unset. Could show "due" from the new field; a UI change, not required by the issue.
- e2e/scenarios/story-to-pull-request.mjs:109 records `plan` with no diagram field and :142 `pr-opened`: unaffected if the field is opt-in. e2e/scenarios/merge-during-diagram.mjs drives `diagram-start` from ci.

Restating files (AGENTS.md: a change to how a phase ends changes them together):

- skills/ai-sdlc/SKILL.md:72 (Settle the run decisions: Architecture diagram), :143 (phase 7), :161 (Publishing step 1: "because the profile's `architectureDiagram` is `always` or the spec asks for one, and `story.diagram.completedAt` is not set"), :167 (step 7 `pr-opened`), :202 (Gates: "both finish before the pull request opens").
- skills/jarvis/SKILL.md:70 (phase 1 row: `plan`), :76 (phase 7 row: "When the profile or the spec asks for one: the publisher records `diagram-start` ... before the pull request opens"), :77 (phase 8 row: `pr-opened`).
- skills/jarvis/RUNBOOK.md:125 (kickoffs quote the plan's Run decisions). No `pr-opened` statement.
- skills/jarvis/BACKGROUND.md: no statement of diagram, `pr-opened` or publishing (grep found none). Listed by AGENTS.md; nothing to change unless the plan adds one.
- mission-console/README.md:142 (`diagram-start` row), :144 (`plan` row: "`detail` contains Cap’s proposed plan"), :145 (`approve` row), :151 (`replan` row), :157 (`comparison-choice`), :158 (`pr-opened` row), :183 (phase order).
- e2e/README.md: :54 `merge-during-diagram`; a new scenario row if one is added.
- .agents/skills/verify-story-lifecycle/SKILL.md:23 (diagram-start property row; a new row for the pr-opened guard), :36 (state count "about 579,000 states ... limit of 600,000").
- skills/ai-sdlc/references/plan-template.md:48, :100 (Run decisions: "architecture diagram (scope), or none").

### Rules that apply

- AGENTS.md: a store change is checked by the lifecycle model (verify-story-lifecycle); a change to how a phase ends changes every restating file together; source files carry no comments (comment-ratchet); keep the store harness-neutral; no package dependencies; a bug found in a live story gets an e2e scenario that fails without the fix (FAIL-1 was live; the fix is in the store, so a scenario applies: planner `plan` with the field, publisher `pr-opened` refused naming `diagram-start`, then accepted after Rocket's handoff); a change to an HTTP route or a check guarding it adds a scenario with one refused and one accepted request.
- Profile: gates `test` = `node affected-tests.mjs --e2e`, `secrets` = gitleaks; mutation via Stryker on `{ranges}`; no review bot; required pipeline "Tests"; cross-model review off (Claude seats only); spec at docs/specs/story/<branch>.md; before-and-after ask (recommend none: not visible in the Command Center unless the card changes); diagram ask (recommend none for a bug fix).
- Merge by squash or rebase only; rebase on origin/main before publishing.
- ADR only if the fix needs a reason the code cannot show; next free number at publish time (currently 0043).

### Commands

- Focused: `node --test mission-console/store.test.mjs`.
- Lifecycle model: `node --test mission-console/lifecycle-model.test.mjs` (30-70 min; run in the background with a 2 h limit, wait for exit).
- e2e scenario: `node e2e/run.mjs <scenario>`.
- Full gate: `node affected-tests.mjs --e2e` (run detached; it exceeds the 10 min command limit).
- Reproduction: `node ~/.ai-sdlc/stories/DIAG-2/repro.mjs` from the worktree root.

### Similar earlier changes

- 17bdf35 DIAG-1 (#68): refused `diagram-start` before the review verdict and comparison; added the verify-story-lifecycle row :23.
- `comparisonRequested` (comparison-choice) and its clearing in `replan`.
- 6a8bd39 FAIL-1 retro (#140): the wording half of this lesson.
- CHK-1 #52: a guard on `pr-ready` reading the observation, with a model property row.

### Risks

- **Lifecycle model state budget.** The last run explored about 579,000 of a 600,000 limit. A new guarded field from approval through publishing can push it over. Model one derived flag ("diagram due": set and not completed) and only in phases before `ci`, rather than two raw fields everywhere; if the limit moves, update verify-story-lifecycle SKILL.md's numbers in the same change.
- **Model divergence.** `abstract` keeps only `diagram.returnPhase` and `concrete` sets no `completedAt`. A `pr-opened` guard reading `diagram.completedAt` would be refused in modeled states after a completed diagram while the real store accepts it. `abstract`/`concrete` must carry completion (or the derived flag), and `eventInputs` must send `plan` both with and without the field.
- **Parallel stories.** Carrying the field on `approve` would change command-center/console-service.mjs and coordinator.mjs, DLVF-1's files. Carrying it on `plan` avoids them.
- **Live stories.** Existing stories have no field; the guard must treat absence as "no diagram due".
- **Slow gates.** affected-tests `--e2e` with a skills/jarvis change ran 40-70 min before.
