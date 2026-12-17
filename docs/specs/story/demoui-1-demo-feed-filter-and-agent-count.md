# DEMOUI-1: Opening your inbox leaves the live feed alone, and the crew tiles agree with the header

Work item: GitHub issue 247. Branch `story/demoui-1-demo-feed-filter-and-agent-count`, base `4fc294e`. Spec: `docs/specs/story/demoui-1-demo-feed-filter-and-agent-count.md`.

## Problem

1. Clicking a card that waits on the owner hides every other story's events in the live feed. The feed's only sign is a "filtered" badge whose reason sits in a hover tooltip.
2. The owner saw a crew tile show a story as active while the header said "0 agents working". On main that exact mismatch no longer occurs, but during every question round Fury's tile stays dark while the header says "1 waiting on you", and the planner's tile says "not running" about a story that is waiting on the owner.

## Reproduction

Fake-DOM run on `4fc294e`, using a copy of the `card.test.mjs` harness kept outside the repository.

### Bug 1: reproduces

LUMEN-12 in planning with an open question, LUMEN-13 building with a running turn.

- Before the click the feed lists LUMEN-13 and LUMEN-12.
- After a click on the LUMEN-12 card the inbox opens and the feed lists only LUMEN-12. The "filtered" badge shows, with its reason only in the tooltip.
- "Show everyone" brings LUMEN-13 back and also closes the inbox.

### Bug 2: the reported mismatch does not reproduce

| State | Header | Waiting on you | Tiles |
|---|---|---|---|
| Plan approval, no worker | 0 | 1 | Fury needs · LUMEN-12 |
| Planner asked questions, turn ended (the demo's question round) | 0 | 1 | Captain America queued · "LUMEN-12 · not running"; Fury idle |
| Planner asked questions, turn still running | 0 | 1 | same as above |
| No worker, activity within 10 min | 1 | 0 | Captain America busy · LUMEN-12 |
| No worker, activity older than 10 min | 0 | 0 | queued · "not running" |
| Worker assigned, turn not started | 1 | 0 | Bruce Banner busy |
| Closed, open `action-jarvis-` question | 0 | 1 | Fury needs |
| Blocked, turn running | 0 | 0 | Iron Man queued · "LUMEN-12 · not running" |

The busy tiles equal the header count in every state, because both read `isBusy`. Before #232 (d555232, merged Dec 9) a queued tile showed the bare story ID, which reads as active; #232 added "· not running".

## Root cause

- Bug 1: the inbox is `filterRole === 'approver'` (`openInbox`, `command-center/ui/app.js:288`). `renderFeed` (app.js:866) builds the feed from `visible()` (app.js:281), which applies `filterRole`. Six routes open the inbox, all by setting that filter: a waiting card (`openCard`), the "waiting on you" stat, the Fury tile, the tray's "Open inbox" button (app.js:813), a tray row's "Answer →" (app.js:805) and a desktop notification's click (app.js:331).
- Bug 2 remainder: `renderCrew` (app.js:335) puts each story on its `ownerOf` tile. `ownerOf` gives a story to its assigned worker's role before it checks open questions, so a question round leaves Fury's list empty. The "· not running" suffix follows `isBusy`, which is false for any blocked or waiting story, whatever its turn is doing.

## Settled decisions

1. The inbox never narrows the live feed: it keeps showing every story while the inbox is open. Clicking a crew tile other than Fury, or picking a repository, still narrows the feed and shows the "filtered" badge with its tooltip, as today. (Owner, `feed-filter`.)
2. Close the reported header/tile mismatch as fixed by #232, and fix the rest: Fury glows amber and lists every story waiting on the owner, and a tile says "waiting on you" or "blocked" instead of "not running". The header count stays as it is. (Owner, `crew-tiles`.)
3. Before and after is captured as screenshots from the staged demo. (Owner, `comparison`.)
4. No architecture diagram. (Owner, `diagram`.)
5. The fix sits in `renderFeed` and `renderCrew`, not in `openCard` or `ownerOf`. `openCard` would cover one of six routes into the inbox, and `renderFeed` covers them all; `ownerOf` also places cards, the Agents view and the detail panel's Owner row. (Planner.)
6. Each story on a tile carries its own suffix when it is not busy: "blocked" before "waiting on you" before "not running", the order a story card already uses (`story.blocked ? 'Blocked' : waiting ? 'Waiting on you' : ...`). A busy story, including one Jarvis is checking, keeps its bare ID. A story waiting on Jarvis is neither blocked nor waiting on the owner, so it keeps "not running", as today. Fury's own list shows bare IDs. (Planner.)

## Fix

### command-center/ui/app.js: renderFeed

Build the feed's story set with the role filter skipped when `filterRole === 'approver'`; the repository filter still applies. The badge's `narrowed` flag counts a role filter only when it is not `approver`, so the inbox alone shows no badge and no tooltip. `visible()`, the board, the toolbar chip and the inbox keep the approver filter unchanged.

### command-center/ui/app.js: renderCrew

- Fury's list is every story whose `ownerOf` is the approver, plus every other story where `waitingOnYou` is true, each once, in board order. Fury is `needs` when any listed story waits on the owner, as today. Keeping the `ownerOf` stories means a blocked `comparison-choice` story held for Jarvis, which the "waiting on you" stat does not count, stays on Fury's tile as it does today rather than vanishing from the crew row.
- Every other tile keeps its `ownerOf` stories and its busy, queued and idle states. Its line lists each story's ID with " · blocked", " · waiting on you" or " · not running" after each story that is not busy, chosen in that order.
- The header's "agents working" keeps reading `isBusy` through `renderStats`, unchanged.

## Acceptance criteria

1. The reproduction passes: with LUMEN-12 waiting on the owner and LUMEN-13 building, a click on the LUMEN-12 card opens the inbox, and the feed still lists both stories' events, with `#feed-filtered` hidden and its title empty.
2. The same holds when the inbox is opened from the "waiting on you" stat, the Fury tile, the tray's "Open inbox" button and a tray row.
3. With the inbox open, repository `acme/one` holding waiting story A and building story B, and `acme/two` holding waiting story C: picking `acme/one` lists A's and B's events and not C's, and shows `#feed-filtered` with its tooltip. (Red on `4fc294e`, which drops B.) A feed keyword or a picked story ID still shows `#feed-filtered` while the inbox is open.
4. A click on a crew tile other than Fury still narrows the feed and shows the badge with the tooltip "The board filter hides the other stories’ events here too. Clear it to see them." (the existing `feed-ui.test.mjs` test passes unchanged).
5. CARDQ-1 and WAITNAV-1 hold: the existing card.test.mjs tests for a waiting card opening the inbox and the inbox returning to the board when empty pass unchanged.
6. In a question round (planner assigned, turn ended, one open question), Fury's tile is `needs` and lists the story ID; Captain America's tile reads "<ID> · waiting on you"; the header shows "0" agents working and "1" waiting on you.
7. The same tile words hold when the planner's turn is still running during the question round.
8. A blocked story with a running turn shows "<ID> · blocked" on its role's tile.
9. A tile holding a running story followed, in the frame's order, by a waiting story is `busy` and reads "<running ID>, <waiting ID> · waiting on you".
10. Fury lists every story the "waiting on you" stat counts. The fixture holds a planner-assigned story with an open question (red on `4fc294e`), a closed story with an open `action-jarvis-` question and a story in plan approval, and Fury's line names all three while the stat reads 3.
11. The #232 test still passes unchanged: a running story's tile reads its bare ID, and an idle assigned story reads "<ID> · not running", with the header counting only running agents.
12. Amber stays the owner's colour (ADR 0011): no other tile gets the `needs` class.

## Test level

Fake DOM in `command-center/card.test.mjs`, which loads `app.js` and has board cards, the waiting stat, crew tiles and `#feed`. New tests for criteria 1, 2, 3, 6, 7, 8, 9 and 10 are red on `4fc294e`; 4, 5, 11 and 12 guard what stays. No browser test: the change adds no element and moves no layout. No e2e scenario: e2e runs no browser.

- Focused: `node --test command-center/card.test.mjs command-center/feed-ui.test.mjs command-center/header.test.mjs`
- Gate: `node affected-tests.mjs --e2e`, run detached.
- Mutation: Stryker cannot activate mutants in `command-center/ui`, so the changed lines in `renderFeed` and `renderCrew` are mutated by hand.

## Run decisions

- Before and after: yes (`comparison: true`). Screenshots from the staged demo, `node demo/run.mjs 4181 --no-open --pace 0`, driven by the DevTools-protocol script. Two screens: the live feed after clicking a waiting card with a second story present, and the crew row during a question round. The before reference is `4fc294e`, captured right after approval and before any code change. Files are named `<case>-before` and `<case>-after` in one folder.
- Architecture diagram: none.

## Out of scope

- The meaning of the header's "agents working" count, and `ownerOf`.
- The board-filter tooltip text, which stays accurate for crew-tile and repository filters.
- Parallel stories from issues 241 to 250; origin/main is merged before publishing and the tests rerun on the merged tree.

## Plan critique

Two Claude seats, given the same packet separately; cross-model sharing is not authorized, so no second provider reviewed the plan. Each finding was checked against the code.

- Both: criterion 3 passed on `4fc294e`, because the inbox already set the badge. It now needs a non-waiting story in the picked repository, whose events the base drops.
- Both: three more routes open the inbox (tray button, tray row, notification). The fix in `renderFeed` covers them; the root cause, decision 5 and criterion 2 now name them.
- Both: "Fury lists exactly the stories the stat counts" contradicted the Fix for a blocked `comparison-choice` story held for Jarvis. Criterion 10 now says "every story", and the Fix explains why that story stays on Fury.
- One seat: criterion 10's named cases already pass on base. The fixture now includes the planner-assigned waiting story.
- One seat: the per-story suffix on a Jarvis-held story. Decision 6 now says a checking story stays bare and one waiting on Jarvis keeps "not running".
- One seat: criterion 9 depended on fixture order; it now states the order.

## Context pack

### Files and entry points

- `command-center/ui/app.js`: `visible()` (line 281), `openInbox`, `openCard`, `renderFeed` (line 866), `renderCrew` (line 335), `ownerOf` (line 229), `isBusy`, `waitingOnYou`, the tray's "Open inbox" button and `announce`'s notification click.
- `command-center/ui/feed.js`: `feedEntries`.
- `command-center/card.test.mjs`: fake-DOM harness (`show`, `press`, `tile`, `withInbox`, `closeWaiting`); `command-center/feed-ui.test.mjs`; `command-center/header.test.mjs`.

### Rules that apply

- `AGENTS.md`: source files carry no comments; Stryker cannot activate mutants in `command-center/ui`, so changed lines are mutated by hand; stage new files with `git add`.
- Amber stays the owner's colour (ADR 0011).

### Commands

- Focused: `node --test command-center/card.test.mjs command-center/feed-ui.test.mjs command-center/header.test.mjs`
- Gate: `node affected-tests.mjs --e2e`, run detached.

### Similar earlier changes

- CARDQ-1 and WAITNAV-1: a waiting card opens the inbox; the inbox returns to the board when empty.
- #232 (d555232): the "· not running" suffix on a queued tile.
- CLOSEDQ-1: an open `action-jarvis-` question keeps a closed story waiting on the owner.

### Risks

- `card.test.mjs` shares module state across tests (filters, drafts); each test closes the inbox and clears the repository filter in `finally`.
- Fury's list must keep a blocked `comparison-choice` story held for Jarvis, which the "waiting on you" stat does not count.
