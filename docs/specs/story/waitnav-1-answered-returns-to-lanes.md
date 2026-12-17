# WAITNAV-1: answering the last waiting item returns the owner from the inbox to the board

Work item: none. Branch `story/waitnav-1-answered-returns-to-lanes`, base `250be05` (origin/main; nothing on main since the scout's `ac07f5d` touches `command-center/ui` or `command-center/card.test.mjs`). Spec: `docs/specs/story/waitnav-1-answered-returns-to-lanes.md`.

## Problem

The owner opens "Waiting on you" from the stat, answers every waiting question, and stays on an empty inbox. The board stays hidden until they press "Back to board", "Show everyone" or Escape. They expect the page to take them back to the board with its lanes on its own once nothing is left waiting.

A nearby bug was found by the scout: clicking a "waiting on you" desktop notification while the inbox is already open closes the inbox.

## Reproduction

Use a throwaway Command Center on port 4291 with a temporary database, at `ac07f5d`, in headless Chrome, with WEB-1 and WEB-2 each holding one open question and WEB-3 holding none.

1. Click the "Waiting on you · 2" stat. The inbox opens with two cards and the board is hidden.
2. Answer WEB-1. The inbox keeps WEB-2, which is correct.
3. Answer WEB-2. The page stays in the inbox with the board hidden. It shows "Waiting on you · 0", "Nothing is waiting on you. Jarvis will post grooming questions here." and the chip "Only your work · 0 of 3".

The script `repro.mjs`, the captures `<step>-before.png` and `states-before.json` are in the story's `comparison` folder.

## Root cause

- The inbox is not a separate view. It is the crew filter `filterRole === 'approver'` (`command-center/ui/app.js` line 28).
- `renderDecisions` (line 712) focuses the tray and hides `#board` while that filter is set. Only an explicit owner action clears it: "Back to board", "Show everyone", the You tile, Escape or the Shipped stat. Nothing clears it when the waiting count drops to zero.
- The notification bug has the same shape. `announce` (line 310) sets, at line 320, `notice.onclick` to `setFilter('approver')`, and `setFilter` toggles the filter. A click while the inbox is open therefore closes it.

## Settled decisions

1. **All answered means nothing is left waiting on the owner across every open story** (`all-answered-scope`). That covers open questions, plan approvals and before-and-after choices without a Jarvis hold, the same set the "Waiting on you" count shows.
   - A card that lands before the count reaches zero keeps the inbox open.
   - A card that lands after the return shows as today's tray row and notification. The inbox does not reopen by itself.
2. **Any update that empties the open inbox triggers the return** (`return-trigger`). That includes the owner's answer, approval or before-and-after choice, Jarvis withdrawing a question, a merge withdrawing one, another tab answering, and a before-and-after choice passing to a Jarvis hold.
   - The trigger is the change from one or more waiting to none while the inbox is open, not the count being zero.
   - An inbox opened while already empty stays open.
3. **The return keeps the owner's current layout** (Lanes, Agents, Track or Archive), as "Back to board" does (`return-destination`). The saved `view` and the repository filter are untouched.
4. **The switch is silent** (`return-toast`). There is no new toast, so "Answer sent to Jarvis" keeps showing.
5. **Fix the notification click in this story** (`notification-toggle`). A click opens the inbox, or leaves it open, and never closes it.
6. **Before-and-after screenshots** with the scout's script (`before-and-after`). See Run decisions.
7. **No architecture diagram** (`architecture-diagram`).

## Fix

### `command-center/ui/app.js`

- Add one module variable beside `filterRole`, `let waitingBefore = 0;`, holding the waiting count from the previous render.
- At the end of `renderStats`, after `waiting` is computed:
  - if `filterRole === 'approver'`, `waitingBefore > 0` and `waiting.length === 0`, set `filterRole = null`;
  - then set `waitingBefore = waiting.length`.
- `renderStats` runs first in `render()`. The crew, toolbar, decisions tray, board and feed signatures in the same render therefore see the cleared filter and redraw the board. No second render is needed.
- In `announce`, the notification's `onclick` calls `setFilter('approver')` only when `filterRole !== 'approver'`, the same guard `openInbox` uses.
- Nothing changes in `sendAnswers`, `decide`, `renderDecisions`, `setFilter`, `setView` or the markup. Those are the places the parallel story FOCUS-1 is likely to edit.
- Every frame and every one-second `tick` passes through the same check. A send that fails midway leaves items open, so the count never reaches zero and nothing returns.

State routes for `waitingBefore` (page memory only, never saved):
- It is set on every render. On page load it starts at 0, so a page that opens with nothing waiting never returns from anything.
- Opening the inbox by the stat, a tray row, a notification or `openInbox` leaves it as is.
- Leaving by "Back to board", Escape, "Show everyone", the You tile or the Shipped stat leaves it as is. The return clears only `filterRole`.
- A reload resets it to 0. The filter is not saved either, so a reload already lands on the board.

### `command-center/card.test.mjs`

Add tests to the inbox group that drive `app.js` with SSE frames on the fake DOM, using `show(list)` and the existing story builders.

Harness changes:
- The fake `Notification` pushes the instance itself, not `{ title, options }`, so a test can call its `onclick`. `noticesFor` still reads `options.tag`.
- `globalThis.focus` is stubbed, because the handler calls `window.focus()` and the harness's `window` is `globalThis`.
- The fake `localStorage.setItem` records its writes.
- A helper opens the inbox only when it is closed and closes it only when it is open, read from the tray's `focus` class. `inFocus` presses the You tile blindly twice. After an automatic return, its second press would reopen the inbox and leak it into later tests.
- `waitingBefore` is page state that lasts across tests. Each new test sends its starting frame before opening the inbox.

One existing test changes: "the inbox gains the card and its row when a hold clears, and loses them when a hold begins, with nothing else changed" (around line 748). Inside the open inbox it shows the choice with its hold cleared, then the hold beginning, then cleared again. Under settled decision 2, the hold beginning now returns to the board. Each assertion stays:
- "the card did not appear when the hold cleared", and the first `compareCards().length === 1` in the open inbox, are kept as they are.
- "the card stayed after a hold began" becomes "the hold beginning returns to the board": no crew filter, `#board` visible, no compare card.
- "the card did not return when the hold cleared in the open inbox" is kept. The test reopens the inbox, now empty, before the frame that clears the hold, and the card appears there.
- The row checks after the block and the "0" waiting count are kept unchanged.

Any other existing test that fails with the fix is listed in the handoff the same way, each assertion beside its replacement. None is expected: no other test in the file empties an open inbox.

## Acceptance criteria

1. **The reproduction.** Two stories hold one open question each and the inbox is open (filter set by the waiting stat). After frames that answer the first and then the second:
   - the first frame leaves the inbox focused with one card;
   - the second leaves no crew filter, `#board` visible, the tray not focused and showing its compact layout, and the toolbar chip gone.
2. **A new card before zero keeps the inbox.** With one story waiting and the inbox open, a single frame answers its question and adds an open question to another story. The inbox stays focused and shows the new card.
3. **No auto-reopen.** After the return in criterion 1, a frame that adds a new open question shows it as a tray row on the board. The inbox stays closed.
4. **An empty inbox stays reachable.** With nothing waiting, clicking the waiting stat opens the inbox and shows "Nothing is waiting on you...". It stays open across later frames and ticks with nothing waiting. A frame that adds a question shows the card, and answering it then returns to the board.
5. **Every way of emptying returns.** With the inbox open and one item waiting, each of these frames returns to the board:
   - the item's question answered;
   - its question withdrawn;
   - a plan approval leaving `approval`;
   - a before-and-after choice leaving `comparison-choice`;
   - a before-and-after choice passing to a Jarvis hold.
6. **The layout is kept.**
   - The test presses the Agents view button, then opens the inbox. After the return, `#board` carries the Agents layout class.
   - The recording `localStorage.setItem` saw no `aisdlc-view` write between opening the inbox and the return.
   - A repository filter set before the return is still selected after it.
7. **Silent.** The test sets the `toast` node's text to "Answer sent to Jarvis" before the frame that empties the inbox. After the return, the text and class are unchanged.
8. **Leaving by hand is unchanged.** With items still waiting, "Back to board" closes the inbox, and the waiting stat toggles it open and closed.
   - Escape is not tested: the fake `document.addEventListener` drops its listeners, and its handler is not changed.
9. **Notification click.** Each half uses a story or question id not seen before, so `announce` builds a fresh notification. With the inbox open, calling that notification's `onclick` leaves the inbox open. With it closed, the same call opens it.
10. **In the browser.** The scout's `repro.mjs`, rerun on the branch with side `after`, captures step 4 on the board, not the empty inbox. Its `states-after.json` shows `inboxFocus: false`, `boardHidden: false` and `filter: null` for that step, and steps 1-3 match the before set.
11. **The whole file passes.** `node --test command-center/card.test.mjs` passes. The one existing test named under Fix is rewritten with each assertion kept or replaced as listed there.

No Markdown doc or agent instruction restates the inbox's behaviour (`git grep -i "inbox\|back to board\|show everyone\|only your work" -- '*.md'` finds only `docs/specs`), so no doc changes.

## Test level

UI unit level in `command-center/card.test.mjs`, which loads `ui/app.js` against a fake DOM and drives it with SSE frames. This is the lowest level that shows the page's filter, tray and board. Criteria 1-9 are written first and fail on `ac07f5d`, except 8 and the "stays reachable" half of 4, which guard existing behaviour.

Criterion 10 is the before-and-after run in real Chrome. There is no new `*.browser.test.mjs`: `card.test.mjs` already drives the same code path, and the screenshot run checks the real page.

Commands:
- Focused: `node --test command-center/card.test.mjs`.
- Gate: `node affected-tests.mjs --e2e`, run in the foreground.
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

Mutation testing: Stryker cannot activate mutants in `command-center/ui` files, so `app.js` stays out of `--mutate`. Mutate its changed lines by hand and show that a test fails for each mutant:
- `> 0` to `>= 0`;
- dropping the `filterRole === 'approver'` condition;
- dropping the `waitingBefore` update;
- `=== 0` to `<= 1`;
- removing the notification guard.

## Run decisions

- **Before and after:** screenshots of the Command Center page.
  - **Steps:** the scout's `repro.mjs`. Lanes with two waiting, the inbox with two waiting, the inbox after the first answer, and the page after the last answer.
  - **Environment:** a throwaway Command Center on its own port and temporary database, never the live one on 4174.
  - **Before reference:** the `<step>-before.png` set and `states-before.json` already captured at `ac07f5d` in the story's `comparison` folder.
  - **After:** `node repro.mjs <worktree> <folder> <port> <head> after` on the finished branch.
- **Architecture diagram:** none. No `diagram` on the `plan` event.

## Out of scope

- The other ways out of the inbox, and the waiting stat's toggle, stay as they are.
- Reopening the inbox automatically when a new card lands after the return.
- Any server, store, daemon or skill change. `command-center/serve.mjs` and `console-service.mjs` (QAPR-1, merged) are untouched.
- FOCUS-1 owns keeping typing focus while new cards arrive. It also edits `app.js`.
  - This change keeps to `renderStats`, `announce` and one variable.
  - Whichever of WAITNAV-1 and FOCUS-1 publishes second rebases onto the first, never with a merge commit, and says so in its handoff.
  - STAGE-1 may touch the page as well; the same rule applies.

## Plan critique

Two Claude seats of distinct classes (Sonnet and Opus), each given the plan, the code and the owner's words separately. Cross-model review is off in the profile, so no second provider reviewed the plan. Neither seat found a defect in the planned `app.js` logic. Each finding below was checked against the code, and all were confirmed:

1. **Both seats: an existing test breaks.** The hold-begins step of the test around line 748 now returns to the board, and `inFocus`'s blind second press would leak an open inbox into later tests. *Change:* that test is rewritten with an assertion map, a non-toggling inbox helper is added, and criterion 11 is added.
2. **Both seats: notification clicks could not be tested.** The fake `Notification` did not keep its instance, and `window.focus` is undefined in the harness. *Change:* both are fixed in the harness, and fresh ids are used per half.
3. **Both seats: the layout check was empty.** The fake `localStorage` stores nothing, so an "unchanged" check proved nothing. *Change:* a recording `setItem` is added, and the layout is set through the view button.
4. **One seat: the silent return had no observable.** *Change:* criterion 7 now asserts that the toast node is unchanged.
5. **One seat: Escape cannot be driven.** The fake document drops its listeners. *Change:* Escape is dropped from criterion 8 with that reason.
6. **One seat: `waitingBefore` carries across tests.** *Change:* new tests send their starting frame before opening the inbox.
7. **One seat: two line references were off.** *Change:* they are corrected.

## Context pack

### Files and entry points

- `command-center/ui/app.js` is the only production file the fix should need.
  - `filterRole` (line 28) holds the crew filter. The inbox is not a separate view: it is `filterRole === 'approver'`. `view` (line 29, saved in localStorage) is the board layout (lanes, agents, track, archive) and does not change when the inbox opens.
  - `openQuestions` and `waitingOnYou` (lines 234-235): a story waits on the owner while it is in `approval`, in `comparison-choice` without a Jarvis hold, or has an unanswered, unwithdrawn question.
  - `setFilter(role)` (line 279) toggles: calling it with the current role clears the filter. `openInbox` (line 283) sets the approver filter only when it is not set already.
  - `renderStats` (line 297) counts `waiting` over open stories and calls `announce`, which raises a desktop notification for newly waiting stories; the notification's `onclick` calls `setFilter('approver')` (line 320).
  - `render()` (line 1081) redraws the crew, toolbar, decisions tray and board only when each part's signature changes. It runs on every SSE `stories` frame (`connect`, line 1122) and on every one-second `tick`.
  - `renderDecisions` (line 714): when `filterRole === 'approver'` it gives the tray the `focus` class, hides `#board`, and shows the cards, or "Nothing is waiting on you. Jarvis will post grooming questions here." when there are none. Its header button is "Back to board", which calls `setFilter('approver')`. Without the filter it shows compact rows and the board.
  - `sendAnswers` (line 666) posts each ready answer of one story in turn through `/api/decision`, then `refreshInbox()`. Plan approval uses `decide(story, { type: 'approve' })`; the before-and-after card uses `decide` with `comparison-choice`. All three remove the story from `waitingOnYou` once the next SSE frame arrives.
  - Other ways out of the inbox today: "Back to board", "Show everyone" in the toolbar filter chip (line 430), clicking the You crew tile or swimlane head, the Escape key (line 1147), and the Shipped stat (sets `filterRole = null`).
- `command-center/card.test.mjs` loads `ui/app.js` against a fake DOM and drives it with SSE frames (`show(list)`, line 252; `inFocus`, line 656; `inboxRedraws`, line 1041). It already covers inbox contents ("an answered question has no card, no row and no Waiting on you count", line 1034). This is the lowest useful test level for the new behaviour.
- `command-center/question-card.browser.test.mjs` drives real headless Chrome against a throwaway Command Center; a model for an end-to-end browser check if one is wanted.
- No Markdown doc restates the inbox's behaviour: `git grep -i "inbox\|back to board\|show everyone\|only your work" -- '*.md'` finds nothing outside `docs/specs`.
- Reproduction on unchanged code (ac07f5d): a throwaway Command Center on port 4291 with its own temporary database, WEB-1 and WEB-2 each with one open question, WEB-3 with none, driven by headless Chrome. Open the inbox from the waiting-on-you stat, answer WEB-1 (the inbox keeps WEB-2, correct), answer WEB-2: the page stays in the inbox with the board hidden, "Waiting on you · 0", "Nothing is waiting on you. Jarvis will post grooming questions here." and the chip "Only your work · 0 of 3". Root cause: nothing clears `filterRole` when the waiting count reaches zero; only an explicit owner action does. Script, captures (`<step>-before.png`) and `states-before.json` are in `~/.ai-sdlc/stories/WAITNAV-1/comparison/`; `node repro.mjs <worktree> <folder> <port> <head> after` captures the matching after set.

### Rules that apply

- `AGENTS.md`: keep the change small; no package dependencies; no comments in source (`comment-ratchet.mjs`, counts in `comment-ratchet.json`); no personal or real-work names (`private-details.test.mjs`); run `node affected-tests.mjs --e2e` before committing, in the foreground; Stryker cannot activate mutants in `command-center/ui`, so leave `app.js` out of `--mutate` and mutate its changed lines by hand.
- The e2e scenario rules in AGENTS.md apply to decision delivery, worker starts and HTTP routes. This story changes none of them, so no e2e scenario and no delivery or lifecycle model check is expected. A live-story bug gets a scenario only when it is in those paths; this one is page-only.
- `command-center/ui-lint.test.mjs`, `no-html.test.mjs` and `ui-assets.test.mjs` check the page's code style and served files.
- Profile: spec at `docs/specs/story/waitnav-1-answered-returns-to-lanes.md` as the branch's first commit after approval; gates test `node affected-tests.mjs --e2e`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, mutation by StrykerJS (hand mutation for ui files); pipeline "Tests"; implementation level full; review round limit 3; cross-model review off (two Claude seats of distinct classes); reply to every PR comment before resolving it; rebase, never merge commits.
- ADR only if the fix needs a reason the code cannot show; take the next free number at publish time (0046 at ac07f5d).

### Commands

- Focused: `node --test command-center/card.test.mjs`
- Browser (needs Chrome or Edge): `node --test command-center/question-card.browser.test.mjs`
- Gate: `node affected-tests.mjs --e2e` (foreground; CI runs `node --test` and `node e2e/run.mjs`).

### Similar earlier changes

- c5df295 MRGQ-1: a merge withdraws moot questions; changed what the tray and stat count.
- 97d775b BAA-1: the before-and-after card follows the spec and the Jarvis hold; added the `comparison-choice` condition to `waitingOnYou`.
- 5afc7c5 QFMT-1: question prompts as Markdown; added `question-card.browser.test.mjs`.
- `card.test.mjs` tests "the inbox is redrawn when an open question is replaced by another" and its neighbours show how to assert inbox behaviour across frames.

### Risks

- Parallel story FOCUS-1 (keep typing focus while new waiting cards arrive) changes the same file and most likely `renderDecisions` or `render`. Keep this change in one small place (for example `render` or `renderStats`) so whichever publishes second rebases cleanly. STAGE-1 (staged demo) may touch the page too. QAPR-1 changes `serve.mjs` and `console-service.mjs`; this story does not need them.
- A return triggered on "zero waiting" instead of the transition would make the empty inbox unreachable and fight "Open inbox" on a quiet board.
- Answers are posted one per question and the waiting count drops only after the SSE frame for the last one. A send that fails midway leaves questions open, so it must not trigger the return.
- A withdrawal or another tab can empty the inbox without the owner acting; the decision above sets whether that returns too.
- The plan dialog (`openPlan`) and the story detail window are `<dialog>` elements above the page; a return while one is open changes the page behind it, which is harmless but should be checked.
- Pre-existing, out of scope: the desktop notification's `onclick` calls the toggling `setFilter('approver')`, so clicking it while the inbox is open closes the inbox.
