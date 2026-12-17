# CLOSEDQ-1: a Jarvis failure after a story closes reaches the owner as a decision card

Work item: #59 (P3 bug). Branch `story/closedq-1-jarvis-failure-on-closed-story`, base `328ce0e`. Spec: `docs/specs/story/closedq-1-jarvis-failure-on-closed-story.md`.

## Problem

When a background Jarvis turn fails after the story has closed, the daemon's `action-jarvis-<seq>` notice is refused 409 "The story is closed." and only written to the daemon's output. The owner never learns Jarvis failed. Since RETRO-1 this happens only after the retro closed the story, so the work is merged (P3).

## Reproduction

`node ~/.ai-sdlc/stories/CLOSEDQ-1/repro.mjs <worktree>` on 328ce0e (output `repro-before.txt`): a scratch story reaches a merged retro; the real coordinator runs a Jarvis turn that records the closing `handoff` (the story closes) and then fails. `jarvis.lastTurn` is failed, no `action-jarvis-` question exists, the coordinator logs "could not be put to the owner (The story is closed.)", and a direct notice on the closed story is refused 409.

## Root cause

`addQuestion` refuses every question on a closed story (`mission-console/store.mjs:123-124`); `answerQuestion` does too (:139). `jarvisNotice` (:266) exempts the notice only from the blocked guard (:270) and the cleanup guard (:793). `ask()` (`command-center/coordinator.mjs:87-95`) catches the 409 and only logs it. The dashboard skips closed stories in Decisions (`app.js:756`) and in the Waiting on you count, tab title and notification (`renderStats`, :303-312).

## Settled decisions

1. `closedq-where`: "Decision card: accept the Jarvis notice on a closed story".
2. `closedq-evidence`: "Screenshots of the dashboard before and after".
3. `closedq-diagram`: "No diagram".
4. `closedq-notice`: "Closed-story wording with two Seen choices; any answer is acknowledged".
5. `closedq-attention`: "Yes: count it in Waiting on you, the tab title and the notification".
6. `closedq-screens`: "Decisions panel only, throwaway Command Center, before on 328ce0e".

Settled by the planner without asking (each overrulable):
- Reopening a closed story stays out of scope.
- Clearing a closed story with an unanswered notice still works and removes the notice with the story (`clear.mjs` requires only a closed phase, no worker and no Jarvis turn).
- On a closed story the notice's reason drops the harness's next step: for a usage limit, "Wait for the limit to reset" would contradict "Jarvis will not run for it again". It keeps the log path, so "Check the log" points somewhere.
- The crew panel's approver row counts a closed story with an open notice, so it agrees with Waiting on you (decision 5).

## Fix

### mission-console/store.mjs
- `addQuestion`: the closed refusal lets a `jarvisNotice` question through; every other question on a closed story is still refused 409 "The story is closed.".
- `answerQuestion`: the closed refusal lets an answer to an `action-jarvis-` question through. The answer sets the question's answer and changes no phase, worker or other state.
- Nothing else in the store changes. STEPS-1 and NOTEST-1 also change this file (transitions, the handoff case); whichever publishes second rebases.

### command-center/coordinator.mjs
- `ask()`: when the story is closed, the prompt reads "Action for you: Jarvis failed on <story> after it closed: <reason>. The story stays closed and Jarvis will not run for it again. Check the log, then choose Seen." with the choices "Seen - nothing more to do" (recommended) and "Seen - I will follow up myself". `<reason>` is the harness's recognised reason (`explain(...).reason`, without its `next` step) followed by ". See <log>" when the turn had a log, or otherwise the same fallback the open-story notice uses (the last log line and the log path, or the start error). Open stories keep today's prompt, `told()` text and Done/Hold choices.
- Readers of the stored text checked (`git grep -n "event.detail"`, and the notice's wording across `command-center/` and `mission-console/`): nothing matches the notice's prompt to decide behaviour; the coordinator matches answers by question ID and `/^Hold/`, which the Seen choices do not trigger. The `jarvis-turn-ended` detail that `clear.mjs:143` reads ("See <log>.") is unchanged.
- `check()`: acknowledges a pending answer to an `action-jarvis-` question on a closed story, whatever the choice, as it already does for Hold. No Jarvis turn or worker start follows; `needs()` still returns nothing for a closed story.

### command-center/ui/app.js
- On a closed story only an open `action-jarvis-` question counts as open. Any other question left on one cannot be answered (the store refuses it), so it gets no card or count.
- `renderDecisions`: a closed story with an open question shows its decision card, with the same layout and answer controls as an open story's notice. Closed stories without one stay out, as today.
- `renderStats`: the Waiting on you count, the tab title and the browser notification include a closed story with an open question.
- `renderCrew`: a closed story with an open question counts in the approver row; other closed stories stay out.
- Board and archive are unchanged.

### Docs (each named in an acceptance criterion)
- `mission-console/README.md:148` (the Jarvis turn events row): its first sentence, about the three turn events, is unchanged. The notice sentence "A failed or lost turn is followed by an `action-jarvis-<seq>` question, which is accepted there too." becomes "A failed or lost turn is followed by an `action-jarvis-<seq>` question, which is accepted there too, and on a closed story, where it says the story stays closed, offers two Seen choices, and the Command Center acknowledges the answer."
- `docs/adr/0019-*.md`: a closing line in Decision: "CLOSEDQ-1 accepts the notice on a closed story too, so it can always be shown. There it says the story stays closed and Jarvis will not run again, offers 'Seen - nothing more to do' and 'Seen - I will follow up myself', and the daemon acknowledges either answer."
- `skills/jarvis/RUNBOOK.md:49`: append "On a closed story it says the story stays closed and Jarvis will not run for it again, offers two Seen choices, and the daemon acknowledges either answer; no turn follows."
- `e2e/README.md`: the new scenario's row, and the new `exit` playbook step.

### e2e
- `e2e/scripted.mjs`: a scripted Jarvis step `{ "exit": <code> }` that ends the turn with that exit code, so a turn can record events and then fail. Documented in `e2e/README.md` step 3.
- `e2e/scenarios/jarvis-fails-after-closing.mjs`: seeds a merged retro whose worker has released with no lesson PR (as `merged-retro-waits-on-lesson-pr.mjs` does). On wake 1 the scripted Jarvis records the closing `handoff` and then `{ "exit": 1 }`. The scenario expects the story closed, `jarvis.lastTurn` failed, an `action-jarvis-` question with the closed wording and Seen choices; then sends one answer the closed-story check refuses (to a question ID that is not a notice: 409 "The story is closed.") and one it accepts (the notice, "Seen - nothing more to do"); expects that answer acknowledged by the Command Center and the phase still closed. Red on 328ce0e at the question step.
- `e2e/scripted.test.mjs`: a case for the `exit` step, as each other step type has: a playbook `[{ record: activity }, { exit: 3 }]` exits 3 after recording the activity.

## Acceptance criteria

1. The reproduction no longer fails: with the fix, `repro.mjs` shows an `action-jarvis-<seq>` question on the closed story, and the coordinator log has no "could not be put to the owner" line.
2. The store accepts an `action-jarvis-` question on a closed story and lists it in `story.questions`; any other question on a closed story is refused 409 "The story is closed.".
3. The store accepts the owner's answer to that question on a closed story; the story stays closed and nothing else in its state changes. An answer to any other question on a closed story is still refused.
4. On a closed story the notice reads "Action for you: Jarvis failed on <story> after it closed: <reason>. The story stays closed and Jarvis will not run for it again. Check the log, then choose Seen." with options "Seen - nothing more to do" (recommended) and "Seen - I will follow up myself". For a failure the harness recognises, such as a usage limit, `<reason>` is the recognised reason and the log path, without the harness's next step. On an open story the notice is unchanged.
5. The Command Center acknowledges an answer to that notice on a closed story, either choice; no Jarvis turn or worker start follows.
6. The dashboard shows the notice on a closed story as a decision card in Decisions, answerable there, and counts it in Waiting on you, the tab title, the browser notification and the crew panel's approver row. A closed story with no open question appears in none of them.
7. The lifecycle model: the test "a closed story has no open question" narrows to questions other than `action-jarvis-`; a new assertion replays every closed state the explorer reaches through the store and finds the notice accepted, its answer accepted, the story still closed, and a plain question refused. The explorer's Jarvis test today never reaches a closed state, so this assertion is red on 328ce0e.
8. The e2e scenario `jarvis-fails-after-closing` fails on 328ce0e and passes with the fix. On the closed story it sends one answer the check refuses (a question that is not a notice: 409 "The story is closed.") and one it accepts (the notice), and the accepted answer is acknowledged with the story still closed. The scripted Jarvis's new `exit` step has its own case in `e2e/scripted.test.mjs`.
9. The docs say the new behaviour in the words given above: `mission-console/README.md` (notice row), `docs/adr/0019-*` (closing line), `skills/jarvis/RUNBOOK.md:49`, and `e2e/README.md` (scenario row and `exit` step).

## Test level

Red first, by a separate test-author subagent, each on 328ce0e:
- `mission-console/store.test.mjs`: criteria 2 and 3 (unit, against a scratch store; the closed story is reached through the real transitions, as the repro does).
- `command-center/coordinator.test.mjs`: criteria 4 and 5, beside the existing failed-turn notice tests (:344, :1002).
- `command-center/question-card.browser.test.mjs` (or `notice-layout.browser.test.mjs`): criterion 6 on the rendered page, measuring the card's layout alone and beside an open story's card, plus the Waiting on you count and title. Stryker cannot mutate `command-center/ui`; its changed lines are mutated by hand.
- `mission-console/lifecycle-model.test.mjs`: criterion 7. A small exported helper in `lifecycle-model.mjs` records inputs from a given abstract state (or `concrete` is exported); the main exploration gets no new inputs, so its state count and run time do not grow. The full test runs past ten minutes, so run it detached.
- A text test that the four docs carry the new sentences (criterion 9), as the repository's `*-docs.test.mjs` files do.
- e2e: criterion 8.

Commands: focused `node --test mission-console/store.test.mjs command-center/coordinator.test.mjs command-center/question-card.browser.test.mjs`; `node e2e/run.mjs jarvis-fails-after-closing` (`run.mjs` takes scenario names as positionals; it has no `--only`); full gate `node affected-tests.mjs --e2e` (detached); gitleaks; Stryker on the changed ranges of `store.mjs` and `coordinator.mjs`.

## Run decisions

- Before and after: screenshots of the Decisions panel. Environment: a throwaway Command Center (`serve.mjs start`) on a scratch database on this machine, seeded with the reproduction's closed story whose Jarvis turn failed; the live Command Center is not touched. Before: unchanged code at 328ce0e, captured right after approval and before any change (no card, Waiting on you 0). After: the same seed on the fix (the notice card, Waiting on you 1). Files `decisions-before.png` and `decisions-after.png` in one folder, so they pair.
- Architecture diagram: none.
- Owner checks: none.
- Cross-model review: off (Claude Code only). The plan critique ran with two Claude seats given the packet separately; no second provider reviewed the plan. Findings checked against the code and folded in: the README edit moved to the notice sentence (the first sentence there is about the turn events); the closed reason drops the harness's next step and keeps the log path (`told()`, coordinator.mjs:136-139); the scenario sends one refused and one accepted answer (AGENTS.md route rule); the `exit` step gets a `scripted.test.mjs` case; the e2e command takes the scenario as a positional (`run.mjs:29-32`); the crew panel counts the notice; a "no second wake" assertion was dropped because it cannot fail on base (`needs()` returns nothing for closed). Confirmed by both: `check()` visits closed command-line stories, `serve.mjs:354-358` routes the answer to the coordinator, and the runner's turn checks ignore a failed Jarvis turn.

## Files possibly shared with other open stories

`mission-console/store.mjs` (STEPS-1, NOTEST-1), `mission-console/lifecycle-model.mjs` and its test (STEPS-1, NOTEST-1), `mission-console/README.md` and `skills/jarvis/RUNBOOK.md` (STEPS-1 changes the phase docs; this story only the notice lines). Whichever publishes second rebases.

## Context pack

Bug: a background Jarvis turn that fails after the story closes raises no notice the owner can see (issue #59). Base: origin/main 328ce0e, Node 24.18.0.

### Reproduction (unchanged code, 328ce0e)

Script: `~/.ai-sdlc/stories/CLOSEDQ-1/repro.mjs <worktree>`; output: `repro-before.txt` beside it. It drives a scratch story through the real store path to a merged retro, then runs the real coordinator with a `launch` that records Jarvis's closing `handoff` (retro, no lessons, so the story closes) and then fails.

```
1. Story phase before the Jarvis turn: retro | retro.mergedAt set: true
2. Inside the Jarvis turn, Jarvis closed the story: closed
3. Jarvis turn recorded as: failed | phase: closed
4. action-jarvis questions on the story: []
5. Coordinator log: ["The Jarvis failure on REPRO-1 could not be put to the owner (The story is closed.)."]
6. Direct question on the closed story refused: 409 The story is closed.
```

Root cause: `addQuestion` (`mission-console/store.mjs:123-124`) refuses every question on a closed story. `jarvisNotice` (`store.mjs:266`) only exempts the notice from the blocked guard (`store.mjs:270`) and the cleanup guard (`store.mjs:793`). `coordinator.mjs` `ask()` (`:87-95`) catches the 409 and only logs it. `jarvis-turn-ended` itself is accepted on a closed story (`store.mjs:429`), so `story.jarvis.lastTurn` does say `failed`, but nothing shows it.

Reachable paths to closed during a Jarvis turn: the closing `handoff` from a merged `retro` with no lesson PR (`store.mjs:467`), the closing `handoff` from `lessons` (`store.mjs:458`), and `merged` after the retro finished (`store.mjs:620-621`). Jarvis records all three.

### Files and entry points

- `mission-console/store.mjs`: `addQuestion` (:123), `answerQuestion` (:136-139, also refuses a closed story, after the withdrawn check), `jarvisNotice` (:266), blocked guard (:270), cleanup guard (:793-794), closing transitions (:458, :467, :620-621), `withdrawQuestions` (:117), `pendingDecision` SQL excludes `action-jarvis-%` (:660).
- `command-center/coordinator.mjs`: `ask()` (:87-95); `needs()` returns nothing for a closed story (:69), so an answer to a notice on a closed story wakes nobody; `check()` acks only Hold answers to notices (:275). A Done answer on a closed story would stay pending forever unless the coordinator acks it.
- `command-center/ui/app.js`: closed stories are skipped by `renderDecisions` (:756), `renderCrew` (:335), the board (:598), attention/notifications (:304); `waitingOnYou` (:236); the archive (`renderArchive`, :505) lists closed stories with no notice; the detail window fetches full history for closed stories (:1099).
- `command-center/clear.mjs` (:155, :204): only closed stories can be cleared; cleanup already accepts a notice and its answer.
- `mission-console/lifecycle-model.mjs` (:143-144 inputs `action-jarvis-1` question and answer) and `lifecycle-model.test.mjs`: :166-167 asserts the notice is accepted after every explored state (the explorer probably never expands closed states, or the test would already fail; to confirm), and :383-384 asserts "a closed story has no open question", which a fix that accepts the notice on closed must narrow to non-notice questions.

### Rules that apply

- AGENTS.md: lifecycle change checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); a live-story bug gets an e2e scenario that fails without the fix (`e2e/README.md`); event text readers (`git grep -n "event.detail"`), not changed here; event `phase` is the phase after it; signal only processes you spawned; no comments in source (comment ratchet); store and Command Center stay harness-neutral; no package dependencies.
- Stryker cannot activate mutants in `command-center/ui`: leave them out of `--mutate`, mutate by hand.
- MRGQ-1 (spec `docs/specs/story/mrgq-1-merge-keeps-pr-review-questions.md`): `merged` outside the retro withdraws every open question, notices included. The `lessons` and retro closing handoffs refuse while any question is open (`store.mjs:454`, `:465`). Closed has been "no open question" by design.
- Docs that restate the notice's reach, to update with the fix: `mission-console/README.md:148` ("accepted on a blocked story or one awaiting cleanup ... which is accepted there too"), `docs/adr/0019-...:16` ("accepted on a blocked story or one awaiting cleanup, so it can always be shown"), `skills/jarvis/RUNBOOK.md:49` (failed turn: Done gives one new turn, untrue on a closed story), `docs/adr/0019-...:12` and `RUNBOOK.md:43` (a closed story is never woken, unchanged). `README.md` question row for the closed refusal, if one exists.
- Profile gates: test `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; Stryker mutation on changed ranges. Lint, typecheck, build, dependencies, static analysis declined. Spec at `docs/specs/story/closedq-1-jarvis-failure-on-closed-story.md`, as earlier specs are named.

### Commands

- Focused: `node --test mission-console/store.test.mjs command-center/coordinator.test.mjs`; lifecycle: `node --test mission-console/lifecycle-model.test.mjs` (runs past 10 minutes; reproduce transitions with a throwaway `openStore` script first); UI: the browser tests under `command-center/` that cover `renderDecisions`/archive.
- e2e: `node e2e/run.mjs --only <scenario>` (check flag in `e2e/README.md`); full gate `node affected-tests.mjs --e2e` (run detached and wait for exit; past the command limit).
- Repro: `node ~/.ai-sdlc/stories/CLOSEDQ-1/repro.mjs <worktree>`.

### Similar earlier changes

- WAKE-1 / ADR 0019: added the `action-jarvis-<seq>` notice and its blocked/cleanup exemptions.
- IDLE-1 / ADR 0024 and STALL-1 / ADR 0034: more notices through `ask()` (stuck and stalled); both skip closed stories already (`needs`, `unstaffed`, `stalled` need an open phase or a worker).
- MRGQ-1: merge withdraws open questions; RETRO-1 holds a merge in retro, which is why only post-retro failures are still silent (issue's P3 note).
- e2e scenarios to copy: `background-jarvis-turn-fails.mjs` (failing Jarvis via model `no-such-model-e2e`), `merged-retro-waits-on-lesson-pr.mjs` (seeds a merged retro and has a scripted Jarvis close it). A scripted Jarvis playbook step that closes and then exits 1 may need a new rig step, or the scenario closes the story by Jarvis then fails via the profile model on the next wake; to settle in planning.

### Risks

- Lane overlap: STEPS-1 (#26) and NOTEST-1 (#96) also change `mission-console/store.mjs` (transitions, handoff case) and the lifecycle model; this story touches only `addQuestion`/`answerQuestion` and the closed invariant test. Whichever publishes second rebases.
- Breaking the "closed has no open question" invariant: anything that treats closed as done (archive, clear, notifications, `needs`) must not misbehave with an open notice. Clear on a closed story with an open notice: cleanup accepts the notice and its answer, so it still works.
- A Done answer on a closed story: no Jarvis turn can follow (`needs` skips closed), so "Done - Jarvis can run again" is wrong there and the answer stays pending unless acked.
- UI: decisions, board and notifications all filter out closed stories; showing the notice needs a UI change Stryker cannot mutate.
- Lifecycle model runtime is long; e2e gate exceeds the single command limit.
