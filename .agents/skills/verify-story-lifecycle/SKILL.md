---
name: verify-story-lifecycle
description: Check a change to the story store's lifecycle against every story state the store can reach. Use when a change touches mission-console/store.mjs, the phases in mission-console/roles.mjs, or the phase table in skills/jarvis/SKILL.md, or when an event is refused in a phase where the ai-sdlc skill says to record it.
---

# Verify the story lifecycle

`mission-console/lifecycle-model.mjs` drives the real `openStore` from `store.mjs` through every event, from every story state it can reach, against a shared in-memory SQLite database. A new story starts in `planning`, so it also explores from a story in `scout`, as an earlier version created it. It has no hand-written copy of the transitions, so it cannot drift from the store. `mission-console/lifecycle-model.test.mjs` checks these properties over the result:

| Property | Harm when it breaks | Past bug it catches |
|---|---|---|
| Every field a guard in `store.mjs` reads is modeled | The model silently stops seeing a guard | |
| Every reachable phase is in `roles.mjs`, and every phase there is reachable | A story moves to a phase the dashboard cannot show, or a phase is dead | |
| A story not being cleaned up can always still reach `closed` | A story is stuck with no event that moves it | |
| From any open phase with a registered PR (`ci`, `merge` and `pr-review` included), `merged` (after `release-worker` if a worker is assigned) closes a story whose retro has finished and otherwise moves it to `retro` with the merge recorded (`retro.mergedAt`), the worker released first, and withdraws every open question outside the retro; a closed story has no open question. From `retro`, `merged` keeps the retro worker, and the retro `handoff` closes the story, or moves it to `lessons` when a lesson PR is recorded | GitHub merged the PR and the story stays open, or a retro that merged is closed under its worker and the owner cannot answer, or a merge mid-work is refused | 3c60828: a stale `blocked` refused `merged` |
| An observation of the registered PR is accepted in every open phase; outside ci, merge and pr-review only a `merged` or `closed` one changes the story, and a stored merge observation is kept | A merge during diagram, building or retro work goes unseen | RETRO-2 #63: a merge during diagram or retro work was not seen |
| A story waiting in `lessons` refuses `merged`, `replan`, `retro-start`, `pr-review-start`, `diagram-start` and `return-to-build`, and leaves only through the closing `handoff` from `lessons`, which needs no worker and every `lesson-pr` merged or closed | A lesson PR is lost on a route back, or the story closes behind an open lesson PR or worker | LPR-1 plan |
| A retro whose merge is recorded (`retro.mergedAt`) refuses `replan` and a second `merged` | Replan sends a merged story back to planning, or a second merge wakes Jarvis and moves the merge date | RETRO-2 review: `replan` on a merged retro reached testing against the merged PR |
| A worker exists only in a worker phase, and no event changes the phase under it | A worker keeps running on a phase that is no longer its own | |
| A story awaiting cleanup never changes phase | Cleanup races with work on the same story | |
| Every event the Jarvis phase table names is accepted in or into that row's phases | Jarvis is told to record an event the store refuses | d989158: the owner's change request on the comparison had no `return-to-build` |
| `return-to-build` from `ci` or `merge` (after `release-worker` when a worker is assigned) lands in `building` with no `readyHead` | A story whose PR conflicts with main, or whose required check fails on the story's own PR (a failed check on the story's own PR in `ci`), has no route back to the implementer | MRG-1: `return-to-build` was refused from ci and merge |
| A comparison `handoff` requires the current `comparisonDecision.accepted` to be true. Leaving comparison discards the decision. | A comparison gets published while the owner is still deciding or has requested changes | #257 |
| `diagram-start` is accepted only in publishing, ci or merge and returns there; it is refused in review and comparison | A story reaches the pull request without a review verdict or the owner's acceptance of the comparison | DIAG-1 #51: `diagram-start` in review or comparison returned to publishing |
| `pr-opened` is refused while a planned diagram is undrawn, and the diagram route lets it through | A PR opens without the diagram the owner chose | DIAG-2 #138: FAIL-1 merged without its diagram |
| `pr-ready` with a head reaches merge only when the story has an observation of that head with status passed, a clear review and no merge conflict with main; with no head, only when there is no observation (an Azure DevOps story with a required list, which the model does not generate, is covered by the store tests) | A story shows ready to merge while checks failed, are running or are missing, or after Hawkeye has observed the PR | CHK-1 #52: `pr-ready` was accepted on a failed observation |
| A newly blocking review on a ready story sends it to CI and clears the ready head, including when a page is unread | The board still shows ready after a vote changes or a thread reopens | #261, #262 |
| `return-to-testing` from `building`, `gates` or `mutation` with no worker lands in `testing`; it is refused with a worker assigned and in every other phase (live stories with a harness, not blocked or awaiting cleanup) | A test that asserts a contract the plan changes has no route back to the test author | GCON-1: LAUNCH-1 stalled in gates |
| A closed story may hold only a Jarvis failure notice (`action-jarvis-`) as an open question; every closed state accepts that notice and its answer, stays closed, and still refuses any other question | A Jarvis failure after the story closed is refused and only logged, or a closed story starts collecting questions | CLOSEDQ-1 #59: the notice on a closed story was refused 409 |

A `releasedWorker` is a worker released mid-turn that still has a recorded turn. The model keeps its presence only, under an id distinct from the worker's, and `eventInputs` sends the `turn-ended` that clears it. It survives phase changes, so the worker-phase property does not apply to it.

`assign-worker` may be provisional; `worker-session` fills the session once. A provisional worker is a worker with no session: the model reaches it with `assign-worker` carrying `provisional: true`, and `worker-session` is accepted only for the current assignment while its session is unset, including on a blocked or cleanup story.

The main exploration creates a story with no mode and sends no mode input. `modeInputs` drives a second, small exploration for a mode set while planning, with the evidence each mode's handoffs need: every mode still reaches `closed`, an approved mode only rises to `strict`, and `replan` to Strict leaves no mode question open. It needs no `SF_MODEL_CHECK`. Adding the mode inputs to the main exploration would repeat its pull request states once per mode, past the state limit. A new guard that reads `mode` needs its events in `modeInputs`. `explore` deletes the story's events before each write, so a guard that reads history, such as the approval of a story stored without `approved`, sees none; `store.test.mjs` covers it.

## Run it

```
SF_MODEL_CHECK=1 node --test mission-console/lifecycle-model.test.mjs
```

The model takes tens of minutes. `explore` limits the search to 600,000 states. It passes under the Tests workflow's 4 GB heap (ADR 0032). A bare `node --test` skips it and says why, so the rest of the suite finishes; `node affected-tests.mjs` and the Tests workflow set `SF_MODEL_CHECK=1`, so the gate and every pull request still run it. While it runs it prints the states found so far to stderr.

When it fails with "More than N story states", first drop from `abstract` a field that no guard reads in the states that grew. Raise the limit only when every remaining state is one the store can tell apart, and update the numbers above in the same change.

## Read a failure

Each failure lists stories as the shortest event sequence that reaches the bad state, for example `handoff → plan → approve → … → pr-opened → blocked`, followed by what went wrong there. Replay that sequence by hand in a test with the `writer` helper in `mission-console/store.test.mjs` to see the store's own error message.

A failure is a real bug unless one of these explains it:

- **The abstraction dropped something.** `abstract` in `lifecycle-model.mjs` keeps only the fields listed in `guarded`. If a guard in your change reads a new field, or reads more of an existing one, such as a question's `options`, add it to `abstract` and `concrete`. The first test fails when `store.mjs` reads a `story.<field>` listed in neither `guarded` nor `unguarded`. Put a field in `unguarded` only when no `requireThat` or branch reads it. The exception is a field read only by a check that needs a store option the model does not pass, such as the review round limit: it stays in `unguarded`, and store tests cover the check.
- **The inputs miss a case.** `eventInputs` sends one or a few fixed inputs per event type. A new event type, or a guard that depends on an input value no listed input has, needs a new entry.
- **The table names a non-event.** `jarvisTable` reads backticked names in the "Events to record" column. Evidence kinds and fields such as `pipeline` are skipped by name in the test. Add a new one there, not to the store.

A new property that replays writes from every state of a kind opens a fresh in-memory store for each state, closes it before the next, and gives each replayed story its own name. One shared store with a `snapshot()` per write grows quadratically: in CLOSEDQ-1, such a replay over the closed states ran for more than 50 minutes before it was stopped.

Never weaken a property to make a change pass. If the change is meant to alter the lifecycle, change the property in the same pull request and say why in its description.

## What it does not cover

- Which handoffs the Command Center staffs without Jarvis. That is `command-center/router.mjs` (ADR 0069), checked by `router.test.mjs`, `routine-handoffs.test.mjs` and the e2e scenarios.
- When a worker turn wakes Jarvis. A clean worker turn that leaves its worker assigned with nothing waiting (no open question, blocker, cleanup or undelivered decision, and not in `ci`) wakes Jarvis once for that assignment; when Jarvis's turn leaves it that way, or the same assignment stalls again, the card asks the owner with Done and Hold. That is the daemon's rule in `supervisor.mjs` and `coordinator.mjs`, checked by their tests and the `worker-ends-turn-with-only-activity` scenario, not by the model.
- The model treats unread threads as a blocking review. `store.test.mjs` checks the PR-specific question ID guard at handoff and readiness and distinguishes unread blocker pages from older conversation pages.
- One story at a time. Concurrency between processes recording on the same story is not modeled here; the store serializes each `record` in one `BEGIN IMMEDIATE` transaction and rejects a stale `revision`.
- A merge conflict with main is modeled as one boolean, kept only on a passed observation with no review: that is where `pr-ready` reads it. A conflict carried across other statuses or a review on the same head is covered by `store.test.mjs`. One question ID, two PR heads, all six observation statuses (`failed`, `passed`, `running`, `no-checks`, `merged`, `closed`), and a `passed` observation with a blocking and with a clear review. Review keys, `prSeen` and `prPosted` are not modeled; `store.test.mjs` covers the review wake. Answers are by option index only. An answered and a withdrawn question are one settled question in `abstract` (ADR 0048). For a comparison question the model separately keeps its ID and whether the owner selected Accept or Request changes. It drops PR observations during cleanup outside lesson monitoring because no allowed cleanup write reads them. `store.test.mjs` covers the reason each refusal gives.
- The plan's before-and-after choice (`comparisonRequested`) once a story has a pull request or a diagram: `abstract` forgets it there, which makes the state a story with no recorded choice, the model's only way to `comparison-choice`. A recorded choice surviving those routes is covered by `store.test.mjs`. The two accepted plan inputs tie `comparison: true` to a diagram scope, so the choice adds no states.
- `artifact` with one valid evidence file. File validation is covered by `store.test.mjs`.
- The dashboards' lane lists in `command-center/ui/app.js` and `mission-console/console.mjs`.
- Events after `complete-cleanup`: a deleted story refuses everything.
- Refusing a gates `handoff` that counts failed tests: the model sends no failed count above zero, and `store.test.mjs` covers it.
- The final gate runs in publishing and the pull request is a draft until `pr-ready`: neither adds a phase, an event or a store field, so the model does not change. A story with no required pipelines opens ready, and one the host reports no checks for waits in `ci` on the store's existing `no-checks` refusal. Hawkeye counts a skipped check as completed, so the store can accept `pr-ready` over a skipped required run; the skills tell the CI worker to report it and ask the owner, and the store does not change.

## Coverage record

- `mission-console/store.mjs`: `apply`, `observePr`, and `record` in `openStore`
- `mission-console/roles.mjs`: `phases`
- `mission-console/store.mjs`: `workerEvents`, checked by the property that every event it names for a phase is accepted from some reachable state in that phase
- `skills/jarvis/SKILL.md`: the table under "5. Check handoffs and keep the console current"

Last confirmed to describe these files at the commit that last changed this skill: `git log -1 --format=%h -- .agents/skills/verify-story-lifecycle/SKILL.md`. When any of them changes, rerun the model. Move this record forward only after you have checked that `guarded`, `eventInputs` and the properties still describe the code at the new commit.
