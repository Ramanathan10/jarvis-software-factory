# CQW-1: The coordinator tests check the quiet wait against the story's own clock, so a slow daemon open no longer fails or hangs them

Work item: issue #84 (P3 bug). Branch `story/cqw-1-coordinator-test-quiet-window`, base `c482f7e` (origin/main, taken by rebase from 594a087; main's new commits touch no `command-center/coordinator*` file). Spec: `docs/specs/story/cqw-1-coordinator-test-quiet-window.md`.

## Problem

Several tests in `command-center/coordinator.test.mjs` record a story's events, open the daemon with `rig.open()`, pause a fixed time, and assert Jarvis has not been woken. The coordinator measures quiet from the story's last event, recorded before the open. On a slow runner the open plus the pause outlasts the quiet window, Jarvis is woken on time, and the test reports `1 !== 0`. CI failed this way on windows-latest (run 45933495183); a rerun passed. The product is right; the tests are flaky, and one hangs the whole file instead of failing.

## Reproduction

`~/.ai-sdlc/stories/CQW-1/repro/coordinator.repro.test.mjs` is the test file with `await pause(OPEN_DELAY_MS)` before `start()` in `rig.open()`.

- No delay: every test passes, 183 s.
- `OPEN_DELAY_MS=450`: five tests fail with `1 !== 0` on their no-wake assertion: line 115 (news wakes a background Jarvis), 878 (stuck story), 1557 (release hold), 1627 (daemon restart keeps the hold), 1673 (latest release decides). 966, 1572, 1589 and 1640 pass on extra slack.
- `OPEN_DELAY_MS=450`, line 1187 (worker start in flight): hangs until killed at 60 s; 2.9 s without the delay.

## Root cause

Test-only. `coordinator.mjs:282` skips a story while `Date.now() - Date.parse(story.updatedAt) < quietMs`; the release hold at `coordinator.mjs:102` holds while `Date.now() - release.at < quietMs * intakeGrace` (12). Both count from events recorded before `rig.open()`, so the time the open takes eats the tests' slack. The tests assert on wall time after the open instead of on the window the coordinator uses.

Line 1187 has a second fault. Under a slow open the stuck story is already quiet when the daemon starts, so Jarvis is (correctly) woken before `requestStart` arrives and the assertion fails. Teardown then calls `center.close()`, which awaits every in-flight start (`serve.mjs:367`); that start waits on the rig's `holdWorkerStart` gate, which the failed test never releases, so the file hangs.

## Settled decisions

1. Planner: the fix stays in `command-center/coordinator.test.mjs`. `coordinator.mjs` and `serve.mjs` do not change.
2. Planner: every no-wake check is anchored to the event the coordinator counts from (`story.updatedAt` read just before `rig.open()`, or the release event's `at` read from `rig.history()` by seq, since `recordEvent` returns no `at`), never to the time after the open.
3. Planner: each changed test also proves the wait on the daemon's own clock: the recorded `jarvis-woken` event's `at` minus the anchor is at least the window. `jarvis-woken` is recorded synchronously in `wake()` before any await, and the store stamps `at` and `updatedAt` from the same in-process clock, so load cannot break this check.
4. Planner: the slow open stays in the suite, not only in a scratch copy. The rig gets an `openDelayMs` option, and the affected tests run a second time with every `open()` delayed `QUIET_MS * 1.5` (450 ms). The late variants prove the tests tolerate a slow open; they cannot also prove the coordinator waits, because the window has passed before the daemon looks. The normal variants carry that (criterion 4).
5. Planner: 966 (intake grace) is covered too: same shape, 600 ms slack. 1572, 1589 and 1640 are not changed (see Out of scope).
6. Owner (q-before-after): no before-and-after capture; the test output and mutation results in the handoff are the evidence.
7. Owner (q-diagram): no architecture diagram.

## Fix

### command-center/coordinator.test.mjs: the rig

- `coordinated(t, { openDelayMs = 0 })`: `open()` pauses `openDelayMs` before `start()`, on every open including the reopen at 1627.
- Teardown releases a held worker-start gate before `center.close()`, in the rig's own `t.after`, so a failed 1187 fails instead of hanging and nothing depends on hook order.
- `launch` stamps the time a non-coordinator launch reaches the gate (`rig.startHeldAt`).
- The `elapsed` helper (line 1534) moves above the first test and takes any recorded event; a sibling reads an event's `at` from `rig.history()` by seq.

### command-center/coordinator.test.mjs: the tests

- 115 and 878: read `anchor = Date.parse(rig.story().updatedAt)` before `rig.open()`. Keep the `QUIET_MS / 3` pause after open (without it, a coordinator with no quiet wait might not have polled yet). Then, in one synchronous expression with no await, assert no Jarvis turn only if `Date.now() - anchor < QUIET_MS`. After the wake, assert `Date.parse(woken.at) - anchor >= QUIET_MS`.
- 966: the same, anchored on the create event, window `quietMs * 12`; both mid-grace checks become conditional; after the wake, assert `elapsed >= quietMs * 12`.
- 1557: the two no-wake checks after the 800 ms pause run only while `Date.now() - releaseAt < HOLD_CEILING_MS`. It already asserts `elapsed >= HOLD_CEILING_MS - HOLD_QUIET_MS`.
- 1627: the no-wake check after the restart becomes conditional on the same window, and it gains `elapsed >= HOLD_CEILING_MS - HOLD_QUIET_MS`. Its upper bound changes from `release + HOLD_CEILING_MS + HOLD_QUIET_MS * 6` to `max(release + HOLD_CEILING_MS, reopened) + HOLD_QUIET_MS * 6`, where `reopened` is read when the second `open()` resolves. At normal speed this is today's bound; under a late open it no longer counts the opens, and a ceiling restarted by the reopen (a wake near `reopened + 1200`) still fails it.
- 1673: conditional no-wake check, and `elapsed(woken, second) >= HOLD_CEILING_MS - HOLD_QUIET_MS`.
- 1187: wait until `rig.startHeldAt` is set, then replace `jarvisTurns() === 0` with "no `jarvis-woken` event recorded at or after `rig.startHeldAt`", after the first settle and again after release. A wake before the start reached the daemon is correct stuck-story behaviour under a slow open. `rig.story().worker` is still asserted.
- Each of these seven runs twice: as today, and with `openDelayMs: QUIET_MS * 1.5`, named "... when the daemon opens late". Adds roughly 15 s to a 180 s file.

## Acceptance criteria

1. With `openDelayMs: 450` (more than QUIET_MS), the news-wake test (115) and the stuck-story test (878) pass, as do the late variants of 966, 1187, 1557, 1627 and 1673. On base `c482f7e` with the test commit's rig, the late variants carrying today's assertions fail: 115, 878, 1557, 1627, 1673 on `1 !== 0`, and 1187 fails rather than hangs.
2. Every no-wake assertion in those tests runs only while `Date.now()` minus the anchor event's `at` is under the window, read synchronously with the turn count. Shown at normal speed by a hand check: the conditional's body replaced with `assert.fail` makes each normal variant fail, so no guard is vacuous (for example a `NaN` anchor).
3. A wake after the window has passed never fails a "waits for quiet" check: a scratch copy of the final file with every open delayed 1500 ms (past the 1200 ms ceiling) passes 115, 878, 966, 1187, 1557, 1627 and 1673. 1572, 1589 and 1640 are expected to fail there and are named in the handoff.
4. The tests stay meaningful. Each hand mutation below is made in the worktree with the machine otherwise idle, run on the normal variants, then restored from the commit with `git diff --quiet` confirming it. The measured `rig.open()` time is recorded beside each result, since a mutation run whose open takes longer than the window proves nothing.
   - Delete the quiet skip at `coordinator.mjs:282`: 115 and 878 fail.
   - At `coordinator.mjs:282`, replace `intake ? quietMs * intakeGrace : quietMs` with `quietMs`: 966 fails.
   - Make `releasing()` (`coordinator.mjs:97`) return false: 1557, 1627 and 1673 fail.
   - Drop `!story.worker` from `unstaffed` (`coordinator.mjs:106`): 1187 fails. (Checked during planning on today's test: it fails `1 !== 0`. Dropping `!busy` is not caught, because `assign-worker` is recorded before the launch the gate holds.)
5. `node --test command-center/coordinator.test.mjs` passes, and so does `node affected-tests.mjs --e2e`.
6. No other file changes; the comment ratchet holds.

## Test level

Unit/integration, in the existing file. Phase 2 (test author): add `openDelayMs`, the gate release in teardown, `startHeldAt`, and the late variants of the seven tests with today's assertions; red is those variants failing on unchanged code, as in criterion 1. Phase 3 (implement): change the assertions as in Fix; green on both variants. Focused: `node --test command-center/coordinator.test.mjs` (about 3 minutes). Full gate: `node affected-tests.mjs --e2e`. Mutation: no production file changes, so the Stryker gate is not applicable; criterion 4's hand mutations stand in for it in the verification notes. CI may be refused by the Actions billing block; the race is shown locally either way.

## Run decisions

- Before and after: none (q-before-after). Evidence is the test output and hand-mutation results in the handoff.
- Architecture diagram: none (q-diagram); no `diagram` on the plan event.

## Out of scope

- `coordinator.mjs`, `serve.mjs` and every other file. STDIN-1 and STALE-1 change `serve.mjs`; no open story lists `coordinator.test.mjs`, so no overlap.
- 1572, 1589 and 1640: passed with a 450 ms delay (700-900 ms slack). Their later assertions need a handoff, process exit or event inside the 1200 ms hold window; past it no assertion change makes them pass, only a redesign.
- The many other `jarvisTurns(), 0` assertions that check something is never news; they do not race the window.

## Plan critique

Two Claude seats, each given the issue criteria, constraints and draft separately; no second provider (cross-model review is off). Agreed findings, all taken: wrong test and coordinator line numbers (fixed); 1627's upper bound would break its late variant and the 1500 ms run (bound now anchored on the reopen too). Single-seat findings, verified and taken: the planned 1187 mutation (`!busy`) is not caught, confirmed by running it (replaced with `!story.worker`, confirmed caught); `release.at` does not exist on `recordEvent`'s result, which would have made the hold guards silently vacuous (anchor read from history; criterion 2 adds a hand check that every guard runs); 1187's check passed vacuously if the start never reached the gate (now waits for `startHeldAt`); 966 had no mutation (added); mutation runs on a slow machine prove nothing (open time recorded). Late variants cannot show the coordinator waits; stated in decision 4. Every criterion re-checked against the revised plan.

## Context pack

CQW-1, issue #84. Base origin/main 594a087. Branch `story/cqw-1-coordinator-test-quiet-window`.

### Files and entry points

- `command-center/coordinator.mjs:282`: the coordinator skips a story while `Date.now() - Date.parse(story.updatedAt) < quietMs` (12 × quietMs for a fresh scout story, `intakeGrace` at line 11). Quiet is measured from the story's last event, not from when the daemon opened. This is correct product behaviour; no change expected here.
- `command-center/coordinator.mjs:102`: the release hold, also measured from the release event's `at` against a ceiling of `quietMs * intakeGrace`.
- `command-center/coordinator.test.mjs`: the rig `coordinated()` (line 33) records events into the store, then `rig.open()` (line 95) calls `start()` from `serve.mjs`, which starts the coordinator's poll (`serve.mjs:344-352`). QUIET_MS = 300, POLL_MS = 50 (lines 11-12).
- Tests that record the story's events before `rig.open()`, then pause a fixed time after open and assert no wake. Each has a deadline counted from an event recorded before open, so the time `rig.open()` takes eats its slack:
  - line 114 (issue's first test): pause 100 ms after open, quiet 300 ms from the handoff. Slack 200 ms.
  - line 877 (stuck story, issue's second test): same shape, slack 200 ms.
  - line 966 (intake grace): quiet 100, grace 1200 ms from create; asserts at open+300 and open+600. Slack 600 ms.
  - line 1557 (release hold, the third test the issue names, formerly ~1438): pause 800 ms after open, ceiling 1200 ms from the release. Slack 400 ms.
  - line 1572 (handoff during hold): pause 500 then a handoff that must wake before the ceiling. Slack 700 ms.
  - line 1589 (sleeper): pause 400, slack 800 ms.
  - line 1627 (daemon restart): open, pause 400, close, open, pause 400, assert no wake; ceiling 1200 ms from the release. Slack ~400 ms less two opens.
  - line 1640: pause 300, slack 900 ms.
  - line 1673 (latest release decides): pause 800, slack 400 ms.
- line 1187 ("a story whose worker start is in flight is not woken with no news"): not the pause-then-assert shape, but the same race. The stuck story ages during open, so Jarvis can be woken before `requestStart` arrives. With the delay it hangs instead of failing (killed at 60 s); without it, it passes in 2.9 s. Mechanism not traced; the likely cause is teardown waiting on the `holdWorkerStart` gate, never released once the assertion fails. A hang stalls the whole file, so any fix must cover this test although the issue does not name it.
- Many other `jarvisTurns(), 0` assertions (lines 193-1779) assert that something is never news; they do not race the quiet window.

### Rules that apply

- `AGENTS.md`: no comments in source files (comment ratchet); no package dependencies; run `node affected-tests.mjs --e2e` as the test gate, foreground; tests that start or stop processes stop only their own (the sleeper at line 1520 kills only its own child, by handle).
- The fix is test-only unless the plan says otherwise; the coordinator's behaviour is right.
- Profile gates: test `node affected-tests.mjs --e2e`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, Stryker mutation on changed ranges. No review bot. Cross-model review off.
- Team rule: reply to every PR comment before resolving it.

### Commands

- Focused: `node --test command-center/coordinator.test.mjs` (about 3-4 minutes on this machine).
- Full gate: `node affected-tests.mjs --e2e`.
- Reproduction: a scratch copy of the test file with `await pause(OPEN_DELAY_MS)` before `start()` in `rig.open()`, imports pointed at the worktree; `OPEN_DELAY_MS=450 node --test <copy>`. Kept outside Git under the story folder.

### Reproduction result

Evidence under `~/.ai-sdlc/stories/CQW-1/repro/`. `coordinator.repro.test.mjs` is the test file with a 450 ms `pause(OPEN_DELAY_MS)` before `start()` in `rig.open()`; its imports point at this worktree by absolute path.

- Baseline, no delay (`base.txt`): every test passes, exit 0, 183 s.
- `OPEN_DELAY_MS=450`, timing tests only (`delay450-timing.txt`): 5 fail, 4 pass. Fail: 114, 877, 1557, 1627, 1673, each `1 !== 0` on its no-wake assertion. Pass: 966 (intake grace), 1572, 1589, 1640.
- `OPEN_DELAY_MS=450`, line 1187 only (`delay450-inflight.txt`): hangs, killed at 60 s. Passes in 2.9 s without the delay. The full delayed run (`delay450.txt`) stalled at this test, after the two named failures.

### Similar earlier changes

- 9e45f2f IDLE-1 (#74) added the line 114 and 877 tests.
- 1d74566 REL-1 (#134) added the release-hold tests at 1530-1690 with HOLD_QUIET_MS = 100.
- e4c2c1a E2ED-1 (#186) and ed348d8 SUPT-1 (#192): earlier fixes that made tests wait for the write they expect instead of a fixed pause.
- 8a0e8e5 STLW-1 (#193) last changed coordinator.mjs and this test file.

### Risks

- A test-only fix must keep each test able to fail when the coordinator wakes Jarvis with no quiet wait (issue acceptance criterion 4).
- `rig.open()` timing is the variable: any assertion that depends on wall time after open stays flaky. Assertions read from the recorded `jarvis-woken` event's `at` against the triggering event's `at` are on the daemon's own clock and do not depend on load.
- Precedent in the file: line 1566 checks `elapsed(rig, woken, release) >= HOLD_CEILING_MS - HOLD_QUIET_MS`, comparing the recorded wake time with the trigger event's time. Load cannot break it, and it fails if the coordinator wakes Jarvis at once.
- For the hold tests, an open delay past the 1200 ms ceiling makes any wall-clock "not yet woken" check impossible. Issue criterion 1 ("delayed by more than QUIET_MS") has to be read against each test's own window.
- A test-only change may leave Stryker no production ranges to mutate. The plan must say how issue criterion 4 is proven, for example by removing the quiet check at `coordinator.mjs:282` by hand and showing the new assertions fail.
- Parallel stories: STDIN-1 and STALE-1 change `command-center/serve.mjs`; this story should not touch it. No other open story lists `coordinator.test.mjs`.
- CI may be refused by the Actions billing block; the race is shown locally.
