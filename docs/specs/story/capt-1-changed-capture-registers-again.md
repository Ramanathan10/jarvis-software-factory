# CAPT-1: Registering a capture's path again replaces its earlier entry, so no permanent "Capture unavailable" tile is left

Work item: GitHub issue #64. Branch `story/capt-1-changed-capture-registers-again`, base `594a087` (origin/main). Spec: `docs/specs/story/capt-1-changed-capture-registers-again.md`.

## Problem

When a worker changes a capture file and registers it again, the story keeps both entries for the same file. The older entry still holds the old size and modification time, so the media route answers it with 409 "The evidence file changed. Register the new capture." forever. The legacy Mission Console gallery (`jarvis.mjs serve`) draws one tile per entry and shows a permanent "Capture unavailable or changed" tile. The Command Center already hides it, because its pairing keeps the newest entry per path. Expected: registering a path again replaces the earlier entry for that path. Also, an `artifact` is accepted on a closed story, while `question` and `answer` refuse one.

## Reproduction

`node ~/.ai-sdlc/stories/CAPT-1/repro.mjs <worktree>` starts a throwaway service on a temp database and a random port, registers an 8-byte `after.png`, rewrites it to 10 bytes, registers it again, then registers it through `dir/sub/../after.png`. Today it prints `entries: 3`; the first entry answers 409, the other two 200.

## Root cause

`mission-console/store.mjs:292-314`, the `artifact` case of `apply`, resolves the path with `realpathSync` and then always runs `story.artifacts.push(artifact)`. It never compares the resolved path with existing entries. `sendMedia` (`mission-console/media.mjs:18-20`) then refuses the stale entry with 409 by design. The same case checks only `input.assignment === story.worker?.id`; with no worker and no `assignment`, `undefined === undefined` passes, and nothing checks `story.phase !== 'closed'`.

## Settled decisions

1. Replacement removes every existing entry whose stored `path` equals the new entry's resolved real path, whatever its kind, and appends the new entry with the new `key` as its id. Appending keeps the newest capture last, which matches `pairEvidence` (newest index wins) and `findLast` for the design document. A replaced entry's old id then answers 404 "Evidence does not exist." Settled by the planner.
2. The store resolves the path with `realpathSync.native` instead of `realpathSync`, stores that, and matches on it. On Windows it returns the name stored on disk, so `C:\example\USERNA~1\...\a.png`, `~/...\A.PNG` and the long name all resolve to one string (checked on this machine; the JS `realpathSync` keeps the short name and the typed case). On Linux it calls `realpath(3)`, which does not fold case, so distinct files stay distinct. The repository already uses it (`command-center/clear.mjs:15`). This machine's temp and scratchpad paths use the short name, so without it a worker that registers once through each spelling keeps a stale 409 entry. Settled by the planner after the plan critique.
3. Existing stories keep the duplicates they already hold. A story's next registration of that path removes them when the stored string matches; an older entry stored in short-name form is not matched by the new long-name form. No migration. Settled by the planner.
4. `artifact` on a closed story is refused with 409 "The story is closed.", like `question` and `answer` (owner, `q1`). Checked: no worker or flow registers evidence after closing. The retro worker registers its retro document during `retro`, before Jarvis's closing `handoff`; `lessons` is not closed; `assign-worker` refuses a closed story; a `merged` that closes a story straight from `ci` or `merge` (retro already finished, `store.mjs:560-562`) has no writer that registers evidence afterwards; no skill, e2e scenario or test records `artifact` on a closed story.
5. Before and after is captured as screenshots of the legacy Mission Console gallery (owner, `q2`). The planner settled the method below under Run decisions.
6. No architecture diagram (owner, `q3`).

## Fix

### mission-console/store.mjs

In the `artifact` case: add `requireThat(story.phase !== 'closed', 'The story is closed.', 409)` before the assignment check, resolve with `realpathSync.native`, and replace `story.artifacts.push(artifact)` with a filter that drops entries whose `path` equals the resolved path, followed by the push. No other case changes. HFLD-1 (handoff case) and RBMG-1 also edit this file in other cases; whichever publishes second rebases.

### mission-console/README.md

The `artifact` row (line 145) ends "Keep the files available until cleanup and register again if a capture changes." It becomes: "Keep the files available until cleanup and register again if a capture changes; registering the same file again, by any path that resolves to it, replaces its earlier entry." and adds "Refused on a closed story." HFLD-1 also edits this file, in another row.

### Unchanged

`mission-console/media.mjs` keeps its 409 for a file changed after its last registration. `command-center/ui/evidence.js` keeps its newest-per-path pairing, which still hides duplicates that older stories hold. `mission-console/console.mjs` needs no change: with one entry per path it draws one tile. Its error hint (`:356`, "Ask the assigned worker to register it again.") stays; on a closed story it asks for something the store refuses, which the legacy page accepts.

## Acceptance criteria

1. The reproduction no longer fails: run against the fixed worktree, `repro.mjs` prints `entries: 1`, and that entry answers 200.
2. Registering the same real path twice leaves exactly one entry for that path in `story.artifacts`, holding the newer caption, kind, size and `mtimeMs` (equal to the file's `statSync` after the second write), and the newer `key` as its id.
3. After re-registering a changed file, `GET /api/media` for the surviving entry answers 200, and the replaced entry's old id answers 404, not 409.
4. The same file registered through a different spelling replaces the entry: an unnormalized `..` segment, a directory link (a junction on Windows, a symlink elsewhere), and on Windows a different letter case and the 8.3 short name when the volume has one.
5. Entries for other paths keep their order and ids.
6. `artifact` on a closed story is refused with 409 "The story is closed.", also when it carries a leftover `assignment`, and leaves `story.artifacts` unchanged; on an open story with no worker and no `assignment` it is still accepted.
7. The before-and-after screenshots show the legacy gallery with a "Capture unavailable or changed" tile before the fix and one image tile for the file after it.
8. `mission-console/README.md` line 145 carries the new wording above.
9. The lifecycle model (`node --test mission-console/lifecycle-model.test.mjs`, read with `.agents/skills/verify-story-lifecycle/SKILL.md`) passes; `artifacts` is unguarded and `phase` is already guarded, so the state count should not change.
10. `node affected-tests.mjs --e2e` passes; no comment is added (comment ratchet).

## Test level

Store unit tests in `mission-console/store.test.mjs`, beside the media test at line 545, written first by a separate subagent and red on `594a087`:

- Register a file, rewrite it with a different size, register it again with another caption and kind, then assert one entry with the new caption, kind, size, id and an `mtimeMs` equal to `statSync` of the file (not merely different from the old one); serve the store and assert 200 for the new id and 404 for the old one (red today: two entries, old id 409).
- Register the same file through a string built without `join`, `dir + sep + 'sub' + sep + '..' + sep + 'after.png'` (`join` would normalize the `..` away), and assert one entry.
- Register it through a directory link: `symlinkSync(dir, link, 'junction')` on Windows (no privilege needed), a plain directory symlink elsewhere; assert one entry.
- On Windows only, register through the upper-cased path and through `tmpdir()`'s short name when it differs from `realpathSync.native(tmpdir())`; assert one entry (red with the JS `realpathSync`).
- Register two different files, re-register the first, and assert the second keeps its id and position.
- Drive a story to `closed` as the existing closed-story tests do and record `artifact` twice, with no `assignment` and with the released worker's id; assert each throws `/The story is closed/` with status 409 and leaves `artifacts` unchanged. Assert an open story with no worker still accepts one.
- A text test that the README `artifact` row contains the new wording.

Focused: `node --test mission-console/store.test.mjs`. Lifecycle: `node --test mission-console/lifecycle-model.test.mjs`, run detached (30-55 minutes). Gate: `node affected-tests.mjs --e2e`. Mutation: Stryker on the changed `store.mjs` lines with `{tests}` = `mission-console/store.test.mjs`. No e2e scenario: the bug was found by reading code, not in a live story, and the issue names a store unit test.

## Run decisions

Before and after: screenshots (owner, `q2`).

- Screen: the legacy Mission Console page (`node mission-console/jarvis.mjs serve <db> <port>`), opened on the story whose evidence gallery is compared.
- Environment: a throwaway database in the scratchpad and a free port, never 4174 or the live console database. A script creates the story, assigns a worker, writes a valid PNG `after.png`, registers it, rewrites it as a different valid PNG, and registers it again. The profile's default verification environment (localhost:3000) belongs to another repository and does not apply.
- Capture: headless Chrome driven over the DevTools protocol (`Page.captureScreenshot`), because `--screenshot` hangs on these pages on this machine. The script stops only the Chrome and server processes it started, checked by their command lines and not by a recorded PID alone.
- Before reference: the same script run on unchanged `594a087`, right after approval and before the fix, saved as `comparison/gallery-before.png`; after the fix, `comparison/gallery-after.png` in the same folder. Both are registered as `before` and `after` evidence with captions starting Before and After.

Architecture diagram: none (owner, `q3`).

## Out of scope

- Removing duplicates already stored in existing stories (decision 3).
- `media.mjs`, `evidence.js` and `console.mjs`, including the `console.mjs:356` hint.
- HFLD-1 (#145, store handoff case and README), RBMG-1 (#167), STDIN-1, CQW-1, STALE-1 and STAGE-1 files.

## Plan critique

Two seats of the authorized provider (Claude Opus), each given the packet separately. Cross-model review is off, so no second provider reviewed the plan.

- Seat A: the JS `realpathSync` keeps 8.3 short names and typed case, and this machine's temp paths are short names, so the stale entry the story fixes survives a change of spelling. Verified on this machine; decision 2 now uses `realpathSync.native`. An `mtimeMs` "changed" assertion can be flaky within timestamp resolution; criterion 2 now compares with `statSync`. The closed test must pin the check order; it now sends a leftover assignment and matches the message.
- Seat B: `join(dir, 'sub', '..', 'after.png')` normalizes to the first path, so the spelling test would not be red; verified, the test now builds the string by hand. The closed-story test depended on `q1` being yes; the owner answered yes and criterion 6 pins it. A file symlink skips on Windows; the test now uses a junction. `console.mjs:356` hint is stale on a closed story; kept, listed under Out of scope. The `merged`-closes-from-`ci` route was checked and added to decision 4.
- Both checked clean: no reader keys on artifact ids or index beyond `store.artifact`, `pairEvidence`, `findLast` and the gallery order; a replayed `key` is answered from its receipt before `apply`, so it never removes an entry; the lifecycle model sends `artifact` only with assignment `W`, so a closed state (no worker) refuses it either way and the state count is unchanged. A replaced entry moves to the end of the legacy gallery; the PR will say so.

## Context pack

### Files and entry points

- `mission-console/store.mjs:292-314`: `artifact` case. The fix goes here (replace an existing entry with the same resolved path; optionally refuse on `closed`).
- `mission-console/store.mjs:648-657`: `store.artifact(id, artifactId)`, used by the media route; a replaced entry's old id then answers 404 "Evidence does not exist." instead of 409.
- `mission-console/media.mjs:13-21`: `sendMedia`, the 409 on a size or mtime mismatch. Expected to stay unchanged: the 409 still guards a file changed after its last registration.
- `command-center/console-service.mjs:230-232` and `mission-console/jarvis.mjs:106`: the two `/api/media` routes.
- `command-center/ui/evidence.js:39-42`: `pairEvidence` keeps the newest entry per path. Keep it: stories already in the database hold duplicates.
- `command-center/ui/app.js:886`, `:932`, `:993-1000`: Command Center evidence views; `designOf` takes the last design document.
- `mission-console/console.mjs:317-360`: legacy gallery, one tile per entry; `:404-405` takes the last design document.
- `mission-console/store.test.mjs:545-575` (media streaming and the 409), `:985-988` (document kinds), `:1327` (diagram artifact). New store test belongs beside these.
- `mission-console/lifecycle-model.mjs:91`: registers `artifact` with one fixed path from every state; `artifacts` is in `unguarded` (`:15-16`), so it is not in the abstract state.

Reproduction (unchanged code):

Script: `~/.ai-sdlc/stories/CAPT-1/repro.mjs <worktree>`; output saved beside it as `repro-before.txt`. It starts a throwaway Command Center service (`createConsoleService` + `startServer(0)`) on a temp database and a random port, never 4174, and removes both at the end.

Steps: create a story, `assign-worker`, write an 8-byte `after.png`, record `artifact` (kind `after`); rewrite the file to 10 bytes, record `artifact` again with the same path; record it a third time through another spelling of the same file (a symlink or `dir\sub\..\after.png`).

Result:

- `story.artifacts` holds 3 entries with the same `path`.
- `GET /api/media` for the first entry answers 409 "The evidence file changed. Register the new capture."; the other two answer 200.
- The Command Center UI (`command-center/ui/evidence.js` `pairEvidence`) already keeps only the newest entry per path (MEDIA-1, ec10c5e), so the Command Center shows one tile. The legacy Mission Console page (`mission-console/console.mjs` gallery, served by `jarvis.mjs serve`) renders one tile per entry, so it shows the permanent "Capture unavailable or changed" tile the issue describes.

Root cause: `mission-console/store.mjs:292-314`, the `artifact` case of `apply`, always does `story.artifacts.push(artifact)`. Nothing compares the new entry's resolved `path` with existing entries. The older entry keeps its old `size` and `mtimeMs`, and `sendMedia` (`mission-console/media.mjs:18-20`) refuses it with 409 by design.

Closed story (read, not run): the `artifact` case checks only `input.assignment === story.worker?.id`. With no worker assigned and no `assignment` sent, `undefined === undefined` passes, and nothing checks `story.phase !== 'closed'`, so `artifact` is accepted on a closed story. `question` and `answer` refuse a closed story with 409 "The story is closed." (`store.mjs:82`, `:97`).

Spelling note: `realpathSync` (not `.native`) resolves symlinks and `.`/`..` segments but does not expand Windows 8.3 short names or fold letter case. The repro's stored paths keep `C:\example\USERNA~1\...`, so the same file registered once through a short-name path and once through its long name would not match. The issue's criterion names only relative segments and symlinks.

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing; the story's test gate is `node affected-tests.mjs --e2e`. No comments in source files (comment ratchet). No package dependencies. Keep the store harness-neutral. A change to `mission-console/store.mjs` is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); its run takes 30-55 minutes. Stryker cannot activate mutants in `command-center/ui` files.
- A bug found in a live story gets an e2e scenario that fails without the fix. This bug was found by reading code (issue verification), not in a live story; a store unit test is the lowest useful level, as the issue's acceptance criteria say.
- Docs that restate the behaviour: `mission-console/README.md:145` (`artifact` row: "Keep the files available until cleanup and register again if a capture changes."). The planner should name its new wording in an acceptance criterion, e.g. "Registering the same file again replaces its earlier entry." `skills/jarvis/SKILL.md:75` describes registering captures and is not affected. `mission-console/console.mjs:356` and `media.mjs:19` tell the reader to register again; that advice becomes correct with the fix.
- Profile: gates `node affected-tests.mjs --e2e`, gitleaks, Stryker on changed ranges with `{tests}` = `mission-console/store.test.mjs` (and `media.test.mjs` if one exists; none does today). Cross-model review off. Team rule: reply to every PR comment before resolving it.

### Commands

- Focused: `node --test mission-console/store.test.mjs`
- Lifecycle model: `node --test mission-console/lifecycle-model.test.mjs` (30-55 minutes; run detached)
- UI pairing (unchanged, regression only): `node --test command-center/evidence.test.mjs`
- Gate: `node affected-tests.mjs --e2e`
- Repro: `node ~/.ai-sdlc/stories/CAPT-1/repro.mjs <worktree>`

### Similar earlier changes

- ec10c5e MEDIA-1: before/after pairing in the Command Center, which already de-duplicates by path in the UI.
- The question/answer closed-story refusals (`store.mjs:82`, `:97`) are the pattern for an `artifact` refusal on `closed`.

### Risks

- Other open stories edit `mission-console/store.mjs` (HFLD-1 handoff case, RBMG-1) and `mission-console/README.md` (HFLD-1). This change touches only the `artifact` case and the `artifact` README row; whichever publishes second rebases.
- Replacing in place vs removing and appending changes the gallery order. Removing and appending puts the new capture last, which matches `pairEvidence` today (newest index wins, slots sorted by index) and `designOf`/`findLast`.
- A replaced entry's old id answers 404 instead of 409. Any open dashboard that cached the old id shows its unavailable text until the next refresh brings the new list.
- Refusing `artifact` on `closed` adds a guard on `phase` (already guarded in the lifecycle model); the abstract state count should not change, but the run must still pass.
- Existing stories keep their duplicates; the fix applies from the next registration of a path.
