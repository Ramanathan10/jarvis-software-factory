# ACTQ-1: Use recommended for the rest no longer answers action questions

Work item: #231. Branch `story/actq-1-use-recommended-skips-action-questions`, base `a8c615e`. Spec: `docs/specs/story/actq-1-use-recommended-skips-action-questions.md`.

## Problem

The runbook makes "Done" the recommended option on every `action-` question. The decision card's **Use recommended for the rest** button fills every unanswered open question with its recommended option, so one click can send "Done" for an action the owner never took. The store cannot tell the button did it. This affects the owner on every card that mixes ordinary questions with `action-` questions.

## Reproduction

On `a8c615e`, a planning story with two open questions: `scope` (options `All`, `Selected`, recommended 0) and `action-hand-check` (prompt "Action for you: run the hand check.", options `Done - checked`, `Skip it`, `Hold - not now`, recommended 0). Open the inbox, press **Use recommended for the rest**, then **Send answers**. Two `answer` events are posted: `[{"question":"scope","answer":0},{"question":"action-hand-check","answer":0}]`. Script: `~/.ai-sdlc/stories/ACTQ-1/repro/repro.test.mjs`; output beside it in `repro-output.txt`.

## Root cause

`command-center/ui/app.js:772-775`, the button's click handler in `renderDecisions`: `for (const question of open) { const draft = draftOf(story, question); if (!answered(draft)) draft.choice = question.recommended; }`. It fills every question in `open` (from `openQuestions`, `app.js:235`) whatever its id. `sendAnswers` (`app.js:711-727`) then posts every answered draft.

## Settled decisions

1. The button fills only open questions whose id does not start with `action-`. Every `action-` question, including the daemon's `action-jarvis-` notices, needs its own click. (Issue #231.)
2. **Send answers** is unchanged: it sends every filled draft, including an `action-` answer the owner picked by hand. (Issue #231.)
3. The card hides the button when no open question on it is outside `action-`. The condition reads only the card's open questions, not draft state, so it is fixed for each render. (Owner, `all-action`.)
4. Before and after is captured as test output: the scout's reproduction on `a8c615e` is the before; the same script run on the fix is the after. (Owner, `comparison`.)
5. No architecture diagram. (Owner, `diagram`.)
6. No runbook or skill change: none of them describes the button, and the brief asks for a doc change only if one does. (Planner.)
7. The button keeps its label, "Use recommended for the rest". (Planner.)
8. No owner checks: no criterion needs a hand action. (Planner.)

## Fix

### command-center/ui/app.js

In `renderDecisions`, compute the card's open questions whose id does not start with `action-`. The button's handler fills unanswered drafts in that list only. The button is rendered only when that list is not empty. **Send answers**, its `n/total` count, `sendAnswers`, `openQuestions` and `questionBlock` are unchanged.

## Acceptance criteria

1. The reproduction no longer fails: on a card with open `scope` and `action-hand-check`, pressing **Use recommended for the rest** then **Send answers** posts exactly one `answer`, `{ question: 'scope', answer: 0 }`. After the button, `action-hand-check` has no option pressed (`aria-pressed="false"` on all three) and `scope`'s recommended option is pressed.
2. After the button on that card, **Send answers** shows `1/2`.
3. On that card, when the owner picks `Done - checked` on `action-hand-check` by hand, presses the button, then **Send answers**, both answers are posted: `scope` = 0 and `action-hand-check` = 0.
4. On a card with `action-hand-check`, `pre-action-x` and `actionable`, the button fills `pre-action-x` and `actionable` with their recommended options, and **Send answers** posts both and not `action-hand-check`. The prefix is `action-` with its hyphen, at the start of the id only.
5. Each of these two cards shows **Send answers** and no **Use recommended for the rest** button: one with a single `action-jarvis-` notice, and one with two non-Jarvis `action-` questions, `action-hand-check` and `action-merge`.
6. A card with at least one open question outside `action-` shows the button, whether or not it also has `action-` questions.
7. On the card of criterion 1, when the owner picks `Selected` on `scope` by hand, the card re-renders and still shows the button. Pressing it leaves `scope` on `Selected` and every `action-hand-check` option unpressed, and **Send answers** shows `1/2`.
8. Rendered page, measured in a real browser on a throwaway Command Center: on a card with the button (mixed questions), **Send answers** and the button both have non-zero size, do not overlap, and lie inside the card, and the card does not overflow. On a card without it (a single `action-jarvis-` notice, open story and closed story), the `.send` row holds only **Send answers**, which has non-zero size and lies inside the card, and the card does not overflow.

## Test level

Unit, in `command-center/card.test.mjs`, using its DOM shim (`press`, `walk`, `tile('approver')`) and a swapped `fetch` that captures posted events, as the "Capture it" test does. Each test uses its own story id, since drafts are module state keyed by story and question. Criteria 1 and 2 use the reproduction's card: ids `scope` and `action-hand-check` with the options above. These cover criteria 1 to 7. Criteria 1, 2, 4, 5 and 7 fail on `a8c615e`, where the button fills `action-` questions and always shows; 3 and 6 pass there and guard against an over-reaching fix.

Rendered page, in `command-center/closed-notice.browser.test.mjs`, which already starts a throwaway Command Center and headless Chrome with `OPEN-1` (open story, one `action-jarvis-3` notice) and `CLOSED-1` (closed story, one `action-jarvis-5` notice). Add a story `MIXED-1` with one ordinary question and one `action-` question, and measure criterion 8. Seed `MIXED-1` as `OPEN-1` is seeded (create only, so no worker phase invites a start), then record its two questions with `by: 'jarvis'`, and assert it holds exactly those two open questions before measuring. Adding `MIXED-1` raises the waiting count, so the test author updates that file's Waiting on you count and tab title assertions (`'2'`, `(2) AI SDLC Command Center`) and any notification assertion in the same commit. Criterion 8's no-button half fails on `a8c615e`.

The test author writes no production code. Mutation is by hand: `app.js` is in `command-center/ui`, so it stays out of Stryker's `--mutate`. Mutate each changed line (the `startsWith('action-')` filter, including `'action-'` to `'action'` and `startsWith` to `includes`; the handler's loop source; the render condition, including one that reads draft state) and show a test kills each mutant.

Focused: `node --test command-center/card.test.mjs command-center/closed-notice.browser.test.mjs`. Full gate: `node affected-tests.mjs --e2e`.

## Run decisions

Before and after: captured, `comparison` true. Method: test output. Before reference: `repro-output.txt`, the scout's reproduction on `a8c615e`, which posts both answers. After: the same script, `~/.ai-sdlc/stories/ACTQ-1/repro/repro.test.mjs`, run on the story's head, which posts only `scope`. No screen or live environment: the script loads `app.js` in Node.

Architecture diagram: none.

## Out of scope

`sendAnswers`, the store, `openQuestions`, the runbook's `action-` rule, the button's label, and the historical PRR-1 spec. FIRSTRUN-1 is in lessons with retro PR #230 (skills and docs only); no file overlaps.

## Plan critique

Two Claude seats (claude-opus-5-5), each given the requirements and this plan separately. Cross-model sharing is off, so no second provider reviewed the plan.

- Both: no case killed a filter without the hyphen (`startsWith('action')`). Fixed: criterion 4 adds `actionable`, and the hand mutation names that mutant.
- Seat A: criterion 5 offered two cards with "or", so a fix hiding the button only for `action-jarvis-` could pass. Fixed: both cards are required.
- Seat A: seeding `MIXED-1` in planning might invite a worker start in the browser test. Fixed: seeded like `OPEN-1`, with a check of its questions before measuring.
- Seat B: nothing tested decision 3 (the button's visibility ignores drafts). Fixed: criterion 7.
- Seat B: the reproduction misnamed `scope`'s second option. Fixed: `Selected`.
- Seat A, not adopted: measuring the two-button row at a narrow width. `.send` is `display: flex; flex-wrap: wrap` (`command-center/ui/app.css:279`), so its buttons wrap and cannot overlap.

Both seats confirmed the line numbers, the red and green claims on `a8c615e`, and that only the browser test's waiting count and title assertions break.

## Context pack

Story ACTQ-1, issue #231. Branch `story/actq-1-use-recommended-skips-action-questions`, base `a8c615e` (origin/main).

### Reproduction

Reproduced on unchanged code at `a8c615e`. Script: `~/.ai-sdlc/stories/ACTQ-1/repro/repro.test.mjs` (the DOM shim from `command-center/card.test.mjs` lines 1-64, imports pointed at the worktree, plus one test). Output: `repro\repro-output.txt`.

Steps: a planning story with two open questions, `scope` (recommended `All`) and `action-hand-check` (prompt "Action for you: run the hand check.", options `Done - checked`, `Skip it`, `Hold - not now`, recommended 0). Open the inbox, press **Use recommended for the rest**, then **Send answers**.

Result: two `answer` events were posted, `scope` = 0 and `action-hand-check` = 0, so "Done - checked" went out for an action the owner never took:

`SENT [{"question":"scope","answer":0},{"question":"action-hand-check","answer":0}]`

Root cause: `command-center/ui/app.js:772-775`, the button's click handler:

`for (const question of open) { const draft = draftOf(story, question); if (!answered(draft)) draft.choice = question.recommended; }`

It fills every unanswered question in `open` (from `openQuestions`, `app.js:235`) with no regard to the id. `sendAnswers` (`app.js:711-727`) then posts every question whose draft is answered, one `answer` per question.

### Files and entry points

- `command-center/ui/app.js`
  - `renderDecisions` (`:757`): builds the grooming card per story with open questions; the **Send answers** and **Use recommended for the rest** buttons are at `:770-775`.
  - `sendAnswers` (`:711`): posts each answered draft; must stay unchanged in behaviour ("Send answers still sends whatever is filled").
  - `answered` (`:642`), `draftOf` (`:635-641`), `questionBlock` (`:729`), `refreshInbox` (`:643`).
  - `openQuestions` (`:235`): unanswered, not withdrawn; on a closed story only `action-jarvis-` notices.
- `command-center/card.test.mjs`: the browser-free tests of `app.js` with a hand-written DOM shim (`Node` class, `show`, `press`, `walk`, `tile('approver')` to open the inbox, `cardKinds`). Fetch is swapped to capture posted events, as in "Capture it sends comparison-choice run true and Skip sends run false" (`:712-730`). No existing test covers either button on the grooming card. This is the natural home for the regression test.
- `action-` questions: the convention is defined in `skills/jarvis/RUNBOOK.md:190` ("Actions for the owner": id starts with `action-`, prompt "Action for you:", options `Done - <state reached>` (recommended), a fallback, `Hold - not now`). Also `RUNBOOK.md:73` (restricted-worker refusals) and `:187` (shared-machine windows), `skills/jarvis/BACKGROUND.md:16`.
- The daemon's own Jarvis-failure notices use `action-jarvis-` (`command-center/coordinator.mjs:9`; store `mission-console/store.mjs:139,266,663,797`). They also start with `action-`, so the fix skips them too; their option 0 is "Retry"/"Done", also an owner action.

### Docs that describe the button

- No skill, runbook or README names **Use recommended for the rest**. `git grep "recommended for the rest"` finds only `app.js:775` and the historical spec `docs/specs/story/prr-1-pr-review-phase.md:166` (a past story's record; leave it).
- `skills/jarvis/RUNBOOK.md:190` is the one statement of the `action-` question rule and says "Done" is recommended. It does not mention the button. Candidate (planner's call): add one sentence there that the card's Use recommended for the rest skips `action-` questions, so each needs its own click.

### Rules that apply

- `AGENTS.md`: Stryker cannot activate mutants in `command-center/ui`; leave `app.js` out of `--mutate` and mutate its changed lines by hand. Source files carry no comments (`comment-ratchet.mjs`). Stage any new file with `git add` before tests. Keep the factory free of real names. A change to an event's `detail` text is checked against its readers (not expected here: the answer payload is unchanged).
- Gates (profile): test `node affected-tests.mjs --e2e` (foreground, wait for exit); secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation by Stryker, but this story's only production file is `command-center/ui/app.js`, so mutation is by hand on its changed lines. Lint, typecheck, build, dependencies, static analysis declined.
- Spec at `docs/specs/story/actq-1-use-recommended-skips-action-questions.md` as the branch's first commit after approval.
- Test only against a throwaway Command Center; never restart the live one on port 4174. Cross-model review off: Claude seats only.
- Merge by squash or rebase only; prefer rebase onto origin/main before publishing.

### Commands

- Focused: `node --test command-center/card.test.mjs`
- Full gate: `node affected-tests.mjs --e2e`
- Reproduction: `node --test ~/.ai-sdlc/stories/ACTQ-1/repro/repro.test.mjs`

### Similar earlier changes

- CLOSEDQ-1 (`d289b95`): `openQuestions` keeps `action-jarvis-` notices open on a closed story; tests in `card.test.mjs` and `closed-notice.browser.test.mjs`.
- CARDQ-1 (`9fae5b1`): opening the waiting list from a card; inbox navigation tests in `card.test.mjs` (`withInbox`, `:1091`).
- PRR-1 spec lists the button as existing behaviour.

### Risks

- The fix must change only which drafts the button fills. A draft the owner filled on an `action-` question by hand must still be sent by Send answers.
- The count `n/total` on Send answers stays a count of filled drafts; after the button, an action question remains unfilled, so the count shows e.g. `1/2`.
- If every open question is an `action-` question, the button does nothing. Whether to hide or disable it then is open (the issue does not ask for it).
- The e2e scenario `story-to-pull-request.mjs:164` answers through the rig, not the button; unaffected.
- `card.test.mjs` shares module state (drafts map keyed `story:question`) across tests; a new test should use its own story id.
