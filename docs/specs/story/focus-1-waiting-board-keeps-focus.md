# FOCUS-1: New waiting cards no longer take the cursor, caret or typed text from an answer being typed

Work item: none. Branch `story/focus-1-waiting-board-keeps-focus`, base `250be05`. Spec: `docs/specs/story/focus-1-waiting-board-keeps-focus.md`.

## Problem

While the owner types an answer in the "Waiting on you" inbox, a question landing on any other story (or any phase or draft-plan change) rebuilds the inbox. The cursor leaves the answer box and every keystroke after that goes nowhere until the owner clicks back in. Any "Working plan so far" panel the owner opened snaps shut. The page looks like it refreshed. Expected: new cards keep appearing, and the answer box being typed in keeps focus, its text and its caret.

## Reproduction

`node ~/.ai-sdlc/stories/FOCUS-1/repro/repro.mjs <worktree> <out-dir>`: seeds WEB-1 (one open question) and WEB-2 (none) in a temp store, starts `command-center/serve.mjs` on a free port, opens the inbox in headless Chrome, types "Only the inbox, not the" into WEB-1's answer box, puts the caret at 9, then records a question on WEB-2.

| Moment | Focus | Caret | WEB-1 answer box |
|---|---|---|---|
| Typing, before the new card | answer box | 9-9 | "Only the inbox, not the" |
| After WEB-2's card arrives | page body | none | unchanged |
| After typing "XYZ" | page body | none | unchanged: keystrokes lost |

## Root cause

- `command-center/ui/app.js:1087`: `decisionKey` covers every story's id, phase, open question ids, plan and draft plan, so a change on any story rebuilds the inbox.
- `command-center/ui/app.js:777`: `renderDecisions()` ends with `tray.replaceChildren(header, ...cards)`; the focused `<textarea>` is detached and focus falls to `<body>`. Every card's `<details>` is new and closed.
- `command-center/ui/app.js:700`: `questionBlock()` restores only `area.value = draft.text`.
- `command-center/ui/app.js:628`: `refreshInbox()` forces the same rebuild after a paste-upload into the answer box, so a pasted screenshot drops the caret too.
- `command-center/ui/app.css:286`: every `.decision` runs `animation: enter .35s` (`from { opacity: 0; transform: translateY(6px) }`, line 172), so every card in a rebuilt inbox fades and slides in again: the visible "refresh".
- Cards are ordered by story id (`mission-console/store.mjs:595`), so a new card for a lower id lands before the one being typed in and pushes it along the grid. The inbox (`#decisions.focus`) is its own scroll container; the page body does not scroll. On a window wider than about 880 px the grid has two or more columns (`minmax(420px, 1fr)`, app.css:247), so a card landing earlier moves the typed-in card one cell sideways, which no scroll can undo.

## Settled decisions

1. `fix-approach`: save and restore in a small helper outside `renderDecisions`. The rebuilt answer box starts with empty undo history; the owner accepted that.
2. `vanished-card`: when the card being typed in disappears, focus goes to no answer box and the draft text is kept.
3. `keep-in-view`: the answer box being typed in stays at the same spot on screen when a card lands before it.
4. `scope`: keep answer boxes (text, caret, selection, own scroll, resized height) and open "Working plan so far" panels. Button focus is out.
5. `before-after`: a screenshot pair plus the focus and caret readings as a text capture.
6. `diagram`: no architecture diagram.
7. Settled without asking: deferring the rebuild while typing is ruled out, because the owner said new cards must keep appearing (brief).
8. Settled without asking: cross-model review is off (profile), so the plan critique and code review use Claude seats only. Gates, spec path and review round limit 3 come from the profile. No criterion needs the owner to act by hand.
9. `card-order`: in the inbox, cards already shown keep their place and a new card goes after them, so a card landing never moves the one being typed in, up, down or sideways. A reload shows story-id order again.
10. `replay-fade`: only a card that just arrived fades in; cards already on screen stay still through a rebuild.
11. Not asked, overrule at approval: text being composed with an input method (Chinese or Japanese entry, the emoji or dictation panel) and not yet committed is still lost on a rebuild; committed text and the caret are kept. Undo history also resets (decision 1).

## Fix

### command-center/ui/app.js

- Add one helper, `keepFocus(tray, header, cards)`, outside `renderDecisions`, that does the focus branch's `replaceChildren` itself. A card's key is `data-story` plus `data-kind`, since one story can have both a grooming card and a plan card.
- Before the rebuild it notes, only when `document.activeElement` is a `textarea` inside `tray`: the `aria-labelledby` of its `.question`, `selectionStart`, `selectionEnd`, `selectionDirection`, its own `scrollTop`, its inline `style.height`, and its position in the tray (`offsetTop` against the tray minus `tray.scrollTop`, which ignores the fade's transform). In every case it notes the keys of the cards on screen, in order, and of each card whose `<details>` is open.
- `card-order`: the new cards are placed with the ones already shown first, in their shown order, and the rest after them in story-id order.
- `replay-fade`: a card whose key was already shown gets a class that turns its `enter` animation off (`app.css`, one rule).
- After the rebuild it reopens the noted `<details>`. If it noted an answer box and `tray` holds a `.question[aria-labelledby="<key>"] textarea`, it calls `focus({ preventScroll: true })` and `setSelectionRange(start, end, direction)` first, then restores height and the box's own `scrollTop` (setting the selection can scroll the box), then moves `tray.scrollTop` by however far the box moved. If no such box exists it does nothing further, so focus stays on the page body.
- When focus is outside the tray (the plan dialog, the detail window, a search box), it does not touch focus.
- `renderDecisions` changes in one line: `tray.replaceChildren(header, ...cards-or-empty)` in the focus branch becomes a `keepFocus` call. The lanes branch is untouched.
- Comment ratchet: no comment is added.

### command-center/ui/app.css

One rule that turns the `enter` animation off for a card already on screen.

### command-center/inbox-focus.browser.test.mjs (new)

A new browser test following the `question-card.browser.test.mjs` harness (find Chrome or Edge, skip without one, temp store, `serve.mjs start` on a free port, DevTools protocol, `until()` polling). Kept in its own file so WAITNAV-1's likely edits to the existing test do not collide. Events are recorded with `openStore(...).record` while the page is open, and the test waits for the new card to render before reading focus. It fails on any page exception (`Runtime.exceptionThrown`). The window is a fixed size (for example 1000 x 600) with enough cards seeded that the inbox overflows, so the inbox can scroll. The paste test builds a `DataTransfer` holding a small PNG `File`, dispatches `new ClipboardEvent('paste', { clipboardData })` on the answer box, and waits for the `.shots figure` before reading focus.

## Acceptance criteria

1. The reproduction passes: after WEB-2's question lands, WEB-1's answer box has focus, holds "Only the inbox, not the", the caret is at 9-9, and typing "XYZ" gives "Only the XYZinbox, not the".
2. A non-collapsed selection (5-12, direction backward) survives a rebuild with the same start, end and direction.
3. A second question arriving on the story being typed in (the card gains a question) keeps focus, text and caret in the first question's answer box.
4. A card landing for a lower story id while the owner types (tray scrolled, window 1000 x 600) leaves the answer box within 2 px of its former position on screen, both across and down, and the new card is in the tray. When a card before the typed-in one disappears, the box stays within 2 px vertically.
5. When the question being typed in is answered elsewhere and its card disappears, nothing throws, `document.activeElement` is not a `textarea`, and its draft text is back in the box if the same question is shown again.
6. A "Working plan so far" panel the owner opened stays open across a rebuild; a closed one stays closed; this holds for a story that also shows a plan-approval card.
7. After a rebuild, a card that was already shown has no running animation (`getAnimations()` is empty) and the newly arrived card has one.
8. An answer box the owner resized, or scrolled inside, keeps its height and its own scroll across a rebuild.
9. A paste-upload of a screenshot into an answer box leaves focus and the caret where they were.
10. When focus is outside the inbox (for example in the plan dialog's comment box), a rebuild does not move it.
11. The lanes view's "Waiting on you" rows render as before, and the existing `question-card.browser.test.mjs` still passes.
12. `node affected-tests.mjs --e2e` passes, and every changed line in `app.js` and `app.css` has a hand mutant that a test kills.

## Test level

UI, in headless Chrome: the bug lives only in the page's DOM, and `e2e/run.mjs` has no browser, so no e2e scenario reaches it. A subagent writes `command-center/inbox-focus.browser.test.mjs` first with one test per criterion 1-10, red on `250be05` except 5 and 10, which guard behaviour that already holds.

- Focused: `node --test command-center/inbox-focus.browser.test.mjs`
- Gate: `node affected-tests.mjs --e2e`; full CI: `node --test` and `node e2e/run.mjs`.
- Mutation: `app.js` is left out of `--mutate`; each changed line is mutated by hand (drop the focus call, drop `setSelectionRange`, swap start and end, drop the direction, skip the scroll adjustment, skip the height or `scrollTop` restore, skip reopening panels, drop the shown-first ordering, drop the no-fade class, invert or remove the inside-the-tray check) and each mutant must fail a test.

## Run decisions

- Before and after: a matched screenshot pair of the inbox right after WEB-2's card lands while typing in WEB-1, plus the reproduction's focus and caret readings as a text capture (`document`, detail starting "Before" or "After"). Named `<case>-before` and `<case>-after` in one folder so they pair. Environment: a throwaway Command Center on its own port and temp database, never port 4174. Before reference: `250be05` as it runs today, captured right after approval before any implementation.
- Architecture diagram: none.

## Out of scope

- How often the inbox rebuilds (`decisionKey`).
- Keyed reuse of card nodes, and undo history across a rebuild.
- Focus on choice, Details, Screenshot or Send buttons.
- Returning to the lanes when every question is answered: WAITNAV-1, which also edits `renderDecisions` in `command-center/ui/app.js`. Whichever of the two publishes second rebases onto the first, never a merge commit, and says so in its handoff.
- The lanes view's tray of rows, the board, the feed, the plan dialog and the detail window.
- No other running story (STAGE-1, GCON-1, QAPR-1, STLW-1, SLOT-1, SUPT-1, RBMG-1) changes `command-center/ui` or the new test file.

## Plan critique

Two Claude seats (Opus and Sonnet), each given the requirements, constraints and this plan separately. No second provider reviewed it: cross-model review is off.

- Both: every rebuilt card replays its fade-in (app.css:286), which is the visible refresh and skews a position read through `getBoundingClientRect`. Verified. Asked as `replay-fade` (yes), and positions are read with `offsetTop`.
- Both: the grid has two or more columns on a desktop window, so scrolling cannot undo a sideways move. Verified. Asked as `card-order` (yes).
- Both: a tray that does not overflow cannot scroll, so the scroll mutant would survive. The test now fixes the window size and seeds enough cards.
- One: setting the selection after restoring the box's scroll can scroll it again. Order changed: selection first, scroll after.
- One: criterion 5 is not red on the base code. Listed with 10 as a guard.
- One: removing the inside-the-tray check throws; the test now fails on page exceptions.
- One: `data-story` is not unique (grooming and plan cards). Key is story plus kind; criterion 6 covers it.
- One: the paste test needs a concrete mechanism. Named in Test level; `/api/attachment` works against a temp store (console-service.mjs:268).
- One: uncommitted input-method text is still lost. Listed under decision 11 rather than fixed.

## Context pack

Scouted on `ac07f5d`; line numbers are from that commit.

### Files and entry points

- `command-center/ui/app.js`: `render` 1081, `changed` 1073, `renderDecisions` 712-778, `questionBlock` 684-710, `drafts`/`draftOf`/`refreshInbox` 619-628, `upload` 630, `connect` 1122 (SSE), `tick` 1093. Plan dialog `openPlan` ~80-125 is a separate `<dialog>` (`plan-body`) and is not rebuilt by `renderDecisions`.
- `command-center/ui/index.html`: `#decisions` tray, `#board`.
- `command-center/question-card.browser.test.mjs`: existing headless-Chrome test of the inbox card (DevTools protocol, temp store, `serve.mjs start`, `until()` polling). The natural home or template for a focus test.
- `command-center/evidence.browser.test.mjs`, `command-center/timeline.browser.test.mjs`: other browser tests with the same harness.
- `command-center/ui-lint.test.mjs`, `command-center/no-html.test.mjs`, `command-center/ui-assets.test.mjs`: static checks over `ui/*.js` that any edit must keep passing.

### Rules that apply

- AGENTS.md: run `node affected-tests.mjs` before committing; the story's test gate is `node affected-tests.mjs --e2e`, run in the foreground. No package dependencies. No comments in source (`comment-ratchet.json`; app.js is held to its count). Stryker cannot activate mutants in `command-center/ui` files: leave them out of `--mutate` and mutate the changed lines by hand.
- AGENTS.md: a bug found in a live story gets an e2e scenario; a bug in the page's DOM is not reachable from `e2e/run.mjs` (scripted workers, no browser), so the browser test is the lowest useful level.
- Keep the repository free of personal or real-work names (`private-details.test.mjs`).
- ADRs: next free number taken at publish time (currently 0046 would be next), and only if the fix needs a reason the code cannot show.
- Profile: gates test + secrets (gitleaks) + mutation; spec at `docs/specs/story/focus-1-waiting-board-keeps-focus.md`; pipeline "Tests"; cross-model review off (Claude seats only); review round limit 3; reply to every PR comment before resolving it.
- Kickoff: keep the change small and local in `renderDecisions`/`render` so WAITNAV-1 can rebase over it; whoever publishes second rebases, never merges.

### Commands

- Focused: `node --test command-center/question-card.browser.test.mjs` (needs Chrome or Edge; skips without one).
- Repro: `node ~/.ai-sdlc/stories/FOCUS-1/repro/repro.mjs <worktree> <out-dir>`.
- Gate: `node affected-tests.mjs --e2e`; full CI: `node --test` and `node e2e/run.mjs`.

### Similar earlier changes

- `drafts` Map (since b172120): keeps typed text across rebuilds; this story extends the same idea to focus and caret.
- QFMT-1 (5afc7c5): added `question-card.browser.test.mjs` and the `q-<story>-<question>` ids on each question group, which give a stable key to find the textarea again after a rebuild.
- MEDIA-1 / BAA-1 / MRGQ-1 changed `renderDecisions`; none touched focus.

### Risks

- A card that disappears (its question answered elsewhere, or withdrawn by a merge) while the owner types in it: there is nothing to refocus, and its draft stays in `drafts`. Decide whether that is acceptable.
- A new card inserted above the one being typed in pushes it down the page; `preventScroll` keeps the viewport still, so the caret can move off screen. Decide whether to keep the focused card in view.
- Focus on a choice button, "Details" link or the Screenshot button is also lost on rebuild; the owner named the typing fields. Decide scope.
- The non-focus (lanes) tray holds only buttons; out of scope unless the owner wants keyboard focus kept there too.
- Browser tests need Chrome or Edge on the runner; CI's Tests workflow already runs the existing browser tests.
- WAITNAV-1 (scout, `story/waitnav-1-answered-returns-to-lanes`) will most likely change `renderDecisions` or `setFilter` in the same file (return to the lanes when no card is left). Same function, so expect a rebase conflict for whichever publishes second. Keep FOCUS-1's edit to a few lines around `tray.replaceChildren` in the focus branch, or in `render()`.
- STAGE-1 (planning) is a staged demo that may touch the page; QAPR-1 changes `serve.mjs`/`console-service.mjs` only. No overlap expected with the rest.
