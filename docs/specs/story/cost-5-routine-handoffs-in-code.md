# COST-5: the Command Center handles routine handoffs itself, without a background Jarvis turn

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/5. Branch `story/cost-5-routine-handoffs-in-code`, base `4753862`. Spec: `docs/specs/story/cost-5-routine-handoffs-in-code.md`.

Mode: Strict (the owner). Touches risky code: yes, it starts workers and records story events.

## Problem

Background Jarvis is a model turn for every handoff. Over the ten last closed stories it took 23.3 turns and $3.09 per story. About half of all its turns only started the next role.

## Settled decisions

1. Strict mode (`cost5-mode`).
2. Code takes over starting the next role, the PR-opened wake and the merge (`cost5-scope`). PR ready and retro close stay with Jarvis.
3. Store checks replace Jarvis's reading of evidence. The test author records the red handoff, and the gates worker records the mutation handoff (`cost5-evidence`). The checks are the ones the store has today; this story adds none. A story with no mode can hand off `gates` or `mutation` without counts.
4. Planner, without asking: code also takes the wake for a submitted plan, which waits only on the owner.
5. Planner, without asking: command-line harnesses only. The GitHub Copilot app keeps today's wakes.
6. Planner, without asking: no on/off setting.

## Design

### command-center/router.mjs (new)

A pure function of the story, its history, its pending events and the repository's tracker. It returns one of: start a role, acknowledge only, record a merge and start the retro, wait, or leave to Jarvis. It says wait when a story with no worker is in `red` or `mutation` while the released worker's turn still runs, so Jarvis is not woken between that worker's two handoffs. The wait ends with the turn, or after today's 12 quiet periods.

The entry event is the latest event that changed the story's phase.

It leaves the news to Jarvis unless all of these hold: command-line harness; not blocked; no cleanup; no `action-jarvis-` question open; no failed delivery; no failed, lost or stalled turn in the news; no `pr-observed` in the news (the merge case excepted); no owner `answer` or `comparison-choice` pending.

| Case | Condition | Action |
|---|---|---|
| Next role | No worker, no open question. Phase is `planning`, `testing`, `building`, `gates`, `review`, `comparison`, `diagram` or `publishing`. The entry event is a `handoff`, `return-to-build`, `return-to-testing`, `diagram-start` or `plan-feedback` that does not carry `by: "jarvis"`. No `assign-worker` or start failure follows it | Start the phase's role |
| Plan submitted | Phase `approval`, entry `plan`, no worker, no pending news recorded after the entry event | Acknowledge |
| PR opened | Phase `ci`, entry `pr-opened`, no worker, no pending news recorded after the entry event, no open question, tracker `none`, and a PR host Hawkeye watches | Acknowledge |
| PR merged | Phase `ci` or `merge`, no worker, tracker `none`, the story's own PR observed `merged` | Record `merged` with `by: "jarvis"`; if the story is now in `retro`, start the retro worker |

Everything else goes to Jarvis as today, including `red`, `mutation`, `comparison-choice`, `ci` observations, `pr-review`, `lessons`, a bare release and a story with no news.

### command-center/coordinator.mjs

`check` asks the router after today's quiet period and release hold, and before waking Jarvis. A start goes through `beginWorker` in `serve.mjs`, and code waits for the start itself, not the `queued` reply a start behind a running turn gets. News, `plan-feedback` included, is acknowledged only after `assign-worker` is recorded. Nothing is delivered separately: the kickoff carries the feedback.

When a start fails, queued or not, code records an `activity` with `by: "jarvis"` that starts "The Command Center could not start" and names the reason. The news stays pending and Jarvis is woken for it. The router never retries a phase entry that has that activity or an `assign-worker`, so a restart cannot loop.

A restart between the handoff and the start, a queued start included, finds the same pending news and starts once. A restart between a code-recorded `merged` and the retro start leaves Jarvis to staff the retro. The store's one-worker rule and the one-start-per-story promise stop a second worker.

The board's "Waiting on Jarvis" line does not show for news code will handle.

### command-center/kickoff.mjs (new)

Builds the worker kickoff from stored facts:

- Identity: the role's name, story ID, work item link and brief verbatim.
- The entry event's detail in full, with the instruction to verify rather than redo work it says is done.
- For `gates` and `publishing`, every testing handoff that entered `red`, each with its event seq, so a test any of them could not run is covered (owner's answer to `cost5-review-limit-5`: "Send back once and fix all four"). `kickoff.test.mjs` checks it.
- Every answered owner question, verbatim.
- Every `activity` recorded with `by: "jarvis"`, except the daemon's own failure notices. This carries a full-mutation request.
- The repository, worktree, branch, console CLI and database.
- The role's sections row, the limit and the exceptions, read from the runbook.
- The rules under the runbook's new "Rules quoted in the kickoff" heading.
- For `publishing` and `retro`, the path of the `pull-request` skill or the merged note.

The approved plan is not pasted in. The worker reads it from the spec or the handover.

### Workers record their own follow-on handoff

- `skills/ai-sdlc/SKILL.md` section 2: after releasing, the test author records the `testing` handoff, then the `red` handoff with the command and what failed.
- `skills/ai-sdlc/SKILL.md` section 4: in the `gates` phase, the worker records the `gates` handoff, then the `mutation` handoff with `command` and `counts`, `notRun` or `reusedPass`. It records the second one also when mutation did not run, with `notRun`. Only an unexplained survivor changes that: it records `return-to-testing` instead.
- `command-center/serve.mjs` `testingKickoff` says the same for the test author.

### Documents

- `skills/jarvis/RUNBOOK.md`: "Background Jarvis" lists what code does without Jarvis. The kickoff template gains "Rules quoted in the kickoff", holding the worker-addressed rules moved from its bullets. The release rule reads "release, then each handoff your work covers".
- `skills/jarvis/BACKGROUND.md`: the opening says the Command Center starts routine roles, and Jarvis is woken for the rest. Step 2 keeps recording a follow-on handoff only when a worker left it out.
- `skills/jarvis/SKILL.md`: the phase table rows for phases 2, 4, 7 and 8, and steps 4 and 5, say the same. The runbook's event chain and kickoff rules say who is woken when a worker's turn ends.
- `skills/pull-request/SKILL.md`: the Publishing lines that say Jarvis starts publishing or staffs Rocket.
- `mission-console/README.md` and `e2e/README.md`: update each statement that Jarvis staffs a routine handoff. The two maintainer skills under `.agents/skills/` that also did were removed on main (#51), so ADR 0072 holds what they said.
- A new ADR, `docs/adr/0072-the-command-center-handles-routine-handoffs.md`, with its index row.

## Acceptance criteria

1. A story driven from planning to an open pull request by scripted workers records no `jarvis-woken` event.
2. Each entry event in the "Next role" row starts exactly one worker of the phase's role, with no Jarvis turn.
3. A `red` or `mutation` story with no worker still wakes Jarvis.
4. A merge observed in `ci` or `merge` with no worker records `merged` and starts one retro worker, with no Jarvis turn. With a worker assigned, or in any other phase, Jarvis is woken as today.
5. `pr-opened` wakes nobody when the tracker is `none` and Hawkeye watches the PR's host. With a tracker, or an unwatched host, it wakes Jarvis. A merge with a tracker also wakes Jarvis.
6. A submitted plan wakes nobody.
7. An open question, blocker, cleanup, failed or stalled turn, failed delivery, pending owner answer or PR observation keeps today's Jarvis wake.
8. A failed start records the reason, wakes Jarvis once and is not retried by code.
9. A daemon restart between a handoff and the start, queued behind a running turn or not, gives exactly one worker.
10. A code-built kickoff contains each item listed under `command-center/kickoff.mjs`. Its sections row equals the runbook's for that phase.
11. Copilot app stories are never routed.
12. No Jarvis turn starts between a worker's two handoffs while its turn runs.
13. A gates worker records a `mutation` handoff when mutation did not run, so a Fast story also reaches review with no Jarvis turn.
14. Each document under Design states the new rule.

## Test level

Unit tests for the router (a table of every phase, entry event and guard) and the kickoff builder. Integration tests for the coordinator with a real store. End-to-end scenarios, each red on the base commit: a story to pull request with no Jarvis wake, a merge that starts the retro, a failed start that wakes Jarvis, and a restart before the start. Existing scenarios that expect Jarvis to staff a routine handoff are updated.

- Focused: `node affected-tests.mjs <test files>`
- Full: `node affected-tests.mjs`
- Delivery model: `SF_MODEL_CHECK=1 node --test command-center/delivery-model.test.mjs` and `node --test command-center/approval-model.test.mjs`
- Final check: `node e2e/run.mjs`

## Run decisions

- Before and after: none (`comparison` false). No screen gains or loses anything.
- Architecture diagram: a sequence from worker handoff to Command Center, then either the next worker or background Jarvis.

## Out of scope

- PR ready, retro close, lesson PRs and PR review stay with Jarvis.
- Running gates from code is COST-31. It reuses the router (its action for `gates` replaces "start a gates worker"), the kickoff builder (for the worker it starts on a failure) and the worker's gates-then-mutation handoffs.
- The measurement on three stories after merge is posted on issue 5, against 23.3 turns and $3.09. The change takes effect when the Command Center restarts on it.

## Plan critique

One reviewer, Claude Sonnet 5.6, read the draft against the code. No second provider reviewed it, because the profile does not authorize sharing. It raised eight findings; all were fixed:

- A story skipping mutation would still wake Jarvis: the second handoff is now always recorded.
- A queued start would be lost on restart: code now waits for the real start.
- Jarvis could wake between two handoffs: the router now waits.
- A PR on an unwatched host would stall: it still wakes Jarvis.
- The store checks were not named: decision 3 now says they are today's.
- A code-recorded merge could skip the readiness check: a tracker now sends it to Jarvis.
- Delivering and acknowledging `plan-feedback` conflicted: delivery is dropped.
- `pull-request` was missing from the documents: added.

## Context pack

### Files and entry points

- `command-center/coordinator.mjs`: `needs()` (line 69) picks the news that wakes background Jarvis; `check()` (276) wakes it; `releasing()` (100) holds a wake while a released turn runs; `unstaffed()` (109) and `stuck()` (128) cover idle stories. Command-line harnesses only (`commandLine`, 34).
- `command-center/serve.mjs`: `beginWorker` (268) and `startStoryWorker` (59) start a worker and record `assign-worker`; `testingKickoff` (158) already builds a test-author kickoff in code after plan approval (ADR 0018); `jarvisKickoff` (187); the coordinator is built at 416.
- `mission-console/store.mjs`: `handoff` (613) takes no assignment, so a released worker can record a second handoff; `red`, `building`, `gates` and `mutation` handoffs require `command` (657); a gates handoff with failed tests is refused (655); any phase change with an assigned worker is refused (1084); a worker event is news unless it carries `by: "jarvis"` (1017).
- `skills/jarvis/BACKGROUND.md` step 2: check the handoff's evidence, record the next phase's handoff when the same evidence covers it (red verify, mutation), then staff.
- `skills/jarvis/RUNBOOK.md` "Story worker kickoff template" and "Sections each role reads": what a kickoff carries. `skills/jarvis/kickoff-sections-docs.test.mjs` pins that table and compares the test-author row with `testAuthorSections`.
- Files that restate how a phase ends (AGENTS.md): `skills/ai-sdlc/SKILL.md`, `skills/pull-request/SKILL.md`, `skills/jarvis/SKILL.md`, `skills/jarvis/RUNBOOK.md`, `skills/jarvis/BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md`, `.agents/skills/verify-story-lifecycle/SKILL.md`.

### Measured on the live database (read-only), 2026-12-31

- 135 stories, 2254 background Jarvis turns, all Claude Code.
- All turns: 643 only started a worker; 456 also recorded a follow-on handoff and started one (together 49%). 330 followed an owner answer, 173 asked a question, 158 recorded and started nothing, 111 recorded `merged`.
- Ten most recently closed stories: 23.3 Jarvis turns and $3.09 of Jarvis per story. Routine turns (a start, at most a follow-on handoff) are 11.0 turns and $1.26 per story.
- A Jarvis turn reads 0.5M to 0.75M cached tokens over 4 to 5 model calls.
- Prices used: Sonnet 5.6 per million tokens: input $2, 1h cache write $4, cache read $0.10, output $10 (ADR 0067). Usage is read from each session's Claude Code record between `jarvis-turn-started` and `jarvis-turn-ended`.
- Jarvis rarely refused a handoff's evidence: of 41 `return-to-*` events it recorded, the ones that refused a handoff cite failed tests or surviving mutants (for example TIME-1 8464, REC-1 9264). The store now refuses failed tests, and the gates worker's skill already says to record `return-to-testing` for a survivor.
- Kickoffs Jarvis writes (COST-9) hold identity, the work item verbatim, plan scope, the previous handoff's text, the role's sections and exceptions, console paths and closing steps. All of it is in the store or the factory files.

### Rules that apply

- `AGENTS.md`: a change to how a phase ends is traced through the story worker, chat Jarvis and background Jarvis on each harness, and every restating file changes together. Worker starts need an end-to-end check (`node e2e/run.mjs`), the delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`), and a bug-free restart path. Keep the store and Command Center harness-neutral. No comments in source. No package dependencies. A new file under `command-center` is `git add`ed before tests.
- Team rule: reply to every pull request comment before resolving it.
- Mode-independent: a route that starts a worker changes, so add a scenario for a refused and an accepted request only if an HTTP route or its guard changes; this story plans none.
- Gate or check mismatches with instruction files: none. `AGENTS.md` names `node affected-tests.mjs` (test) and `node e2e/run.mjs` (final), as the profile does.

### Commands

- Focused: `node affected-tests.mjs <test file ...>`.
- `test`: `node affected-tests.mjs`
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Final check End-to-end: `node e2e/run.mjs`
- Required pipeline: Tests (GitHub Actions).
- Declined gates: lint, typecheck, build, dependencies, staticAnalysis.

### Similar earlier changes

- ADR 0018: code starts the test author after plan approval. Same shape as this story.
- ADR 0019 (background Jarvis), 0024 (unstaffed story), 0031 (assign before spawn), 0034 and 0037 (stall and release wake holds).

### Reuse for COST-31 (issue #31)

- The seam this story adds: on a phase change, code either acts or hands the news to Jarvis. COST-31 adds "run the gate commands" as the action for `gates`, in place of "start a gates worker".
- The kickoff builder: COST-31 uses it for the gates worker it starts on a failure, adding the recorded results.
- The follow-on handoff rule: code that passes the gates records the gates and mutation-stage results the way the gates worker does after this story.

### Risks

- A red handoff and a mutation-stage handoff lose Jarvis's independent reading; only the store's checks and the next phase's worker remain.
- A kickoff built by code cannot carry a judgement Jarvis would add, such as a shared decision from another story.
- A start loop: code must act only on a recorded phase change, never on a bare release.
- The code runs only after a Command Center restart on the new checkout.
- `beginWorker` answers `queued` before any `assign-worker` when the released turn still runs (`serve.mjs` 316); a queued start lives only in memory. Code must await the start itself, and `automatic: true` is refused in `testing` after an earlier test author (293).
- `releasing()` stops holding once any event that is not Jarvis's follows the release (`coordinator.mjs` 105), so it does not cover the gap between two worker handoffs.
- A PR on a host Hawkeye does not watch gets no observation, so the `pr-opened` wake is its only one (`store.mjs` 786).
- Many `e2e/scenarios/` files script Jarvis as the one that staffs the next role and will need updating.
- Unverified: how much the remaining Jarvis turns get cheaper when its session grows less. Not measured; only removed turns are counted.
