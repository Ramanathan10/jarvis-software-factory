# GCON-1: An implementer who finds a stale or invalid test can send the story back to the test author, and the test author updates tests that assert a changed contract

Work item: #116 (P2 bug). Branch `story/gcon-1-contract-change-tests-not-stall-gates`, base `ac07f5d`. Spec: `docs/specs/story/gcon-1-contract-change-tests-not-stall-gates.md`.


## Problem

When an approved plan changes an existing contract, tests that assert the old contract pass on unchanged code, so red does not show them. The implementer may not edit tests and the store gives it no route back to the test author, so the story stalls in gates on the owner. LAUNCH-1 (#115) blocked about six hours on this.

## Reproduction

`node ~/.ai-sdlc/stories/GCON-1/repro.mjs <worktree>` drives a throwaway store to building, gates and mutation and records `return-to-testing` in each. Output on ac07f5d (`repro-before.txt`): refused in building and gates, accepted in mutation; history seqs descending.

## Root cause

`mission-console/store.mjs:463-466` guards `return-to-testing` with `samePhase(story, 'mutation')`. `workerEvents` (store.mjs:25-27) does not offer it in building or gates, so the refusal hint never names it. Phase 3 of `skills/ai-sdlc/SKILL.md` (line 105) already says "return to the test author", but no store event does that from building or gates.

## Settled decisions

1. `return-to-testing` is accepted from building, gates and mutation (issue scope). Not from review or later: a review finding goes to build first, and the implementer can return it from there. Planner-settled.
2. Refusal elsewhere stays 409 with the same shape as `return-to-build`: "The story is in <phase>, not building, gates or mutation." followed by the existing `expects` hint, for example "The story is in review, not building, gates or mutation. In review, record handoff, return-to-build." Planner-settled.
3. `workerEvents` becomes `building: ['handoff', 'return-to-testing']`, `gates: ['handoff', 'return-to-build', 'return-to-testing']`; mutation unchanged. Planner-settled.
4. The missing-detail label changes from "surviving mutants" to "test finding" (error: "test finding is required and must fit within 4000 characters."), matching "review finding" on `return-to-build`. Planner-settled.
5. State across the new routes: the return clears nothing, as the mutation route does today. Each row gets a test:

| State | building to testing | gates to testing | Test |
|---|---|---|---|
| `releasedWorker` (a turn released mid-turn) | kept until its own end | kept | one `keptThrough` per route |
| `diagramRequested` | kept; `pr-opened` still refused until the diagram is drawn | kept | add `from-building` and `from-gates-to-testing` to "the planned diagram stays due" |
| `reviewRounds` | unchanged (a count from earlier review returns is kept) | not incremented | assert the count before and after |
| `readyHead` | absent (set only by `pr-ready` in ci; `return-to-build` cleared it) | absent | assert absent after the return |
| `pr`, `prObservation` after a return from ci or pr-review | `pr` kept, observation as `return-to-build` left it | n/a | assert `pr` kept |
| assigned worker | refused until `release-worker` (store.mjs:770 guard on any phase change) | refused | assert refusal with a worker, acceptance after release |
| `blocked`, `cleanup` | refused as today ("Resume or replan the blocked story first.", "Story is awaiting cleanup."), before the phase check | refused | acceptance and per-phase refusal tests use unblocked stories with no cleanup |

6. `docs/lifecycle.html` changes: it restates the rule. Its `desc` becomes "... a failed gate or review finding returns it to implement, surviving mutants or an invalid test return it to test-first, ...". The `verify-to-test-first` label "LIVE MUTANTS" becomes "MUTANTS · BAD TEST" (rect widened), and a new dashed `implement-to-test-first` arrow labelled "BAD TEST" runs above the row. Planner-settled.
7. e2e scope: one scenario, `invalid-test-returns-to-testing`, run on both harnesses (the default). It seeds a story into building the way `conflict-on-ready-pr` seeds into ci, and in testing records `assign-worker` with a session and its `release-worker` (not by Jarvis) before the red and green handoffs, and acknowledges `approve`, so the daemon treats the later start as a return, not the first start after approval. A scripted implementer releases and records `return-to-testing` in one turn; the scripted background Jarvis staffs the next test author; that worker's `turn-started` is recorded in testing. The scenario asserts `release-worker` comes before `return-to-testing`, the tester's `turn-started` comes after the implementer's `turn-ended`, and no `activity` carrying the daemon's first-test-start marker is recorded after the return. Gates is covered by store tests and the lifecycle model, not a second scenario. Planner-settled.
8. Files the issue names that stay unchanged, and why: `skills/pull-request/SKILL.md` (covers publishing, ci and pr-review only; never mentions the test author or mutants); `mission-console/roles.mjs` (lanes name phases, not transitions; testing stays in the Tests lane, building/gates/mutation in Build, so no lane changes). `docs/adr/0018-approved-plans-start-an-independent-test-worker.md:16` names "a return from mutation" only as an example; ADRs record a past decision and stay as written. Planner-settled; the owner's approval of this plan accepts leaving `roles.mjs` unchanged against the issue's wording.
9. Red after a return: the store walks the story through testing and red again, but the test author's corrected test may already pass on the story head. After a return to testing, red is the corrected or new test failing on the story's base commit (for a surviving mutant, failing on the mutant, as today), and the handoff names each test it changed and why. Stated in ai-sdlc phase 2, Jarvis phase table row 2 and `skills/jarvis/BACKGROUND.md` line 9, which Jarvis uses to check the red handoff. Planner-settled from the plan critique.

## Fix

### mission-console/store.mjs

Decisions 1 to 4: widen the `return-to-testing` guard to `['building', 'gates', 'mutation']` with the decision 2 message, change `workerEvents`, change the detail label. No other state change.

### mission-console/lifecycle-model.test.mjs and .agents/skills/verify-story-lifecycle/SKILL.md

The model already sends `return-to-testing` from every state (lifecycle-model.mjs:105). Add a property over live states with a harness, not blocked and not awaiting cleanup: `return-to-testing` from building, gates or mutation with no worker lands in testing; it is refused with a worker assigned and in every other phase. Add the matching row to the verify-story-lifecycle property table (origin: GCON-1, LAUNCH-1 stalled in gates).

### skills/ai-sdlc/SKILL.md

- Phase 2, after the paragraph that assigns the test author: "When the spec changes an existing contract, the test author also finds the existing tests and e2e scenarios that assert the old contract and updates them in the same commit as the new tests. They pass on unchanged code, so red alone does not show them."
- Phase 2, after "Fix an invalid test before proceeding; ...": "After a return to testing, the corrected or new test may pass on the story's head: red is that test failing on the story's base commit, or on the mutant for a surviving mutant, and the handoff names each test changed and why."
- Phase 3, line 105 becomes: "If a test encodes the wrong contract, or asserts a contract the spec changes, do not change it yourself: under the Command Center, release your assignment and record `return-to-testing` naming the test and why; return to phase 1 when the contract itself is unsettled."
- Phase 4, after "Fix a failing gate in the implementation.": "A gate that fails on an invalid test goes back to the test author with `return-to-testing`, not to build."

### skills/jarvis/SKILL.md (phase table)

- Row 2 events gain: "; after a return to testing, red is the corrected test failing on the story's base commit" (no new backticked words).
- Row 3 events: "`activity` for progress and changed files; `handoff` with the green command; `return-to-testing` when a test is invalid or asserts a contract the spec changes".
- Row 4: "`return-to-testing` for surviving mutants" becomes "`return-to-testing` for surviving mutants or an invalid test".

### skills/jarvis/RUNBOOK.md

- Line 32: "for a replacement or for surviving mutants" becomes "for a replacement, for surviving mutants or for an invalid test".
- Line 121 (story worker kickoff template, copied into every worker's kickoff): "(`handoff`, `plan` for the planner, or `return-to-build` for a reviewer whose verdict has findings to fix, since ..." becomes "(`handoff`, `plan` for the planner, `return-to-build` for a reviewer whose verdict has findings to fix, or `return-to-testing` for an implementer or gates worker who finds an invalid test, since ...". Without it the implementer's own kickoff says the return does not exist.

### skills/jarvis/BACKGROUND.md

Line 9: "(red is a valid failing test, ..." becomes "(red is a valid failing test, which after a return to testing fails on the story's base commit, ...".

### mission-console/README.md

- Line 151: "surviving mutants (`return-to-testing`, from mutation)" becomes "surviving mutants or an invalid test (`return-to-testing`, from building, gates or mutation)".
- Add near the handover/CLI section: "`history(id)` returns the story's events newest first."

### e2e/scenarios/invalid-test-returns-to-testing.mjs and e2e/README.md

Decision 7; one Scenarios row: "A story in building whose implementer finds an invalid test releases and records `return-to-testing`. The story reaches testing, the scripted background Jarvis staffs the next test author, and its turn starts. On unchanged code the store refuses the return." No daemon change expected; if the scenario needs `command-center/serve.mjs` changed, that overlaps QAPR-1 and returns to planning.

### docs/lifecycle.html

Decision 6.

## Acceptance criteria

1. The reproduction prints "accepted, now in testing" for building, gates and mutation; `history(id)` order unchanged.
2. `return-to-testing` is accepted from building, gates and mutation (after `release-worker`) and lands in testing; from each other phase it is refused 409 with decision 2's message (store test per phase).
3. `workerEvents.building` and `.gates` equal decision 3; a building refusal hint names `return-to-testing`.
4. A missing detail is refused with "test finding is required and must fit within 4000 characters."
5. Each row of decision 5's table holds, one test each.
6. The lifecycle model test passes with the new property, and the verify-story-lifecycle table has its row.
7. Every Jarvis phase table event is accepted in or into its row's phases (existing lifecycle test) with the new row 3 and row 4 text.
8. The texts in Fix appear verbatim in `skills/ai-sdlc/SKILL.md` (phases 2, 3, 4), `skills/jarvis/SKILL.md` (rows 2, 3, 4), `skills/jarvis/RUNBOOK.md` (lines 32, 121), `skills/jarvis/BACKGROUND.md`, `mission-console/README.md` (both), `e2e/README.md` and `docs/lifecycle.html` (desc and both labels), each guarded by a phrase check in one new test, `skills/ai-sdlc/return-to-testing-docs.test.mjs`, that fails when that passage is reverted.
9. The e2e scenario passes on Claude Code and Codex, asserts the orderings in decision 7, and fails on unchanged store code.

## Test level

Unit: `mission-console/store.test.mjs` for criteria 2 to 5. Model: `mission-console/lifecycle-model.test.mjs` for 6 and 7. `skills/ai-sdlc/return-to-testing-docs.test.mjs` for 8. e2e for 9. Red on unchanged code: the store tests (refused 409), doc tests (text missing), the scenario (refusal).

Existing tests that assert the old contract, which the test author updates in the same commit (the rule this story adds):
- `store.test.mjs:603` expects the gates refusal "not mutation. In gates, record ...handoff.*return-to-build"; it becomes an acceptance from gates, and the refusal check moves to a phase outside the three.
- `store.test.mjs:2419-2427` `workerEvents.gates` deep-equals `['handoff', 'return-to-build']`; update it, and add `building`.
- `store.test.mjs:2380-2394` refusal messages: scout hints unchanged; recheck any message naming building or gates events.
- `store.test.mjs:2352-2360` and 2667-2690 cover the mutation route only; extend per decision 5.
- No e2e scenario records `return-to-testing` today; no test greps "surviving mutants is required", "LIVE MUTANTS" or the README/RUNBOOK passages.

Focused: `node --test mission-console/store.test.mjs`; `node --test mission-console/lifecycle-model.test.mjs` (foreground, 20+ min); `node e2e/run.mjs "Claude Code" invalid-test-returns-to-testing`. Gate: `node affected-tests.mjs --e2e`.

## Run decisions

- Before and after: yes, as command output (owner, `before-after`). Before is `repro-before.txt`, captured on ac07f5d by the scout. After is `node ~/.ai-sdlc/stories/GCON-1/repro.mjs <worktree>` on the story's head, saved as `repro-after.txt` beside it; it must print "accepted, now in testing" for building, gates and mutation. Environment: a throwaway store from the story worktree. Both are registered as `document` artifacts whose detail starts with BEFORE or AFTER.
- Architecture diagram: none (owner, `architecture-diagram`); `docs/lifecycle.html` carries the new route. No `diagram` on the `plan` event.

## Out of scope

- `return-to-testing` from review or later phases.
- Daemon start logic (`command-center/serve.mjs`, QAPR-1's file): no change expected.
- Parallel overlap: RBMG-1 also edits `skills/jarvis/RUNBOOK.md`; this story changes one phrase each in lines 32 and 121, so expect at most a small rebase conflict. No other running story's file is touched.
- #96 (related) and the queued store-lane issues.

## Plan critique

Two Claude Code seats reviewed the requirements, constraints and draft separately; no second provider reviewed the plan (cross-model review is off). Each finding was checked against the code; all held and are resolved above:
- Seat A: the lifecycle property and per-phase refusals must exclude blocked and cleanup states, which refuse first (decision 5, lifecycle section). The `conflict-on-ready-pr` seed has no tester assignment, so the start would take the first-start path (decision 7). Criterion 8 had no test for non-skill files (new docs test). `roles.mjs` and `BACKGROUND.md` departed from the issue's wording (decision 8; BACKGROUND now changes). The scenario must assert release before return (decision 7).
- Seat B: a returned test author's corrected test can pass on the head, so red needs a definition after a return (decision 9). RUNBOOK line 121's kickoff template lists phase-changing events without `return-to-testing` (Fix). ADR 0018 restates the mutation example (decision 8, left as a record).

## Context pack

Scouted before planning; where it differs from the plan above (RUNBOOK, BACKGROUND and the e2e design), the plan holds.

### Files and entry points

- `mission-console/store.mjs`
  - 20-36 `workerEvents`: `building: ['handoff']`, `gates: ['handoff', 'return-to-build']`, `mutation: ['handoff', 'return-to-testing']`. Feeds the refusal hint (`expects`, line 38) and is asserted in store.test.mjs:2419-2427.
  - 39-45 `wakes` already includes `return-to-testing`, so Jarvis is woken after it.
  - 463-466 the `return-to-testing` case; error label `'surviving mutants'` (wording is mutation-specific).
  - 450-462 `return-to-build` is the model for a multi-phase guard: `requireThat([...].includes(story.phase), 'The story is in X, not a, b or c.' + expects(...), 409)`.
  - 593 / 642-646 `history(id)`: `ORDER BY seq DESC`, newest first.
- `mission-console/roles.mjs` 43-63 `phases`: testing (Tests lane), building/gates/mutation (Build lane). No lane names a transition; no change needed unless the planner decides otherwise.
- `mission-console/lifecycle-model.mjs` 105: already sends `return-to-testing` from every reachable state, so new edges appear without a model input change. `mission-console/lifecycle-model.test.mjs` holds property tests (e.g. 244-261 for `return-to-build` from publishing/ci/merge); a matching property for `return-to-testing` (lands in testing, refused with a worker assigned, refused outside building/gates/mutation) goes there, and a row in `.agents/skills/verify-story-lifecycle/SKILL.md`'s property table.
- `command-center/serve.mjs` (QAPR-1's file; no change expected): the daemon auto-starts Bruce Banner only on an `approve` decision (281-290). After `return-to-testing`, Jarvis is woken and staffs the tester through `start`; `prepare` (219-235) returns the given prompt when a tester already ran after approval. Same path the mutation return uses today.
- `e2e/scripted.mjs`: a scripted Jarvis staffs any worker phase that has no worker (`serve('start', ...)`, line 106), so an e2e scenario can drive building -> return-to-testing -> a tester assigned with no daemon change. Scenarios in `e2e/scenarios/*.mjs`; each new one gets a row in `e2e/README.md` "Scenarios".

Files that restate the rule:

- `mission-console/store.mjs:27, 463-466` (code).
- `mission-console/README.md:151` "Record and recover" row for `return-to-build`, `return-to-testing`, `replan`: names the phases return-to-build leaves from; says nothing on where return-to-testing is accepted. Needs the phases and the "invalid test" reason. `history(id)` order sentence goes in the same README (no current mention; best near "Record and recover" or the CLI/handover section around lines 113-135).
- `skills/jarvis/SKILL.md:72` row "3. Implement | building": events `activity`, `handoff`; needs `return-to-testing`. Line 73 row "4. Required gates and mutation": "`return-to-testing` for surviving mutants"; needs "or an invalid test". Note (memory): backticked words in the table rows are parsed as events by lifecycle-model.test.mjs:132-145, which checks the store accepts each in or into that row's phases.
- `skills/ai-sdlc/SKILL.md`: phase 2 (line 96-98, after the paragraph assigning the test author) needs the old-contract sentence; phase 3 line 105 "If the test encodes the wrong contract, return to the test author or phase 1" needs to name `return-to-testing`; phase 4 (124) says survivors go to "a test-author subagent".
- `docs/lifecycle.html:69` desc: "a failed gate or review finding returns it to implement, surviving mutants return it to test-first"; arrow group `verify-to-test-first` (112). Not in the issue's file list; restates the rule.
- `command-center/serve.test.mjs:625` uses "surviving mutant" in a start prompt only; not a rule.
- Not restated, so likely no change: `skills/jarvis/RUNBOOK.md` (32 covers the automatic tester start after approval only; RBMG-1 also edits RUNBOOK), `skills/jarvis/BACKGROUND.md` (9 is generic "check evidence against the phase's gate"), `skills/pull-request/SKILL.md` (publishing/ci/pr-review only), `e2e/README.md` (only the new scenario row).

### Rules that apply

- AGENTS.md: store or phase changes update store transitions and the Jarvis phase table together, and are checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`; can run 20+ minutes, run in the foreground). A change to how a phase ends is traced through story worker, chat Jarvis and background Jarvis on each harness, and every file that restates it changes together (list in AGENTS.md). A change to how workers start is tried end to end (`node e2e/run.mjs`). A bug found in a live story gets an e2e scenario that fails without the fix. Source files carry no comments (comment ratchet). No package dependencies. Keep personal details out.
- ai-sdlc phase 1: when state is kept across steps, list each route back and whether it is kept or cleared, each with a test. `return-to-build` deletes `readyHead`; `return-to-testing` today deletes nothing.
- Profile: test gate `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation via Stryker on changed ranges with `{tests}`. Spec at `docs/specs/story/gcon-1-contract-change-tests-not-stall-gates.md` (`docs/specs/story/<branch-name>.md`). Required pipeline "Tests". Cross-model review off. Squash or rebase merges only.
- Jarvis phase table: backticked words in rows are read as store events.

### Commands

- Focused: `node --test mission-console/store.test.mjs`; lifecycle: `node --test mission-console/lifecycle-model.test.mjs` (slow; run in foreground); doc tests, e.g. `node --test skills/ai-sdlc/*.test.mjs`.
- One e2e scenario: `node e2e/run.mjs "Claude Code" <scenario>`; all: `node e2e/run.mjs`.
- Gate: `node affected-tests.mjs --e2e`.

### Similar earlier changes

- `return-to-build` gained publishing (d989158 / DIAG work) and ci/merge with Jarvis table rows and lifecycle-model properties 244-261; the pattern to copy.
- DIAG-2 spec (`docs/specs/story/diag-2-pr-needs-planned-diagram.md:47`) tabulates kept/cleared state per return route.
- STALL-1 spec (`docs/specs/story/stall-1-turn-end-without-phase-change.md`) added the refusal hints from `workerEvents`.

### Risks

- `return-to-testing` from building or gates must leave the planned diagram, `reviewRounds` and released-turn state as the mutation route does; from gates it must not count a review round.
- A tester staffed after the return starts with Jarvis's kickoff, not the approval kickoff; the e2e scenario should confirm a tester is assigned and starts.
- Parallel stories: RBMG-1 edits `skills/jarvis/RUNBOOK.md` (this story likely leaves it alone); QAPR-1 edits `command-center/serve.mjs` (no change expected here); STLW-1 edits `command-center/coordinator.mjs` (no change expected). Queued #96 is related.
- Lifecycle model test runs past 10 minutes; reproduce transitions with a throwaway `openStore` script first.

Existing tests that assert the old contract:

- `mission-console/store.test.mjs:603` `assert.throws(() => record('return-to-testing', ...), /The story is in gates, not mutation. In gates, record .*handoff.*return-to-build/)` — asserts the refusal this story removes.
- `mission-console/store.test.mjs:2419-2427` `workerEvents` deep-equals `gates: ['handoff', 'return-to-build']` (and nothing for building) — changes if `workerEvents` gains `return-to-testing` in building/gates.
- `mission-console/store.test.mjs:2380-2394` refusal message test: in scout the hint stays "In scout, record handoff." (unaffected) but any message listing building/gates events changes.
- `mission-console/store.test.mjs:2352-2360` `keptThrough` for return-to-testing and 2667-2690 "planned diagram stays due" cover only the mutation route; new routes need the same kept/cleared coverage (released turn, planned diagram).
- e2e scenarios: none record `return-to-testing` today.
