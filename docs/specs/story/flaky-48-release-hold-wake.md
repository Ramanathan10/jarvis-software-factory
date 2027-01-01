# FLAKY-48: a release whose hold ends mid-check wakes Jarvis for the release, never with no news

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/48. Branch `story/flaky-48-release-hold-wake`, base `4753862`. Spec: `docs/specs/story/flaky-48-release-hold-wake.md`.

Mode: Standard (the owner, `mode-1`). Touches risky code: yes, it changes when the coordinator wakes Jarvis on story state.

## Problem

Observed: after a `release-worker` whose turn was held, Jarvis is sometimes woken with "Jarvis woken for news up to event 0.", a no-news turn. Expected: the wake names the release. It costs a wasted Jarvis turn, and if that turn staffs nothing the next one treats the story as having no news. Two tests in `coordinator.test.mjs` fail intermittently for this reason.

## Reproduction

A throwaway script drives `createCoordinator.check()` once on a story with a held release and an injected `alive`:

- The 12-period ceiling passes between the first and second reads of the hold: wake names event 0.
- The released process exits between the two reads: wake names event 0.
- Control: the wake names event 4, the release.

## Root cause

`command-center/coordinator.mjs`: one pass of `check` asks `releasing(story)` twice, in `needs` (line 70) and in `unstaffed` (line 109). `releasing` depends on `Date.now()` and `alive(pid)`, so the answers can differ. "Held" then "not held" gives empty news and an unstaffed story, and `stuck` wakes with no news.

## Settled decisions

1. Mode is Standard (`mode-1`).
2. The hold's rule (what holds, the ceiling, what ends it) does not change. Planner decision.
3. The two flaky tests stay unchanged: they reported a real bug. Planner decision.
4. No e2e scenario: the window cannot be produced from outside the process; unit tests inject it. Planner decision.

## Fix

### command-center/coordinator.mjs

Decide the hold once per story per pass. In its second loop, after acknowledging and reconciling, `check` skips a command-line story that `releasing` holds, before it computes news. `needs` and `unstaffed` no longer call `releasing`. `waiting` calls it itself and returns nothing for a held story. Skipping is equivalent to today's held pass, which neither wakes Jarvis nor asks the owner. `releasing` answers no for a closed story without reading its history: a closed story is never woken, and `waiting` runs for every story on every dashboard snapshot (review round 1).

### command-center/coordinator.test.mjs

Two tests, as Test level says, and one that `waiting` on a closed command-line story reads no history (review round 1).

### docs/adr/0037-a-release-holds-the-wake-while-the-released-turn-runs.md

Replace "The hold covers `needs` and `unstaffed`, so the card shows no wait on Jarvis while it holds." with "`check` and `waiting` each read the hold once per story, so one pass never both holds and wakes, and the card shows no wait on Jarvis while it holds." Replace the `coordinator.mjs` line under Where with "`command-center/coordinator.mjs`: `releasing`, `check`, `waiting`".

## Acceptance criteria

1. When the ceiling passes during a `check` pass on a held release, no wake names event 0; there is one wake, naming the release.
2. When the released process exits during a `check` pass on a held release, no wake names event 0; there is one wake, naming the release.
3. A held release still produces no wake, no owner notice and no `waiting` result; the existing hold tests pass unchanged.
4. ADR 0037 carries the wording in Fix.

## Test level

Unit, in `coordinator.test.mjs`, using the existing `checked` rig with an injected `alive`, a pause of two quiet periods (past the quiet period, short of the ceiling), then two `check()` calls:

- Process exit: `alive` returns true on its first call and false after.
- Ceiling: `alive` returns true, and on its second call waits until the ceiling has passed.

Each asserts exactly one `jarvis-woken` and that it names the release. Both fail on `4753862` with event 0.

- Focused: `node --test command-center/coordinator.test.mjs`
- Full: `node affected-tests.mjs`
- Publishing final check: `node e2e/run.mjs`

## Run decisions

Before and after: none, nothing on screen changes (`comparison` false). Architecture diagram: none, no component changes.

## Out of scope

COST-5's routing and its `turnRunning` read. Test timing constants. Issue #48 needs no other change.

COST-5 edits the same functions and is not merged. If it lands first, this story keeps its `released` split and still reads the hold once per pass in `check` and `waiting`.

## Plan critique

One reviewer, Claude (Sonnet), the author's provider: no second provider reviewed the plan, as cross-model sharing is not authorized.

- Finding (fixed): the tests did not say to wait past the quiet period before `check()`, so written literally they would fail on base and fix alike. Added the pause.
- It confirmed the root cause and that skipping a held story matches today's held pass. With the pause, both tests failed on the base with event 0 and passed with the fix on a scratch copy; 21 of 21 release and hold tests passed.

## Context pack

### Files and entry points

- `command-center/coordinator.mjs`: `releasing` (line 100) holds the Jarvis wake after a release and reads both `Date.now()` and `alive(pid)`. It is called twice in one check, from `needs` (line 70) and `unstaffed` (line 109). `check` (276) runs them; `waiting` (266) uses `needs`; `stuck` (128) wakes with no news, which `wake` records as `handled: 0` (205).
- `command-center/coordinator.test.mjs`: hold tests at 1697-1862; `releasedWithTurn` (1701) and `checked` (1715, injects `alive` and `bootedAt`).
- `docs/adr/0037-a-release-holds-the-wake-while-the-released-turn-runs.md`: states the hold and names `releasing`, `needs`, `unstaffed`.
- `.agents/skills/verify-decision-delivery/SKILL.md`: `Ceiling` row names `releasing`.

### Root cause (reproduced on 4753862)

`check` asks `releasing` twice. If the first answer is "held" and the second is "not held" (the 12-period ceiling passes between them, or the released process exits between them), `needs` returns no news and `unstaffed` then says nobody is working, so `stuck` wakes Jarvis with no news: "Jarvis woken for news up to event 0." A throwaway script with an injected `alive` showed this for both cases; the control named event 4. This is a product bug, not only a flaky test. The two reported values (0 !== 4, 0 !== 8) are the release seq in each test. By elimination, no other condition differs between `needs` and `unstaffed` while the release is pending.

### Rules that apply

- `AGENTS.md`: no code comments; run `node affected-tests.mjs` before committing; a change to how Jarvis is woken is checked by the delivery model and tried end to end (`node e2e/run.mjs`); a bug found in a live story gets an e2e scenario (this one was found by unit tests).
- Team rule: reply to every pull request comment before resolving it.
- Gate or check mismatches: none found.

### Commands

- Focused: `node --test command-center/coordinator.test.mjs`
- test: `node affected-tests.mjs`
- secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Final check End-to-end: `node e2e/run.mjs`
- Required pipeline: Tests.

### Similar earlier changes

- REL-1 (`docs/specs/story/rel-1-release-wake-before-handoff.md`, ADR 0037) added the hold.

### Risks

- COST-5 (in gates, unmerged, head 8962e45) changes the same lines: it splits `releasing` into `released` and `releasing`, adds `turnRunning` (a further time-dependent read, used by routing), and adds routing to `check` and `waiting`. Whichever lands second must keep one hold decision per story per check.
- Unverified: which variant of the second reported test failed, and how often the window is hit in production (it is the time between two reads of the same story, against a check every few seconds). Source: issue #48.
