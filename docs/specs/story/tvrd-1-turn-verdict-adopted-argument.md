# TVRD-1: turnVerdict no longer receives an `adopted` argument it ignores, and a supervisor test pins how owned and adopted turns are judged

Work item: original issue 12. Branch `story/tvrd-1-turn-verdict-adopted-argument`, base `093f67e`. Spec: `docs/specs/story/tvrd-1-turn-verdict-adopted-argument.md`.

## Scout summary

- **Reproduced on 093f67e.** `turnVerdict` gives the same answer whatever `adopted` is. Through `createSupervisor` with the real verdict, an assigned worker that recorded one activity and whose exit code is null ends `ended, wake: true`, owned (`track`, `ended` resolves null) or adopted (`sweep`, process gone). Evidence: `repro.mjs` and `repro-output.txt` in the story folder.
- **Correction to the issue.** The issue says an adopted turn that recorded events ends with no wake. That was true before ADR 0034. Today the wake for such a turn comes from the story's state: it wakes when nothing waits on somebody and the worker has not stalled before. An unknown exit code with nothing recorded is still `lost` and wakes.
- **The code favours dropping `adopted`.** `adapters/harnesses.mjs:265` resolves an owned turn's exit as `code ?? null`, so an owned turn killed by a signal also reaches the verdict with `code: null`. (A program that fails to spawn has no pid, so `serve.mjs:147` never tracks it; the scout handoff overstated that case.) `code === null` already means "the exit is unknown", whoever started the turn. `adopted` adds no evidence about how the turn ended.

## Problem

`createSupervisor`'s `finish` passes `{ code, recorded, adopted }` to the verdict, and `turnVerdict` never reads `adopted`. ADR 0003's Consequences says the policy is unsettled. A reader cannot tell whether the argument is a forgotten feature or dead input, and no test runs the real verdict through `sweep` for an assigned adopted turn. A policy change that only touched the `sweep` path would pass every `createSupervisor` test. Affects whoever changes the supervisor; owners see no difference today.

## Reproduction

`node <story folder>/repro.mjs <worktree>` prints, for code null:

- recorded 3: `ended, wake: true` with `adopted` true or false
- recorded 0: `lost, wake: true` with `adopted` true or false
- through `createSupervisor`: owned and adopted assigned turns that recorded one activity both end `ended, wake: true`

## Root cause

- `command-center/supervisor.mjs:21` `turnVerdict({ code, recorded, story, history })` does not declare `adopted`.
- `command-center/supervisor.mjs:89` `finish(id, pid, code, adopted)` passes it at 95 (released turn) and 110 (assigned turn). Callers pass it at 143 (`running`, `true`), 173 (`track`'s `follow`, `false`) and 182 (`sweep`, `true`).
- Test gap, stated narrowly: the direct test at `supervisor.test.mjs:18` already runs the real `turnVerdict` with `adopted: code === null` and expects `verdict(null, 1)` to be `ended`, so a policy keyed on `adopted` inside `turnVerdict` already fails one test. What no test covers is the real verdict reached through `sweep` for an assigned adopted turn, next to an owned one through `track`. The assigned adopted-turn test (line 128) uses a stand-in verdict that always returns `lost`.

## Settled decisions

1. (`adopted-policy`, owner) "Judge them the same: drop `adopted` from finish() and the verdict input, no behaviour change, and record the decision in ADR 0003". Drop `adopted`. An adopted turn is judged like an owned one: by its exit code and by what the worker recorded during the turn. Behaviour is unchanged.
2. (planner) The `finish`-local `adopted` parameter goes; the unrelated `const adopted = (id, turn) => ...` predicate at `supervisor.mjs:139` stays, since `running` and `sweep` use it to decide whether a live turn is left alone.
3. (planner) The decision is recorded in ADR 0003 itself, not a new ADR: it closes the open note that ADR's Consequences carries.
4. (planner) No outcome value changes, so the lifecycle model check is not needed (AGENTS.md ties it to `store.mjs`, `roles.mjs` and the phase table, none of which change). The delivery model is not needed either: how decisions reach a worker and how turns start are unchanged.

## Fix

### command-center/supervisor.mjs

- `finish(id, pid, code, adopted)` becomes `finish(id, pid, code)`.
- Line 95: `verdict({ code, recorded })`. Line 110: `verdict({ code, recorded, story, history: service.store.history(id) })`.
- Callers at 143, 173 and 182 drop the 4th argument.
- No comment is added (comment ratchet).

### command-center/supervisor.test.mjs

- Line 18's helper and the `adopted: false` literals at 28, 38, 45, 63, 770 and 779 drop `adopted`.
- The asserts at 122, 142 and 343 that read `seen[0].adopted` become an assert that the verdict input has no `adopted` key, beside the existing `code` and `recorded` checks.
- New side-by-side test: the real `turnVerdict` through `createSupervisor` for an assigned owned turn and an assigned adopted turn. Details under Test level.

### docs/adr/0003-the-daemon-watches-every-worker-turn.md

- Decision, line 13: "(an adopted turn whose process is gone)" becomes "(an adopted turn whose process is gone, or an owned turn ended by a signal)".
- Consequences, line 21: "`turnVerdict` is passed `adopted` but does not use it yet; issue #12 tracks settling that policy." becomes "An adopted turn is judged like an owned one. The verdict sees the exit code, what the worker recorded and the story's state, whoever started the turn; `code === null` already means the exit is unknown for both (#12)." The pointer to ADR 0034, which `command-center/stalled-turn-docs.test.mjs:51` checks, stays.

## Acceptance criteria

1. The reproduction no longer applies: `finish` and `turnVerdict` take no `adopted`, and `grep -n "adopted" command-center/supervisor.mjs` shows only the predicate at line 139 and its uses in `running` and `sweep`.
2. The verdict input has no `adopted` key, for an owned turn (`track`) and an adopted turn (`sweep`). The side-by-side test checks it through a wrapper that records the input and returns the real `turnVerdict(input)`, so reintroducing `adopted` on one path alone fails it.
3. A test runs the real `turnVerdict` through `createSupervisor` for an assigned adopted turn (process gone, exit code unknown) and asserts the recorded `turn-ended` event's `outcome`, `wake` and `detail`: recorded 1 gives `ended`, wake true, and a detail without "It recorded nothing during the turn"; recorded 0 gives `lost`, wake true, and the "how it ended is not known" detail. No stand-in verdict.
4. A matching test runs the real `turnVerdict` for an assigned owned turn whose `ended` resolves `null`, with the same two cases and the same results, plus code 0 with one recorded event giving `ended`, wake true.
5. Each of these changes makes the side-by-side test fail: `sweep` (or `running`) passing a code other than `null` to `finish`; `turnVerdict` returning `lost` for `code === null` with something recorded; `finish` passing an `adopted` key to the verdict on either path. With `adopted` gone, an adopted-only policy can only be reintroduced through one of these, so each is named.
6. ADR 0003 carries the two new sentences under Fix, word for word. `docs/specs/story/dlv-3-deliver-after-restart.md:133` is a historical spec and stays as it is.
7. `node --test command-center/supervisor.test.mjs` passes, and the story's `test` gate `node affected-tests.mjs --e2e` passes.

## Test level

Unit, through `createSupervisor` with the in-memory console service fixture: the lowest level that exercises `finish`'s real wiring.

- **Red first:** the "no `adopted` key in the verdict input" asserts (criterion 2, replacing the asserts at 122, 142 and 343, plus the wrapper in the side-by-side test). They fail on today's code and pass after the drop. They are the only red asserts, and they check the verdict's input shape, not its outcome: the owner chose no behaviour change, so no outcome can be red.
- **Pins (green on today's code by design, since behaviour is unchanged):** the side-by-side test (criteria 3-5). Each case gets its own fixture so the stall rule (a second stall of one assignment does not wake) cannot change `wake`. The fixture passes `verdict: turnVerdict` explicitly (its default is `byCode`). Adopted case: `alive: () => false`, `bootedAt: 0`, record `turn-started`, then `sweep()`. Owned case: `track` with `ended` resolving `null` (and `0`). `outcome`, `wake` and `detail` are read from the recorded `turn-ended` event. The activity is recorded after `turn-started`, with the worker's assignment and no `by: 'jarvis'`, so `recordedSince` counts it; the detail assert proves the count. The fixture story's phase and questions leave `waitsOnSomebody` false.
- Focused: `node --test command-center/supervisor.test.mjs`. Gate: `node affected-tests.mjs --e2e`.
- Mutation: Stryker on the changed ranges of `supervisor.mjs` with `{tests}` = `command-center/supervisor.test.mjs`. The changed lines are argument removals, so expect few or no mutants and report that.

## Run decisions

- Before and after (`before-after`, owner): "None: the test output is the evidence".
- Architecture diagram (`diagram`, owner): "None".

## Out of scope

- The `adopted` predicate at `supervisor.mjs:139` and how a live turn is adopted (ADRs 0018, 0019).
- The wake rule of ADR 0034 and the released-turn rule of ADR 0036.
- `docs/specs/story/dlv-3-deliver-after-restart.md` (historical).
- Parallel stories: DLVF-1 (`serve.mjs`, `console-service.mjs`, `coordinator.mjs`), DIAG-2 (`store.mjs`, `lifecycle-model.mjs`, `roles.mjs`, phase docs), CLR-1 (`clear.mjs`), ADRN-1 (`docs/adr/README.md`), OCH-1. None changes `supervisor.mjs` or ADR 0003.
- Overlap: `command-center/supervisor.test.mjs` is shared with #110, which is queued behind this story.

## Plan critique

Two Claude seats of distinct classes (Sonnet and Haiku), each given the same neutral packet separately. Cross-model review is not authorized by the profile, so no second provider reviewed the plan. Findings, each checked against the code:

1. Both: an owned turn whose program fails to spawn never reaches the verdict (`serve.mjs:147` tracks only a child with a pid). Fixed: the ADR parenthetical names only a signal, and the scout summary is corrected.
2. Haiku: the planned ADR sentence said the verdict sees "only" the exit code and the recorded count; it also sees the story and history (`supervisor.mjs:110`). Fixed: the sentence names the story's state.
3. Haiku: the red-first test checks input shape, not behaviour. Accepted and stated under Test level: the owner chose no behaviour change, so no outcome can be red.
4. Haiku: criterion 5 named a policy `turnVerdict` can no longer express. Fixed: it names the three concrete changes that must fail the test.
5. Sonnet: the side-by-side test could pass with the wrong recorded count. Fixed: it also asserts the `detail`, which shows whether anything was recorded.
6. Sonnet: reintroducing `adopted` on one path was caught only by stand-in-verdict asserts. Fixed: the real-verdict test records its input through a wrapper and checks for the key.

Both seats confirmed every line reference, found no other file that restates the verdict's `adopted` input beyond the historical `dlv-3` spec, and noted `stalled-turn-docs.test.mjs:51` requires ADR 0003 to keep its ADR 0034 pointer, which the edit keeps.

## Context pack

### Files and entry points

- `command-center/supervisor.mjs`
  - `turnVerdict({ code, recorded, story, history })` (lines 21-27) never declares or reads `adopted`.
  - `finish(id, pid, code, adopted)` (89) passes `adopted` to the verdict for a released turn (95: `verdict({ code, recorded, adopted })`) and for an assigned turn (110).
  - The callers pass the 4th argument at `running` (143, `true`), `track`'s `follow` (173, `false`) and `sweep` (182, `true`).
  - Keep the unrelated predicate `const adopted = (id, turn) => ...` at line 139. It answers whether a live turn this daemon did not start is left running. The `finish` parameter of the same name shadows it, which makes a mechanical edit easy to get wrong.
  - For a released turn, `finish` takes only `outcome` from the verdict. `wake` there is `Boolean(code)`.
- `command-center/supervisor.test.mjs`
  - Line 18's helper passes `adopted: code === null`. The literals `adopted: false` are at 28, 38, 45, 63, 770 and 779.
  - Lines 122, 142 and 343 assert `seen[0].adopted` (`false`, `true`, `false`).
  - Line 128's test ("a turn left by an earlier daemon is checked by its process") is the assigned adopted-turn test. It uses a stand-in verdict that always returns `lost`.
  - Lines 661-726 run the real `turnVerdict` for **released** turns only. Their wake does not come from the verdict.
  - Line 333's test runs the real verdict for an owned turn.
  - **Gap:** no test runs the real `turnVerdict` through `sweep` for an assigned adopted turn, beside an owned one.
  - The fixture's default verdict is `byCode` (line 11).
- `adapters/harnesses.mjs:265`: `exit` resolves `code ?? null`, and `null` on a spawn error.
- `docs/adr/0003-the-daemon-watches-every-worker-turn.md`
  - Line 13: "With no exit code (an adopted turn whose process is gone) ...". The parenthetical is narrower than the code, because an owned turn can also end with no code.
  - Line 21 (Consequences): "`turnVerdict` is passed `adopted` but does not use it yet; issue #12 tracks settling that policy." This is the only living document that restates the gap.
- `docs/adr/0034-a-worker-turn-that-ends-without-a-phase-change-wakes-jarvis-once.md` holds the current wake rule. The fix does not change it.
- `docs/specs/story/dlv-3-deliver-after-restart.md:133` also says the verdict "gets `adopted: true` but ignores it". It is a historical spec: list it and leave it unchanged.
- These mentions of "adopted" are about adopting a turn, not the verdict argument, and stay as they are: `command-center/delivery-model.mjs`, `.agents/skills/verify-decision-delivery/SKILL.md`, `e2e/README.md`, `e2e/scenarios/restart-answer-queued-behind-turn.mjs`, and ADRs 0018 and 0019.

### Rules that apply

- `AGENTS.md`:
  - No comments in source files. `comment-ratchet.mjs` holds `supervisor.mjs` to its count, so neither the issue's old comment nor a new one comes back.
  - Run `node affected-tests.mjs` before committing. The story's test gate is `node affected-tests.mjs --e2e`, run in the foreground.
  - No package dependencies.
  - Keep the repository free of personal details.
  - A reason the code cannot show goes in an ADR. Here that is an edit to ADR 0003; no new ADR is needed.
  - A change to how decisions reach a worker or how worker turns start is checked by the delivery model. This fix changes neither: the verdict's output is unchanged.
  - The lifecycle model applies only to `store.mjs`, `roles.mjs` or the phase table. None of them changes.
- Profile gates:
  - test: `node affected-tests.mjs --e2e`.
  - secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
  - mutation: Stryker on the changed ranges, with `{tests}` set to `command-center/supervisor.test.mjs`. The changed lines are mostly argument removals, so expect 0-hunk or no-mutant lines, and report those as the mutation rules say.
  - Lint, typecheck, build, dependencies and static analysis are declined.
- Spec: `docs/specs/story/tvrd-1-turn-verdict-adopted-argument.md`, committed first after approval.
- Merges are squash or rebase only, never a merge commit. Prefer a rebase onto origin/main before publishing.
- Team rule: reply to every pull request comment before resolving it.
- Cross-model review is off. Review seats are Claude models of distinct classes.

### Commands

- Focused: `node --test command-center/supervisor.test.mjs`
- Gate: `node affected-tests.mjs --e2e` (foreground; it waits for a run slot)
- Reproduction: `node <story folder>/repro.mjs <worktree>`

### Similar earlier changes

- ADR 0034 / STALL-1 (`docs/specs/story/stall-1-turn-end-without-phase-change.md`) changed `turnVerdict` to take `story` and `history`, and added the stall wake.
- TURN-1 (`docs/specs/story/turn-1-turn-started-release-mid-turn.md`) added the released-turn branch of `finish`.
- DLV-3 (`docs/specs/story/dlv-3-deliver-after-restart.md`) noted the ignored `adopted` while adding restart adoption.

### Risks

- **File overlap.** `supervisor.test.mjs` is shared with #110, which is queued behind this story. No running story changes `supervisor.mjs`: DLVF-1 changes `serve.mjs`, `console-service.mjs` and `coordinator.mjs`; DIAG-2 changes the store and phase documents. ADRN-1 changes `docs/adr/README.md`, not 0003.
- **Shadowed name.** Renaming or removing the `finish` parameter must not touch the `adopted` predicate at line 139, or `running` and `sweep` would break.
- **A test that passes without the real path.** The side-by-side test must use the real `turnVerdict`, not `byCode`, and an assigned (not released) worker, or it would pass whatever the policy is.
- **Mutation.** The changed lines are argument removals, so few mutants can be made. Pin the side-by-side test so that a reintroduced policy difference for adopted turns fails it.
