# CONFLICT-58: a merge conflict sends the story back to build without waiting for the running worker

Work item: #58. Branch `story/conflict-58-conflict-returns-at-once`, base `ab55659`. Spec: `docs/specs/story/conflict-58-conflict-returns-at-once.md`.

Mode: Standard (owner, `conflict58-mode`). Touches risky code: yes, it stops processes and changes story state.

## Problem

A pull request that starts conflicting while a worker turn runs is recorded, but nothing acts until that turn ends. A CI watcher then waits 34 to 65 minutes on a run for a head that must be replaced.

## Reproduction

A story in `ci` with a worker turn running receives a conflicting observation. The event carries `conflict: true`, and `coordinator.check()` starts no Jarvis turn.

## Root cause

`command-center/coordinator.mjs:79` returns no news while `story.worker.turn` is set. Releasing alone is not enough: a new start queues behind the released turn (`serve.mjs` `startStoryWorker`, `supervisor.idle`).

## Settled decisions

1. The Command Center stops the turn and releases the worker. Jarvis records `return-to-build` and staffs the implementer, as today (`conflict58-who-returns`).
2. Phases: `ci`, `merge`, `publishing`, `pr-review` (`conflict58-phases`).
3. A turn that outlived a Command Center restart is left running (`conflict58-after-restart`).
4. A conflict while PR review waits on the owner returns to build at once. Unanswered review questions are withdrawn and asked again after republishing (`conflict58-review-questions`).
5. In `publishing`, a head already known to conflict does not count again (planner). GitHub shows the old pushed head as conflicting while the fix is only local, so counting it would stop every publisher.
6. In-app stories keep today's behaviour: Jarvis is already woken for every observation, and the Command Center owns no process there (planner).

## Fix

### mission-console/store.mjs

- `conflictHead` is the head last seen conflicting on the story's own PR: set when `merge` is `conflicting` in `ci`, `merge`, `pr-review` or `publishing`, removed when that head reads `clean` or `behind`, kept when unknown and across every phase change. When another head reads `clean` or `behind`, `conflictHead` stays, so the old head does not count again, and `conflictCleared` is set, so the Command Center stops nothing for it; the next conflict that counts removes `conflictCleared`.
- `ci` and `merge` set `conflict` as today. `pr-review` sets it by the same rule.
- `publishing` is not watched today (`observePr` line 274 drops its observations). It gets its own narrow path: record an event with `conflict: true` only when `merge` is `conflicting` and the head is not `conflictHead`; record the first clearing, by that head or a newer one, without waking. It never touches `prObservation` or `prSeen` and reports no feedback or check news, so review feedback still arrives in `ci`.
- `feedbackKeys` collects the keys reported as new in `ci` and `merge`. `pr-review-start` moves them to `prReview.keys`.
- `return-to-build` and `replan`, from any phase, clear `feedbackKeys`, so a later round holds only its own items.
- A conflict observed in `pr-review` sets `prReview.conflicted`, even if it clears before the return.
- A `return-to-build` from `pr-review` with `prReview.conflicted` does not require `threads` from Jarvis: it is not a pass over the review. Jarvis sends one `to-build` entry for each answer not yet acted on that asks for a fix, so its reply is owed (ADR 0071); an outdated thread is not reported again in `ci`. Every question prompt about review threads gives each thread's id, and each entry is filled as PR review step 8 says. For an older prompt without the id, Jarvis takes it from the round's summary or a certain match in `prObservation.review.items`; failing that, the entry goes without `path`, `line` and `thread`, carries the link, and the publisher replies in that thread. A worker's return still takes `threads`.
- `return-to-build` from `pr-review` with `prReview.conflicted` removes `prReview.keys` from `prSeen`, so only the items that opened this round are reported again in `ci`. Items arriving during the round were never marked seen. `replan` removes them the same way; a `handoff` from `pr-review` keeps them seen.

### mission-console/lifecycle-model.mjs

Carry `conflictHead`, `feedbackKeys` and the `prReview` additions in the model's story fields.

### command-center/supervisor.mjs, adapters/harnesses.mjs, command-center/serve.mjs

- `messageWorker` passes a `stop` handle on `onTurn`, as `startWorker` already does on `onSpawn`. `serve.mjs` hands both to `supervisor.track`.
- `supervisor` keeps the handle for each turn it owns and gains `stop(story, reason)`. It does nothing without a handle. Otherwise it records `release-worker` with `by: jarvis` and the reason, then stops the process tree. The released turn's end is recorded as `ended` with no exit code or signal, so it wakes nobody.
- A turn stopped inside its start window is not a failed start or delivery: the `stop` handle marks the child, and `startWorker` and `messageWorker` then return normally, including a Codex start still waiting for its session id. Pending decisions stay pending for Jarvis.
- If the process does not stop, `releasedWorker` stays, and a new start queues behind it as today.

### command-center/coordinator.mjs

`check()` calls `stop` for a command-line story when all of these hold:

- it is in `ci`, `merge`, `publishing` or `pr-review`, not blocked or in cleanup, and its worker's turn is running;
- a pending `pr-observed` with `conflict: true` and no `url` exists;
- `story.conflictHead` is still that event's head and `story.conflictCleared` is not set;
- no `return-to-build` was recorded after that event.

After the release it marks the event owed, so Jarvis is woken even if an earlier turn already counted it. With no running turn, behaviour is unchanged.

That release does not hold Jarvis back as a worker's own release does while its process ends: no report follows it.

### skills/jarvis (BACKGROUND.md, RUNBOOK.md, SKILL.md)

RUNBOOK states the rule once; the others keep their conflict sentence and add `publishing` and `pr-review`. New wording:

- "The Command Center stops a running worker turn when its story's pull request starts conflicting in `ci`, `merge`, `publishing` or `pr-review`, then wakes Jarvis."
- "Before the return from `pr-review`, withdraw each open `pr-` question with the detail `Merge conflict: asked again after the rebuild.`, omit `seen`, and quote each answer not yet acted on in the return's `detail`. Withdraw any other open question the stopped worker asked."
- "After a stopped turn, the return's `detail` also says: abort any unfinished merge or rebase and check for uncommitted changes and a leftover git lock first."

### mission-console/README.md

- Replace "In `ci` or `merge`, becoming `conflicting` (or a new head that conflicts) wakes Jarvis with `conflict: true` even while a CI worker is assigned; in `pr-review` a conflict is stored without waking." with "In `ci`, `merge` or `pr-review`, becoming `conflicting` (or a new head that conflicts) wakes Jarvis with `conflict: true`; in `publishing`, a conflicting head not already known to conflict does, and nothing else from that observation is stored. The Command Center first stops a running worker turn."
- The `return-to-build` row adds that a return from `pr-review` on a conflict reports the round's review items again in `ci`.

### docs/adr/0070

New ADR "A merge conflict stops the running worker", with its index line.

## Acceptance criteria

1. In `ci` with a running watcher turn, a conflicting observation leads to: process stopped, worker released, Jarvis woken, `return-to-build` "merge origin/main and resolve the conflict", implementer staffed, all before the watched run ends.
2. The stopped worker records nothing after its release. The implementer has a new session and starts only after the stopped process has ended.
3. The same stop happens in `merge`, `publishing` and `pr-review`, for turns started fresh or resumed, including inside the start window, with no failed-start or failed-delivery report.
4. With no worker, or a worker between turns, nothing is stopped and Jarvis is woken as today (now also in `pr-review` and `publishing`).
5. A Rebase and merge conflict reported apart from `merge: conflicting` sets no `conflict` and stops nothing.
6. A blocked or cleanup story, a lesson PR conflict, an in-app story, and a turn with no handle are not stopped.
7. After a conflict return, a later publisher is not stopped by the old head. A new head that conflicts, also after first reading unknown, does stop it.
8. A conflict that has cleared, or was already returned, stops nothing.
9. After a conflict return from `pr-review`, the items that opened that round are reported as new in `ci` after republishing, also if the conflict cleared before the return; items settled in earlier rounds are not. A `publishing` observation marks no review item seen.
10. The skill and README wording above is in place.
11. A new end-to-end scenario fails without the fix.

## Test level

Unit tests for the store rules, `supervisor.stop`, the coordinator conditions and the `messageWorker` handle; a docs test for the wording. `store.test.mjs` "a conflict seen in pr-review is stored and does not wake" changes to expect the wake. The seen-key cases include a second review round and a conflict that clears before the return. One scenario, `conflict-stops-watcher`: a Rebase and merge conflict leaves a hanging watcher running (refused), then a real conflict stops it and the implementer starts (accepted).

- Focused: `node --test command-center/coordinator.test.mjs command-center/supervisor.test.mjs adapters/harnesses.test.mjs mission-console/store.test.mjs`
- Quick gate, run by the gates stage (phase 4): `node affected-tests.mjs`
- Publishing: `node e2e/run.mjs`

## Run decisions

- Before and after: none (`comparison: false`); no screen changes.
- Architecture diagram: none; no component is added or rewired.

## Out of scope

- Code-started roles and routine handoffs (COST-5, PR #55). Whichever merges second resolves the overlap.
- Retro waiting for CI (#46), lesson PRs, in-app process control.

Known costs: a publisher may be stopped once per head for a conflict its local merge had already resolved, such as one that began during the rebuild. A reply posted just before a stop may show up as new feedback. A background command whose parent had already exited may survive the stop.

## Plan critique

One reviewer, `claude-sonnet-5-6`. No second provider: cross-model sharing is not authorized. Five findings, all accepted:

- `publishing` observations were never stored, so that rule was dead code: added its own path.
- Watching `publishing` fully would lose review feedback: the path stores the conflict only.
- Re-asking was lost if the conflict cleared before the return: marked when observed.
- Stopping during a start looked like a start failure: the harness treats it as a normal return.
- Every review key would be reported again: only the keys that opened the round.

## Context pack

### Files and entry points

- `command-center/coordinator.mjs:69-81` `needs()`: line 79 returns no news while `story.worker.turn` is set. `check()` (277-301) is the poll.
- `mission-console/store.mjs:274-276` `observePr` stores observations only for a lesson PR, `ci`, `merge` and `pr-review` (and any merged or closed); `publishing` drops them. `:310` sets `conflict` only in `ci`, `merge` or a lesson PR, when `merge` becomes `conflicting` or a new head conflicts. `:411` `keepTurn`: `release-worker` with `stopped: true` keeps no `releasedWorker`. `:694` `return-to-build` refuses while a worker is assigned and clears the observation.
- `command-center/supervisor.mjs`: `track` gets `{pid, log, ended}` and no way to stop; `finish` records `turn-ended`; `waitingOn` and `idle` queue a new start behind a running or released turn.
- `command-center/serve.mjs:59-155` `startStoryWorker`; a start behind a running turn is queued.
- `adapters/harnesses.mjs`: `stopTree` (`taskkill /T /F`, or the process group) is given out only by `startWorker` through `onSpawn`. `messageWorker` (resumed turns) gives no stop.
- `command-center/in-app.mjs` `look()`: in-app stories already wake the chat for every pending `pr-observed`, worker or not. The daemon owns no in-app process.
- `skills/jarvis/BACKGROUND.md`, `RUNBOOK.md`: on `conflict: true`, release any CI worker, record `return-to-build` "merge origin/main and resolve the conflict", staff the implementer.
- `mission-console/README.md`: says a conflict wakes Jarvis even while a CI worker is assigned. That is false while its turn runs.
- `e2e/scenarios/conflict-on-ready-pr.mjs` covers only a Hawkeye assigned between turns.

### Rules that apply

- `AGENTS.md`: a change to how Jarvis is woken runs end to end; a decision or worker-start route guard change adds a scenario with a refused and an accepted request; signal processes through handles you own; keep private context out.
- ADR 0001 (no comments in code), 0012, 0036, 0037. Next ADR number on main is 0070 (PR #55 also adds a 0069).
- Team rule: reply to every pull request comment before resolving it.
- Gate and check mismatches: none.

### Commands

- Focused: `node --test command-center/coordinator.test.mjs command-center/supervisor.test.mjs adapters/harnesses.test.mjs`
- `test`: `node affected-tests.mjs`
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Final: `node e2e/run.mjs`. Required pipeline: `Tests`.

### Similar earlier changes

- FLAKY-48 (#53), ADR 0036 (released turns), `e2e/scenarios/released-turn-fails.mjs`.

### Risks

- COST-5 (PR #55, draft) changes `coordinator.mjs`, `serve.mjs`, the runbook and e2e. It leaves `pr-observed` to Jarvis except merges, and starts the next role after a `return-to-build` that Jarvis did not record. Whichever merges second resolves conflicts.
- REPLY-33 (#57) and STAGEUI-30 (#56) are also open.
- Probed on this base: story in `ci`, turn running, conflicting observation: event has `conflict: true`, no Jarvis launch.
- Probed on Windows: `taskkill /T /F` on a detached child ends it and its grandchild; exit code 1.
- Unverified: a background command whose parent already exited survives `taskkill /T` (Windows process-tree behaviour).
- The owner put `publishing` and `pr-review` in scope. `observePr` must then flag a conflict there; `mission-console/store.test.mjs:2436` ("a conflict seen in pr-review is stored and does not wake") asserts the old contract, and `mission-console/README.md` states it.
- In `publishing` after a conflict return, GitHub still shows the old pushed head as conflicting while the resolution is only local. Flagging that observation would stop every publisher and loop. The flag there needs a change from a known non-conflicting answer, or a new head.
- A publisher or PR review worker stopped mid-work can leave an unfinished merge or rebase, uncommitted changes, a git lock, or a posted reply not yet recorded in `prPosted`.
- `pr-review` leaves `prSeen` unchanged while it runs (`observePr`), but the keys that opened the round were marked seen in `ci`.
- A Rebase-only repository reports a rebase conflict as `merge: conflicting` (`watcher.mjs:55`), so it counts as a merge conflict.
