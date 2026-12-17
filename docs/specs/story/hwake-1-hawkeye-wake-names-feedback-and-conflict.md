# HWAKE-1: Hawkeye's wake names new review feedback and a merge conflict when the stored event carries them

Work item: GitHub issue 241. Branch `story/hwake-1-hawkeye-wake-names-feedback-and-conflict`, base `4fc294e`. Spec: `docs/specs/story/hwake-1-hawkeye-wake-names-feedback-and-conflict.md`.

## Problem

When Hawkeye observes a pull request with a new review comment or a merge conflict, the wake the in-app Jarvis receives reads as a plain status ("passed", "running"). The stored event carries `feedback: true` or `conflict: true`, but the wake text never says so, so Jarvis must open the handover to learn it, and a Jarvis that trusts the text acknowledges review comments without acting. Story PRs and lesson PRs are both affected. Expected: the wake text names new review feedback and a merge conflict whenever the stored event carries them.

## Reproduction

A script on base `4fc294e` opens a real store, takes a GitHub Copilot app story to `ci` with a passed, clean PR observation, and runs the real `createInAppWatch(...).look()` with the real `watchOnce`; only the PR read is stubbed. First read adds review key `IC_1`; second read changes `merge` to `conflicting`.

| Stored event | `feedback` | `conflict` | Wake text sent |
| --- | --- | --- | --- |
| seq 13, detail "... · New feedback · 1 item" | true | absent | "Hawkeye observed the pull request on story REPRO-1 (event seq 13): passed. ..." |
| seq 14, detail "... · Merge conflict with main" | absent | true | "Hawkeye observed the pull request on story REPRO-1 (event seq 14): passed. ..." |

Both texts should have named the fact the event stores.

## Root cause

`record()` returns `{ seq, revision, wake }` for `pr-observed` (`mission-console/store.mjs:870`) and drops the `feedback` and `conflict` it just stored. `watchOnce` builds the wake item from that result and the raw observation (`mission-console/watcher.mjs:288`), so `observed()` (`command-center/in-app.mjs:20`) never sees either flag. The existing test (`command-center/in-app.test.mjs:174`) stubs `observe` with the flags already set, so it never runs the real store and watcher.

## Settled decisions

1. `record()` returns `feedback: true` and `conflict: true` for `pr-observed` only when the stored event carries them, mirroring `if (feedback) event.feedback = true`; it never returns `false` keys. Settled by the planner: keeps `watch-once` JSON lines additive.
2. `watchOnce` takes `feedback` and `conflict` from the store's result only, placed after the `...observation` spread. The PR readers (`summarizePr`, `readGitHubPr`, `readAzurePr`) never return either key, so no stripping is added. Settled by the planner.
3. The wake text follows the stored flags, not `observation.merge`: a conflict seen in `pr-review` sets no `conflict` and the text names none, as today. Settled by the planner: that rule is the store's, unchanged here.
4. `observed()` and its wording stay as they are. Settled by the planner: it already names both facts.
5. No before and after capture. Owner, `hwake-1-comparison`: "No. The failing tests and the e2e wake assertions already show the change, and the PR description quotes the reproduction's wake texts on base and after the fix."
6. No architecture diagram. Owner, `hwake-1-diagram`: "No. The fix passes two existing flags through one return value and one list item; a diagram adds nothing a reviewer needs."

## Fix

### mission-console/store.mjs

Line 870: for `pr-observed`, return `{ seq, revision, wake, ...(feedback ? { feedback: true } : {}), ...(conflict ? { conflict: true } : {}) }`. No transition, event field or detail text changes.

### mission-console/watcher.mjs

Line 288: push `{ story, seq, url? , ...observation, ...(result.feedback ? { feedback: true } : {}), ...(result.conflict ? { conflict: true } : {}) }`.

### e2e/in-app.mjs and e2e/README.md

The new feedback and conflict step, the `pull()` fields and the review switch in `readPr`, as Test level says; the scenario `title` and `e2e/README.md:20` gain the wording in AC 7.

## Acceptance criteria

1. The reproduction no longer fails: through the real store, `watchOnce` and `look()`, a story PR read with a fresh review key in `ci` sends a wake text containing "new review feedback", and a read that starts conflicting in `ci` sends one containing "a merge conflict".
2. A lesson PR read with a fresh review key, through the real store and `watchOnce`, returns an item with `url` set and `feedback: true`; one that starts conflicting returns `conflict: true`.
3. `record()` on a `pr-observed` that stores `feedback` or `conflict` returns the same flag as `true`; one that stores neither returns no `feedback` or `conflict` key.
4. A `watchOnce` item for a wake that stores neither flag, such as a failed check, has no `feedback` or `conflict` key.
5. Every event's `detail` text is unchanged, and the stubbed test at `command-center/in-app.test.mjs:174` still passes unchanged.
6. In `node e2e/run.mjs`, the in-app scenario `in-app-story-to-merge` (`e2e/in-app.mjs`), with the story in `merge`, wakes the chat with a text matching `/new review feedback/` for a read with a fresh review key, then one matching `/a merge conflict/` for a read whose PR is `CONFLICTING`/`DIRTY`, then reaches the merge and the retro as before.
7. The docs that list what that scenario checks say so. `e2e/README.md:20` ends "... that `pr-ready` is refused until Hawkeye has observed the pull request, that new review feedback and a merge conflict each wake the chat naming them, and that an observed merge wakes the chat." The scenario `title` (`e2e/in-app.mjs:10`) ends "..., pr-ready waits for Hawkeye, and the chat is told of new review feedback and a merge conflict".
8. The pull request description quotes the reproduction's two wake texts on base and the same two after the fix, which name "new review feedback" and "a merge conflict".

## Test level

Bug first: a separate test-author subagent writes the failing tests before any fix.

- Integration, `command-center/in-app.test.mjs`: new test with the rig's real `createConsoleService` store and `observe: (store, options) => watchOnce(store, { ...options, readPr })`, a Copilot app story taken to `ci`, one feedback read and one conflict read; asserts both texts (AC 1). Red on base.
- `mission-console/lesson-pr-store.test.mjs`: lesson PR feedback and conflict through `watchOnce` using the existing `lessons()`, `review()`, `seen()` fixtures (AC 2). Red on base.
- `mission-console/store.test.mjs`: `record()` return shape with and without the flags (AC 3). Red on base for the "with" case; the "without" case is a guard that passes on base.
- `mission-console/lesson-pr-store.test.mjs`: a failed-check wake item has no flag keys (AC 4). A guard that passes on base; it catches a fix that writes `feedback: false`.
- E2E, `e2e/in-app.mjs` (AC 6): `pull()` (53-56) gains optional `mergeable` and `mergeStateStatus` (defaults `MERGEABLE`, `CLEAN`), and the scenario's own `readPr` (38) adds a `review` with one fresh key while a local switch is on; `summarizePr` reads no reviews, so this is the only way to feed one. A new step after `pr-ready` turns the review on and waits for the feedback wake, then calls `pull('OPEN', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })` and waits for the conflict wake, before the existing merge step's `pull('MERGED')`. Red on base: both waits time out.
- Docs (AC 7): a red test is not added for the README and title text; they are reviewed with the change.
- Focused: `node --test mission-console/store.test.mjs mission-console/lesson-pr-store.test.mjs command-center/in-app.test.mjs`, then `node e2e/run.mjs`. Full gate: `node affected-tests.mjs --e2e`, run detached; `store.mjs` changes, so the lifecycle model reruns.

## Run decisions

Before and after: none (`comparison: false`), per decision 5. Architecture diagram: none (no `diagram`), per decision 6. Profile: `beforeAndAfter: ask`, `architectureDiagram: ask`.

## Out of scope

The wording of `observed()`, the conflict and feedback rules in `observePr`, background Jarvis wakes (they read stored events, which already carry the flags), and whatever STALEW-1, REVBUL-1 and OWNANS-1 change in the same files.

## Plan critique

Two separate Claude seats reviewed the same neutral packet; no second provider ran, because the owner has paused cross-model review. Both reran or traced the reproduction and confirmed every file:line claim except `look()`, which starts at `in-app.mjs:108` (fixed). Findings, all folded in:

1. Both: the reason for leaving feedback out of the e2e was wrong. The in-app scenario reads PRs with `summarizePr` over `gh pr view`, never GraphQL. The e2e now feeds a review through its own `readPr` (AC 6).
2. Seat B: `pull()` hardcodes a clean PR, so the conflict step needs new optional fields, and the step must wait for each wake before the merge read. Added to Test level.
3. Both: `e2e/README.md:20` and the scenario title list what the scenario checks. AC 7 updates both.
4. Seat B: AC 3's "without" case and AC 4 pass on base; Test level now says they are guards.
5. Seat A: the merge read after the conflict must still wake as merged; AC 6 keeps "reaches the merge and the retro as before".

## Context pack

### Files and entry points

- `mission-console/store.mjs`: `observePr` (about 205-250) works out feedback (fresh review keys, never in `pr-review`) and conflict (lesson PR, or `ci`/`merge` phase, `merge === 'conflicting'` newly or on a new head) and returns `{ detail, feedback, conflict, wake }`. `record()` (826-870) saves `event.feedback` and `event.conflict` but returns only `{ seq, revision, wake }` for `pr-observed` (line 870).
- `mission-console/watcher.mjs` `watchOnce` (269-297): on `result.wake` pushes `{ story, seq, url? (lesson), ...observation }`. The raw observation has no feedback or conflict keys.
- `command-center/in-app.mjs` `observed()` (19-23) already names new review feedback and a merge conflict from `wake.feedback` and `wake.conflict`; `look()` sends it.
- Other `watchOnce` consumers: `jarvis.mjs` watch and watch-once (JSON lines, additive), `serve.mjs:417` (ignores the result).

### Rules that apply

AGENTS.md: no comments (ratchet); no package dependencies; a bug found live gets an e2e scenario that fails without the fix; tests close stores before removing temp folders in one `t.after`. Event `detail` text does not change.

### Commands

Focused: `node --test mission-console/store.test.mjs mission-console/lesson-pr-store.test.mjs mission-console/pull-request-store.test.mjs command-center/in-app.test.mjs`; `node e2e/run.mjs`. Gate: `node affected-tests.mjs --e2e`.

### Similar earlier changes

d555232 (Copilot app: Hawkeye wakes Jarvis in the app, added `observed()`), 2c6215e (stale wakes), 423b5c6 (LPR-1 lesson PR watch), 2eae3b8 (PRR-1 review feedback to owner). Scenarios with conflict wakes: `e2e/scenarios/conflict-on-ready-pr.mjs`, `azure-conflict-on-ready-pr.mjs`, `merged-retro-waits-on-lesson-pr.mjs`.

### Risks

STALEW-1, REVBUL-1 and OWNANS-1 likely touch `in-app.mjs`, `watcher.mjs` or `store.mjs`: merge `origin/main` before publishing. No test deep-equals a `pr-observed` record result except `{ unchanged: true }` (`store.test.mjs:1864`). A conflict observed outside `ci`/`merge` sets no conflict flag by design; the wake text follows the stored flags, not `observation.merge`.
