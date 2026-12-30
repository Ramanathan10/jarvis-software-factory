# COST-13: The planner investigates the repository itself, and one plan critic runs

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/13. Branch `story/cost-13-merge-scouting-into-planning`, base `98cba80`. Spec: `docs/specs/story/cost-13-merge-scouting-into-planning.md`.

## Problem

The scout, the planner and each plan critic run in separate context windows and read much of the same material. In three measured stories the plan phase cost about $6.85 each, and two of them ran two critics where `ai-sdlc` asks for one.

## Settled decisions

1. The planner starts a scout subagent only when it judges the repository large or unfamiliar (`scout-how`).
2. The `scout` phase stays for stories already in it; a story that never entered it shows no scout stage; removing the phase is left to a later issue (`scout-phase`).
3. One critic is enforced by skill text and a docs test, not by the store (`critic-enforce`).
4. Publish without measuring, and open a follow-up issue at publishing (`measure-after-merge`).

## Design

### `mission-console/store.mjs` and `command-center/coordinator.mjs`

`create` starts a story in `planning`. It also records `startPhase: 'planning'` on the story, which stories from earlier versions lack. The `scout` phase, its `handoff` and its worker stay. The coordinator's longer intake wait covers a never-staffed story in `planning` as well as in `scout`.

### `mission-console/roles.mjs` and `skills/ai-sdlc-setup`

The `scout` tier becomes `standard`, in `roles.mjs` and `preflight.mjs`. The setup question and `profile.schema.json` say `deep` is planning and review, and `standard` includes scouting. A profile that moves `scout` in `phaseTiers` keeps its choice.

### `command-center/ui/stages.js` and `mission-console/console.mjs`

Both dashboards show the scout stage only for a story that is in `scout` or has been. The Command Center reads that from the story's full timeline. The Mission Console holds only the last 40 events, so it hides its Scout step when `story.startPhase` is `planning`.

### `skills/ai-sdlc`

- `Scout`: a new second paragraph: "The scout is whoever writes the context pack. The planner does it itself, writing the pack as it goes and reading what its decisions need. When it judges the repository large or unfamiliar, it starts a scout subagent at the `scout` phase's tier instead, then reads the pack and does not repeat the search. A story in the `scout` phase has a scout worker."
- The same section's last sentence: under the Command Center the pack is written to a file and registered by the story's worker, before the first `question` and any release, and again after each correction; a scout worker then hands off and ends its turn.
- `Write and approve the spec`: the two critique sentences become "Before presenting the plan for approval, run the plan critique below, and note in the plan when no second provider reviewed it."
- `Plan critique`: opens "Run one critic for a story's plan: never a second one, including to re-check a revision made for a finding, the owner's feedback or a replan." The critic works in its own context, from a different provider when cross-model sharing is authorized, and gets the requirements, constraints, draft plan, context pack and the files to check, never the planner's reasoning. "asks each reviewer" becomes "asks the critic".
- Phase checklist: "1. Plan: investigate the repository; ..." in place of "1. Plan: scout; ...".
- `references/plan-template.md`: both `## Plan critique` sections ask for "The critic's provider, its findings, and what changed; or the limitation when no second provider ran."

### `skills/jarvis` and `mission-console/README.md`

- `RUNBOOK.md`: the kickoff bullet says the planner investigates and registers the pack, and that a story already in `scout` gets a scout worker. The intake wait names `scout` or `planning`. The Scout and Planner rows of "Sections each role reads" do not change.
- `SKILL.md`: the phase 1 row records the pack as a `document` artifact, with `handoff` only from a story in scout (written without backticks, which the lifecycle model reads as store events); the Black Widow row says it is the planner's subagent for a large or unfamiliar repository.
- `mission-console/README.md`: the `create` row says "Starts planning." in place of "Starts scouting.", and the phases section says "New stories start in `planning`. `scout` holds only stories an earlier version created."

### Lifecycle model, end-to-end checks, demo and ADR

- `lifecycle-model.mjs` also explores from a story in `scout`, so every phase stays reachable. The verify-story-lifecycle skill says so.
- `e2e/rig.mjs` creates stories in `planning` and can seed one in `scout` as an earlier version did: the story state without `startPhase` and the `create` event in `scout`, so the timeline visits it. Scenarios that test a worker handing off keep doing so from a seeded story; `story-to-pull-request` starts with the planner. `e2e/README.md` matches.
- The demo's two stories start with the planner, which takes over the scout's steps. Beat 1 reads "**Plan.** Say: the planner reads the code first and records what it found."; the board starts with `LUMEN-12` in Plan, and beat 6 says LUMEN-13's planner reproduces the bug.
- A new ADR records decisions 1 to 3; ADR 0007's tier sentence is corrected.

## Acceptance criteria

1. A new story is in `planning`, accepts `draft-plan`, `question` and `plan` from an assigned planner, and refuses `handoff`.
2. A story already in `scout` still takes a scout worker's `handoff` to `planning`.
3. A new story nobody has staffed wakes Jarvis only after the intake wait.
4. With no profile override, the `scout` tier is `standard` in `roles.mjs` and in the preflight output.
5. Neither dashboard shows a scout stage for a story that never entered `scout`; both show it for a story that is in it or was.
6. `ai-sdlc`, the plan template, the Jarvis skill and runbook, the setup skill and schema, both READMEs and the demo read as Design says, and no text still says a new story starts in `scout`.
7. `ai-sdlc` states the critic count once and no passage asks for two seats or "each reviewer" of the plan.
8. Every "Sections each role reads" row stays within its present byte limit.
9. `node affected-tests.mjs` and `node e2e/run.mjs` pass, including the lifecycle model.

## Test level

Store, coordinator, stage-list and dashboard tests for criteria 1 to 5 and docs tests for 6 to 8, written first and red on the base commit; criterion 2 is existing behavior and stays green, with its tests reseeded. Existing tests that hand off from `scout` straight after `create` are updated.

- Focused: `node --test <file>`
- `test` gate: `node affected-tests.mjs`
- Final check, End-to-end: `node e2e/run.mjs`

Risk: this changes the story lifecycle and state, so mutation runs on the changed lines; `command-center/ui` lines are mutated by hand. The wide part is test and scenario churn from the new starting phase.

## Run decisions

- Before and after: yes (`comparison` true). Screenshots of a new story's window at 1920x1080 in a throwaway Command Center on a temporary database. Before reference: the base commit, where a new story shows `Scouting` as current; captured right after approval.
- Architecture diagram: none. No component is added, removed or rewired.

## Out of scope

- #27: when the critique runs. Its planning sequence still names a scout and needs that wording updated there.
- #3 and #8.
- Removing the `scout` phase.
- Measuring the saving: the follow-up issue compares the next 3 full-process stories with #13's baseline (plan cost, KB read, critics started, review findings, returns to planning, cost of a late resume).

## Plan critique

One reviewer (Claude Sonnet, the authorized provider); no second provider reviewed the plan. Six findings, all checked and taken:

1. The Mission Console loses old events, so it now reads `startPhase`.
2. The critic count now has a unit: one for a story's plan.
3. The pack is registered before the first question and any release.
4. The `create` row of `mission-console/README.md` was missing.
5. A seeded scout story must also rewrite its `create` event.
6. The phase table must not backtick the scout phase.

## Context pack

Base `98cba80`. Paths are repo-relative; line numbers are at that commit.

### Files and entry points

**Why planners started two critics (checked in session logs and git).** Before #17 (`807419c`, 2026-12-25 10:20 -0800) `skills/ai-sdlc/SKILL.md` said that with no authorized second provider, "run it with two seats of the authorized provider, each given the packet separately". This profile has `crossModelReviewAuthorized: false`. #11 (`76af3f4`) changed only the `### Plan critique` section to "one reviewer" and left that sentence, so the two texts conflicted. COST-8 and PROFQ-1 planners started "seat A/B" and "seat one/two" before #17 landed; COST-7 and E2ENAR-1 started one. #17 fixed the text (now `SKILL.md:81`). Nothing enforces the count: the store records no critic event, and `skills/ai-sdlc/critique-recheck-docs.test.mjs:22` still pins the plural "the packet asks each reviewer" (`SKILL.md:89`).

**Skill text: `skills/ai-sdlc/SKILL.md`**
- :13 phase 1 checklist "Plan: scout; ..."
- :41 Preflight: "The scout lists each mismatch in the context pack, and the planner asks"
- :55-57 `### Scout`: what to investigate, the context pack, probes, and "the scout writes the whole context pack to a file and registers it as a `document` artifact ... hands off ... ends its turn; the planner opens the draft plan"
- :81 critique before approval; "Probe each claim of the kind the Scout section names that the plan takes on after the scout"; correct the registered context pack
- :85-91 `### Plan critique`: "Give one reviewer". The packet is "requirements, constraints, and draft plan"; it names no context pack or files to check, which issue point 2 adds.
- :75 "a gate or check mismatch the context pack lists"
- `### Models` (:45): subagent model comes from `phaseTiers`; there is no tier for the critic, so it follows the phase it is started in (planning, deep).

**Other skill and runbook text**
- `skills/jarvis/RUNBOOK.md`: :68 two-minute grace "when it is in `scout` and has never had a worker"; :77 "the scout hands off and ends its turn"; :133 and `skills/jarvis/SKILL.md:40,42` "Do not scout the repository"; :149 "The worker scouts the repository itself (Black Widow) ... Jarvis starts the planner, whose `draft-plan` opens with it"; :177-178 "Sections each role reads" rows Scout and Planner (Planner already includes `Scout`)
- `skills/jarvis/SKILL.md`: :74 phase table (`scout`, `planning`, `approval`; "`handoff` with the context pack"); :106-107 persona table "Black Widow | Scout"
- `skills/ai-sdlc/references/plan-template.md`: :54 and :106 `## Plan critique` ("Reviewers and providers"); `## Context pack` at the end, pinned by `plan-template.test.mjs`
- `skills/ai-sdlc/agents/openai.yaml:4` "scout and grill the plan"
- `skills/ai-sdlc-setup/assets/profile.schema.json:28,35,39` tier wording and `scout` key
- `skills/jarvis/BACKGROUND.md`: no mention of the scout

**Store, daemon, board**
- `mission-console/store.mjs`: :11 `workerPhases`, :13 transition `scout: 'planning'`, :23 `workerEvents.scout: ['handoff']`, :1009 `create` always starts in `scout` (no way to start in planning today)
- `mission-console/roles.mjs`: :11 `roles.scout`, :44 `phases.scout`, :76 `phaseTiers.scout: 'deep'` (issue wants standard)
- `skills/ai-sdlc-setup/scripts/preflight.mjs:12` duplicates `phaseTiers`
- `mission-console/lifecycle-model.mjs:65,67` assigns role `scout`
- `command-center/coordinator.mjs:286` intake grace applies only when `story.phase === 'scout'`; a story that starts in planning would lose it
- `command-center/ui`: `stages.js:2` scout stage has no `planned` predicate, so a skipped scout would still show on the rail; `app.js:13,271,982`; `app.css:18`
- `mission-console/README.md`: :174, :188 "New stories start in `scout` (`handoff` to planning with the context pack registered as a `document`)"

**Demo, e2e, evals, ADRs**
- `demo/stories/LUMEN-12.json`, `LUMEN-13.json` (scout turn first), `demo/README.md:17,19,24`, `demo/run.mjs:247`
- `e2e/rig.mjs:164-166` (`scouted` option records the scout handoff), `e2e/in-app.mjs:179`, `e2e/README.md:44,49,53,69,85,86`
- `e2e/scenarios/`: clean-handoff-with-no-jarvis-chat, release-waits-for-handoff, released-scout-keeps-planning, signalled-turn-wakes-jarvis, start-and-deliver-queued-behind-turn, story-to-pull-request (:31 lifecycle, :103, :205-209), stray-record-in-jarvis-turn, stray-record-without-input, stray-start-in-jarvis-turn, swapped-handover-creates-no-database, worker-ends-turn-with-only-activity, draft-until-pipelines-pass
- `evals/revision.json:14`
- `docs/adr/0007` (tiers), `0022:12`, `0047:20-21`. Old specs under `docs/specs` are history.

**Tests that pin this wording or behavior**
- Docs: `skills/jarvis/kickoff-sections-docs.test.mjs` (rows and byte limits: Scout 11500, currently 10063; Planner 20000, currently 18849, so about 1,150 bytes of headroom), `skills/jarvis/skills-reread-docs.test.mjs:34`, `skills/ai-sdlc/layout-test-docs.test.mjs:16-26`, `profile-gate-precedence-docs.test.mjs` (the Scout paragraph), `critique-recheck-docs.test.mjs`, `command-center/ci-failure-docs.test.mjs:80`, `plan-template.test.mjs`
- Behavior: `command-center/{coordinator,serve,console-service,timeline,timeline-page,stages,stage-data-ui,supervisor}.test.mjs`, `command-center/timeline.browser.test.mjs`, `mission-console/{store,workflow}.test.mjs`, `demo/{docs,run,staged-run}.test.mjs`, `adapters/harnesses.test.mjs:168`, `adapters/copilot/extension.test.mjs`, `e2e/scripted.test.mjs`

**Room for #27** (do not implement here). #27 runs the critique never in Fast, for risky code only in Standard, always in Strict and with no mode, and "when it runs, it is one critic". So state "one critic" as the count when the critique runs, apart from when it runs: `SKILL.md:81` and `:85-91`, `plan-template.md` `## Plan critique` (must later allow "skipped, and why"), `SKILL.md` `## Story workflow`, `mission-console/workflow.mjs` policies. #27's planning sequence step 1 still says "The scout reads the code and hands the planner a context pack", and it asks the mode "after scouting"; this story changes who scouts, so #27's wording needs that update.

### Rules that apply

- `AGENTS.md`: a phase or event change updates store transitions, the Jarvis phase table, and the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`). A change to how a phase ends changes together `skills/ai-sdlc`, `pull-request`, `jarvis/{SKILL,RUNBOOK,BACKGROUND}.md`, `mission-console/README.md`, `e2e/README.md` and the verify-story-lifecycle skill. A change to how workers start or Jarvis wakes is tried with `node e2e/run.mjs`. No comments in source; no package dependencies; grep old names again after each rebase. In the phase table's "Events to record" column, backtick only store events.
- Docs keep one statement of each rule. Skills say "the owner".
- Team rule: reply to every PR comment before resolving it.
- Gate mismatches: none. `CONTRIBUTING.md:24` and `README.md:87` give `node --test` as the contributor's first run, not as an agent gate.

### Commands

- Focused: `node --test <file>`
- `test` gate: `node affected-tests.mjs` (foreground waits; may exceed 10 minutes, then run in background)
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"` (leave `command-center/ui` out; mutate by hand)
- Final check "End-to-end": `node e2e/run.mjs`
- Required pipeline: Tests (`.github/workflows/test.yml`)

### Similar earlier changes

- #11 one critic (`76af3f4`), #17 one critic without a second provider (`807419c`)
- #14 COST-8 per-role skill sections and limits (`fae67c9`), ADR 0060
- #32 E2ENAR-1 affected final checks (`df04eaf`)

### Risks

- Dropping or making optional the `scout` phase is the wide change (store, lifecycle model, coordinator grace, rail, rig, demo, many tests). Keeping the phase and having the planner do the work inside it risks the release/handoff path: `e2e/scenarios/released-scout-keeps-planning.mjs` shows a worker that hands off and keeps planning leaves nobody assigned.
- The planner must register the context pack before it releases for `plan`, and it can be resumed across question rounds, so the pack written "as it goes" must be re-registered after changes (same path replaces the entry).
- The in-app (GitHub Copilot app) path runs several phases in one session; check its kickoff rows with any phase change.
- A plan critic run as a subagent sees only what it is given; reading the files to check adds to its cost, the main saving target for critics.
- Unverified: cost figures and overlap percentages are the issue's; not re-measured.

### Added by the planner

- `mission-console/console.mjs:228-262` draws the Mission Console pipeline from every phase lane, including `Scout`; served by `jarvis.mjs:90`.
- `command-center/ui/stages.js:25` `shownStages` hides a stage only when it has `planned`, is not current and has no visit; `planned: () => false` on `scout` is enough.
- `mission-console/lifecycle-model.test.mjs:30` requires every phase to be reachable, so a `create` into `planning` needs a second starting state in `scout`.
- Owner decisions: the planner starts a scout subagent for a large or unfamiliar repository; the `scout` phase stays for stories already in it; one critic by text and docs test.
- `mission-console/README.md:137`: the `create` row ends "Starts scouting."
