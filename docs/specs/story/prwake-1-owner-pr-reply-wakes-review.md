# PRWAKE-1: an owner reply on the PR during PR review wakes the review without a manual restart

Work item: #252. Branch `story/prwake-1-owner-pr-reply-wakes-review`, base `9d1171b`. Spec: `docs/specs/story/prwake-1-owner-pr-reply-wakes-review.md`.

## Problem

In `pr-review`, `observePr` (`mission-console/store.mjs:240-299`) records a new review key with `wake: false`. The PR review worker's turn has ended waiting on its `pr-` question, so an owner's reply on the PR starts no one; only the owner telling Jarvis (the stopgap in `skills/jarvis/RUNBOOK.md`) restarts the worker. Questions then wait on threads the owner already answered.

## Settled decisions

1. Jarvis is woken through the existing review-feedback wake (`pr-observed` with `feedback: true`) and restarts the PR review worker with the same kickoff, recording no `pr-review-start`. No delivery change (prwake-q1).
2. Any new review item in `pr-review` is news, as in `ci`, whoever wrote it (prwake-q2).
3. In `pr-review` a key is new when it is in neither `prSeen` nor the previous observation's `review.keys`; `prSeen` stays put in `pr-review` (prwake-q3).
4. No before and after: `comparison: false` (prwake-q4).
5. On a `pr-review` wake, once the PR review worker's turn has ended, Jarvis releases it and starts a new one with the same kickoff, whatever the news; its step 2 sorts it. In the Copilot app Jarvis leaves the wake unacked until the worker's turn ends. A wake recorded in `pr-review` and read after the story left `pr-review` is acked, since unread keys wake again in `ci` (prwake-q5).
6. PR review step 5 keeps its re-read before waiting on a question; only its reason changes (prwake-q6).
7. No architecture diagram (prwake-q7).
8. Planner-settled, overrule at approval: the coordinator, in-app watch, `deliver` and the delivery model are unchanged; `conflict` and `newlyBlocked` stay as they are in `pr-review`; the lifecycle model runs on the store change and its inputs are unchanged.

## Design

### `mission-console/store.mjs` `observePr`

`fresh` in `pr-review` filters `review.keys` against `prSeen` plus `previous?.review?.keys` (for the story's own PR; lesson PRs are never in `pr-review`). Outside `pr-review` it stays as today. `feedback = fresh.length > 0 || newlyBlocked` and the `New feedback · n items` detail then follow unchanged. `prSeen` is still written only when not reviewing; `conflictFresh` only in `ci`/`merge`. With no previous observation the baseline is `prSeen` alone. No reader matches `New feedback` in `event.detail` (`git grep "New feedback"`: only the store writes it, tests read it).

Actor walk. Command line: Hawkeye records the row with `pending = 1`; coordinator `needs` (`coordinator.mjs:68-79`) returns nothing while `story.worker.turn` is set and wakes Jarvis for `feedback === true` once `turn-ended` deletes it (`store.mjs:476-490`); background Jarvis releases and staffs. Copilot app: `in-app.mjs:220-245` sends the wake once for the pending row when the chat is idle; if the worker is still running, Jarvis leaves the row unacked, and `notify_on_idle: "always"` on the worker session wakes Jarvis when that turn ends (RUNBOOK "Report an idle worker"), when it finds the row still pending. Worker: unchanged; the restarted worker's step 2 skips `prPosted`, withdraws settled questions, asks about new items. Same-login race: the worker's own reply polled before its id reaches `prPosted` wakes once after the turn; the next worker finds nothing, posts nothing, and no further key appears, so it converges. Because the baseline is only the last observation, a key that drops out of one read and returns (a resolved thread reopened, a failed second page of threads) wakes once more; each costs one restart and is accepted under decision 3.

### `skills/jarvis/RUNBOOK.md` review wake paragraph

Scope the opening rule to `ci` and `merge` ("In `ci` or `merge`, release that worker, record `pr-review-start` ..."), and replace the two stopgap sentences with the `pr-review` case of decision 5 right after it. Line 172 "Only `pr-review-start`, which Jarvis records on a review wake, does." becomes "... which Jarvis records on a review wake in `ci` or `merge`, does."

### `skills/jarvis/BACKGROUND.md` review wake bullet

Scope "Release any CI worker, record `pr-review-start` and staff Hawkeye" to `ci` and `merge`, then add the `pr-review` case: release the PR review worker and staff Hawkeye with the PR review kickoff, no `pr-review-start`; ack one recorded in `pr-review` once the story has left it. A background Jarvis is only started once the worker's turn has ended, so it needs no turn check.

### `skills/jarvis/SKILL.md` row 8

Add, unbackticked except store events: a review wake during PR review restarts the PR review worker with the same kickoff once its turn has ended, with no `pr-review-start`.

### `skills/pull-request/SKILL.md` PR review step 5

Only the reason of the re-read sentence changes (decision 6).

### Docs restating the old rule

ADR 0020 lines 14 and 16, `mission-console/README.md:162` `pr-observed` row. No new ADR: ADR 0020 carries the reason.

### Tests and e2e

`store.test.mjs:1487-1503` rewritten to the new rule; `pr-review-owner-answered-docs.test.mjs:75-78` and `final-gate-docs.test.mjs:186` follow the new wording. New e2e scenario `e2e/scenarios/owner-reply-in-pr-review.mjs` with an `e2e/README.md` row. It follows `rejected-vote-on-ready-pr.mjs`: an Azure DevOps PR URL and `watchOnce` with a scripted `readPr` built from `summarizeAzureReview` (a reply makes a new `<thread>/<comment>` key, `watcher.mjs:255`). A GitHub PR seeded in the gh stand-in would not do: the rig's daemon polls every 30 s with the stand-in, whose review answer has no threads or comments, and that read would replace the previous observation. The scripted Jarvis cannot start a worker with a kickoff (`e2e/scripted.mjs` steps), so the scenario proves the wake and Jarvis's release; restarting with the same kickoff is skill text, pinned by docs tests.

## Acceptance criteria

1. In `pr-review`, an observation with a key in neither `prSeen` nor the previous observation returns `wake: true, feedback: true`, its stored detail says `New feedback · 1 item`, and the row is pending.
2. The same observation again returns `unchanged`; an observation that only drops a key does not wake; `prSeen` after both equals `prSeen` before.
3. A key present in the previous `pr-review` observation but not in `prSeen` does not wake again in `pr-review`; after a `handoff` whose `seen` omits it, the first `ci` observation wakes for it with `New feedback · 1 item` (today's rule, kept).
4. In `pr-review`, a key in `prSeen` but absent from the previous observation does not wake.
5. Two new keys in one `pr-review` observation wake once, with `New feedback · 2 items`. A key that was in the observation before last, absent from the last, and back again wakes once more (the accepted cost of decision 3, pinned).
6. In `pr-review`, a conflict and a newly blocking review still do not wake (`store.test.mjs:2333` unchanged); a failed check still wakes nobody past the assigned worker.
7. Coordinator, with the observation recorded through the store: a story in `pr-review` with the PR review worker assigned, every earlier event acked, and its turn running; a new-key `pr-observed` starts no Jarvis turn; after a `turn-ended` recorded without `wake`, a Jarvis turn starts and its kickoff carries the `pr-observed` seq. Red on the base commit, where the row is not pending.
8. e2e `owner-reply-in-pr-review`: an Azure DevOps PR, the story seeded into `pr-review` with an open `pr-1-1` and every seeded event acked; Hawkeye's scripted turn records `activity` and waits while `watchOnce` reads the owner's reply (a new `<thread>/<comment>` key); no `jarvis-woken` follows until the turn ends; the first after it names news up to that `pr-observed` seq; the scripted Jarvis records `release-worker` and acks the `pr-observed`, and no `pr-review-start` is recorded; a second identical read records nothing. It fails on the base commit.
9. `skills/jarvis/RUNBOOK.md`'s review wake paragraph says "In `ci` or `merge`, release that worker, record `pr-review-start`" where it says "Release that worker, record `pr-review-start`"; its line 172 says "which Jarvis records on a review wake in `ci` or `merge`, does."; it no longer says "A reply the owner posts on the PR during `pr-review` never wakes you" nor "When the owner says they answered on the PR"; it says "A review wake during `pr-review` reaches you once the PR review worker's turn has ended: release it and start a new one with the same kickoff, recording no `pr-review-start`, whatever the news; its step 2 skips the factory's own replies, asks about new feedback and withdraws each question whose threads the owner has all answered. In the GitHub Copilot app, leave the wake unacked until the worker's turn ends; when `notify_on_idle` reports the PR review worker idle, a `pr-observed` recorded in `pr-review` still unacked is that wake. Ack one recorded in `pr-review` that you read after the story left `pr-review`: what the worker did not hand off as seen wakes again in `ci`."
10. `skills/jarvis/BACKGROUND.md` review wake bullet says "In `ci` or `merge`, release any CI worker, record `pr-review-start` and staff Hawkeye" where it says "Release any CI worker, record `pr-review-start` and staff Hawkeye", and adds: "In `pr-review`, release the PR review worker and staff Hawkeye with the PR review kickoff, recording no `pr-review-start`; ack a wake recorded in `pr-review` once the story has left it."
11. `skills/jarvis/SKILL.md` row 8 says "A review wake during PR review restarts the PR review worker with the same kickoff once its turn has ended, with no `pr-review-start`." and backticks only store events.
12. `skills/pull-request/SKILL.md` PR review step 5 says "An owner reply on the PR during your turn wakes Jarvis only after the turn ends, so before you wait on a question read the threads it covers again and withdraw it as step 6 says when the owner settled them all." and no longer "An owner reply on the PR wakes nobody".
13. ADR 0020 line 14 ends "during `pr-review` it wakes Jarvis once the worker's turn has ended, and Jarvis restarts the worker." in place of "during `pr-review` it does not wake, so Jarvis restarts the worker when the owner says they answered."; line 16 opens "During `pr-review` a key in neither `prSeen` nor the previous observation wakes Jarvis, held until the worker's turn ends, and `prSeen` is left alone: the worker's own reply seen before its id is recorded costs one restart that finds nothing, and feedback it never read must not be lost either." in place of "During `pr-review` the review part is recorded but never wakes, and `prSeen` is left alone: the worker's own replies must not wake Jarvis, but feedback it never read must not be lost either."
14. `mission-console/README.md` `pr-observed` row says "During `pr-review` a key in neither `prSeen` nor the previous observation wakes Jarvis with `feedback: true` once the worker's turn has ended, and `prSeen` is left alone" in place of "During `pr-review` nothing in the review wakes and `prSeen` is left alone".
15. A docs test reads `skills/jarvis/RUNBOOK.md`, `BACKGROUND.md`, `SKILL.md`, `skills/pull-request/SKILL.md`, `docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md` and `mission-console/README.md` and finds none of these old phrases: "A reply the owner posts on the PR during `pr-review` never wakes you", "When the owner says they answered on the PR", "An owner reply on the PR wakes nobody", "during `pr-review` it does not wake, so Jarvis restarts the worker when the owner says they answered", "the review part is recorded but never wakes", "During `pr-review` nothing in the review wakes".

## Test level

Unit on the store (criteria 1-6), one coordinator unit (7), one e2e scenario (8), docs tests (9-15). Tests first: the store cases in `mission-console/store.test.mjs` beside the rewritten test at 1487; the coordinator case in `command-center/coordinator.test.mjs` beside the CI feedback-past-worker test; docs assertions in `skills/pull-request/pr-review-owner-answered-docs.test.mjs` and `final-gate-docs.test.mjs`; the scenario. Every new test is red on the base commit; criterion 7 is red there because the `pr-review` row is not pending, so it must record the observation through the store, not inject the event.

Focused: `node --test mission-console/store.test.mjs command-center/coordinator.test.mjs skills/pull-request/pr-review-owner-answered-docs.test.mjs skills/pull-request/final-gate-docs.test.mjs`. Quick gate: `node affected-tests.mjs`, gitleaks, Stryker on the changed `store.mjs` lines. Final gate: `node affected-tests.mjs --e2e` (runs `node e2e/run.mjs`), then the Tests workflow; the lifecycle model runs under `SF_MODEL_CHECK=1` on the store change. Say how long each gate run took.

## Run decisions

Before and after: none, `comparison: false`. Architecture diagram: none.

## Out of scope

The coordinator, in-app watch and delivery; owner-only detection; conflicts and blocking reviews in `pr-review`; lesson PRs. Parallel stories' files: `e2e/run.mjs` (SUMM-1), `command-center/*.browser.test.mjs` (HOOKS-1), `skills/ai-sdlc/SKILL.md` (MUTINC-1, PROBE-1), `preflight.mjs` (PREFX-1). PREFX-1 (#301) also rewrites PR review step 5's last sentence and its pin in `final-gate-docs.test.mjs`; this story changes only the re-read sentence on that same line, so expect a conflict there: rebase onto main before publishing, keep both changes, and re-grep the old sentences.

## Plan critique

Two Claude seats, given the packet separately; no second provider reviewed the plan (cross-model sharing is off). Verified against the code and changed: the e2e scenario moved to an Azure PR with a scripted reader, because the rig's daemon polls the gh stand-in every 30 s and would replace the baseline (`e2e/daemon.mjs:27`); it no longer claims the scripted Jarvis starts a worker (`e2e/scripted.mjs` has no start-with-kickoff step); criterion 7 is red on base, not a pin, and now records through the store with earlier events acked; criterion 15 names the full old phrases, including ADR 0020's; RUNBOOK and BACKGROUND scope `pr-review-start` to `ci` and `merge` so the new case does not contradict them; the return-of-a-dropped-key cost is pinned. Checked and kept: the Copilot-app wake is not lost, because `notify_on_idle` wakes Jarvis when the worker's turn ends (RUNBOOK "Report an idle worker"); both seats found no restatement beyond the listed files and confirmed every quoted current sentence.

## Context pack

## Context pack

PRWAKE-1, GitHub issue #252. Base `9d1171b` (origin/main). Scout: read-only; probe evidence in `probe-today.mjs` / `probe-today.txt` beside this file.

### Files and entry points

- `mission-console/store.mjs` `observePr` (lines 240-299). `reviewing = story.phase === 'pr-review'`; `fresh = review && !reviewing ? keys not in prSeen : []`; `newlyBlocked` is false in `pr-review`; `prSeen` is only updated when `!reviewing` (line 289); `conflict` only in `ci`/`merge`. So in `pr-review` the event is recorded with `wake = checks` only, never `feedback`. `record()` (lines 933-982) stores the row with `pending = Number(wake)` and returns `{ wake, feedback?, conflict? }` (HWAKE-1).
- `markSeen` (line 311): the PR review worker's `handoff` (line 527-533) and `return-to-build` (line 601) carry `seen`, added to `prSeen`. `requireReviewAnswers` refuses the handoff while a PR review question is open, so a worker waiting on the owner cannot hand off.
- `pr-review-start` (line 584) is allowed only from `ci`/`merge`: refused in `pr-review`. It replaces `story.prReview` and deletes `readyHead`, `conflictFresh`.
- `mission-console/watcher.mjs` `summarizeReview` (66-109): a thread's key is `thread.id + ':' + last.id`, so a reply in a thread is a new key; a thread whose last comment id is in `prPosted` is dropped; `author` is the thread opener (`first.author`), not the last commenter. `watchOnce` (333-364) pushes a wake line only when `result.wake`.
- `command-center/coordinator.mjs` `needs` (lines 65-79): with a worker assigned, Jarvis is woken only when the worker has no running turn and an unhandled pending event is `forJarvis`; a `pr-observed` counts when `feedback === true`, `conflict === true`, merged/closed, a lesson PR failure, or a failed check in `ci`. A pending row recorded while the turn runs survives and wakes Jarvis when the turn ends.
- `command-center/in-app.mjs` (lines 220-245): the GitHub Copilot app watch wakes the in-app Jarvis for each pending `pr-observed` row (`pending = 1`, which is `wake`), text from `observed()` naming "new review feedback" when `feedback`. In-app workers record no `turn-started`/`turn-ended`, so `story.worker.turn` is never set for them.
- `skills/jarvis/RUNBOOK.md:166` review wake paragraph: on a `feedback: true` wake, release the worker, record `pr-review-start`, start Hawkeye with the PR review kickoff. Then the stopgap: "A reply the owner posts on the PR during `pr-review` never wakes you ... When the owner says they answered on the PR, release the PR review worker once its turn has ended and start a new one with the same kickoff, recording no `pr-review-start` ...".
- `skills/jarvis/BACKGROUND.md:14`: the background Jarvis's review-wake bullet (release any CI worker, record `pr-review-start`, staff Hawkeye). It has no `pr-review` case.
- `skills/pull-request/SKILL.md` PR review steps 2, 6, 8, 9 (OWNANS-1): a restarted worker skips owner-answered threads, withdraws a question whose threads the owner all answered, carries out answered ones, and ends the turn while one of its `pr-` questions stays open.
- e2e: `e2e/scenarios/conflict-on-ready-pr.mjs` is the pattern: call `watchOnce` with a scripted `readPr`, then a scripted background Jarvis is woken past the assigned worker. `e2e/scenarios/merge-in-pr-review-withdraws-question.mjs` seeds a story into `pr-review` with an open `pr-1-1`. `e2e/in-app.mjs` has a `reviewing` toggle that feeds a fresh review key to the Copilot-app run.

### What the unchanged code does today (probe, `probe-today.txt`)

Real `openStore` on a temp db, story taken to `ci` with a PR:

1. `ci`, reviewer thread `T1:C1` → `{"wake":true,"feedback":true}`.
2. `pr-review-start`, worker asks `pr-1-1`. Owner replies in T1 (key `T1:C2`) → `{"wake":false}`; the same read again → `{"unchanged":true}`. Pending `pr-observed` rows: only the `ci` one. `prSeen` stays `["T1:C1"]`.
3. Nothing wakes Jarvis or the worker; the worker's turn has ended waiting on `pr-1-1`. Only the owner telling Jarvis (stopgap) moves it.
4. After the question is withdrawn and the worker hands off with `seen: ["T1:C1"]`, the next `ci` read of `T1:C2` → `{"wake":true,"feedback":true}`: the owner's reply wakes only once the story is back in `ci`.

### Rules that apply

- AGENTS.md: a change to how Jarvis is woken is tried end to end with a scenario under `e2e/scenarios/` (`node e2e/run.mjs`); a store change is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); a change to how worker turns start or decisions reach a worker is checked by the delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`, coverage: `console-service.mjs`, `serve.mjs` deliver/onDecision, `coordinator.mjs` owe/undelivered/unhandled, `harnesses.mjs` messageWorker/startWorker, `supervisor.mjs`). Waking Jarvis through the existing `pr-observed` path touches none of those functions; messaging the worker directly would.
- AGENTS.md: event `detail` text is read by the coordinator, supervisor, `serve.mjs`, `clear.mjs` and the dashboard: check readers if the `pr-observed` detail ("New feedback · n items") appears in `pr-review`.
- AGENTS.md: a phase-end change updates every listed file together; this story does not change how `pr-review` ends (handoff / return-to-build unchanged), unless the plan says otherwise.
- AGENTS.md: no source comments (comment ratchet); stage new files with `git add` before tests; tests stop only processes they started; t.after closes before folder removal.
- Jarvis phase table: backticks only store events.
- Profile: quick gate `node affected-tests.mjs` + gitleaks + Stryker on changed ranges; final gate `node e2e/run.mjs` then the Tests workflow; cross-model off (two Claude seats); review round limit 3; reply to every PR comment before resolving.

### Commands

- Focused: `node --test mission-console/store.test.mjs mission-console/watcher.test.mjs command-center/coordinator.test.mjs command-center/in-app.test.mjs skills/pull-request/pr-review-owner-answered-docs.test.mjs`
- One scenario: `node e2e/run.mjs` (see `e2e/README.md` for running a single scenario).
- Lifecycle model: `SF_MODEL_CHECK=1 node --test mission-console/lifecycle-model.test.mjs` (30+ min; reproduce transitions with a throwaway `openStore` script first).
- Gate: `node affected-tests.mjs --e2e`.

### Restatements of "nothing wakes in `pr-review`" (each changes if the rule changes)

- `docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md:14` ("during `pr-review` it does not wake, so Jarvis restarts the worker when the owner says they answered") and `:16` ("During `pr-review` the review part is recorded but never wakes, and `prSeen` is left alone: the worker's own replies must not wake Jarvis ...").
- `mission-console/README.md:162` `pr-observed` row ("During `pr-review` nothing in the review wakes and `prSeen` is left alone").
- `skills/jarvis/RUNBOOK.md:166` stopgap sentences.
- `skills/pull-request/pr-review-owner-answered-docs.test.mjs:75-78` pins the stopgap sentences word for word.
- `mission-console/store.test.mjs:1487-1503` ("Hawkeye records review during PR review but never wakes Jarvis"): asserts `wake === false` for new keys in `pr-review` at 1494 and 1496.
- `mission-console/store.test.mjs:2333` (conflict in `pr-review` stored, no wake) is a separate rule.
- `skills/jarvis/BACKGROUND.md:14` and `skills/jarvis/SKILL.md:80` (row 8) describe the review wake as leading to `pr-review-start`; so does `skills/jarvis/RUNBOOK.md:172` ("Only `pr-review-start`, which Jarvis records on a review wake, does.").
- `skills/pull-request/SKILL.md` PR review step 5 ("An owner reply on the PR wakes nobody, so before you wait on a question ..."), pinned by `skills/pull-request/final-gate-docs.test.mjs:186` (found in planning). PREFX-1 (#301) rewrites the last sentence of the same step and the same pin file, so a rebase conflict on that line is expected.

### Similar earlier changes

- OWNANS-1 (#277, `dcad2ba`): skill text so a restarted PR review worker settles owner-answered threads; added the stopgap and filed #252. Spec `docs/specs/story/ownans-1-pr-review-skips-owner-answered-threads.md`.
- HWAKE-1 (#274, `1b34f05`): `record()` returns `feedback`/`conflict`; `watchOnce` passes them to the in-app wake text.
- STALEW-1 (#275, `fc68a83`): in-app wakes held until the chat is idle; sent wakes remembered across restarts (ADR 0050).
- LPRQ-1 (#239): lesson PR comments wake (lesson PRs are compared against `seen` in `lessons`, so they already wake).

### Risks

- Same login: the owner and the factory post as one login. The worker's own replies are hidden only through `prPosted`, recorded after the reply is posted, so a poll in between sees the worker's reply as a new key. That is why ADR 0020 says `pr-review` never wakes. The command-line coordinator holds wakes while the worker's turn runs (the store knows `story.worker.turn`); the in-app watch does not (no turns recorded), but `notify_on_idle: "always"` on a Copilot-app worker session wakes Jarvis when the worker's turn ends (RUNBOOK "Report an idle worker"), so an unacked wake is found then.
- Baseline: `prSeen` does not move in `pr-review`, so a wake that compares with `prSeen` alone would fire again on every later review change; the baseline needs to be the previous observation's keys or a per-pass set.
- Wake target: setting `feedback` in `observePr` reuses both wake paths (coordinator and in-app) but the RUNBOOK and BACKGROUND rules then send Jarvis to `pr-review-start`, which is refused in `pr-review`; they need a `pr-review` case. Messaging the worker directly would go through `deliver`/`messageWorker` and the delivery model.
- Scope of what wakes: any new key in `pr-review` (owner, reviewer, bot) or only the owner's reply. Hawkeye does not know the owner's login and `summarizeReview` keeps only the thread opener; owner-only would need the last commenter and a signed-in login read on GitHub and Azure DevOps. Azure DevOps keys change the same way on a reply: `summarizeAzureReview` keys a thread `<thread id>/<last comment id>` (`watcher.mjs:255`, checked in planning).
- A worker mid-turn reads the owner's reply itself, ends its turn with a question open; the wake then restarts a worker that finds nothing. One extra turn, never a lost reply.
- e2e: the gh stand-in answers the watcher's review query with no threads and no comments (`e2e/gh-stand-in.mjs:133-143`), and the rig's daemon polls every 30 s (`e2e/daemon.mjs:27`), so a GitHub PR seeded in the stand-in would have its review keys replaced between the scenario's reads. The scenario uses an Azure DevOps PR URL and drives `watchOnce` with a scripted `readPr`, as `rejected-vote-on-ready-pr.mjs` does. The scripted Jarvis has no step that starts a worker with a kickoff (`e2e/scripted.mjs`).
- Lifecycle model runs on any `store.mjs` change and is slow; `pr-observed` inputs there use `review(blocked)` with a fixed key.
- Parallel stories edit `skills/jarvis/RUNBOOK.md` and `skills/pull-request/SKILL.md` in other sections; rebase onto main before publishing and re-grep the stopgap phrases.
