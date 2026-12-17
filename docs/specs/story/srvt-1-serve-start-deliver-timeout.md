# SRVT-1: `serve.mjs start` and `deliver` say at once that the request is queued behind the running turn, instead of failing after five minutes

Work item: #55. Branch `story/srvt-1-serve-start-deliver-timeout`, base `064960f` (current origin/main). Spec: `docs/specs/story/srvt-1-serve-start-deliver-timeout.md`.

## Problem

When a story's previous turn is still running, the daemon holds the HTTP reply to `start` and `deliver` until that turn ends. The CLI's `fetch` gives up after the 300 s headers timeout and prints `fetch failed` (exit 1), and the daemon then does the work anyway. A retried `start` gets 409 "already in progress". In PROF-1 Jarvis asked the owner to restart the Command Center for no reason. A third mismatch: `deliver` says `nobody` while a decision the dashboard already handed waits behind the turn, and `BACKGROUND.md:17` reads `nobody` as "staff the phase".

## Reproduction

Scout script `<AI SDLC home>/stories/SRVT-1/repro.mjs`, output `reproduction.txt` beside it. With a turn held 330 s, `start` and `deliver` each exit 1 after 306.9 s with `fetch failed`, a retried `start` gets 409 at once, and the daemon does both later. `deliver` after the dashboard batch handed the answer returns `{"seqs":[],"told":"nobody"}` in 0.1 s.

## Root cause

- `command-center/serve.mjs:75`: `startStoryWorker` awaits `supervisor.idle(id)` before it assigns and spawns; `/api/worker/start` (`console-service.mjs:227`) awaits the whole start.
- `serve.mjs:256` passes `after = supervisor.idle(story)` into `messageWorker` (`adapters/harnesses.mjs:272-276`); `hand` (`console-service.mjs:91`) awaits it, `deliverPending` (`:119`) awaits `hand`, `/api/deliver` (`:225`) awaits `deliverPending`.
- `serve.mjs:312` `post()` is a bare `fetch`, so undici's 300 s headers timeout ends the wait.
- `console-service.mjs:120`: `deliverPending` skips seqs reserved in `sent` and reports `nobody` when none are left.

The hold is correct (one turn per worktree); the reply should not wait for it.

## Settled decisions

1. Reply at once with a `queued` result while the daemon keeps the request and carries it out when the turn ends (`srvt1-reply-at-once`). Waiting cannot be safe: a Claude Code Bash call stops at 10 minutes; a turn has no limit.
2. The dashboard-batch `nobody` case is in this story: decisions already handed and waiting behind a running turn are reported `queued` with their seqs; decisions already delivered into a running turn are not (`srvt1-dashboard-nobody`).
3. No before-and-after (`srvt1-before-after`).
4. No architecture diagram (`srvt1-diagram`).
5. Queued means a turn of the story is running when the request arrives (the supervisor's `running(id)`, which counts a released worker's turn), checked before the wait; no reply timer (`srvt1-detect-queued`).
6. A repeated `start` while one is queued is refused, exit 1, nothing launched: "A worker start for <story> is already queued behind the running turn (pid N). This kickoff was not used. When that turn ends the daemon records assign-worker; deliver further instructions to that worker." A start launching but not queued keeps today's "already in progress" wording (`srvt1-repeat-start`).
7. A queued start that fails after the turn ends (`srvt1-queued-failure`): a launch failure after `assign-worker` is recorded as today's `release-worker` by jarvis with detail "A queued start failed after the running turn ended: <error>."; a refusal before `assign-worker` is recorded as `activity` "A queued start was refused when the running turn ended: <reason>." when the story has no worker, and only logged by the daemon when another worker was assigned meanwhile (the store refuses an `activity` without its assignment, `store.mjs:252`). Both leave Jarvis to the existing "No news" wake; neither changes the store's wake rules.
8. `deliver` while a start is queued and no worker is assigned yet answers `told: "nobody"` with reason "A worker start for <story> is queued behind the running turn; deliver again after its assign-worker." (`srvt1-deliver-no-worker`).
9. Planner-settled, applying decision 7: a queued start dropped at shutdown is recorded as a refusal before assignment; a refused `activity` record falls back to the daemon log; a failed launch whose process cannot be stopped records `activity` on its assignment.
10. Planner-settled, applying decisions 1 and 5: a testing auto-start behind a running turn makes `deliver` reply `queued`.

## Fix

The daemon keeps its order: it waits for idle, then assigns, then spawns, and it reserves a decision in `sent` before handing it. Only the HTTP reply moves earlier, and it is signalled by the daemon at the moment it is about to wait behind a running turn.

### command-center/supervisor.mjs

Add `waitingOn(id)`: the pid of a running turn of the story (owned or adopted, worker or released worker), or `undefined`. `running(id)` keeps its meaning.

### command-center/serve.mjs

- `beginWorker`: the synchronous checks (`stopping`, story exists, prompt, blocker, phase, already has a worker) still refuse at once with today's status codes. When `supervisor.waitingOn(story)` returns a pid, the stored start is marked `queued: { pid }` until `supervisor.idle` resolves, then unmarked. A manual start that is queued returns `{ story, queued: true, behind: { pid } }` without awaiting, and its promise gets a rejection handler that logs. Automatic test starts get the same mark but keep returning the promise to their caller.
- A repeat manual start while the stored start is marked queued throws 409 with the decision 6 wording; once unmarked (assigning or launching), today's "already in progress" wording.
- `startStoryWorker` takes the `queued` mark. For a queued start, a refusal after `idle` (re-run `startable()`, worktree check, `prepare`) and the stop rejection of `idle` at shutdown (`supervisor.mjs:213-216`) record `activity` with the decision 7 refusal detail when the story has no worker, then rethrow the original error. If that record is itself refused (phase with no reporting worker, `store.mjs:251`; story gone; another worker assigned), the daemon logs the original reason with `console.error` and still rethrows the original error.
- For a queued start, `abandon`'s `release-worker` detail gets the decision 7 failure prefix. When the failed process could not be stopped and its turn is kept (`serve.mjs:86-90`, no release), the daemon records `activity` on that assignment with "A queued start failed after the running turn ended and its process may still be running: <error>.", so the error is not lost; the turn's later `turn-ended` follows as today.
- `onDecision` receives a `queue(pid, seqs)` callback from the service. It calls it, with the seqs it is about to wait with, just before each wait that `supervisor.waitingOn` says is behind a running turn: before `deliver` (after the coordinator-notice filter, so answers routed to Jarvis are never reported queued), after `beginWorker` returns the automatic start's promise and before awaiting it (so a synchronous refusal is not reported queued), and before the `stale` path's `supervisor.session` wait. The coordinator path returns as today.
- The service gets `startQueued: id => the queued pid of the stored start, if any`.
- CLI: `requestStart` and `requestDelivery` print the JSON and exit 0 for a 202 reply, as for 200.

### command-center/console-service.mjs

- `hand` passes `queue` to `onDecision`. Calling it marks those seqs in a `waiting` map (seq to token) and resolves a per-hand `queued` signal. A seq leaves `waiting` when the turn that carries it starts (`carriedBy`) or when `onDecision` settles, whichever is first, so a decision inside the new turn's 10 s settle window is not reported queued. The `sent` reservation and its release are unchanged.
- `deliverPending(story)`: races `hand` against its `queued` signal. On `queued` it replies `{ story, seqs, told: "queued", behind: { pid } }` at once, where `seqs` is the queued seqs plus the story's pending decisions already in `waiting` from an earlier hand, and attaches a rejection handler that logs to the detached `hand`. With no new records it replies `queued` with the story's seqs in `waiting` when there are any, `nobody` otherwise. Seqs in `sent` but not in `waiting` (already delivered into a running turn) are left out, as today.
- With no worker assigned and `startQueued(story)` returning a pid, and none of its pending decisions in `waiting`, the `nobody` reason is the decision 8 wording; seqs in `waiting` are reported `queued` first; `deliverPending` then does not await a hand that would wait on the queued start.
- `/api/worker/start` and `/api/deliver` reply 202 for a result with `queued`, 200 otherwise.

### adapters/harnesses.mjs

No change: `messageWorker` keeps awaiting `previous` and `after`.

### Docs

- `skills/jarvis/RUNBOOK.md:32`: the manual-start refusal sentence adds the decision 6 refusal for a queued start.
- `RUNBOOK.md:36` (Start a worker): "With a turn of the story still running it prints `{"story": ..., "queued": true, "behind": {"pid": N}}` at once; the daemon records `assign-worker` when that turn ends. A second start meanwhile is refused as already queued: deliver further instructions to that worker."
- `RUNBOOK.md:37` (Message a worker): add `queued` ("handed to the worker, waiting behind its running turn"); replace "empty seqs mean the worker has everything" with "empty seqs with `worker` or `acknowledged` mean the worker has everything; `queued` lists the decisions waiting behind the turn"; name the decision 8 reason.
- `RUNBOOK.md:57`: the ten-second watch and the failure printout apply to a start that is not queued; a queued start's failure arrives as a release or activity detail followed by a "No news" wake. Replace the #55 workaround sentence.
- `skills/jarvis/BACKGROUND.md` steps 3 and 4: a `queued` start or delivery is done for this turn (do not restaff, do not retry); `nobody` with the queued-start reason means wait for `assign-worker`; a "No news" wake after a queued start means reading the release or activity detail.
- `.agents/skills/verify-decision-delivery/SKILL.md` `JarvisDeliver` row: `deliverPending` replies when the daemon signals a wait behind a running turn; the hand's order is unchanged.
- New `docs/adr/0042-start-and-deliver-reply-queued-behind-a-running-turn.md`; the reply lists in `docs/adr/0002-…md:16` and `docs/adr/0024-…md:15` add `queued` with a link to it.
- `e2e/README.md`: the new scenario's row.

## Acceptance criteria

1. The reproduction no longer fails: with a story turn running, `serve.mjs start` and `serve.mjs deliver` exit 0 within a few seconds and print a result with `queued` and the running turn's pid; neither prints `fetch failed`.
2. A queued start still produces `assign-worker` and a turn after the running turn ends; a queued delivery reaches the assigned worker, which receives it once.
3. A second manual `start` while one is queued exits 1 with the decision 6 wording and launches nothing; the first start still runs. A second start while one is launching and not queued keeps "already in progress".
4. `deliver` after the dashboard batch handed a decision that waits behind a running turn reports `told: "queued"` with that seq. A decision in a turn that has started, including during its 10 s settle, is not reported `queued`; an answer routed to Jarvis is not reported `queued`.
5. In `testing` with no worker, a pending `approve` and the planner's released turn running, `deliver` replies `queued` at once and the test author starts when the turn ends.
6. With no turn running, `start` and `deliver` reply as today (`{session, log}`; `worker`, `acknowledged`, `coordinator` or `nobody`), with status 200.
7. The synchronous refusals (missing story, empty prompt, blocked, phase changed, already has a worker) still refuse at once with today's status, queued or not.
8. A queued start whose launch fails records `release-worker` with the decision 7 detail; one refused before assignment, or dropped at shutdown, with no worker assigned records `activity` with the decision 7 detail; when that record is refused, the daemon logs the reason. A failed launch whose process cannot be stopped records the activity in Fix. None leaves an unhandled rejection, including a detached hand rejected at shutdown.
9. `deliver` while a start is queued and no worker is assigned answers `nobody` with the decision 8 reason, at once.
10. The files in Docs carry the wording in Fix, and no file still says a `fetch failed` after five minutes is expected.
11. `node --test`, the delivery and approval models, and `node e2e/run.mjs` pass on both harnesses; no package dependency or source comment is added.

## Test level

- E2E, required by AGENTS.md for the changed routes and a live-story bug: `e2e/scenarios/start-and-deliver-queued-behind-turn.mjs`. A scripted turn holds for a few quiet periods. While it runs, `start` returns within about one quiet period with `queued` (fails fast on the unfixed code, which holds the reply); a repeat `start` is refused with the decision 6 wording (the refused request) while the first is accepted; a dashboard-handed answer then `deliver` reports it `queued`. After the turn ends, `assign-worker` follows and the answer reaches the worker once.
- Unit: `command-center/serve.test.mjs` (criteria 3, 5-8), `command-center/console-service.test.mjs` (criteria 4, 6, 8, 9), `command-center/supervisor.test.mjs` (`waitingOn`).
- Existing tests that change: `e2e/scripted.mjs:62` and `e2e/scenarios/story-to-pull-request.mjs:149` (repeat-start matcher where the start is queued); `command-center/restart-delivery.test.mjs:309-325` (now `queued` at once, then the acknowledged outcome checked on the store); `e2e/scenarios/failed-turn-answer-redelivered.mjs:94-95` (accept `queued` while the kickoff turn runs, then check delivery). `serve.test.mjs:511` keeps its wording (not queued).
- Focused: `node --test command-center/serve.test.mjs command-center/console-service.test.mjs command-center/supervisor.test.mjs command-center/restart-delivery.test.mjs`. Models: `node --test command-center/delivery-model.test.mjs command-center/approval-model.test.mjs`, read per `.agents/skills/verify-decision-delivery/SKILL.md`. E2E: `node e2e/run.mjs`. Before each commit: `node affected-tests.mjs`. Full: `node --test`.

## Run decisions

Before and after: none (decision 3). Architecture diagram: none (decision 4).

## Out of scope

- The daemon's hold order and the store's wake rules.
- Raising or replacing the CLI's HTTP timeout.
- MEDIA-1 may change `command-center/console-service.mjs`; CIRB-1 may change `skills/jarvis/RUNBOOK.md`; #54 waits for this story; ADR number 0042 may collide with a parallel story. Merge origin/main before publishing and resolve any overlap then.
- The stray background `jarvis.mjs record` in PROF-1 (REC-1).

## Plan critique

Two Claude seats, each given the same packet separately. No second provider reviewed the plan: cross-model sharing is not authorized in the profile. Both seats found these; each was verified and fixed:

1. The detached `hand` had no rejection handler (shutdown rejects, `supervisor.mjs:213-216`).
2. `waiting` held a seq through the new turn's 10 s settle (`harnesses.mjs:286-291`).
3. The decision 7 `activity` record can be refused (`store.mjs:251`), masking the error.
4. A queued start dropped at shutdown left no trace.
5. A testing `deliver` with no worker still waited via the automatic start (`serve.mjs:230-233`).
6. Answers routed to Jarvis (`serve.mjs:241-245`) would be reported queued.

One seat each, verified and fixed: an unstoppable failed process lost its error (`serve.mjs:86-90`); the queued mark's lifetime was unstated; `restart-delivery.test.mjs:309-325` and `failed-turn-answer-redelivered.mjs:94-95` break; `serve.test.mjs:511` does not change; `RUNBOOK.md:32,57` and ADRs 0002 and 0024 restate the replies. Planner-settled results: decisions 9 and 10.

## Context pack

### Files and entry points

- `command-center/serve.mjs`
  - `post()` (line 312): the CLI client. A bare `fetch` with no timeout handling, so undici's default 300 s headers timeout applies. The `start`/`deliver` CLI branch (line 328) prints the JSON reply or `error.message` ("fetch failed") and exits 1.
  - `startStoryWorker()` (line 61): `await supervisor.idle(id)` at line 75 holds the start until every running turn of the story ends, including a released worker's turn. `assign-worker` is recorded only after that (line 81).
  - `beginWorker()` (line 173): keeps one start promise per story in `starts`; a second manual start while one is held gets 409 "A worker start is already in progress..." (line 175). `busy: id => starts.has(id)` stops the coordinator waking Jarvis for that story meanwhile (line 279).
  - `onDecision` (line 223): `after = supervisor.idle(decision.story)` (line 256) is passed to `deliver()` → adapter `messageWorker`.
- `adapters/harnesses.mjs` `messageWorker()` (line 270): `await Promise.all([turns.get(session), options.after])` (lines 272-276) holds the resume until the session's previous turn and the story's running turns end, then spawns and waits `SETTLE_MS` (10 s) before returning.
- `command-center/console-service.mjs`
  - `hand()` (line 91): reserves seqs in `sent`, awaits `onDecision`; seqs stay reserved until the carrying turn ends.
  - `deliverPending()` (line 119): filters out seqs already in `sent`, so a `deliver` after the dashboard batch fired returns `{ seqs: [], told: 'nobody' }` at once, while the decision is still waiting behind the turn.
  - `/api/deliver` (line 225) and `/api/worker/start` (line 227) await the whole operation before replying.
- `command-center/supervisor.mjs` `idle()` (line 179): polls `running(id)` every second until no turn of the story runs.
- `command-center/coordinator.mjs`: `busy`, `unstaffed` (line 100, IDLE-1 "No news" wake) and `stalled`.
- Models: `command-center/delivery-model.mjs` (+ `.test.mjs`), `command-center/approval-model.mjs` (+ `.test.mjs`); the step table is in `.agents/skills/verify-decision-delivery/SKILL.md`.
- E2E: `e2e/rig.mjs` (`rig.start`/`rig.deliver` run the real `serve.mjs` CLI with `timeout: turnMs + 60000`), `e2e/scripted.mjs` (`serve()` tolerates "already in progress"; scripted Jarvis `coordinate()` waits for running turns before it starts or delivers, so today's e2e never exercises the hold from Jarvis), `e2e/daemon.mjs`.
- Docs that restate `start`/`deliver` replies:
  - `skills/jarvis/RUNBOOK.md` line 36 (start prints `{"session","log"}`), line 37 (deliver prints seqs and `worker`/`acknowledged`/`nobody`; "empty seqs mean the worker has everything"), line 57 (the #55 workaround: "fetch failed after about five minutes ... do not ask the owner to restart").
  - `skills/jarvis/BACKGROUND.md` lines 16-17 (start refusal "already ... starting means someone else staffed it"; deliver `nobody` / `acknowledged`).
  - `mission-console/README.md` and `e2e/README.md`: no restatement of the replies found; e2e/README's scenario table gains the new scenario.
  - `.agents/skills/verify-decision-delivery/SKILL.md`: step table (`JarvisDeliver` = `deliverPending` → `hand`).

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing; no package dependencies; no comments in source (`comment-ratchet.json`); a change to how worker turns start or decisions reach a worker is checked by the delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`) and by `node e2e/run.mjs`; a change to the HTTP route a worker start arrives on adds an e2e scenario with one refused and one accepted request; a bug found in a live story gets an e2e scenario that fails without the fix; harness-specific code stays under `adapters/`; ADR only for a reason the code cannot show, numbered at publish time.
- `private-details.test.mjs`: no owner names or private words in tracked files.
- Owner's global CLAUDE.md: candid, concise, plain active voice, no slop words.
- Profile: required gates `node --test`, `gitleaks git --no-banner --log-opts=origin/main..HEAD`, Stryker mutation on changed ranges; lint/typecheck/build/deps/static analysis declined. Spec at `docs/specs/story/srvt-1-serve-start-deliver-timeout.md` (the branch name without its `story/` prefix, as earlier specs are) as the first commit after approval. Pipeline "Tests" (also runs `node e2e/run.mjs`). Cross-model review off: Claude seats only. Implementation level full. Review round limit 3. Team rule: reply to every PR comment before resolving it.

### Commands

- Focused: `node --test command-center/serve.test.mjs command-center/console-service.test.mjs command-center/supervisor.test.mjs adapters/harnesses.test.mjs`
- Models: `node --test command-center/delivery-model.test.mjs command-center/approval-model.test.mjs`
- E2E: `node e2e/run.mjs` (both harnesses, ~3 min); one scenario: `node e2e/run.mjs "Claude Code" <scenario>`
- Before commit: `node affected-tests.mjs`; full: `node --test`.
- Reproduction (no repo change): `node <AI SDLC home>/stories/SRVT-1/repro.mjs <worktree> <out.txt> <holdMs>`; it opens the e2e rig (throwaway Command Center on a free port and temp database) and drives the real `serve.mjs` CLI.

### Similar earlier changes

- `073e06e` LAUNCH-1 (#115): assign a worker before its program starts; added `supervisor.idle` before the assignment.
- `4f3346c` TURN-1 (#135): released worker's turn kept as `releasedWorker` until its `turn-ended`; `idle` waits for it.
- `fa90a29` DLV-2 (#79), `346da7b` DLV-3 (#83), `dd2dba2` DLV-1 (#69): how `hand`, `sent` and `deliverPending` handle decisions and stale assignments.
- `9e45f2f` IDLE-1 (#74): the "No news" wake that catches a story left unstaffed.
- Existing tests that pin the 409 wording: `command-center/serve.test.mjs:511`; e2e `story-to-pull-request.mjs:149` and `scripted.mjs:62` match "already in progress".

### Risks

- A start that replies "queued" and later fails (launch error after the turn ends) is reported only through the daemon's `release-worker` (`by: jarvis`, not news) or a `blocked` in testing; the IDLE-1 wake is the backstop. The fix must keep that path visible to Jarvis.
- `messageWorker`'s 10 s settle means a timer race on the HTTP reply cannot tell "queued" from "spawning"; the daemon has to know a turn is running (`supervisor` state), not guess from elapsed time.
- Delivery and approval models: an early HTTP reply must not change the order of `hand`, `sent` reservation and `assign-worker`; rerun both models.
- Wording guards: `serve.test.mjs:511`, `e2e/scripted.mjs:62` and `e2e/scenarios/story-to-pull-request.mjs:149` match the 409 text; changing it changes them.
- Jarvis's own shell limit: a Claude Code Bash call times out at 2 min by default and 10 min at most, so "wait as long as the daemon" moves the failure rather than removing it.
- Parallel stories: MEDIA-1 (planning) may change `command-center/console-service.mjs`; CIRB-1 (scout) is about the runbook's CI return-to-build and may touch `skills/jarvis/RUNBOOK.md`; #54 waits for this story. Merge origin/main before publishing.
