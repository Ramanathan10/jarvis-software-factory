# TIME-1: every story shows where its time went, split between agents working, waiting on you and idle

Work item: original issue 147. Branch `story/time-1-story-time-timeline`, base `9700aae`. Spec: `docs/specs/story/time-1-story-time-timeline.md`.

## Problem

The Command Center shows where a story is and when it started, not how its time was spent. An owner must read the event feed to tell six hours of agent work from one hour of work and five of waiting. Across 48 merged stories (386 hours), about 39% waited on the owner, 36% had an agent turn running and 24% was neither. The store records the times; nothing shows them.

## Settled decisions

1. `t-states`: "Yes: agents working, waiting on you, and idle".
2. `t-wait`: "Yes: plan approval or any open question, action questions included".
3. `t-merge`: "No: show it as the PR ready to merge step, not as waiting on you".
4. `t-blocked`: "No: blocked time counts only while a question that counts is open".
5. `t-comparison`: "No: the step itself does not count".
6. `t-overlap`: "Waiting on you wins".
7. `t-steps`: "Phases".
8. `t-place`: "Detail window, Track rows and Archive rows".
9. `t-end`: "The merged event; nothing after it counts".
10. `r-jarvis`: "Yes: a Jarvis turn counts as agents working".
11. `r-turn-end`: "End it at the worker's release, unmarked". With neither an end nor a release, the turn ends at the story's next worker assignment, or at the end of the bar.
12. `r-no-turn`: "Agents working, from assignment to release" for an assigned worker with no recorded turn.
13. `r-mixed`: "One segment per step run, with its parts inside in time order".
14. `r-thin`: "At least 4 pixels each, otherwise to scale".
15. `r-focus`: "One Tab stop per bar, arrow keys between segments". Home and End go to the first and last. Enter in a row's bar opens the story. After a redraw, focus returns to the same segment.
16. `r-readout`: "In the totals line beside the bar", while pointing at or focusing a segment.
17. `r-look`: "As described, with the legend above the Track and Archive rows too". Described: agents working is solid in the step's role colour; waiting on you is amber with diagonal stripes; idle is an empty bar with a line along its top and bottom; the detail window also has the legend.
18. `r-duration`: "The page's format, with "<1m" under a minute".
19. `r-totals`: "The totals line replaces "Running" on Track rows". Plan feedback: "Add the share to the totals line, so it reads "6h 29m total · 2h 40m waiting on you (41%)"." The line carries the "Started ... updated ..." tip on Track rows.
20. `r-names`: ""Where the time went", and the event list becomes "Events"". The section sits under the story's brief.
21. `r-compute`: "The server works them out and sends them with each story".
22. `r-live`: "The bar and its totals only" update in an open detail window.
23. `r-docs`: "The ADR and the README paragraph".
24. `t-baa`: "Yes: a recording, so the growing bar is seen". `r-record`: "Yes, as described".
25. `t-diagram`: "Yes: how step times flow from the story events to the bar".
26. Planner-settled, small enough to overrule here: a story with no readable history shows no bar; an unknown phase shows its raw name in the muted colour; a `turn-ended` after a release is that turn's end (ADR 0036); focus falls back to the last segment when its own is gone; a focused segment's text returns when the pointer leaves another; arrow keys stop at the ends; kinds with no time are left out of a segment's text; the Track legend stays visible on narrow screens; the page code is `ui/timeline.js` and the server code `timeline.mjs`.
27. Planner-settled share details, small enough to overrule here:
    - Waiting time out of the total, idle included, from unrounded times.
    - Rounded down to a whole percent, as minutes are, so "(100%)" means all of it. A wait under 1% reads "(<1%)".
    - No wait reads "0m waiting on you (0%)": a duration of exactly nothing is "0m", anything above it under a minute "<1m".
    - A total of nothing, as when a story is just created, has no share: "0m total · 0m waiting on you".
    - Segment text has no share.

## Design

### command-center/timeline.mjs (new, server)

`timelineOf(events)` is pure. It takes a story's history in any order and returns `null` for an empty one, else:

`{ start, end, steps: [{ phase, at, parts: [{ kind, at }] }] }`

- Times are the events' ISO strings. Each step and part runs to the next one's `at`; the last runs to `end`. `end` is the first `merged` event's time, or `null` while the story has none. Nothing at or after `end` adds a step or part.
- A step starts at the first event, and at each event whose `phase` differs from the previous event's. An event earlier than the one before it counts as the same moment, so no length is negative.
- `kind` is `waiting`, `working` or `idle`, tested in that order:
  - `waiting`: the phase is `approval`, or `question` events so far outnumber `answer` events so far.
  - `working`: a worker turn or a Jarvis turn is running, or a worker that records no turn is assigned.
  - `idle`: anything else, such as blocked, ready-to-merge or before-and-after-decision time.
- A worker turn runs from `turn-started` to the `turn-ended` of the same `worker.id` that follows it before that worker's next `turn-started`. That end wins even when a release or a phase change comes first (ADR 0036). Without one, decision 11 applies.
- A Jarvis turn runs from `jarvis-turn-started` to the next `jarvis-turn-ended`.
- A worker id with no `turn-started` is working from `assign-worker` to `release-worker`, else to the next `assign-worker`, else to the end.
- Neighbouring parts of one step with the same kind join. Parts and steps of no length are dropped, except the last one of a running story.

### command-center/console-service.mjs

- `shown()` adds `timeline` to each story. Results are kept by story and revision, so history is read only when the revision changes; stories gone from the snapshot are dropped.
- A story whose history cannot be read (cleared between the two reads, say) is sent with `timeline: null`; the frame does not fail.
- No time of "now" enters the frame, so an unchanged story still sends a beat.
- The asset map gains `/timeline.js`.

### command-center/ui/timeline.js (new, page)

Pure functions, no DOM, as `feed.js` is:

- `duration(ms)`: the page's format, "<1m" above nothing and under a minute, "0m" for nothing.
- `measure(timeline, now)`: the total, the time per kind, and for each step its length, its parts with lengths, and its time per kind, with `now` standing in for a `null` end. The total sums the part lengths; a `now` before the last part's start (page clock behind the server's) gives it no length, so waiting never exceeds the total.
- `share(part, total)`: "41%", "<1%" and so on by decision 27; empty for a total of nothing.
- `totalsText(measured)` and `stepText(label, step)`. The first follows decisions 19 and 27. The second reads "Planning 2h 10m: agents working 40m, waiting on you 1h 20m, idle 10m" and leaves out a kind with no time.
- `nextIndex(key, index, count)` for Left, Right, Home and End, stopping at the ends.

The page works out the share: a running story's changes with "now", which never enters a frame.

### command-center/ui/app.js

- `timeBar(story)` builds the bar from `story.timeline`; with none it returns nothing.
  - The bar is a `role="group"` named "Where the time went" plus the totals text. Each segment is a `role="img"` with its `stepText` as `aria-label` and the step's `data-role`.
  - One segment has `tabindex="0"`, the rest `-1`; arrow keys, Home and End move it. Other keys pass through, so Enter reaches the row.
  - Segment and part widths are `flex-grow` by length.
  - Hover and focus put the segment's text in the totals line; leaving restores the totals (decision 26).
- `timeLegend()` lists "Agents working", "Waiting on you" and "Idle", each with its swatch.
- `renderTrack`: the bar and totals line (replacing `time.elapsed`) in the row, the legend in the head.
- `renderArchive`: the same, without the replacement.
- `openDetail`: a "Where the time went" section after the brief, with the bar, totals line and legend; "Timeline" becomes "Events" (class `timeline` unchanged). A story with no timeline has no section.
- `renderBoard` and the detail section keep the focused segment: they note the bar and index before a redraw and focus it again after (decision 26).
- On a frame, an open detail window whose story's `timeline` changed redraws that section only. A window showing the plan reader or closed is left alone.
- `tick()` grows the last segment and its last part, and refreshes the totals with their share, segment text and labels, for each drawn bar with a `null` end. It does not rebuild nodes, so focus and hover stay.

Existing page-test stubs have no `activeElement`, so the code reads it with `?.`.

### command-center/ui/app.css

The bar, 4 pixel minimum segments, visible focus, stripes for waiting, outline for idle, the legend, the totals line. The `.track time.elapsed` rules go. At narrow widths the Track legend stays visible.

### docs/adr and mission-console/README.md

- ADR `0039-a-story-shows-where-its-time-went.md` (next free number checked when written, #131) and its row in `docs/adr/README.md`: the three kinds and their order, what does not count as waiting, the end at the merge, how turns without an end and workers without turns are read, the share's rules, and why the server computes boundaries with no "now".
- `mission-console/README.md`, a paragraph after "Clear shipped stories": "**Where the time went.** Each story's detail window, Track row and Archive row show a bar of its time from creation to now, or to the recorded merge. Each segment is one run of a phase. Inside it, agents working is solid, waiting on you is striped and idle is outlined. Waiting on you means plan approval or any open question. The line beside the bar gives the total time, the time waiting on you and its share of the total. Older worker turns with no recorded end are taken to end at the worker's release (ADR 0039)."

### Unchanged

`store.mjs`, `roles.mjs`, the Jarvis phase table, worker starts, decision delivery, Jarvis waking and the legacy page, so the lifecycle and delivery models and the phase-end files need no change.

## Acceptance criteria

1. A running story's Track row and detail window show a bar from creation to now. A closed story's Archive row and detail window show one from creation to the `merged` event. A merged story in `retro` or `lessons` shows a bar and totals that stopped at the merge.
2. Segments follow the order of the story's phases, and a phase it returned to appears each time.
3. Waiting on you is exactly plan approval or an open question, action questions included, and wins over a running turn. Ready-to-merge, blocked and before-and-after-decision time with no question open is not waiting on you.
4. Agents working covers worker turns, Jarvis turns and assigned workers with no turn; turns without a recorded end follow decision 11; a turn whose end is recorded after its release runs to that end.
5. The three kinds differ by fill: solid, striped, outlined. A legend names them in the detail window and above the Track and Archive rows.
6. Pointing at or focusing a segment shows its step name, duration and time per kind in the totals line; leaving restores the totals. The same text is the segment's accessible name.
7. Each bar is one Tab stop. Left, Right, Home and End move between segments. Enter on a row's segment opens the story. Focus survives a row redraw and a detail bar redraw.
8. Every segment is at least 4 pixels wide in a real browser, for a story with 49 steps.
9. The totals line, share included, reads as in decisions 19 and 27 in all three places and in the bar's accessible name; a merged story's share stops at the merge. A Track row no longer shows "Running".
10. With no reload, a running story's bar and totals grow each second, its share follows them, and a new step or kind appears on the next frame, on Track and in an open detail window. Nothing else in the open window is redrawn.
11. With no new event, `/events` sends beats and no `stories` frame, and history is not read again.
12. A story whose phase is unknown, whose turns have no end, or which has no readable history still opens; the bar shows what its history supports.
13. The detail window's event list is headed "Events".
14. The ADR, its index row and the README paragraph above exist. ADR 0010 says "event details" where it says "timeline details".
15. `/timeline.js` is served, and `ui/timeline.js` is in the file lists of `no-html.test.mjs` and `ui-lint.test.mjs`.

## Test level

Mostly unit, because the rules are pure. Tests written first:

- `command-center/timeline.test.mjs`: `timelineOf` for each rule in criteria 1 to 4 and 12, including a turn ending after its release, a phase returned to, two questions with one answered, events out of order in time, and a merge during the retro.
- `command-center/timeline-ui.test.mjs`: `duration`, `measure`, `share`, `totalsText`, `stepText`, `nextIndex`. Share cases: the owner's example; 41.9% gives 41%, 99.9% gives 99%, all waiting 100%, 0.4% "<1%", exactly 1% "1%"; no wait; a total of nothing; unrounded times; idle in the total; a page clock behind the server; none in `stepText`.
- `command-center/console-service.test.mjs`: criteria 11 and 15, and the unreadable-history case of 12.
- `command-center/timeline-page.test.mjs`, with the DOM stub: criteria 1, 5 (legend), 6, 9, 10 (a frame and a tick), 13. The share is read in all three places; a tick raises it while waiting on you and lowers it after the answer.
- `command-center/timeline.browser.test.mjs`, in the pattern of `question-card.browser.test.mjs` (skips without Chrome or Edge): criteria 5 (computed fills differ), 7, 8, and 10 for focus kept across a frame.
- A documentation test for criterion 14, in the style of `lesson-pr-docs.test.mjs`.

Commands:

- Focused: `node --test "command-center/timeline*.test.mjs"`.
- Neighbours: the command in the context pack.
- Full: `node --test`, with a limit above 10 minutes (the scout's baseline run was stopped there). Then `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

## Run decisions

**Before and after: yes, a recording** (`t-baa`, `r-record`).

- Method: one clip before and one after, the same path in each: a running story on Track, its detail window, an archived story on Archive, its detail window.
- The after clip also shows, with no reload, the running story's bar growing, passing from agents working to waiting on you when a question is posted, and the keyboard moving between segments. The running story is seeded as a few minutes old; the clip is about 30 seconds.
- Environment: a throwaway Command Center (`node command-center/serve.mjs <free port>`) with temporary `AI_SDLC_HOME` and `AI_SDLC_CONSOLE_DB` and a seeded database, in headless Chrome, encoded with ffmpeg. Past event times are set in that temporary database only. Never port 4174 or the live database.
- Before reference: `9700aae` in the same setup, captured right after approval.

**Architecture diagram: yes** (`t-diagram`). Scope: how step times flow from the story events to the bar.

## Out of scope

- Totals or averages across stories, token or cost figures, and exports (the issue).
- Time after the merge, and bars on the Lanes and Agents cards.
- Hiding the before-and-after decision step (#26), and the general asset-map test (#107).
- The legacy Mission Console page.

## Plan critique

Plan feedback (event 8430) is addressed in decisions 19 and 27, criteria 9 and 10, the ADR, the README and the tests.

Not run across models: the profile does not authorize cross-model sharing. The turn rules were checked read-only against live history instead (counts in `r-turn-end` and `r-jarvis`).

## Context pack

Story TIME-1, GitHub issue #147. Scouted at `9700aae` (origin/main). Counts come from a read-only query of the live story database on 2026-11-30: 49 stories that still have history, 48 of them merged. Nothing here decides a product question; those are listed under Risks for planning.

### Files and entry points

Where time is recorded

- `mission-console/store.mjs`
  - `record()` stamps every event with `at`, `type`, `phase` (the phase after the event), `revision`, `detail`, and `worker`, `question` (answers only) and `by` when present. A step starts at the first event whose `phase` differs from the previous event's. Every live event has a phase.
  - `addQuestion` and `answerQuestion` keep no times on `story.questions`; the times are only on the events.
  - **Owner question waits are exact from events alone.** The store accepts an answer only for an open question, and nothing removes a question, so open questions at any moment = `question` events so far minus `answer` events so far. No ids are needed. (All 589 live answers match a question through the `request` column, but `history()` does not return `request`, `question` events never carry their id, and only 8 answers carry one, because STALL-1 added it.)
  - Approval wait runs from the `plan` event to `approve` or `plan-feedback`. The `comparison-choice` wait runs from entering the phase to the `comparison-choice` event.
  - `snapshot()` uses `withHistory(story, 40)`: newest 40 events, plus `createdAt` (falls back to the first event's time, then `updatedAt`). `handover` carries 10. `history(id)` returns all, newest first. Rows are indexed by story and seq; the whole table (7830 events, 3.3 MB) reads in about 9 ms.
  - `merged` sets `story.retro.mergedAt` only since RETRO-2; older stories have only the event.
  - Worker turns: `turn-started`, `turn-ended`, `keepTurn` / `releasedWorker`. Jarvis turns: `jarvis-woken`, `jarvis-turn-started`, `jarvis-turn-ended`.
- `mission-console/roles.mjs`: `phases` (19, each with role, label, Command Center lane, Mission Console lane) and `lanes(table, at)`. `/api/meta` sends both to the page.
- `command-center/console-service.mjs`: `shown()` builds the stories for `/events` and `/api/stories`, adding `worker.ran` and the annotation. `startServer` polls every second and sends a `stories` frame only when its text changed, otherwise a `beat`. `GET /api/history?story=`. The asset map lists every page module. CSP allows same-origin scripts and styles only.
- `command-center/serve.mjs`: `annotate` supplies `waitingOnJarvis` live. It is not stored, so history shows Jarvis only through the `jarvis-*` events.

Where it would show (`command-center/ui/`)

- `app.js`: `elapsed(from, to)`, `waitingOnYou`, `openQuestions`, `isBusy`, `phaseLabel`, `mergedAt`, `storyCard`, `renderTrack` (elapsed since `createdAt`), `renderArchive`, `openDetail` (fetches `/api/history` only for a `closed` story), `render()` with `changed()` signatures, `tick()` every second (updates `time[data-at]` and `time[data-since]`).
- `openDetail` draws once. Later frames do not redraw it, so an open window does not update today.
- `app.css`: `.track`, `.steps`, `.timeline`, `.archive-row`, the `--role` colours, the `prefers-reduced-motion` block. `index.html`: the `#detail` dialog.
- `feed.js`, `attention.js`, `jarvis.js`: pure modules with their own unit tests, the pattern for new logic.

`mission-console/console.mjs` is the legacy Mission Console page. The issue names the Command Center; ARC-1 left the legacy page unchanged.

### Rules that apply

- `AGENTS.md`: no source comments (`comment-ratchet.mjs`); a reason code cannot show goes in an ADR under `docs/adr/` with a row in `docs/adr/README.md`; no package dependencies; store and Command Center harness-neutral; no personal or work details (`private-details.test.mjs`); never commit a database or profile; say "the owner", never a name.
- Changing `store.mjs` or the phases in `roles.mjs` requires the lifecycle model check (`.agents/skills/verify-story-lifecycle/SKILL.md`). Changing how a phase ends, or the Jarvis phase table, means changing every file `AGENTS.md` lists for it. Reading timings from existing events needs none of that.
- Worker starts, decision delivery and Jarvis waking are separate checked areas (`verify-decision-delivery`, `e2e/run.mjs`). Nothing in the issue needs them.
- Page rules (ADR 0010): build nodes with `el()` and text, never HTML; never `list.length && el(...)`. `no-html.test.mjs` and `ui-lint.test.mjs` hold explicit file lists, so a new `ui/*.js` file joins both and the asset map (#107).
- `el()` sets `style` through `cssText`, as the card meter does.
- `CONTRIBUTING.md`: one change per pull request, with tests and a screenshot for a visible dashboard change. LF, 2 spaces (`.editorconfig`). There is no `.cursor/rules`, `CLAUDE.md` or Copilot instructions file.
- Profile: required gates `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Declined: lint, typecheck, build, dependencies, static analysis, mutation. Required pipeline `Tests` (Windows, macOS, Linux; also runs `node e2e/run.mjs`). Review bot none. Cross-model sharing not authorized. Implementation level full, review round limit 3. Before and after and architecture diagram are both `ask`. Spec: `docs/specs/story/time-1-story-time-timeline.md`.
- Team rule: reply to every pull request comment before resolving it.

### Commands

- Focused: `node --test command-center/<new-module>.test.mjs`
- Neighbours: `node --test command-center/archive.test.mjs command-center/card.test.mjs command-center/feed-ui.test.mjs command-center/no-html.test.mjs command-center/ui-lint.test.mjs command-center/console-service.test.mjs`
- Real browser: `command-center/question-card.browser.test.mjs` finds Chrome or Edge, or `CHROME_PATH`, and skips without one. It is the existing pattern for checks the DOM stub cannot make.
- Full: `node --test` (prints `ℹ pass N` / `ℹ fail N`). End to end: `node e2e/run.mjs`.
- Baseline: incomplete. The scout's full run at `9700aae` was stopped by a 10-minute background limit after 747 passing lines and no failing line. Why it ran past 10 minutes was not investigated. The `Tests` workflow for `9700aae` had no conclusion yet. Allow a longer limit.
- Page by hand: `node command-center/serve.mjs <port>` with `AI_SDLC_HOME` and `AI_SDLC_CONSOLE_DB` set to temporary paths. Never the owner's Command Center (port 4174) or the live database. `jarvis.mjs demo` serves the legacy page, and the profile's default verification environment (`npm run dev`, port 3000) does not exist in this repository.

### Similar earlier changes

- FEED-1 (`b9da63c`): pure `ui/feed.js`, unit test, DOM test, asset-map entry. Closest shape.
- ARC-1 (`ddcdcec`, ADR 0021): Archive tab, `/api/history`, detail window with full history.
- FAIL-1 (`d7508be`): one fact shown on card, track row and window.
- OWN-1 (`26b6c9c`) and BAA-1 (`97d775b`): who holds a story, and when `comparison-choice` waits on the owner.
- TURN-1 (`4f3346c`, ADR 0036): a released turn records its end. STALL-1 (`285114a`): `question` on `answer` events. RETRO-2 (`cb0ffc5`): `retro.mergedAt`. LPR-1 (`423b5c6`): the `lessons` phase after a merge.

### Risks

Questions for planning

1. What counts as waiting on the owner. The board's rule is `approval`, an open question, or `comparison-choice` with no Jarvis hold. Undecided: `blocked`; `merge` (the board says "waiting on reviewer approval and merge"); and `action-*` questions (41 of 589 answers). Jarvis recorded 41 of the 61 `comparison-choice` events (#26 wants that step hidden).
2. A third state. The issue names agent work and owner wait. Stories also sit with neither: CI, Jarvis, blocked, between turns. Single gaps between events reach 11.4 hours.
3. Both at once. A turn can run while a question is open (about 4.6 hours across live history, an estimate that treats a release as the turn's end). Which wins on the bar?
4. Agent work is not exact for old stories: 746 `turn-started` against 170 `turn-ended`. Before TURN-1 a released turn left no end; `release-worker` is the nearest mark. Question and approval waits have no such gap.
5. Where the bar ends. The `merged` event follows Hawkeye's first merged observation by under a minute in most stories and by up to 112 minutes. Events after the merge (retro, lessons) run up to 8.2 hours and can include owner questions: on the bar or not? A merged story in `retro` or `lessons` is not yet in the archive.
6. Steps by phase (19) or by lane. Merged stories have 14 to 50 phase runs, and roughly a third last under a minute, so some segments are too thin to see or focus. Lanes merge neighbouring phases.
7. Where the bar sits: card, track row, archive row, detail window, or several.

Technical

8. Reach. The snapshot's 40 events fall short of the 87 to 309 that merged stories have, and the page fetches full history only for closed stories. Every story's bar needs boundaries computed on the server or a history read per story.
9. Live growth. `now` inside an `/events` frame would change every second, defeat the dedupe and redraw the board, losing focus on a segment. Boundaries in the frame with `tick()` growing the last segment avoids that; with proportional widths every segment changes each tick.
10. Cost. The daemon calls `snapshot()` often, so full history inside `withHistory` would run on all those calls. `shown()`, cached by story revision, is an alternative.
11. Keyboard. Cards, track rows and archive rows are focusable and open the detail on Enter, so a focusable segment inside one needs its own handling. A `title` alone does not reach keyboard users.
12. Names. The detail window already has a "Timeline" section (the event list) with class `.timeline`. `elapsed()` shows "0m" under a minute.
13. Test rig. Page tests use a hand-built `Node` and `document` stub copied into each file; it supports only simple selectors.
14. Odd data: `createdAt` may be absent (fallback exists), a phase may be unknown to the table (the page shows its raw name), and a cleared story's events are gone.
15. Parallel work. 0039 is the next free ADR number at `9700aae`, and numbers clash between parallel stories (#131). #26, #139 and #16 concern the same dashboard. No pull request was open when scouted.
