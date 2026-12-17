# MEDIA-1: Owners view each before beside its after, as images, videos or text, inside the Command Center

Work item: none (console story MEDIA-1). Branch `story/media-1-view-before-after-media`, base `064960f`. Spec: `docs/specs/story/story/media-1-view-before-after-media.md`.

## Problem

A story's before-and-after captures show only as a flat list at the bottom of the detail window's Evidence section (`command-center/ui/app.js` `evidenceItem` :869, `openDetail` :937), in registration order with documents mixed in. Nothing pairs a before with its after, so the owner matches them by caption (WAKE-1: 6 befores, then 12 afters). Images open the raw file in a new tab. A capture registered again leaves its old entry listed, and a changed or missing file shows as a broken image. Text captures (command output saved as .txt or .md) are bare links. The inbox question that asks the owner to accept the comparison carries no way to see the captures. This affects the owner every time a story reaches the comparison phase, and when they look back at a shipped story in the Archive.

## Settled decisions

1. viewer-placement: side-by-side pairs in the detail window, click to enlarge in-app.
2. pairing: by file name and caption in the Command Center, no store change.
3. superseded: show only the newest entry per file path.
4. missing-file: one message for missing or changed, with the file name.
5. inbox-compare: a "View before and after" button on comparison-phase question cards.
6. video-controls: native controls only, sized to fit.
7. formats: keep the six (.png, .jpg, .jpeg, .webp, .mp4, .webm).
8. size-cap: no size limit.
9. card-archive: no change to the card and the Archive row.
10. run-before-after: screenshots on a seeded throwaway Command Center.
11. run-diagram: no architecture diagram.
12. text-captures: pair text captures side by side as text too.
13. compare-button-text: show the button when the story has any before or after capture, including text (replaces compare-button-visibility, which limited it to images and video).
14. enlarged-view: enlarged capture with a before/after swap for pairs.
15. duplicate-names: the newest capture takes the pair, the older shows as single.
16. text-render: plain monospace text for every text capture.
17. text-which-documents: documents whose caption starts with Before or After.
18. text-diff: highlight added and removed lines in each half.
19. diff-granularity: whole lines, with a - or + margin sign and a colour.
20. diff-whitespace: ignore line endings and trailing spaces, compare the rest exactly.
21. diff-large: highlight up to 2,000 lines per side; above that show "Too long to highlight differences."
22. Settled by the planner without asking, open to the owner's comment: a before and an after pair only when they are the same type (image, video or text); a pair keeps the position of its earlier member's registration.
23. Settled by the planner without asking, open to the owner's comment, refining 17: a caption that starts "Before and after", "Before-and-after" or "After versus" is a summary, not a capture, and stays a link. The text-which-documents question said summaries stay links; the plan critique found NAV-1, ADM-1, CTX-1 and MODELS-1 `comparison.md` and TIME-1 `time-1-difference.md` captions start that way.

## Design

### command-center/ui/evidence.js (new)

A pure module, imported by `app.js` and by Node tests, in the pattern of `timeline.js`. It holds no comments (comment ratchet).

- `captureType(artifact)`: `image` for .png/.jpg/.jpeg/.webp, `video` for .mp4/.webm, `text` for a `document` (.md/.json/.txt), else null.
- `sideOf(artifact)`: `before` or `after` from kind `before`/`after`; otherwise from a caption starting with Before or After, any case, after leading spaces, except the summary starts in decision 23; else null. A `document` gets a side only from its caption.
- `pairEvidence(artifacts)`: keeps the last-registered entry for each path (decision 3); a capture is an image or video, or a document with a side (decision 17). A capture with a side gets a key: its type, its folder name and its file name, lower-cased, extension removed, every "before" and "after" removed, runs of `-`, `_`, `.` and spaces collapsed to one `-`, then `-` trimmed from both ends (so `reproduction-output.txt` and `reproduction-output-after.txt` pair, and `before-board` pairs with `board-after`). For each key, the newest before and newest after form a pair; older ones of the same key and side become singles (decision 15). Returns `{ pairs: [{ before, after }], singles: [...], documents: [...] }` in registration order, where `documents` are the documents that are not captures (context pack, design, summaries).
- `lineDiff(before, after)`: splits on `\r?\n` and drops one final empty line on each side (a missing final newline is a line-ending difference), compares lines with trailing spaces and tabs removed (decision 20), and returns for each side the lines with a `removed` or `added` flag from a longest-common-subsequence diff. Returns null when either side has more than 2,000 lines (decision 21).

### command-center/ui/app.js

- The Evidence section becomes a "Before and after" section (`id="evidence"`): one row per pair (before left, after right, each with its caption), then single captures, then the other documents as links, as today. It shows when the story has any artifact.
- Images and videos keep `/api/media` sources and lazy loading; videos keep native controls (decision 6). An image or video `error` event replaces the element with "Capture unavailable or changed since it was registered." and the file name (decision 4).
- A text capture is fetched through `/api/media` once per story and artifact id (a `Map` shared by both renders of a closed story, whose `openDetail` runs again with its history), each pane filled from its own closure, and shown as plain monospace text (decision 16). A failed fetch shows the same message. For a text pair whose both fetches succeed, `lineDiff` marks removed lines in the before and added lines in the after, each with a `-` or `+` margin sign (decisions 18, 19); a null result shows both texts unmarked with the note "Too long to highlight differences."
- Clicking an image, or the "Enlarge" button under a video or text pane (so play, seek and text selection do not open it), opens a viewer dialog above the detail window: the capture at the size of the browser window, its caption, a close button, and for a pair a "Show before" or "Show after" button that swaps to the partner in place (decision 14). Escape and a click on the backdrop close it.
- The question card of a story in phase `comparison` gets a "View before and after" button when `pairEvidence` finds any capture with a side (decision 13); it opens the detail window scrolled to `#evidence`. `decisionKey` (`app.js` :971) gains whether the story has such a capture, so the card re-renders when the first capture arrives after the question. No change to the story card or the Archive row (decision 9).
- `evidenceItem` is removed; DOM is built with `el`, no `innerHTML` (`no-html.test.mjs`, `ui-lint.test.mjs`).

### command-center/console-service.mjs and the UI file lists

- `console-service.mjs`: an `/evidence.js` row in the `assets` map (:19); without it the module import fails and the page does not load.
- `no-html.test.mjs` and `ui-lint.test.mjs`: add `command-center/ui/evidence.js` to their `files` lists.

### command-center/ui/app.css and command-center/ui/index.html

- `app.css`: a two-column grid for pair rows (one column under 560 px), images and videos at `max-width: 100%`, text panes with a height cap and their own scroll, removed and added line colours, the viewer dialog. The `style="max-width:100%"` attribute goes, since CSP is `style-src 'self'`.
- `index.html`: the viewer `<dialog id="viewer">`.

### mission-console/README.md

Line 143, the `artifact` row: "The dashboard renders images and videos from registered paths." becomes "The Command Center takes each capture's side from its kind or a caption starting Before or After, pairs a before with the after of the same file name, and shows images, videos and text captures (a `document` whose detail starts with Before or After) side by side in the story's detail window."

## Acceptance criteria

1. In the detail window of a story with a before and after image whose names differ only by "before"/"after", the two show in one row, before left and after right, each with its caption.
2. WAKE-1's shape (6 befores, 12 afters, 6 of them the same paths registered again) shows 6 pair rows and no superseded entry.
3. A before and after whose keys do not match, a capture with no side, and a diagram show as singles below the pairs; context packs, other documents without a Before/After caption, and summaries captioned "Before and after", "Before-and-after" or "After versus" stay links below those.
4. Two afters with the same key: the newer is in the pair, the older is a single.
5. A text before and after (`.txt` or `.md`, caption starting BEFORE/AFTER) show side by side as monospace text, with removed lines marked `-` in the before and added lines `+` in the after.
6. Texts that differ only in CRLF versus LF, trailing spaces or a final newline show no marks; a change of indentation is marked.
7. A text side over 2,000 lines shows unmarked with "Too long to highlight differences."
8. A capture whose file was deleted or changed after registration shows "Capture unavailable or changed since it was registered." and its file name, for an image, a video and a text capture, once it is scrolled into view.
9. Clicking an image, or the "Enlarge" button of a video or text pane, opens the viewer; pressing a video's play control does not. The viewer opens at window size with its caption; on a pair, "Show after" swaps to the after in place and "Show before" swaps back; Escape closes the viewer and leaves the detail window open.
10. A question card of a story in phase `comparison` with at least one capture with a side shows "View before and after", which opens the detail window at the section; a comparison story with none, and a story in any other phase, show no button; a capture registered after the question makes the button appear without a reload.
11. The story card and the Archive row are unchanged; the Archive's detail window shows the new section, and each text capture is requested once.
12. A video pair plays with native controls inside its half of the row.
13. `GET /evidence.js` answers 200 with a JavaScript type, and the page loads with it.
14. `mission-console/README.md` line 143 carries the sentence given under Design; `node --test` passes, including `no-html.test.mjs`, `ui-lint.test.mjs` and the comment ratchet.

## Test level

- Unit, first: `command-center/evidence.test.mjs` imports `./ui/evidence.js` and checks `captureType`, `sideOf`, `pairEvidence` on shapes from CARD-1, WAKE-1, PROF-1, FEED-1, QFMT-1, BODY-1 and TURN-1 (criteria 1 to 4), with expected results stated per shape: WAKE-1 6 pairs; RETRO-1 `reproduction-output` 1 pair; NAV-1 `comparison.md` a document; TURN-1 `before-073e06e.txt`/`after-410d2e8.txt` 2 singles (commit ids differ, the accepted miss from round 1); QFMT-1 `after-question-card-c9e6a18` a single beside the first after's pair. `lineDiff` for equal, added, removed, changed, CRLF, trailing-space, final-newline, indentation, 2,000-line and 2,001-line inputs (5 to 7). Red before the module exists.
- Browser: `command-center/evidence.browser.test.mjs`, in the pattern of `question-card.browser.test.mjs` (headless Chrome or Edge over DevTools, its own port and database), seeds, by inserting events directly as `timeline.browser.test.mjs` does, a story with an image pair, a video pair, a text pair, a 2,001-line text pair, a changed file and a deleted file (registered, then touched or removed); a comparison-phase story whose question comes before its first capture; and a closed story for the Archive (criteria 1, 5, 7 to 12). Failure checks scroll each capture into view.
- Contract: a `console-service.test.mjs` test that `/evidence.js` is served, like the `/timeline.js` one at :788 (criterion 13).
- Text: a check in `evidence.test.mjs` that `mission-console/README.md` holds the new sentence (criterion 14).
- Focused: `node --test command-center/evidence.test.mjs command-center/console-service.test.mjs command-center/evidence.browser.test.mjs command-center/no-html.test.mjs command-center/ui-lint.test.mjs`. Full: `node affected-tests.mjs`; CI runs `node --test` and `node e2e/run.mjs`.

## Run decisions

- Before and after: screenshots (run-before-after). Environment: a throwaway Command Center on its own port and database under a scratch `AI_SDLC_HOME`, never port 4174 or the live database, seeded with copies of CARD-1 (image, video and text pairs) and WAKE-1 (superseded afters). Screens: each story's detail window at the evidence section; after only, the viewer with a swap. Before reference: `origin/main` `064960f`, captured right after approval and before any change.
- Architecture diagram: none (run-diagram).

## Out of scope

- The store, `/api/media` and the `artifact` event: unchanged (decisions 2, 8). The only server change is one static asset row. No e2e scenario, since no decision or worker-start route changes.
- The skills (`skills/jarvis`, `skills/ai-sdlc`, `skills/before-and-after`) and how workers register evidence.
- The old Mission Console page (`mission-console/console.mjs`), the story card and the Archive row (decision 9).
- Issue #55, queued behind earlier stories.

## Plan critique

Two seats of one provider (Claude, general-purpose subagents), each given the plan, the context pack and the repository separately; cross-model review is off in the profile, so no second provider reviewed the plan. Findings, each checked against the code, and what changed:

1. Both: `evidence.js` would 404, since `console-service.mjs` serves a fixed `assets` map, breaking the page; `no-html` and `ui-lint` check fixed file lists. Confirmed. Added the asset row, the file-list entries, a contract test and criterion 13.
2. Both: a click handler on a video or text pane fires on play, seek or text selection. Added "Enlarge" buttons for video and text; criterion 9.
3. Both: the key kept leading or trailing separators, so RETRO-1 `reproduction-output` and `before-board`/`board-after` miss. Added the trim.
4. Seat 2: summary documents captioned "Before and after..." would become captures. Confirmed in the live data. Decision 23, criterion 3.
5. Both: a final newline difference would be marked, and a 2,000-line file with one would count 2,001. Drop one final empty line; criterion 6.
6. Both: the inbox button could stay missing because `decisionKey` ignores artifacts. Added capture presence to the key; criterion 10.
7. Seat 2: a closed story renders twice, fetching each text twice. Shared fetch cache; criterion 11.
8. Seat 1: the browser test seeded no closed story and no over-limit text; lazy images fail only when scrolled into view. Seed both; scroll before checking.
9. Seat 1: TURN-1 and QFMT-1 expected results were unstated, and the README sentence overstated caption pairing. Stated each shape's expected result; reworded the README sentence to say the caption sets the side.

## Context pack

### Files and entry points

- `mission-console/store.mjs:278-300`: `artifact` event. Kinds `before`, `after`, `diagram`, `recording`, `document`. Path must be absolute and exist; media must be nonempty .png/.jpg/.jpeg/.webp/.mp4/.webm with **no size cap**; documents .md/.json/.txt up to 1 MiB. Stores `{id: key, kind, caption, path: realpath, size, mtimeMs, at}`. Requires the current `assignment`. Re-registering appends; nothing replaces or removes an earlier entry. `store.artifact(story, id)` at `:628` looks one up.
- `mission-console/media.mjs`: `mediaTypes`, `documentTypes`, `sendMedia`. Serves only a registered artifact by story and id, so there is no path from the request; the file can live in any folder. Checks size and mtime (409), supports single `bytes=` ranges (206, 416 on bad ranges), `Accept-Ranges`, `no-store`, `nosniff`. Verified: an 8 s mp4 answers 200 and a `Range: bytes=0-99` request 206.
- `command-center/console-service.mjs:198-200`: `GET /api/media?story=&id=` calls `sendMedia`. CSP at `:33`: `img-src 'self' data:; media-src 'self'`. `/api/attachment` and `/attachments/...` (`:129-145`, `:234-241`) are the owner's own pasted png/jpg/webp images on answers, a separate feature stored beside the database.
- `command-center/ui/app.js`: `mediaUrl` `:841`, `evidenceItem` `:869-875`, `openDetail` `:907-948` (Evidence section `:937`), `openDesign` `:843` (reads a design document through `/api/media`), `renderArchive` `:493`, question cards around `:700-745`. `command-center/ui/app.css`: `dialog.win` `:424-434`; `.evidence` has no style rule.
- `mission-console/console.mjs:317-360`: the old dashboard's `renderEvidence` (figure per artifact, "Open capture" link, error fallback). Reference only; not in this story's surface unless the owner wants parity.
- `command-center/clear.mjs`: clearing a shipped story deletes `stories/<ID>`, `notes/<ID>` and attachments. Evidence registered elsewhere (scratchpad, a worktree's `output/before-after`) is not removed and may already be gone.

How evidence is registered:

- `skills/before-and-after/SKILL.md` saves captures under `output/before-after/` with `<screen>-before.png` / `<screen>-after.png` names; recordings only when a still pair cannot show the change; `ffmpeg` gdigrab mp4s.
- `skills/jarvis/SKILL.md` phase 6 row: `artifact` for each `before`, `after` or `recording`; a text capture is a `document` whose caption starts with BEFORE or AFTER; then a `question` asking the owner to accept the comparison.
- `skills/ai-sdlc/SKILL.md` phase 6 tells the worker to show the owner each before beside its after.

Measured in the live database (read-only): 22 stories hold 113 media artifacts, all from Claude Code workers; no other harness has registered media (3 older stories record no harness). Folders vary: `stories/<ID>/...` (shots, before-after, comparison, capture, evidence, output/before-after), `notes/<ID>/...`, a session scratchpad (HDR-1, REL-1, TIME-1 diagram) and a story worktree (TIME-1 recordings). Naming varies: `x-before.png`/`x-after.png` (most), `before-1/card.png`/`after-1/card.png` (WAKE-1), `before-board`/`after-board` (CARD-1, PRR-1), `prof-1-before`/`prof-1-after-fixed` (PROF-1). Recordings use kind `recording` (CARD-1, TIME-1) or `before`/`after` (FAIL-1). Captions nearly always start with "Before"/"After"/"BEFORE"/"AFTER". 45 text captures are documents. Largest video: 525 KB (TIME-1); largest image about 357 KB. All files on disk exist today; WAKE-1's six first afters changed after registration.

Other harnesses: every worker records through the same `jarvis.mjs record` CLI, so a Codex, Copilot or Cursor worker produces the same artifact records; nothing harness-specific is needed.

### Rules that apply

- `AGENTS.md`: no comments in source (comment ratchet); no package dependencies; store and Command Center stay harness-neutral; no personal or real work names in tracked files (`private-details.test.mjs`); run `node affected-tests.mjs` before committing; a change to the HTTP route a decision or worker start arrives on adds an e2e scenario (this story touches the media route only if the owner wants serving changes); a lifecycle change runs the lifecycle model (none expected).
- `command-center/no-html.test.mjs` and `ui-lint.test.mjs` constrain the UI code (DOM built with `el`, no innerHTML).
- Profile: gates `node --test` and gitleaks; mutation with Stryker on `{ranges}`; spec at `docs/specs/story/story/media-1-view-before-after-media.md`; pipeline "Tests" (runs `node e2e/run.mjs`); cross-model review off; team rule: reply to every PR comment before resolving it.
- ADRs: next free number at publish time (0041 today), only if a reason the code cannot show.

### Commands

- Focused: `node --test command-center/card.test.mjs command-center/archive.test.mjs command-center/serve.test.mjs command-center/console-service.test.mjs mission-console/store.test.mjs` (plus a new test file for the viewer).
- Browser: `command-center/question-card.browser.test.mjs` and `timeline.browser.test.mjs` drive headless Chrome/Edge over DevTools; a viewer test can follow them.
- Full: `node affected-tests.mjs` (`--e2e` for the e2e run); CI runs `node --test` and `node e2e/run.mjs`.
- Throwaway Command Center: `AI_SDLC_HOME=<scratch> AI_SDLC_CONSOLE_DB=<scratch db> node command-center/serve.mjs <port>`; never port 4174 or the live database.

### Similar earlier changes

- 098f7cd "Show verification and diagram work with viewable media evidence": added `artifact`, `sendMedia` and the gallery.
- b172120 moved the Command Center in; `evidenceItem` dates from it.
- TIME-1 (#150), FAIL-1 (#137), LPR-1 (#144): recent detail-window and Archive changes with browser tests and before-and-after captures of the Command Center.

### Risks

- `app.js` is 1037 lines with many tests asserting on rendered output; adding a viewer there may collide with parallel stories editing the same file. Keep the change local to the Evidence section.
- Pairing by caption or file name is a heuristic; mismatches across the naming styles above are likely. An explicit pair field on `artifact` would change the store and every skill that registers evidence (`skills/jarvis`, `skills/ai-sdlc`, `skills/before-and-after`, the runbook and README), which widens the story.
- No size cap on media today. A large recording would stream fine (ranges work) but a cap added to the store would refuse captures workers already make.
- Superseded captures stay listed; a 409 on old entries is today's normal case, not an edge case.
- CSP is `style-src 'self'` with no `'unsafe-inline'`. `evidenceItem` sets `style="max-width:100%"` as an attribute and `app.css` has no `img`/`video` rule for evidence; viewer sizing belongs in `app.css`, not in style attributes. Videos today overflow nothing only because the captured clips are small.
