# CARDQ-1: Clicking a card that waits on the owner opens the waiting list at that story's card

Work item: none (enhancement). Branch `story/cardq-1-waiting-card-opens-questions`, base `c482f7e` (origin/main; no command-center file changed since the scout's base `caca2a4`). Spec: `docs/specs/story/cardq-1-waiting-card-opens-questions.md`.

## Problem

A board card that says "Waiting on you" opens the story window when clicked. That window has no questions and no answer controls, so the owner must leave it, press the "Waiting on you" tile, and find the story's card in the list. This applies to cards waiting on questions (any phase), on plan approval and on a before-and-after choice, in the Lanes, Agents and Track views.

## Settled decisions

1. **Where a click goes** (`cardq-view`): the whole "Waiting on you" list, scrolled to the story's card, which flashes. Same as the lanes-tray "Answer →" rows today.
2. **Plan approval** (`cardq-plan-card`): the plan approval card in the list, not the plan reader dialog.
3. **Before-and-after choice** (`cardq-compare-card`): the before-and-after card in the list.
4. **Two waits at once** (`cardq-two-waits`): the questions card; the story's plan or before-and-after card is the next card in the list (beside it when the list is wide enough for two or more columns, as `app.css:247` lays it out).
5. **Blocked and non-waiting cards** (`cardq-blocked`): a blocked card goes to the list only when it has open questions; otherwise it opens the story window, because the store refuses Approve and the before-and-after choice on a blocked story. A card that does not wait on the owner keeps opening the story window.
6. **Track rows and Enter** (`cardq-track-enter`): Track view rows and the Enter key follow the same rule as a click.
7. **Before-and-after** (`cardq-before-after`): screenshots; before reference is the scout's captures.
8. **Diagram** (`cardq-diagram`): none.

## Design

### command-center/ui/app.js

- Add one helper next to `openInbox`, for example `openCard(story)`. It picks the list card kind: `grooming` when `openQuestions(story)` is not empty; otherwise, when the story is not blocked and `waitingOnYou(story)`, `plan` for phase `approval` and `compare` for `comparison-choice`. With a kind it calls `openInbox(story.id, kind)`; without one it calls `openDetail(story.id)`.
- `storyCard` (Lanes and Agents): `onclick` and the Enter `onkeydown` call `openCard(story)` instead of `openDetail(story.id)`.
- `renderTrack` row: the same two handlers call `openCard(story)`.
- Unchanged: `openInbox`, `renderDecisions`, `keepFocus` (FOCUS-1), the `waitingBefore` return in `renderStats` (WAITNAV-1), archive rows, and the card's Plan, Run and PR links, which stop propagation.
- Why it is enough: `openInbox` sets the approver filter only when it is not set, renders synchronously, then finds `.decision[data-story][data-kind]`, scrolls it to the top and adds `flash` for 1.6 s. `renderDecisions` already pushes a story's questions card before its plan or compare card, so decision 4 needs no ordering change. The board is rebuilt whenever stories change, so the story a handler holds is current.
- No `app.css` change: `.decision.flash` and `.decision.kept:not(.flash)` exist.

## Acceptance criteria

1. Clicking a Lanes card for a story with open questions opens the waiting list (tray has `focus`, board hidden, approver tile pressed) and does not open the story window.
2. Clicking a Lanes card for a story in `approval` with no open questions opens the waiting list and does not open the story window; in a browser, the story's `plan` card is scrolled into view and has the `flash` class.
3. Clicking a Lanes card for a `comparison-choice` story with no Jarvis hold opens the waiting list at its `compare` card, flashed.
4. A story with open questions and in `approval` opens at its `grooming` card, flashed, with its `plan` card the next card in the list.
5. A blocked story with open questions opens the waiting list; a blocked story in `approval` with no open questions opens the story window and leaves the list closed.
6. A story that does not wait on the owner opens the story window and leaves the list closed, as today: a busy story, an idle story, and a `comparison-choice` story held by Jarvis (the only phase a hold takes out of waiting, `app.js:236`). A held story in `approval` still waits and follows criterion 2.
7. Pressing Enter on a focused card does the same as a click, for criteria 1, 2, 5 and 6.
8. In the Track view, clicking or pressing Enter on a row follows criteria 1 to 6.
9. WAITNAV-1 still works: after a card click opened the list, a frame that leaves nothing waiting returns to the board.
10. FOCUS-1 still works: its existing tests pass unchanged.
11. `node affected-tests.mjs --e2e` and the gitleaks gate pass; no comment added to a source file.
12. No doc restates what a card click does (scout grep `git grep -i "card opens\|story window\|click.*card" -- '*.md'`), so no doc changes; the implementer re-runs the grep after each rebase.

## Test level

UI, at the two levels the repository already uses; written first by the tester and red on the base commit (today every click opens the story window).

- `command-center/card.test.mjs` (fake DOM): criteria 1, 2 (list opens, window not opened), 5, 6, 7, 8, 9. Harness notes:
  - It has no `CSS` global and `openInbox` calls `CSS.escape`, so it gains a `globalThis.CSS = { escape: String }` stub.
  - Its `matches` (line 32) treats an attribute selector as matching every node, so `openInbox` flashes the tray's first child there. Assert no flash, scroll or card kind in this file.
  - Whether the story window opened is read from `#detail .win-title` against a sentinel title the test sets just before the click (the title otherwise holds text from earlier tests, and the node may not exist yet), awaiting `openDetail`'s async work before reading.
  - Enter is sent by calling the node's `keydown` listeners with `{ key: 'Enter', target, currentTarget }`; `press` sends only clicks.
  - Each test closes any list it opened by reading the tray's `focus` class, not by pressing the tile blindly (WAITNAV-1's note).
- Red on the base commit: criteria 1, 2, 3, 4, 5 (blocked with questions), 7 (waiting cards), 8 (waiting rows) and 9 fail today. Criteria 5 (blocked approval), 6, the non-waiting half of 8, and 10 pass today and are regression guards; the red check expects them green.
- `command-center/inbox-focus.browser.test.mjs` (headless Chrome, temp store, own free port): criteria 2, 3, 4 on the real page. The seed puts enough waiting stories before the target that the list must scroll. After a board-card click, with no stories frame sent until the checks end, the test reads `flash` on the expected `.decision[data-story][data-kind]` straight after the click, then waits up to 10 s for `#decisions.scrollTop > 0` and for that card's top to come within 8 px of the list's top. For criterion 4 the next `.decision` in list order is the story's `plan` card. The test stops only the Chrome and Command Center processes it started.
- Focused: `node --test command-center/card.test.mjs` and `node --test command-center/inbox-focus.browser.test.mjs`. Full gate: `node affected-tests.mjs --e2e` in the foreground. Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: `app.js` is left out of Stryker's `--mutate` (browser file); the implementer mutates the changed lines by hand (each kind branch, the blocked check, the Enter key check, each handler swap) and records which tests kill each.
- No e2e scenario: no decision delivery, worker start, route or store change.

## Run decisions

- **Before and after:** screenshots. Screen: the Lanes board and the waiting list. Environment: a throwaway Command Center on port 4293 with a temp database, headless Chrome 1680 x 1050, never port 4174. Before reference: the scout's captures in `~/.ai-sdlc/stories/CARDQ-1/comparison/` (`<step>-before.png`, `states-before.json`), taken at `caca2a4`. After: `node repro.mjs <worktree> <out> 4293 <head> after`, steps: a questions card click, a plan approval card click, a non-waiting card click, returning to the board between steps. Expected after: the first two show the waiting list at the clicked story's card; the third still shows the story window.
- **Architecture diagram:** none.
- **Owner checks:** none.

## Out of scope

- Enter on a card's Plan, Run or PR link: its keydown still reaches the card, as today. On a waiting card it now opens the list behind the link's target; on any other card it still opens the story window.
- Keyboard focus after Enter: the list opens and scrolls, but focus is not moved to the card (`openInbox` moves none today).
- The plan reader dialog, the story window's contents, the waiting list's cards and their order.
- Archive rows (shipped stories never wait) and the lanes-tray rows (they already call `openInbox`).
- STALE-1 (#139) adds a notice in `command-center/ui`: whichever of the two publishes second rebases onto the first, never a merge commit, and says so in its handoff. STAGE-1, STDIN-1, HFLD-1, CQW-1 and CAPT-1 do not touch the card handlers.

## Plan critique

Two Claude seats (no second provider: cross-model review is off for this repository), each given the requirement, the settled decisions, the draft plan and the code separately. Every finding was checked against the code; all held.

1. **Both seats:** the fake DOM's `matches` treats an attribute selector as matching every node, so `openInbox` flashes the tray header there; the context pack said it finds nothing. *Change:* fake-DOM tests assert no flash or kind; context pack corrected.
2. **Seat A:** a "window not opened" check reads a stale `.win-title`, and the node may not exist in a test that runs early. *Change:* sentinel title set before each click.
3. **Seat A:** several criteria pass on the base. *Change:* Test level lists which are red and which are regression guards.
4. **Both seats:** the browser check could pass without any scroll, and `flash` lasts 1.6 s. *Change:* seed forces a scroll, `scrollTop > 0` asserted, flash read within 1.6 s with no frame in between.
5. **Both seats:** "held by Jarvis" only takes `comparison-choice` out of waiting. *Change:* criterion 6 names that fixture.
6. **Seat B:** the list is a multi-column grid, so the second card is beside, not below, on wide screens. *Change:* decision 4 note and criterion 4 say "next in list order".
7. **Seat B:** Enter on the card's Plan, Run or PR link bubbles to the card. *Change:* none; changing it would alter non-waiting cards, which the owner chose to keep unchanged (`cardq-blocked`). Recorded as known under Out of scope.
8. **Seat B:** focus is not moved after Enter. *Change:* listed as out of scope.

Re-check: after these changes every criterion was read again against the design and the tests; criteria 6, 7 and 8 agree (non-waiting cards and rows unchanged for click and Enter), and none of the red tests depends on code only the story adds.

## Context pack

### Files and entry points

- `command-center/ui/app.js` (1188 lines at `caca2a4`):
  - `waitingOnYou` (line 236): a story waits on the owner when it is in `approval`, in `comparison-choice` with no Jarvis hold, or has an open question.
  - `storyCard` (line 382): the Lanes and Agents card. Its `onclick` (line 397) and Enter `onkeydown` (line 398) call `openDetail(story.id)` for every story, waiting or not. The card already carries the `waiting` class and the words "Waiting on you". Its "Plan", "Run" and "PR" links stop propagation and keep their own actions.
  - `renderTrack` (line 461): the Track view row has the same `onclick`/`onkeydown` to `openDetail` (lines 480-481). `renderArchive` rows (line 509) are shipped stories and never wait.
  - `openInbox(story, kind)` (line 284): already exists. It sets the approver filter only when it is not set, finds `.decision[data-story][data-kind]` in `#decisions`, scrolls it into view (`block: 'start'`, smooth) and adds the `flash` class for 1.6 s. Today only the lanes-view tray rows ("Answer →", line 795) call it.
  - `renderDecisions` (line 747) builds one card per kind: `grooming` (open questions, any phase), `plan` (phase `approval`), `compare` (`comparison-choice` with no hold). One story can have two cards, for example a grooming card and a plan card.
  - `openDetail` (line 1061): the story window (brief, time bar, owner, plan, evidence, events). It has no answer controls.
  - `openPlan` (line 77): the plan reader dialog with comment, request changes and Approve. Opened from the plan card's "Read, comment or request changes" button, not from a board card.
  - `keepFocus` (line 637, FOCUS-1) and the `waitingBefore` return in `renderStats` (line 308, WAITNAV-1).
- `command-center/ui/app.css`: `.decision.flash` (line 256-257) and `.decision.kept:not(.flash)` (line 287) already exist, so a flash on a kept card still runs.
- `command-center/card.test.mjs`: fake-DOM harness that loads `app.js` and drives it with SSE frames (`show(list)`, `press(node)`, `tile('approver')`, `boardCard(id)`, `inFocus`). Its `matches` (line 32) supports only `tag.class` selectors; an attribute selector fails its regex and matches every node, so `openInbox` flashes the tray's first child (the header) there, and the harness has no `CSS` global, so `CSS.escape` throws without a stub. The scroll, flash and card kind cannot be checked in this harness, only the filter, tray focus and the detail window not opening.
- `command-center/question-card.browser.test.mjs`, `inbox-focus.browser.test.mjs`, `evidence.browser.test.mjs`: headless-Chrome harnesses (temp store, `serve.mjs start` on a free port, DevTools protocol). `evidence.browser.test.mjs:603` has its own `openInbox` helper.

### Current behaviour (unchanged code, `caca2a4`)

Throwaway Command Center on port 4293 with a temp database, headless Chrome 1680 x 1050. WEB-1 has one open question (scout phase), WEB-2 is in `approval` with a plan, WEB-3 waits on nothing.

| Step | Detail window | Inbox open | Board hidden |
|---|---|---|---|
| 1 Lanes | no | no | no |
| 2 Click WEB-1 (question) | opens, "Paginate the orders table" | no | no |
| 3 Click WEB-2 (plan approval) | opens, "Export orders as CSV" | no | no |
| 4 Click WEB-3 (not waiting) | opens | no | no |

Every card click opens the story window, which shows no questions and no answer controls. The plan reader dialog does not open from a card click. Script and captures: `~/.ai-sdlc/stories/CARDQ-1/comparison/` (`repro.mjs`, `<step>-before.png`, `states-before.json`). Rerun: `node repro.mjs <worktree> <out-dir> <port> <head> after`.

### Rules that apply

- `AGENTS.md`: no comments in source (`comment-ratchet.mjs`); no package dependencies; no personal or real work details; `node affected-tests.mjs --e2e` before commit, in the foreground; Stryker cannot activate mutants in `command-center/ui`, so mutate its changed lines by hand.
- This change does not touch decision delivery, worker starts, the store lifecycle, phases or the HTTP routes, so no delivery-model, lifecycle-model or e2e scenario is required. `e2e/run.mjs` has no browser.
- No Markdown doc or agent instruction restates what a card click does (`git grep -i "card opens\|story window\|click.*card" -- '*.md'` finds only an unrelated RUNBOOK line about the model shown in the story window). No doc changes expected.
- Profile: gates `node affected-tests.mjs --e2e` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation by Stryker with `app.js` left out of `--mutate`; spec at `docs/specs/story/<branch>.md` as the first commit; pipeline "Tests"; review round limit 3; cross-model review off (Claude seats only); reply to every PR comment before resolving it. Before-and-after: ask (recommend yes, screenshots in a throwaway Command Center). Architecture diagram: ask (recommend none).
- Demo and test Command Centers use their own port and database; never touch port 4174. Tests stop only processes they started.

### Commands

- Focused: `node --test command-center/card.test.mjs`; for a browser test, `node --test command-center/<name>.browser.test.mjs`.
- Gate: `node affected-tests.mjs --e2e` (foreground).
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Capture: `node ~/.ai-sdlc/stories/CARDQ-1/comparison/repro.mjs <worktree> <out> 4293 <head> before|after`.

### Similar earlier changes

- WAITNAV-1 (`87e767e`, spec `docs/specs/story/waitnav-1-answered-returns-to-lanes.md`): the inbox is the crew filter `filterRole === 'approver'`; when the open inbox empties it returns to the board. A card click that opens the inbox must leave `waitingBefore` alone so that return still fires, and must not toggle an already-open inbox closed (the guard in `openInbox` already covers this).
- FOCUS-1 (`594a087`, spec `docs/specs/story/focus-1-waiting-board-keeps-focus.md`): `keepFocus` keeps answer-box focus, caret and open plan panels across rebuilds, and keeps shown cards in place. Opening the inbox from the board does not run through `keepFocus` on an existing inbox, so it is unaffected; the flash on a `kept` card already runs (`app.css:287`).
- The lanes-view tray rows already open the inbox scrolled to one card via `openInbox`: the closest prior art.

### Risks

- A story can wait for two things at once (open question and plan approval or compare). The click must pick one card kind; the tray row picks per card, a board card has one click.
- A blocked story can also wait on the owner (`waitingOnYou` ignores `blocked`); the card shows "Blocked" but would open the inbox.
- Opening the inbox hides the board, so the story window is no longer one click away for a waiting card. The inbox card has a "Details" button that opens it.
- The fake DOM cannot resolve attribute selectors, so the scroll-to and flash need a browser test or are covered only by the before-and-after.
- `openInbox` calls `scrollIntoView` right after the synchronous `render()`. That works for tray rows today; the same path is reused.
- Parallel stories: RBMG-1 is merged into the base. STALE-1 (#139) adds a notice in `command-center/ui` and has no branch on origin yet. Whichever publishes second rebases onto the first, never a merge commit.
