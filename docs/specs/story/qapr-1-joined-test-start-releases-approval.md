# QAPR-1: An automatic test start that joins a queued manual start carries the approval, so the approval is released when that turn ends

Work item: original issue 166. Branch `story/qapr-1-joined-test-start-releases-approval`, base `ac07f5d` (= origin/main; no rebase needed). Spec: `docs/specs/story/qapr-1-joined-test-start-releases-approval.md`.

## Problem

When the owner approves a plan while a manual start for the same story is already queued behind a running turn, the daemon's automatic test start joins the queued start. The approval is then held in `sent` until the daemon restarts. Every later `deliver` skips it, so if the test author's turn ends without acknowledging the approval, nothing hands it to the test author again, and the story shows a pending approval that nobody carries (the delivery model's `NeverBlocked` harm).

Expected: the approval stays reserved while the joined test author's turn runs, and is released when that turn ends, as it is when the automatic start runs alone.

## Reproduction

Throwaway Command Center (port 0, temp database, scripted launch, no model), on ac07f5d, `repro.mjs join`:

1. A released planner's process still runs for 3 s.
2. POST `/api/decision` approve: phase becomes `testing`, the 1.5 s batch timer starts.
3. At once POST `/api/worker/start`: queued behind the planner pid (202).
4. The batch fires; `onDecision` calls `beginWorker({ automatic: true, carriedBy })`, which joins the queued start.
5. The planner exits; the test author is assigned and launched once; its turn ends without an ack.
6. POST `/api/deliver` replies `{"seqs":[],"told":"nobody"}`; 0 messages reach the worker; the approval is still pending.

Control (`repro.mjs control`, approval alone): `{"seqs":[9],"told":"worker"}`, 1 message.

## Root cause

1. `command-center/serve.mjs:206-254` `beginWorker`: when `starts` has the story and the call is `automatic`, it returns `starts.get(story)`, the manual start's promise. That `startStoryWorker` call got the manual input, whose `carriedBy` is undefined, so `onTurn` (`serve.mjs:141`) reports the turn to nobody.
2. `serve.mjs:274-293` `onDecision` awaits that promise and returns `'worker'`.
3. `command-center/console-service.mjs:93-121` `hand`: `told === 'worker'` with an empty `turns`, so neither the `finally` release (`told !== 'worker'`) nor `Promise.all(turns).then(release)` (needs `turns.length`) runs. The seq stays in `sent`, and `deliverPending` (line 134) filters it out.

## Settled decisions

All settled by the planner; no owner question was needed. Request changes on any you disagree with.

1. Fix direction 1 (the join carries the decision), not direction 2 (`hand` releases when no turn was reported). Direction 2 releases the approval while the joined test author's turn still runs, so a Jarvis `deliver` in that window queues a second message behind the turn and relies on the `pending()` re-check to drop it; that weakens `NoDuplicateDelivery`. Direction 1 keeps the invariant the code already holds for every other start: a decision stays reserved while a turn carrying it runs.
2. No handling for a join that arrives after the start's `onTurn` already fired: it cannot happen. A join happens only while `starts` holds the start. From `onTurn` (`serve.mjs:141`) through `return started` to the `finally` that deletes the start (`serve.mjs:246`), the code runs only synchronous steps and promise callbacks, with no `await` on outside work; the batch timer and an HTTP `deliver` each run as their own event-loop task, so neither lands in between. A join while the start waits behind the running turn or during the launch's settle window (even if the new worker records `release-worker` then) adds its carrier before `onTurn` fires. A later change that adds an `await` after `launch` in `startStoryWorker` reopens this, which the spec names.
3. `deliver` replying `queued` while the joined start waits behind the running turn stays as it is: the reply is accurate then, and the approval is released by the turn end after this fix.
4. The approval model gets the join: a reservation state, a `joinCarries` flag and a `NeverBlocked` invariant in `command-center/approval-model.mjs`, so the model fails without the fix. No fallback to documenting a gap.
5. No new e2e scenario. The bug came from review, not a live story, and the `serve.test.mjs` test drives the real daemon over HTTP. The existing `node e2e/run.mjs` runs in the gate.

## Fix

### command-center/serve.mjs

`beginWorker` keeps a list of carriers with each start it creates: the creating call's `carriedBy`, if any. In the input it spreads into `startStoryWorker`, it replaces `carriedBy` with one function that calls every carrier in the list with the turn's `ended`, so the creating call's carrier is called once. A joining automatic call with a `carriedBy` adds it to that start's list before it returns `starts.get(story)`. A manual call that joins is still refused (409) as today. The list lives next to `starts` and is removed with it.

### command-center/approval-model.mjs and its test

New state: `reserved` (the approval is in `sent`), `handing` (a hand awaits its start), and which start and turn carry the approval. `RequestStart` becomes `RequestStart(manual)` and `RequestStart(automatic)`. `RequestStart(automatic)` is allowed only while the approval is not reserved (the code's `hand` drops seqs already in `sent`, and `deliverPending` returns early while a start is queued); it reserves the approval and opens the hand. With `joinCarries`, an automatic request that joins a waiting start marks that start as carrying; without it, only a start it creates carries. `Settled` resolves the hand; a carrying start's turn becomes a carrying turn; `TestTurnEnds` of a carrying turn after the hand resolved, or `Settled` after it ended, releases the reservation; `LaunchFailure` resolves the hand and releases it; `Restart` clears both. New invariant `NeverBlocked`, as the delivery model defines it: approval pending, reserved, no unresolved hand and no carrying turn. `approvalCurrent` gains `joinCarries: true`.

### .agents/skills/verify-decision-delivery/SKILL.md

- `releasesAtTurnEnd` row: "`serve.mjs` calls it with the `ended` of each turn it starts, the approval kickoff included, and of a queued start an automatic approval start joins", and the new `serve.test.mjs` test added to its test column.
- Approval-model paragraph: name `RequestStart(manual)`, `joinCarries` and `NeverBlocked`, and replace "not arbitrary manual starts" with "one manual start request and the automatic start that may join it".
- The same paragraph's list of `serve.test.mjs` tests that pin coalescing gains the new test.
- "What it does not cover": recheck against the change.
- Coverage record: add `serve.mjs` `beginWorker` and the `carriedBy` that `startStoryWorker` passes to `onTurn`; move the commit forward only after both models rerun.

## Acceptance criteria

1. The reproduction no longer fails: after an approval whose automatic test start joined a queued manual start, and whose test author turn ended without acknowledging it, `deliver` replies `{seqs:[<approval seq>], told:'worker'}` and the test author gets exactly one message; one test author was launched.
2. While the joined test author's turn runs, `deliver` replies `{seqs: [], told: 'nobody'}`, so the approval is not handed twice. This holds on ac07f5d too; it guards against releasing early (fix direction 2), not against this bug.
3. A manual start that arrives while another start is queued is still refused with 409, unchanged.
4. An approval with no queued manual start behaves as today (existing test "an approval whose test author kickoff ends without acknowledging it is handed to that test author again by deliver" still passes).
5. `checkApproval({ ...approvalCurrent, joinCarries: false })` fails `NeverBlocked` with a trace through `RequestStart(manual)`, `RequestStart(automatic)`, `Spawn`, `Settled` and `TestTurnEnds`; `checkApproval()` passes, including the existing per-flag loop in `approval-model.test.mjs`; `node --test command-center/delivery-model.test.mjs` passes.
6. `.agents/skills/verify-decision-delivery/SKILL.md` says what the Fix section above lists.
7. No source comments, no package dependencies, `node affected-tests.mjs --e2e` passes.

## Test level

Integration through the real daemon, the lowest level that holds the join: the bug needs the dashboard batch, `beginWorker`, the supervisor's queue and `hand` together.

- `serve.test.mjs`, written first, red on ac07f5d: "an approval whose automatic test start joined a queued manual start is handed to the test author again by deliver after its turn ends without acknowledging it". Based on the test at line 702 and the repro: a released planner turn running past the batch window; approval POSTed to `/api/decision` so `notify` arms the batch (not `deliver`, which returns early while a start is queued); manual `/api/worker/start` replies queued; the batch fires; the test author's scripted turn is held open and `deliver` replies `{seqs: [], told: 'nobody'}` (criterion 2); the turn ends with 1; `deliver` replies `told: 'worker'` with the approval seq and one message reaches the test author (criterion 1). Only the post-turn assertion is red today: `seqs: []`, `told: 'nobody'`.
- `approval-model.test.mjs`: `joinCarries: false` fails `NeverBlocked` with the trace in criterion 5. Red today: no such flag or invariant.
- Focused: `node --test command-center/serve.test.mjs`, `node --test command-center/approval-model.test.mjs`, `node --test command-center/delivery-model.test.mjs`.
- Full gate: `node affected-tests.mjs --e2e`. Mutation: Stryker on changed lines of `serve.mjs` and `approval-model.mjs`, `{tests}` = `command-center/serve.test.mjs command-center/approval-model.test.mjs`.

## Run decisions

- Before and after: none. Nothing in the Command Center UI changes; the red-then-green test output and the repro script's `join` output before and after are the evidence, recorded in the handoffs. Request changes if you want the repro output pair attached as a before-and-after.
- Architecture diagram: none; one function changes inside one file.
- Owner checks: none.

## Out of scope

- `command-center/console-service.mjs`: unchanged under decision 1.
- A start that resolves without ever reporting a turn: unreachable for command-line harnesses today, and not this bug.
- A joined start that is refused or fails: `onDecision` already returns `nobody`, `hand` releases the approval and `blockTestStart` blocks the story, as today.
- Parallel stories own other files: GCON-1 (store, roles, skills), STLW-1 (`coordinator.mjs`), SLOT-1 (`affected-tests.mjs`), SUPT-1 (`supervisor.test.mjs`), RBMG-1 (`watcher.mjs`, runbook). This story touches none of them; `.agents/skills/verify-decision-delivery/SKILL.md` and `approval-model.mjs` are claimed by no running story.

## Plan critique

Two Claude seats, each given the issue, the constraints and this draft separately. No second provider reviewed the plan: cross-model review is off for this run.

1. Both: the coverage record lists only `deliver` and `onDecision` under `serve.mjs`, so a later change to `beginWorker` would not prompt a model rerun. Accepted: `beginWorker` and the `carriedBy` wiring are added.
2. Both: criterion 2 passes on ac07f5d, and the test never called `deliver` mid-turn. Accepted: the test now asserts it mid-turn, and the plan says only the post-turn assertion is red.
3. Both: the model change needs new state, not only a typed `RequestStart`, and the fallback could leave criterion 5 unmet. Accepted: the state is listed and the fallback dropped (decision 4).
4. Seat 1: `NeverBlocked` without "no unresolved hand" breaks right after the join, before `Spawn`, which fails the per-flag loop's `Spawn` check and misstates the code (the hand still awaits the start). Accepted: the delivery model's definition is used, and criterion 5 names the trace.
5. Seat 1: a second automatic request could reserve twice or add a second carrier and hide the failure. Accepted: `RequestStart(automatic)` needs the approval unreserved, as `hand` and `deliverPending` do.
6. Seat 1: decision 2's reason was wrong (a worker can release during the launch's settle window, leaving `story.worker` empty), though its conclusion holds. Seat 2 raised the same window as a possible late join (low confidence). Checked: a join in that window adds its carrier before `onTurn` fires, and nothing between `onTurn` and the start's removal yields to another task. Decision 2 now gives that reason; no stored `ended` is added.
7. Seat 2: the spread of `input` into `startStoryWorker` must replace `carriedBy`, or the creating carrier fires twice. Accepted (Fix).
8. Seat 2: the skill's coalescing test list also gains the new test. Accepted.

## Context pack

### Files and entry points

- `command-center/serve.mjs`: `beginWorker` (209-256, the join at the end returns `starts.get`), `startStoryWorker` (57-151, `onTurn: running => { turn = running; carriedBy?.(running.ended); }` at 139), `onDecision` automatic test start (283-296), `queueBehind`.
- `command-center/console-service.mjs`: `hand` (93-121: `sent`, `waiting`, `carriedBy`, `release`), `deliverPending` (126-155), `notify` batch (78-90).
- Tests: `command-center/serve.test.mjs` (queued-start block 1198-1525; `approvedFixture` 283, `startFixture` 743, `runningTurn` 1206, `quietLaunch` 1217; closest existing test: "approving a plan while the planner turn still runs replies queued at once…" at 1350), `command-center/console-service.test.mjs` (`hand`/`carriedBy` tests 370-500, 960-1110).
- Models: `command-center/delivery-model.mjs` (+ test) has `NeverBlocked`, but models no joined start; `command-center/approval-model.mjs` (+ test) models overlapping manual/automatic `RequestStart` but not `sent`/`carriedBy`. Neither covers this interleaving today.
- e2e: `e2e/run.mjs`, scenarios under `e2e/scenarios/`; closest: `start-and-deliver-queued-behind-turn.mjs`, `restart-answer-queued-behind-turn.mjs`. `e2e/README.md` says how to write one.

### Rules that apply

- AGENTS.md: a change to how decisions reach a worker or how worker turns start is checked by the delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`) and tried end to end with `node e2e/run.mjs`. The fix touches `hand` or `beginWorker`/`onDecision`, both named in that skill's trigger list. No HTTP route or its guard changes, so the "one refused, one accepted request" scenario rule does not apply. This bug came from review, not a live story, so the "live bug gets a scenario" rule does not force one; the planner decides whether an e2e scenario earns its place.
- No comments in source (`comment-ratchet.mjs`); a reason the code cannot show goes in an ADR (next free number at publish time; last is 0045). No package dependencies. Harness-neutral store and Command Center.
- Stryker does not touch `command-center/ui`; not relevant here (no UI change).
- Gates (profile): test `node affected-tests.mjs --e2e` (foreground or wait for exit; run detached and wait in chunks if it exceeds the command limit), secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, mutation via Stryker command runner on changed ranges with `{tests}` = `command-center/serve.test.mjs` and/or `command-center/console-service.test.mjs` plus changed test files. Lint/typecheck/build/deps/static analysis declined.
- Spec: `docs/specs/story/qapr-1-joined-test-start-releases-approval.md` (existing specs drop the `story/` prefix), first commit after approval.
- Before-and-after: not visible in the Command Center UI; recommend none (test output proves it). Architecture diagram: recommend none.
- Cross-model review off; Claude-only seats. Review round limit 3. Reply to every PR comment before resolving.

### Commands

- Focused: `node --test command-center/serve.test.mjs` and `node --test command-center/console-service.test.mjs` (add `--test-name-pattern` for one test).
- Models: `node --test command-center/delivery-model.test.mjs`, `node --test command-center/approval-model.test.mjs` (~40 s each or more).
- e2e: `node e2e/run.mjs`.
- Gate: `node affected-tests.mjs --e2e`.
- Repro: `node ~/.ai-sdlc/stories/QAPR-1/repro.mjs <worktree> join|control`.

### Similar earlier changes

- 1b18fb6 SRVT-1 (#156): introduced `queuedStarts`, the `queue` callback and the join return; this bug is its review finding C2.
- afd7a7d DLVF-1 (#184): `undelivered` reason path in `deliver`/`hand`.
- 073e06e LAUNCH-1 (#115): assign before spawn; `startStoryWorker` shape.
- ADR 0042 explains start and deliver replying queued behind a running turn.

### Risks

- Timing-sensitive tests: the bug window is the 1.5 s batch; tests should drive the join deterministically (e.g. record approve via `/api/decision`, start manually behind a running turn, as the repro does) rather than sleep-race.
- Late join after `onTurn` already fired (option 1) or duplicate message in the release window (option 2).
- The models do not cover the join; a fix verified only by unit tests leaves the model silent on it. Planner to decide whether to extend `approval-model` or `delivery-model`.

Parallel stories: Expected files `command-center/serve.mjs`, `command-center/console-service.mjs` (+ their tests, possibly a model and an e2e scenario). Running in parallel: GCON-1 (store, roles, skills, README), STLW-1 (`command-center/coordinator.mjs`), SLOT-1 (`affected-tests.mjs`), SUPT-1 (`command-center/supervisor.test.mjs`), RBMG-1 (`mission-console/watcher.mjs`, runbook). No overlap. If the fix needs `delivery-model.mjs`/`approval-model.mjs` or `.agents/skills/verify-decision-delivery/SKILL.md`, none of those is claimed by another story. Serve lane queue behind this story: #139, #98, #16, #154.
