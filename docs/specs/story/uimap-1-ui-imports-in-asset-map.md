# UIMAP-1: Any UI module the Command Center page loads but does not serve fails one fast, named test

Work item: #107. Branch `story/uimap-1-ui-imports-in-asset-map`, base `093f67e`. Spec: `docs/specs/story/uimap-1-ui-imports-in-asset-map.md`.

## Problem

The browser loads `command-center/ui/app.js` and every module it imports from the Command Center server, which serves only the paths in the asset map at `command-center/console-service.mjs:19-30`. A module that is imported but not mapped returns 404 and the page fails to load.

Issue #107 says nothing checks this in general. That is wrong: `command-center/badge.test.mjs:16-23` already fails in 2 ms when an `app.js` import is unmapped. The real gap is narrower:

- The guard reads a hard-coded list of four files (`app.js`, `badge.js`, `markdown.js`, `attention.js`). An unmapped module imported from `feed.js`, `jarvis.js`, `timeline.js`, `evidence.js` or any new UI file passes it.
- Its pattern matches only single-quoted `from './x.js'`. A side-effect `import './x.js'` or a double-quoted import passes.
- Nothing checks the files `ui/index.html` links to (`/app.css`, `/app.js`).
- It checks the asset map's source text, not what the server serves.

FEED-1 added a second, narrower check (`command-center/feed.test.mjs:172-177`) without noticing the first. Nothing is broken today: all seven `app.js` imports are mapped.

This affects whoever adds the next UI module: today only the slow browser tests catch a missing entry from a non-listed importer, with a timeout that does not name the cause, and only where Chrome or Edge is installed.

## Settled decisions

1. Generalize the guard and check what the server serves (owner, question `scope`: "Generalize, served check").
2. The new test lives in its own file, `command-center/ui-assets.test.mjs`, named for what it guards (part of the owner's answer to `scope`).
3. The guard at `badge.test.mjs:16-23` and the `/feed.js` check at `feed.test.mjs:172-177` are removed, since the new test covers both (part of the owner's answer to `scope`).
4. The scan collects every module specifier in a UI file: `from '…'` (imports and re-exports), side-effect `import '…'` and dynamic `import('…')`, with single or double quotes. A specifier that is not a flat `./name.js` (for example `../timeline.mjs`, `./lib/x.js` or a package name) fails the test by name, since the asset map serves only flat `ui/` files (planner, after plan critique).
5. `ui/index.html` references are its `src` and `href` attributes, quoted with either quote or unquoted, whose root-relative path ends in `.js` or `.css` (planner, after plan critique).
6. The scan reads every `*.js` file in `ui/`, as the owner's answer to `scope` says, not only the files reachable from `index.html` (planner).
7. The per-module served tests at `console-service.test.mjs:788-806` stay; removing them would widen the diff into a file near DLVF-1's work for no gain (planner).

## Design

### command-center/ui-assets.test.mjs (new)

- Reads every `*.js` file in `command-center/ui/` with `readdirSync`, so a new UI file is scanned without editing the test.
- Collects each import per decision 4 as a pair (importer, `/name.js`), and each `ui/index.html` reference per decision 5 as a pair (`index.html`, `/path`).
- Asserts the scan is not empty: `index.html` yields `/app.js` and `/app.css`, and `app.js` yields at least one import, so a broken pattern cannot pass by finding nothing. It names no other module, so removing or renaming one needs no test change.
- Starts the Command Center with `createConsoleService({ dbPath })` on a temporary directory and `startServer(0)`, as `console-service.test.mjs:9-17` and `:788-796` do, and closes both after the test.
- Fetches each distinct path once. Asserts status 200 and a content type starting with `text/javascript` for `.js` and `text/css` for `.css` (the server adds `; charset=utf-8`). The failure message names every file that references the path and the status, for example "./ui/feed.js imports /extra.js, which the Command Center does not serve (404)".
- No comments, per the comment ratchet.

### command-center/badge.test.mjs

Remove the test "every module the Command Center page imports is served" (lines 16-23). The other tests in the file stay unchanged.

### command-center/feed.test.mjs

Remove the test "the Command Center serves feed.js and app.js imports it" (lines 172-177). Remove any import it alone used.

### docs/specs/story/uimap-1-ui-imports-in-asset-map.md

The spec, committed first after approval.

## Acceptance criteria

1. `node --test command-center/ui-assets.test.mjs` passes on the branch.
2. In a scratch copy (never the live file), removing any one `.js` line from the asset map in `console-service.mjs` fails the new test, naming the importer and the missing path.
3. In a scratch copy, adding `ui/extra.js` imported from `ui/feed.js` and leaving it unmapped fails the new test, naming `./ui/feed.js` and `/extra.js`. The same holds for a side-effect `import "./extra.js"` with double quotes and a dynamic `import('./extra.js')`.
4. In a scratch copy, adding `import { x } from '../timeline.mjs';` to `ui/feed.js` fails the new test, naming `./ui/feed.js` and the specifier as one the Command Center cannot serve.
5. In a scratch copy, removing `/app.css` from the asset map fails the new test, naming `index.html` and `/app.css`.
6. `badge.test.mjs` no longer contains the import guard; `feed.test.mjs` no longer contains the `/feed.js` check. `grep -n "does not serve\|must serve /feed.js" command-center/*.test.mjs` finds only the new file.
7. `console-service.mjs` and every file under `command-center/ui/` are unchanged.
8. The pull request says that #107's premise ("Nothing checks this in general") was wrong, what the old guard covered, and what this story widens; it closes #107.

## Test level

Integration: one test starts the real server on port 0 and fetches the real assets, which is what the page depends on. It needs no browser.

The test author (a separate subagent) writes `ui-assets.test.mjs` first and commits it. It lands green, since nothing is broken. The red proof is criteria 2-5, run in a scratch copy made with `git archive HEAD` after that commit, so the copy holds the new test; the output is saved as evidence beside the context pack. Then the two old checks are removed.

- Focused: `node --test command-center/ui-assets.test.mjs command-center/badge.test.mjs command-center/feed.test.mjs`
- Full gate: `node affected-tests.mjs --e2e`
- Mutation: no production file changes, so Stryker does not apply.

## Run decisions

Before and after: none, as no screen or behaviour changes. Architecture diagram: none, as only tests change. Cross-model review: off, Claude seats only (owner's run decision). This story runs in Claude Code and does not prove #21.

## Out of scope

- `command-center/console-service.mjs`: DLVF-1 changes it; this story reads it through `createConsoleService` and `startServer` only. If DLVF-1 changes either signature or the asset map before this merges, the rebase before publishing adjusts the new test.
- The per-module served tests at `console-service.test.mjs:788-806` (decision 7).
- The hard-coded UI file lists in `ui-lint.test.mjs:5` and `no-html.test.mjs:5`: the same drift risk, a separate issue.
- Serving nested or `../` modules: the test fails on them (decision 4); supporting them needs a change to `console-service.mjs`.
- Checking that `/` serves `index.html`, and the import graph from `index.html` (decision 6).
- No other running story touches `command-center` tests.

## Plan critique

Two Claude seats, each given the requirement, constraints and draft plan separately. No second provider reviewed the plan (owner's run decision: Claude Code only, no cross-model review).

1. Both: `git archive HEAD` copies only committed files, so the red proof would run without the new test. Accepted: the test is committed before the scratch copy is made.
2. Both: asserting that the scan found every module `app.js` imports today freezes that list, so a correct refactor would fail. Accepted: the check now only rules out an empty scan.
3. Seat 1: specifiers other than `./name.js` (`../timeline.mjs`, nested paths, `import()`) were skipped silently, so a missing module could pass. Accepted: every specifier is collected, and a non-flat one fails (decision 4, criterion 4).
4. Seat 1: `index.html` attributes in single quotes or unquoted were missed. Accepted (decision 5).
5. Seat 2: an exact content-type comparison would fail against `; charset=utf-8`. Accepted: prefix match.
6. Seat 2: deduplicating by path could name only one importer. Accepted: the message names every referencing file.
7. Seat 2: `href` could pick up a future `<a href="/api/…">`. Accepted: only `.js` and `.css` paths count.
8. Seat 2: scanning every `ui/*.js` fails on an unloaded file that imports an unmapped module; walk the graph from `index.html` instead. Not taken: the owner's answer to `scope` names scanning every `ui/*.js`, and an unloaded UI file is dead code or about to be loaded (decision 6).

## Context pack

### Files and entry points

- `command-center/console-service.mjs:19-30`: the `assets` Map (route to `[file, type]`), read once at load from `./ui/`. Served at `:223-224` for GET only. Ten routes: `/`, `/app.css`, `/app.js` and the seven modules app.js imports.
- `command-center/ui/app.js:1-7`: the seven `./x.js` imports (attention, badge, evidence, feed, jarvis, markdown, timeline). No other `ui/*.js` imports anything.
- `command-center/ui/index.html:7,66`: `/app.css` and `/app.js`.
- `command-center/badge.test.mjs:16-23`: the existing general guard (hard-coded four importer files).
- `command-center/feed.test.mjs:172-177`: the `/feed.js` check the issue says can go. Its second half (app.js imports `./feed.js`) is also covered behaviourally: `feed-ui.test.mjs:63` imports `ui/app.js` and exercises the feed filter, which needs feed.js loaded.
- `command-center/jarvis-status.test.mjs:60-63`: asserts only that app.js imports `./jarvis.js`; not an asset-map check, not this story's.
- `command-center/console-service.test.mjs:788-806`: start the server on port 0 and fetch `/timeline.js` and `/evidence.js` (status 200, javascript type). The pattern a served-response check would follow (`fixture(t)`, `service.startServer(0)`).
- `command-center/ui-lint.test.mjs:5`, `command-center/no-html.test.mjs:5`: hard-coded lists of UI files, the same drift risk; out of scope.

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing; the story's test gate is `node affected-tests.mjs --e2e`, run in the foreground. No package dependencies. Source files carry no comments (`comment-ratchet.mjs`; a new test file carries none). No owner or private names in tracked files (`private-details.test.mjs`).
- Stryker cannot mutate `command-center/ui` files; this story should change only test files, so mutation is likely not applicable (no production file changed). If a production file changes, mutate by hand per ai-sdlc phase 4.
- Profile: test gate `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation via Stryker; spec at `docs/specs/story/<branch>.md` as the first commit after approval. Cross-model review off: Claude seats only. Merge by squash or rebase; prefer a rebase onto origin/main before publishing.
- Parallel stories: DLVF-1 changes `command-center/console-service.mjs`. This story should not edit that file; a test that reads it or starts its server is unaffected by a rebase unless DLVF-1 changes the asset map or `startServer`.

### Commands

- Focused: `node --test command-center/badge.test.mjs command-center/feed.test.mjs` (plus the new test file if one is added).
- Browser confirmation (slow, needs Chrome or Edge): `node --test command-center/timeline.browser.test.mjs command-center/evidence.browser.test.mjs command-center/question-card.browser.test.mjs`.
- Full gate: `node affected-tests.mjs --e2e` (long; see memory note on the e2e gate and the command time limit).
- Proof it fails: in a scratch copy (`git archive HEAD | tar -x -C <dir>`), delete one asset-map line or add an unmapped nested import, run the focused test.

### Similar earlier changes

- #10 (544b854): added `badge.js` and the "every module the Command Center page imports is served" test.
- FEED-1 (#104, b9da63c): added `feed.js`, its asset-map entry, and the specific `feed.test.mjs` check.
- `console-service.test.mjs:788-806`: per-module served checks for `timeline.js` and `evidence.js`, added by their stories.

### Risks

- Closing as covered leaves the nested-import gap; generalizing touches `badge.test.mjs`, whose other tests stay.
- A served-response test starts a server per run (small cost) and depends on `startServer`'s signature, which DLVF-1 may touch.
- The regex approach can miss import forms; a too-broad regex can match strings in comments or text. UI files carry no comments today.
- Proving red needs a scratch copy; never edit the live `console-service.mjs` asset map to prove it.
