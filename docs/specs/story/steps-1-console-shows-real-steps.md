# STEPS-1: a story leaves review for its next real step, with the before-and-after choice taken from its plan

Work item: #26. Branch `story/steps-1-console-shows-real-steps`, base `328ce0e`. Spec: `docs/specs/story/steps-1-console-shows-real-steps.md`.

## Problem

After review, every story stops at a "Before-and-after decision" step that waits on the owner, though the plan already settled the choice. The owner sees a decision that never needs them, and the console disagrees with the lifecycle in `ai-sdlc`.

## Settled decisions

1. `steps1-record` (owner): `plan` takes a required yes/no `comparison`. A `plan` without it, or with a value that is not true or false, is refused. The method, screen and environment stay in the plan's Run decisions.
2. `steps1-legacy` (owner): a story whose plan was approved before this ships (no recorded choice) takes the old route: review hands off to `comparison-choice`, which works as today. Stories planned after this skip it.
3. `steps1-visible` (owner): the Command Center shows the planned choice on the story's steps as "planned" or "skipped" from approval on; the legacy page keeps its labels.
3a. `steps1-where` (owner): in the Track view's steps row, the choice shows on the step that holds Before & after. (Corrects `steps1-visible`, which named a detail pipeline the Command Center does not have.)
3b. `steps1-verify-label` (owner; replaced by 3c): that step is the Verify column, which also holds the architecture diagram, so it keeps its name and adds the choice: "Verify · before & after planned" or "Verify · before & after skipped", with the same text in its title.
3c. `steps1-label-cut` (owner): the step is too narrow to show that label, so it reads "Verify ✓" (planned) or "Verify ✗" (skipped), and its title carries "Verify · before & after planned" or "Verify · before & after skipped".
4. `steps1-evidence` (owner): screenshots of the card and its steps in a throwaway Command Center, before on 328ce0e, after on the branch.
5. `steps1-diagram` (owner): no architecture diagram.
6. Planner, not asked: `comparison-choice` stays a known phase (`roles.mjs`), event type, wake, decision in `pendingDecision` and in the five decision-event sets, so closed timelines, the legacy page (`console.mjs` throws on a phase missing from `phases`) and a story at the old step keep working. Follows from decision 2.
7. Planner, not asked: the demo (`demo/stories/LUMEN-12.json`, LUMEN-13, `demo/run.mjs`) moves to the new route, because decision 1 refuses its `plan` records as they stand. Its `plan` records gain `comparison`; LUMEN-12's `comparison-choice` record and its ack go; `reviewPassed` looks for the review `handoff`, which carries phase `comparison` (an event's phase is the phase after it).
8. Planner's reading of decision 2, for you to confirm or overrule at approval: a legacy story's first `comparison-choice` records its choice, so after a later `return-to-build` its next clean review goes straight to `comparison` or `publishing` and is never asked again. On main it would return to `comparison-choice` each time, and Jarvis would record the same answer from the spec. Keeping that would need a second stored marker; this reading needs none.

## Design

### mission-console/store.mjs

- `eventFields.plan` becomes `['detail', 'diagram', 'comparison']`. `case 'plan'` refuses unless `typeof input.comparison === 'boolean'` ("Say whether the plan captures before and after: send comparison as true or false.") and sets `story.comparisonRequested = input.comparison`.
- Review's exit: a `handoff` from `review` goes to `comparison` when `comparisonRequested === true`, `publishing` when `false`, and `comparison-choice` when `undefined` (legacy). `transitions.review` stays (so the `handoff` case's "has no handoff" check still passes for review); the line that sets `story.phase` uses this rule when the phase is `review`.
- `plan-feedback` deletes `comparisonRequested` beside `diagramRequested`, so a story sent back to planning before the next `plan` reads as undecided, never as a stale choice.
- Everything else about `comparison-choice` stays as on main.

State routes for `comparisonRequested`:

| Route | Today | After |
| --- | --- | --- |
| `plan` | not set | set to the plan's `comparison` |
| `plan-feedback` (approval to planning) | not touched | cleared |
| `replan` (any phase to planning) | cleared | cleared |
| legacy `comparison-choice` | set to `run` | set to `run` (decision 8) |
| `return-to-testing`, `return-to-build` from gates, review, comparison, publishing, ci or pr-review | kept | kept |
| comparison `handoff`, publishing, ci, merge, retro | kept | kept |

### mission-console/lifecycle-model.mjs

The `plan` alphabet is `comparison: false`, `comparison: true` with `diagram`, and one `plan` with no `comparison` that the store must refuse. `comparisonRequested` moves from `unguarded` to `guarded`.

The base model sits 15 states under its limit of 600,000, so the abstraction narrows instead of adding states. It keeps the recorded choice only while the story has no pull request and no diagram. Past that point it forgets the choice, which makes the state a legacy story: this is the legacy seed, and the only way to `comparison-choice`. The model therefore checks both routes. It does not check that a recorded choice survives a pull request or a drawn diagram; `store.test.mjs` covers those routes.

### mission-console/roles.mjs

No change to `phases` (decision 6).

### command-center/ui/app.js

In the Track view's steps row (`app.js:495`), the step for the column holding `comparison` keeps its column name and gets " ✓" when `story.comparisonRequested === true` and " ✗" when `false`, whenever it is not the story's current step; the current step keeps `phaseLabel` as today. That step's `title` spells the choice out (" · before & after planned" or " · before & after skipped" after the column name); every other title matches its text. `undefined` adds nothing. The Capture it / Skip card and `waitingOnYou` stay for a story in `comparison-choice`.

### mission-console/console.mjs

No code change: its pipeline already reads `comparisonRequested` and shows "skipped" for false, so new stories label correctly there.

### Demo

Decision 7.

### Skills and docs (every file AGENTS.md lists for a change to how a phase ends)

- `skills/ai-sdlc/SKILL.md` section 1, Before and after bullet: adds "The planner sends the answer as `comparison` (true or false) on the `plan` event; the store refuses a plan without it, and review hands off straight to `comparison` or `publishing`."
- `skills/ai-sdlc/references/plan-template.md` Run decisions line, both templates: "Before and after (method, screen, environment, before reference; also sent as `comparison` true or false on the `plan` event)".
- `skills/jarvis/SKILL.md` row 1: "`plan`, carrying `diagram` …" adds that it also carries comparison, true or false (`skills/ai-sdlc/planned-diagram-docs.test.mjs:35` pins this row; update it with the row). Row 6: phases `comparison-choice`, `comparison` stay; text says the review handoff moves the story straight to before-and-after capture or the pull request from the plan's choice, and only a story approved before the choice moved to the plan reaches `comparison-choice`, where Jarvis records `comparison-choice` from the spec as today. Row 8: acknowledge the story's pending `comparison-choice` "when it has one". The table test reads every backticked lowercase word in a row as an event: phase names in the new text stay unbackticked, and any new backticked word that is not an event joins `notEvents` in `lifecycle-model.test.mjs`.
- `skills/jarvis/BACKGROUND.md` line 9: "`comparison-choice` has none" becomes the same rule for legacy stories only; `skills/jarvis/comparison-choice-docs.test.mjs:8` pins that sentence and changes with it.
- `skills/jarvis/RUNBOOK.md`: line 125 adds `story.comparisonRequested` beside `story.diagramRequested` as a source for a kickoff's before-and-after decision; the planning kickoff names comparison on `plan`; the console POST list at line 132 keeps `comparison-choice` (legacy card).
- `skills/pull-request/SKILL.md` Publishing: "acks the pending `comparison-choice` event, when there is one".
- `mission-console/README.md`: line 89 (before-and-after is recorded on `plan` and review hands off to `comparison` or `publishing`; `comparison-choice` only for stories planned before), the `plan` row of the event table (`comparison`), the `plan-feedback` and `replan` rows (line 151: both clear `comparisonRequested`), line 158, and the phase order at line 184.
- `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md`: checked; changed only where they restate the route.
- `e2e/scripted.mjs`: no `plan` there (each scenario records its own); its publishing ack of a pending `comparison-choice` stays and is a no-op on the new route.

## Acceptance criteria

1. A `plan` without `comparison`, or with a non-boolean value, is refused with the message above, and the story stays in `planning`.
2. After `plan` with `comparison: true`, `approve` and a clean run, the review `handoff` moves the story to `comparison`, and that event's `phase` is `comparison`. With `comparison: false` it moves to `publishing`. Neither path ever records or shows `comparison-choice`.
3. A story whose `comparisonRequested` is `undefined` (plan approved before this ships; tests seed it by writing the `stories` row directly, as the lifecycle model's `put` does, since no event can produce it) leaves review for `comparison-choice`, shows the Capture it / Skip card, and `comparison-choice` with `run` true or false continues to `comparison` or `publishing`. After a `return-to-build` and a clean review it goes straight to the chosen step, and a second `comparison-choice` is refused (decision 8).
4. A closed story whose history has `comparison-choice` events still opens in the Command Center and the legacy page, with its timeline segment labelled "Before-and-after decision".
5. `plan-feedback` and `replan` each clear `comparisonRequested`; the next `plan` sets it again; every other route in the table keeps it.
6. From approval on, while Verify is not the story's current step, that Track view step reads "Verify ✓" for `comparison: true` and "Verify ✗" for `false`, with "Verify · before & after planned" or "Verify · before & after skipped" as its `title`; a legacy story shows neither until its `comparison-choice`, and a story sent back by `plan-feedback` or `replan` shows neither until its next `plan`. The steps row keeps its height and every step stays inside its row, and the mark shows without being cut off.
7. The legacy page shows "skipped" on Before & after for a new story planned with `comparison: false`.
8. The store's review exit, `roles.mjs` and the Jarvis phase table describe the same route; each skill and doc file above carries its new wording.
9. The staged demo runs to its end on the new route, with no `comparison-choice` in LUMEN-12's history.
10. Every e2e scenario passes with `comparison` on its `plan` and, where it recorded `comparison-choice`, on the new route. One new scenario seeds a legacy story at `comparison-choice`, records it, and shows exactly one publisher turn with no `comparison-choice` left pending (the ADR 0026 ack).
11. The lifecycle model reaches `comparison` and `publishing` from review on the new route and `comparison-choice` only from the legacy seed, and its existing tests pass.

## Test level

Unit tests in `mission-console/store.test.mjs` for criteria 1, 2, 3 and 5 (each route in the table). Card or browser tests in `command-center/card.test.mjs` or `inbox-focus.browser.test.mjs` for 4 and 6, with a rendered-layout check of the steps row with the new label; a `console.mjs` test for 7. Text tests on the skills and README for 8, beside `skills/jarvis/comparison-choice-docs.test.mjs`. `demo/staged-run.test.mjs` for 9 (its `afterReview` list and the `handoff` filters at lines 13, 115 and 144 move from phase `comparison-choice` to `comparison`). E2e for 10; `lifecycle-model.test.mjs` for 11.

Criteria 3's first sentence and 4 pass on 328ce0e: they are regression guards, not red. Red comes from 1, 2, 3's second sentence, 5, 6, 7, 9, 10 and 11.

Every recorder of a bare `plan` gains `comparison` in the same commit as the new tests, since the store refuses it otherwise: e2e scenarios (the ten that record `comparison-choice`, plus `event-names-unknown-fields.mjs` and `invalid-test-returns-to-testing.mjs`), `e2e/scripted.test.mjs`, `command-center/` `serve`, `coordinator`, `clear`, `console-service`, `card`, `timeline` and `inbox-focus.browser` tests, `mission-console/` `store`, `lesson-pr-store`, `pull-request-store` and `watcher-hosts` tests, and the demo stories. A test that recorded `comparison-choice` after review moves to the new route or to a seeded legacy story. Focused: `node --test mission-console/store.test.mjs command-center/card.test.mjs command-center/coordinator.test.mjs`. Gate: `node affected-tests.mjs --e2e`. Models: the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`) and the decision-delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`). The `ui/` change gets hand mutation.

## Run decisions

- Before and after: screenshots. Throwaway Command Center (`serve.mjs start` on a temporary database, own port), one story driven to a clean review as the scout's `repro.mjs` does, through the DevTools-protocol capture script. Screens: the story's card and its steps right after review. Before reference: base 328ce0e, captured right after approval. Sent as `comparison: true` once the store takes it; this plan is posted under today's `plan`, so STEPS-1 itself is a legacy story.
- Architecture diagram: none.

## Out of scope

- When or how the planner asks the before-and-after question.
- Removing `comparison-choice` from the store, `roles.mjs` or the UI (decision 6).
- ADRs and old specs keep their mention of `comparison-choice`.
- Overlaps: NOTEST-1 (#96) changes the store's `handoff` case, the one this story's review exit lives in, and the Jarvis phase table; CLOSEDQ-1 (#59) changes `store.mjs` (addQuestion, jarvisNotice) and `coordinator.mjs`. Whichever publishes second rebases and keeps both.

## Plan critique

Two Claude seats, given the same packet separately. Cross-model review is off, so no second provider reviewed the plan. Both found, and the plan now handles:

1. The lifecycle model would never reach `comparison-choice` and fail its reachability and Jarvis-table tests; and moving the field to `guarded` without `abstract`/`concrete` would check only the legacy route. Changed: legacy seed and both functions in the model design; criterion 11.
2. Backticked phase names in the new row 6 would be read as events. Changed: wording rule and `notEvents`.
3. Many more `plan` recorders than named; `e2e/scripted.mjs` has no planner. Changed: full list in Test level.
4. No event produces a legacy story. Changed: criterion 3 names the seeding.
5. `comparison-choice-docs.test.mjs`, `staged-run.test.mjs`, `planned-diagram-docs.test.mjs`, row 1, RUNBOOK line 125 and README line 151 were unnamed. Changed: listed.

One seat each: criteria 3 and 4 cannot be red on base (now stated as guards); where the review rule sits against the "has no handoff" check (now stated); the legacy scenario must prove one publisher turn (criterion 10); a legacy story is not asked again after a return to build (decision 8, for your confirmation).

## Context pack

### Files and entry points

`node ~/.ai-sdlc/stories/STEPS-1/repro.mjs <worktree>` drives a throwaway store from create to a CLEAN review. Output in `repro-before.txt`:

- `handoff` from review moves the story to `comparison-choice` (role approver, label "Before-and-after decision").
- `plan` refuses a `comparison` field ("plan does not take comparison. It takes detail, diagram."), so the planning choice lives only in the plan's prose.
- `story.comparisonRequested` is undefined after approval; only the later `comparison-choice` event sets it.
- A `comparison-choice` event (by Jarvis, from the spec) then moves it to `publishing` or `comparison`.

Live database: no story is in `comparison-choice` now (only the six new stories in scout plus three with no phase). Closed stories keep `comparison-choice` events and `handoff@comparison-choice` events in their history.

- `mission-console/store.mjs`: `transitions.review = 'comparison-choice'` (l.17); `eventFields['comparison-choice'] = ['run']` (l.72), `plan: ['detail','diagram']` (l.53); `case 'plan'` sets `diagramRequested` (l.289-298); `plan-feedback` and `replan` clear `diagramRequested`/`comparisonRequested` (l.316, 540-541); `case 'comparison-choice'` (l.562-566) sets `comparisonRequested` and moves to comparison or publishing; `wakes` includes it (l.41); `pendingDecision` query matches it (l.659).
- `mission-console/roles.mjs:53`: `'comparison-choice': ['approver', 'Before-and-after decision', 'Verify', 'Before & after']`. The `comparison-choice`, `comparison` and `diagram` phases share the "Verify" board column, which is one step in the Track view, so the separate step shows as the phase label on cards, the timeline segment and the Fury card, not as a pipeline step.
- `command-center/ui/app.js`: l.15 event role; l.236 `waitingOnYou` counts comparison-choice; l.786-795 Capture it / Skip card; l.1127 decision key; l.165/247/275 look phases up with fallbacks (a story in a phase missing from `phases` gets column index -1).
- `mission-console/console.mjs` (legacy page served by jarvis.mjs): l.85-86 and l.240 index `phases[story.phase][0]` with no fallback (throws for an unknown phase); l.250-256 pipeline "skipped / not recorded" from `comparisonRequested` or the event detail; l.278, 532-533 compare/skip buttons.
- Decision-event sets that name `comparison-choice`: `command-center/coordinator.mjs:8`, `command-center/console-service.mjs:18`, `command-center/supervisor.mjs:29`, `mission-console/watcher.mjs:309`, `mission-console/jarvis.mjs:9`, `e2e/scripted.mjs:8,106`.
- `mission-console/lifecycle-model.mjs:110-111` (event alphabet), l.14-16 guarded fields include `comparisonRequested`, `diagramRequested`.
- Demo: `demo/run.mjs:141` waits for a `comparison-choice` event to detect "review passed"; `demo/stories/LUMEN-12.json:493-500`; `demo/staged-run.test.mjs:13,115,144`.
- e2e scenarios recording `comparison-choice`: azure-conflict-on-ready-pr, conflict-on-ready-pr, failed-check-on-ready-pr, merge-during-diagram, merge-during-retro-keeps-question, merge-in-pr-review-withdraws-question, merged-retro-waits-on-lesson-pr, pr-opened-needs-planned-diagram, rebase-conflict-on-ready-pr, story-to-pull-request (lifecycle list l.31, l.133, l.235-236).
- Tests recording it: store.test.mjs (~25 places, incl. l.1605-1606 phase table and l.3290 field list), card.test.mjs l.646-800, 1066-1071, 1154, 1290-1299; clear.test.mjs; coordinator.test.mjs (~11); inbox-focus.browser.test.mjs l.426-472; serve.test.mjs:733; timeline.test.mjs:173; lesson-pr-store.test.mjs:54; pull-request-store.test.mjs:49; watcher-hosts.test.mjs:426; skills/jarvis/comparison-choice-docs.test.mjs.

Files that restate the rule:

- `skills/jarvis/SKILL.md:75` (row 6: "Record `comparison-choice` with that answer instead of asking again") and l.77 (row 8: ack the pending `comparison-choice` before starting the publisher).
- `skills/jarvis/BACKGROUND.md:9` ("`comparison-choice` has none: record it with the answer...").
- `skills/jarvis/RUNBOOK.md:132` (console POSTs include `comparison-choice`); l.125 (run decisions from the plan or `story.diagramRequested`).
- `skills/pull-request/SKILL.md:26` (Publishing; names comparison-choice).
- `skills/ai-sdlc/references/plan-template.md:48,100` (Run decisions: "architecture diagram (scope, also sent as `diagram` on the `plan` event)"; before-and-after is not sent).
- `skills/ai-sdlc/SKILL.md:72` (diagram sent as `diagram` on `plan`; before-and-after has no counterpart).
- `mission-console/README.md:89` ("before-and-after uses the `comparison-choice` phase"), l.142, l.158 (event table), l.184 (phase order).
- `docs/adr/0026-hawkeye-opens-the-pull-request.md:14` (acks the pending `comparison-choice`); ADRs are history and stay.
- `e2e/README.md`, `.agents/skills/verify-story-lifecycle/SKILL.md:21,23` mention comparison only in general terms; check after the change.

### Rules that apply

- AGENTS.md: phases, store transitions and the Jarvis phase table change together; a phase's lanes live in `roles.mjs`. A store/phase change is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`; slow, can exceed 20 min). A change to how a phase ends is traced through story worker, chat Jarvis and background Jarvis, and the eight files AGENTS.md lists change together. Event phase is the phase after the event. A change to stored event text is checked against readers (`git grep -n "event.detail"`): `console.mjs:252` reads the comparison-choice detail "Before-and-after requested.". Source files carry no comments (comment ratchet). No package dependencies.
- Browser UI files (`command-center/ui`) get hand mutation, not Stryker.
- Test gate `node affected-tests.mjs --e2e`; secrets gitleaks; Stryker on changed ranges.

### Commands

- Focused: `node --test mission-console/store.test.mjs command-center/card.test.mjs command-center/coordinator.test.mjs`
- e2e: `node e2e/run.mjs`
- Full gate: `node affected-tests.mjs --e2e`
- Lifecycle model: per `.agents/skills/verify-story-lifecycle/SKILL.md`.

### Similar earlier changes

- DIAG-1 / PUB-1: `plan` gained `diagram`, stored as `diagramRequested`, cleared on `plan-feedback` and `replan`, enforced at `pr-opened`. The same shape fits a planned before-and-after flag.
- #94 (closed into this issue): a structured before-and-after field on `plan`.
- ADR 0026: the publisher's starter acks the pending `comparison-choice`.

### Risks

- Parallel stories in the store lane: NOTEST-1 changes `store.mjs` handoff case and the Jarvis phase table; CLOSEDQ-1 changes `store.mjs` addQuestion/jarvisNotice and `coordinator.mjs`. Whoever publishes second rebases.
- Stories mid-flight when this ships (approved plan without the new field) reach review with no recorded choice: the store needs a rule for them.
- A story still in `comparison-choice` must keep loading on the board and the legacy page (`console.mjs` throws on a phase missing from `phases`) and must still accept `comparison-choice` to continue.
- Closed stories' timelines contain `comparison-choice` segments; the timeline label falls back to the raw phase name if the role entry goes.
- Many tests and ten e2e scenarios record `comparison-choice`; the test author must update them in the same commit.
