# STALL-1: a worker turn that ends without a phase change wakes Jarvis once, then the owner

Work item: #82. Branch `story/stall-1-turn-end-without-phase-change`, base `073e06e`. Spec: `docs/specs/story/stall-1-turn-end-without-phase-change.md`.

## Problem

A worker that ends its turn cleanly, still assigned, having recorded only an `activity` (often one asking Jarvis to change the phase for it), leaves its story stuck. Nothing wakes Jarvis and nothing reaches the owner. This happened four times on 2026-11-26, with stalls of 45 minutes to 5 hours. The store's refusals do not say who records what next. The scout confirmed every claim in the issue's "Verification against main at 073e06e" section against main.

## Reproduction

1. The e2e scenario `worker-ends-turn-with-only-activity` was run on an unchanged copy of 073e06e. In it, a scripted scout records one `activity` and exits 0.
   - It failed on Claude Code and on Codex.
   - The `turn-ended` detail read "Worker ended its turn." with `wake: false`.
   - After 6 quiet periods, Jarvis had been woken 0 times, the worker was still assigned, and no question was open.
2. With a worker assigned on a scout story, the store refuses:
   - `handoff` with "Release the assigned worker before changing phases."
   - `plan` with "Expected phase planning, found scout."
   - `return-to-testing` with "Expected phase mutation, found scout."
   - `return-to-build` with "Return to build from review, the deterministic gates, the comparison, publishing, CI, merge, or PR review."

## Root cause

- `command-center/supervisor.mjs:14-18`: `turnVerdict` wakes on a clean or adopted exit only when the turn recorded nothing. `recordedSince` (22) counts an `activity` as progress.
- `command-center/coordinator.mjs:63-73`: `needs` passes nothing for an assigned worker unless that worker's `turn-ended` wakes. `unstaffed` (87) requires that no worker is assigned, so `stuck` (91, #66) never runs for an assigned story.
- `mission-console/store.mjs`: the refusals at 669, in `samePhase` (49-50), for `return-to-build` (362), and "This phase has no handoff." (340) do not say who records what next.
- Skill text: neither the RUNBOOK kickoff (113-125) nor `ai-sdlc` forbids asking Jarvis, in an `activity`, to change the phase. RUNBOOK:59 and ADRs 0003 and 0019 state the old wake rule.

## Settled decisions

1. q1: decide from the story at turn end.
   - An `ended` turn wakes Jarvis when its worker is still assigned and the story waits on nobody. `ended` means exit 0, or adopted with the code unknown after recording something.
   - Waiting on somebody means an unanswered question, a blocker, or the `ci` phase.
2. q2: once per assignment, then the owner.
   - The owner gets one `action-jarvis-` question, with Done and Hold, in two cases:
     - after the stall wake's Jarvis turn ends and nothing new has happened
     - when the same assignment stalls again
   - Hold stops further questions until something new happens. This is the #66 pattern.
3. q3: the assigned-worker refusal reads "A worker is still assigned. Record release-worker yourself with this assignment, then record <event> again."
4. q4: an exported map `workerEvents`, from phase to the events a worker records there, sits beside `transitions` in `store.mjs`. Three refusals name the phase and its events.
5. q5: rule R goes in the RUNBOOK kickoff and in `ai-sdlc`. Every file AGENTS.md lists for how a phase ends states wake W.
6. q6: one line in the jarvis SKILL staffing text: read the previous handoff before staffing.
7. q7: four named scenarios end their resumed turns with a follow-up `question`.
8. Planner-settled: failed and lost turns wake as today. A clean silent turn that leaves the story waiting (decisions 1 and 14) no longer wakes.
9. Planner-settled: the "stalled before" check reads `service.store.history`. It does not read memory, or the snapshot, which keeps only 40 events. A daemon restart keeps it.
10. Planner-settled: a stalled `turn-ended` detail starts "Worker ended its turn without a phase change and is still assigned." The prefix is exported from `supervisor.mjs`. " It recorded nothing during the turn." stays as a suffix when that is true.
11. Planner-settled: Jarvis cannot resume an idle worker, because `deliver` carries only owner decisions. Its stall turn has four options:
    - release the worker and record the event its activity names, when the work is done
    - restaff the story
    - record `blocked`
    - do nothing, which brings in the owner
12. Planner-settled: other e2e scenarios whose assigned worker ends an activity-only turn are changed the q7 way. Their expectations take the stall wake where the wake is what the scenario proves.
13. Planner-settled: a new ADR records the stall wake. ADRs 0003 and 0019 gain a line pointing to it.
14. Planner-settled after critique: a cleanup request, or an owner decision still pending for the worker, also counts as waiting. Delivery resumes the worker with that decision.

## Fix

### command-center/supervisor.mjs

`turnVerdict({ code, recorded, story, history })`:

- `failed` and `lost` are as today.
- `ended` wakes when the story is not waiting and history has no stall `turn-ended` for `story.worker.id`.

`finish` passes the story and `service.store.history(id)`. `describe` gives the stall detail whenever the turn stalled, waking or not.

### command-center/coordinator.mjs

- `forJarvis` skips a stall `turn-ended` (stall prefix only) when a later `turn-started` of the same assignment exists. Failed and lost `turn-ended` events wake as today.
- New `stalled(story)`, checked in `check()` before the `continue` at 243, beside `unstaffed`/`stuck`. It holds when all of these are true:
  - The worker is assigned and idle.
  - The story is not waiting (decisions 1 and 14).
  - No Jarvis turn or wake is running, and `busy` is false.
  - No `action-jarvis-` question is open.
  - The last new event is a stall `turn-ended` of this assignment. A new event is one in the store's `wakes` set, or a worker `turn-started` or `turn-ended`, and not Jarvis's own (`own()` from `stuck`, shared). A `pr-observed` without a wake, a `worker-session` and an `activity` are not new.
  - A `jarvis-turn-ended` follows that event, or an earlier stall of the same assignment exists.
  - No Hold follows it.
- When `stalled` holds, `ask()` records `action-jarvis-<last seq>`: "Action for you: the <role> on <id> ended its turn in <phase> without a phase change and is still assigned, and Jarvis did not move it. Tell the worker what to do, or start another, then choose Done."

Actor walk:

1. The worker's turn ends, and `finish` records a stall `turn-ended` with `wake: true`.
2. `needs` and `forJarvis` take it, and `wake` runs Jarvis.
3. Jarvis either acts (decision 11) or does nothing, and `jarvis-turn-ended` is recorded.
4. If Jarvis did nothing, `stalled` asks the owner.
5. If the owner then answers the worker's later question and the worker stalls again, step 1 records `wake: false` and `stalled` asks the owner.
6. Done wakes Jarvis through the existing path, and a story that is still idle is asked again. Hold is silent until a new event.

Routes for the "stalled before" state:

| Route | State |
|---|---|
| `release-worker`, new `assign-worker`, phase change, `plan-feedback` | cleared: new assignment id |
| worker `question`, then answer | kept: the next stall goes to the owner |
| answer pending at turn end | waiting: no stall recorded |
| `blocked`, then `resume` | kept; no stall while blocked; `resume` does not reach an idle worker today (out of scope) |
| `request-cleanup` | waiting: no stall recorded |
| Done | kept; asked again if still idle |
| Hold | kept; silent until a new event |
| daemon restart | kept: read from history |

### mission-console/store.mjs

This changes refusal wording and adds the map only. It stays off TURN-1's `turn-started` and `release-worker` cases.

- 669: decision 3, with `input.type` as the event.
- `workerEvents` (both critique seats checked it against `apply`):

| Phases | Events |
|---|---|
| scout, testing, red, building | handoff |
| planning | draft-plan, question, plan |
| gates, review | handoff, return-to-build |
| mutation | handoff, return-to-testing |
| comparison | artifact, question, handoff, return-to-build |
| diagram | artifact, handoff |
| publishing | diagram-start, pr-opened, return-to-build, blocked |
| ci | pr-ready, diagram-start, return-to-build |
| pr-review | question, handoff, return-to-build |
| retro | question, handoff, release-worker |

- `samePhase` reads "The story is in <phase>, not <expected>." A phase in the map adds "In <phase>, record <events>."
- `return-to-build` reads "The story is in <phase>, not review, gates, comparison, publishing, ci, merge or pr-review." and adds the same sentence.
- The handoff refusal reads "The story is in <phase>, which has no handoff." and adds the same sentence.

### Skills, docs, ADR

- W: "A clean worker turn that leaves its worker assigned with nothing waiting (no open question, blocker, cleanup or undelivered decision, and not in `ci`) wakes Jarvis once for that assignment; when Jarvis's turn leaves it that way, or the same assignment stalls again, the card asks the owner with Done and Hold."
- R: "Never end a turn with an `activity` that asks Jarvis to change the phase. When the store refuses because a worker is assigned, record `release-worker` yourself, then the event. When it refuses because the story is in another phase, do that phase's work or record an event it names."

### e2e

- Add `worker-ends-turn-with-only-activity`. Its last step checks that after Jarvis's scripted turn does nothing, the card shows one `action-jarvis-` question and no second wake comes within 6 quiet periods.
- Four scenarios end their resumed turns with a `question` (q7): `worker-keeps-assignment`, `restart-answer-queued-behind-turn`, `restart-answer-to-idle-worker` and `restart-answer-already-acknowledged`.
- These scenarios get the same change, or expect the stall wake (decision 12):
  - `released-scout-keeps-planning`
  - `merge-during-diagram`
  - `clean-handoff-with-no-jarvis-chat`
  - `worker-assigned-before-it-reads`
  - `codex-start-without-session-stops`
  - `answer-before-release`
  - `worker-releases-before-asking`
  - `failed-turn-answer-redelivered`
  - any other scenario a full run shows

## Acceptance criteria

1. `node e2e/run.mjs worker-ends-turn-with-only-activity` passes on both harnesses:
   - Jarvis is woken exactly once.
   - The detail starts "Worker ended its turn without a phase change".
   - Then the card shows one `action-jarvis-` question with Done and Hold, and no further wake follows.
2. A second stall of the same assignment records `wake: false` and asks the owner. A new assignment's first stall wakes Jarvis.
3. No stall wake, and no question, in each of these cases:
   - an open question
   - a blocker
   - `ci`
   - a cleanup request
   - a pending owner decision
   - a stall superseded by a later turn of the same worker

   Failed and lost turns wake as today, including one followed by a resumed turn.
4. Hold is silent until a new event. The non-new events (a `pr-observed` without a wake, a `worker-session`) do not suppress the question. A restart neither repeats the wake nor drops the question. A stall more than 40 events back still counts.
5. Each route in the table has a test showing the state kept, cleared or waiting.
6. A phase change by an assigned worker is refused with "A worker is still assigned. Record release-worker yourself with this assignment, then record handoff again."
7. On a scout story, `plan` is refused with "The story is in scout, not planning. In scout, record handoff." `return-to-build` and `handoff` are refused the same way.
8. A new property in `mission-console/lifecycle-model.test.mjs`: every event `workerEvents` names for a phase is accepted from some reachable state in that phase.
9. Text:
   - `skills/jarvis/RUNBOOK.md`: W at 43, and at 59 in place of "only when the turn failed or the worker recorded nothing". R in the kickoff template.
   - `skills/ai-sdlc/SKILL.md`: R in the worker rules.
   - `skills/jarvis/SKILL.md`, section 5: W, and "Before staffing a phase, read the previous handoff; when it says the phase's work is already done, tell the next worker to verify it and hand off."
   - `skills/jarvis/BACKGROUND.md`:
     - 3 adds "or ended a turn without a phase change while still assigned".
     - 12 adds "read its last activity and log; when the work is done, release it and record the event it names; otherwise restaff or record `blocked`".
   - `mission-console/README.md`: W in the `turn-ended` row.
   - `e2e/README.md`: W and the new scenario's row.
   - `.agents/skills/verify-story-lifecycle/SKILL.md`: W under "What it does not cover", the new property, and its coverage record.
   - `.agents/skills/verify-decision-delivery/SKILL.md`: `TurnEnd` reads "failed, or stalled or silent per `turnVerdict`", rerun with its record moved.
   - A new ADR states W and its reasons. 0003 and 0019 point to it.
10. `node --test` passes. `node e2e/run.mjs` passes three runs in a row on both harnesses.

## Test level

The failing test first is the e2e scenario. Its before is the 073e06e run. Unit tests:

- `command-center/supervisor.test.mjs`:
  - 13-21: `verdict(0, 2)` on an idle assigned story now wakes. Add the waiting cases, stalled-before and a code of null.
  - Also update 79, 97-98, 290-301 (the open question is now waiting) and 367 (the suffix is kept).
- `command-center/coordinator.test.mjs`: the question after a stall wake, a second stall, Hold, Done, a restart, a superseded stall and each route, mirroring the `stuck` tests at 764-1000.
- `mission-console/store.test.mjs`: the regexes at 179, 197, 596, 602, 306, 503, 822, 840, 1308 and 1323.
- `command-center/stalled-turn-docs.test.mjs`, in the shape of `assigned-before-start-docs.test.mjs`: each text in criterion 9 is present, and the old text at RUNBOOK:59 is gone.

Commands:

- Focused: `node --test command-center/supervisor.test.mjs command-center/coordinator.test.mjs mission-console/store.test.mjs`, then `node e2e/run.mjs worker-ends-turn-with-only-activity`.
- Full: `node --test` and `node e2e/run.mjs`.

## Run decisions

- Before and after (q8), as text, with no screen:
  - Method: the output of `node e2e/run.mjs worker-ends-turn-with-only-activity` on both harnesses, in the e2e rig.
  - Before: the FAILED run on 073e06e (`~/.ai-sdlc/stories/STALL-1/repro-e2e.txt`).
  - After: the PASSED run on the branch head.
  - Both are registered as `document` artifacts with BEFORE and AFTER details.
- Architecture diagram (q9): none.

## Out of scope

- TURN-1 (#62): the `turn-started` and `release-worker` cases and `turn-ended` validation. Merge origin/main before publishing.
- A `resume` that does not reach an idle assigned worker. That gap existed before this story and is carried to the retro.
- The #66 unassigned wake, apart from sharing `own()`.
- The other parallel stories: PROF-1, ORIG-1, AZMRG-1 and MUT-1.

## Plan critique

Two Claude seats reviewed the plan. Cross-model review is off by the owner's choice, so this is not a cross-model panel. Each finding was checked against the code. All but one were folded in:

- A mid-turn answer, or a superseded stall, falsely woke Jarvis: decision 14 and the `forJarvis` stall rule.
- Jarvis cannot resume a worker: decision 11.
- History is capped at 40: decision 9.
- Events that are not new suppressed the owner question: the "new" definition above.
- Cleanup is now waiting.
- `workerEvents` is exported.
- These were missed and are now covered:
  - supervisor tests 79, 97, 290-301 and 367
  - eight more e2e scenarios
  - RUNBOOK:59
  - ADRs 0003 and 0019
- Not folded in: `blocked`, then `resume` (out of scope).

## Context pack

### Files and entry points

- `command-center/supervisor.mjs`: `turnVerdict`, `recordedSince`, `describe`, `finish` (records `turn-ended` with `wake`).
- `command-center/coordinator.mjs`: `needs`, `forJarvis`, `unstaffed`, `stuck`, `ask` (action-jarvis- question with Done/Hold), `end` (no-news marker), `check`, `waiting`.
- `mission-console/store.mjs`: `samePhase` (49), `apply` cases (return-to-build 435-447 area, return-to-testing, handoff "This phase has no handoff."), phase-change guard (669), `wakes` (20), `transitions` (10).
- Tests: `command-center/supervisor.test.mjs` (turnVerdict lines 13-21 pin "the worker's own events already told Jarvis"), `command-center/coordinator.test.mjs` (stuck tests 764-1000), `mission-console/store.test.mjs` (regex on "Expected phase ..." at 179, 197, 596, 602).
- e2e: `e2e/README.md`, `e2e/rig.mjs`, `e2e/scripted.mjs`, `e2e/scenarios/unstaffed-story-asks-owner-then-holds.mjs` (the #66 pattern to mirror).
- Skills/docs that restate how a phase ends (AGENTS.md list): `skills/ai-sdlc/SKILL.md`, `skills/jarvis/SKILL.md`, `skills/jarvis/RUNBOOK.md`, `skills/jarvis/BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md`, `.agents/skills/verify-story-lifecycle/SKILL.md`.

### Rules that apply

- AGENTS.md: no comments in source (comment ratchet); no package dependencies; harness-neutral store and Command Center; a change to how Jarvis is woken is checked with `.agents/skills/verify-decision-delivery/SKILL.md` and gets an e2e scenario that fails without the fix; a change to how a phase ends updates every listed file together; a change to `store.mjs` is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); no names or private details.
- Profile: gates `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; spec at `docs/specs/story/<branch>.md` as first commit; pipeline "Tests" (also runs `node e2e/run.mjs`); cross-model review off (Claude seats only); implementation level full; 3 review rounds; reply to every PR comment before resolving.
- Brief: TURN-1 (#62) edits the `turn-started` and `release-worker` cases in `store.mjs`; change only refusal wording there and merge origin/main before publishing. ADR only if a reason the code cannot show is needed, numbered at publish time (next free today: 0033; 0033 was taken by ORIG-1 at merge, so this is 0034).

### Commands

- Focused: `node --test command-center/supervisor.test.mjs command-center/coordinator.test.mjs mission-console/store.test.mjs`
- Models: `node --test command-center/delivery-model.test.mjs command-center/approval-model.test.mjs` and the lifecycle model test named in `verify-story-lifecycle`.
- e2e: `node e2e/run.mjs <scenario>`; full: `node e2e/run.mjs`.
- Full: `node --test` (foreground; reads `ℹ pass N` / `ℹ fail N`).

### Similar earlier changes

- #66 / IDLE-1 (#74): unstaffed story wakes Jarvis once with no news, then puts an `action-jarvis-` question on the card; Hold stops further wakes. Same shape this story needs for assigned workers.
- ADR 0031 / LAUNCH-1 (#115): assignment before the program starts.

### Risks

- Scenarios whose resumed worker turn ends with only `activity` + `ack` (`restart-answer-queued-behind-turn`, `restart-answer-to-idle-worker`, `restart-answer-already-acknowledged`, `worker-keeps-assignment`) assert Jarvis is never woken. Under the fix such a turn is a stall, so their playbooks must end the turn the way a real worker would (a question, or release and handoff), or the assertion narrowed.
- `ci` workers stay assigned between turns and wait for Hawkeye; a clean `ci` turn that records only activity is normal and must not wake Jarvis. `unstaffed` already exempts `ci`.
- The delivery model already explores both quiet and waking `TurnEnd` for the assigned session, so a wider wake should keep its invariants, but it must be rerun.
- A wake loop: Jarvis's turn for a stalled story may leave it unchanged; the follow-up must be one owner question, as #66 does, not another wake.
- Store refusal wording is pinned by regexes in `store.test.mjs`; keep "Expected phase X" or update those tests.
- Wake loop through the worker: Jarvis cannot resume an idle worker (`deliver` carries only owner decisions), so a second stall of the same assignment follows an owner answer. "Once" needs a limit per assignment: a second stall goes to the owner, and any owner-action check waits for running worker and Jarvis turns to end.
- Exit code null: `turnVerdict` gives an adopted or lost turn that recorded something `ended` with `wake: false`. The same stall applies when `code === null`, not only exit 0.
- Wrong-phase refusals are not all `samePhase`: issue row 2 hit the `return-to-build` refusal (its own phase list), and `handoff` has "This phase has no handoff." A phase-to-expected-event map would be a third copy of phase knowledge beside `transitions` in `store.mjs` and the Jarvis phase table; where it lives (store or the phase entries in `mission-console/roles.mjs`) is a decision.
- Ending the existing scenarios' resumed turns with `release-worker` + `handoff` would wake Jarvis through the release and break their `jarvisWakes === 0` checks; ending them with a question keeps what each proves.
- Delivery model: changing `supervisor.mjs` means rerunning the model and moving its coverage record forward; `TurnEnd` already branches waking/quiet for the assigned session, so the model likely needs no new step.
- TURN-1 (#62) owns the `turn-started` and `release-worker` cases in `store.mjs` (double start refused; turn-ended after release). This story stays off those cases and off `turn-ended` validation; it may change `turnVerdict` and the `wake` value `finish` passes in `supervisor.mjs`.
- The fix puts an owner action on the Command Center card, so the change is visible there; the e2e scenario's FAIL-then-PASS output is the cheap before-and-after.
