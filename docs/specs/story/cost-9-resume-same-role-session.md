# COST-9: record that a new worker assignment keeps starting a new session

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/9. Branch `story/cost-9-resume-same-role-session`, base `4c31f8b5bbc86e717035b381a31974f5de817dfe`. Spec: `docs/specs/story/cost-9-resume-same-role-session.md`.

## Problem

Issue #9 proposes resuming a worker's session when the same role runs again, and says to measure before adopting. The measurement is done and the owner decided not to build it. Nothing in the repository records why, so the question would be measured again.

## Settled decisions

1. (q1, owner) Do not build it: record the measurement and decision in an ADR, and close #9.
2. (planner) The q1 figures ($0.11 to $0.51) came from an earlier version of the model; the plan review corrected them to $0.03 to $0.63, which leaves the answer standing. The ADR records the corrected figures.
3. (planner) No change to code, skills, the store or the runbook. Today's behaviour stays.
4. (planner) Before and after: no, nothing on a screen changes. Architecture diagram: none, no component changes.

## Design

### docs/adr/0067-a-new-assignment-starts-a-new-session.md

Status Accepted, with these points:

- Context: on Claude Code and Codex, each new assignment starts a new session; a decision to an assigned worker already resumes its session. #9 proposed resuming across assignments of one role.
- Decision: a new assignment starts a new session. The Command Center does this on Claude Code and Codex; the Copilot app runbook's resume wording is unchanged. Resume across assignments is not built.
- Measurement: the scope (main sessions only), prices per model, first-call table, warm and cold results and the two bounds, as in the context pack, with the model formula.
- Why: build to gates saves about nothing; other warm returns save a mean of $0.03 to $0.63 per story (0.2% to 5% of main worker-session cost); cold returns cost more; building it adds session reuse across assignments to the start path and the delivery model.
- Limits: modelled from recorded counts, no step run both ways; Claude Code only; Codex and the Copilot app unmeasured.
- Revisit when: a trial or a change in cache price or lifetime changes the estimate.

### docs/adr/README.md

One row for 0067: "A new worker assignment starts a new session".

### mission-console/session-resume-docs.test.mjs

A new test of the record.

## Acceptance criteria

1. `docs/adr/0067-a-new-assignment-starts-a-new-session.md` exists with Status Accepted and the Decision sentence "A new assignment starts a new session."
2. It states the measured results: build to gates about nothing; a mean saving of $0.03 to $0.63 per story (0.2% to 5%) for the other warm returns; dearer after an hour; main sessions only; and that no step was run both ways.
3. `docs/adr/README.md` links the record.
4. No file outside the two above, the new test and the spec changes.
5. The pull request description says `Closes #9`.

## Test level

Contract (docs): the new test checks criteria 1 to 3 and fails on the base commit because the record does not exist. `adr-index.test.mjs` keeps checking the index. No mutation target: no production lines change. No e2e scenario is affected.

Plan review: one reviewer on the same provider (cross-model sharing is not authorized); no second provider reviewed the plan.

## Context pack

### Files and entry points

- `adapters/harnesses.mjs:91-92`: Claude Code starts with `--session-id` and messages with `--resume` (Codex `:129`, `exec resume`). `messageWorker` (`:423`) resumes a session; `startWorker` (`:463`) starts one.
- `command-center/serve.mjs:59-158` `startStoryWorker`: the one path for a new assignment. `:102` always picks a new session id on Claude Code.
- `mission-console/store.mjs:534-550`: `assign-worker`, `worker-session`, `release-worker`.
- `command-center/delivery-model.mjs:197` `ReleasedSessionNeverResumed`; ADR 0023 and ADR 0036 cover released sessions and turns.
- `e2e/scripted.mjs:14`: the scripted worker tells a first turn from a resumed one by `--resume`.
- `skills/jarvis/SKILL.md`, `skills/jarvis/RUNBOOK.md` ("Release only to change phase", kickoff and Models paragraphs) describe one new worker per phase.
- A decision to an assigned worker already resumes its session (planner question rounds, retro, PR review).

### Measurement (read-only, from existing session records)

Scope: the main session of every worker of COST-13, COST-7, COST-8, PROFQ-1 and E2ENAR-1, Claude Code; subagents and background Jarvis are excluded. Each session is priced at the model it ran on. Sonnet 5.6 per million tokens: input $2, 1h cache write $4, cache read $0.10, output $10; Opus 5.6 (some COST-7, COST-8 and PROFQ-1 scouts, planners and reviewers) is twice each. Source: https://platform.claude.com/docs/en/about-claude/pricing. Main-session cache writes in these records are 1h writes.

First call of a turn (tokens):

| Start | Cache write | Cache read |
|---|---|---|
| Fresh session | about 19K to 24K (34K to 40K when nothing was read) | about 14K (0 for some) |
| Same session resumed within 1 hour (gaps up to 48 min) | 0.6K to 1.1K | the whole prior context, 75K to 182K |
| Same session resumed after 1 hour or more (178 and 636 min) | the whole prior context, 74K and 127K | 0 |

Main worker sessions cost $7.45 to $16.27 per story (mean $13.57).

Modelled effect of resuming where a same-role session preceded a fresh one (not a trial). Resume carries the prior context through every call of the next turn and saves the fresh kickoff write plus whatever need not be read again. Two bounds for what need not be read again: "overlap" counts tool results for a command or files the earlier session had already seen; "best" counts every tool result of the later turn (calls and output are unchanged in both). Warm resumes compound: a later one carries the context of the earlier.

| Same-role pairs | Pairs | Fresh cost | Change, overlap | Change, best |
|---|---|---|---|---|
| building to gates, warm (under 1 hour) | 12 | $6.79 | +$0.84 | -$1.24 |
| all other warm | 23 | $13.15 | -$0.15 | -$3.16 |
| cold (1 hour or more) | 9 | $6.25 | +$7.64 | +$5.54 |

- Building to gates: a mean between $0.17 dearer and $0.25 cheaper per story, so about nothing.
- Other warm pairs: a mean saving of $0.03 to $0.63 per story (0.2% to 5% of main-session cost).
- Cold pairs: dearer on both bounds in total.
- Issue #31 estimated from recorded token counts that resuming would save "about nothing" for eight build-to-gates passes on four of these five stories. #31 also removes the model turn for a passing gates run.
- Model, in Sonnet input-token prices (write 2, read 0.05, output 5; doubled for Opus): change = 0.05 x calls x (prior context - 14K - (fresh first-call write - 1K) - avoided) - 2 x (fresh first-call write - 1K + avoided), plus 2 x prior context when cold. Tool-result tokens are estimated as characters / 3.5.
- Question q1 quoted $0.11 to $0.51 for the other warm pairs, from an earlier version of this model; the plan review corrected it.

### Rules that apply

- `AGENTS.md`: a change to how workers start is checked by the delivery model (`.agents/skills/verify-decision-delivery/SKILL.md`) and by `node e2e/run.mjs`; a route and its guard get a scenario with one refused and one accepted request; harness-specific code goes under `adapters/`; source files carry no comments, reasons go in `docs/adr/`.
- A change to how a phase ends touches every file AGENTS.md lists for it.
- Team rule: reply to every pull request comment before resolving it.
- No gate or check mismatch found. Skipped by profile: lint, typecheck, build, dependencies, staticAnalysis.

### Commands

- Focused: `node --test <file>`. Full: `node affected-tests.mjs`.
- test: `node affected-tests.mjs`
- secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- final check: `node e2e/run.mjs`; required pipeline: `Tests`.

### Similar earlier changes

- DLV-1 (ADR 0023): a released session is never resumed for a delivery.
- COST-13 (ADR 0066): scouting moved into the planner's session, the earlier same-session saving.
- COST-8: roles read less of the skills.

### Risks

- The saving is modelled from recorded counts. No transition was run both ways. Unverified.
- Unverified: a resume with a different model or tool list (the comparison phase trims differently) keeps the cache.
- Unverified: cache lifetime and prices for Codex. Nothing here applies to Codex or the Copilot app.
- A resumed session's context grows with each return, and a second reviewer round would see its own earlier verdict.
- Room for #5, #31 and #39: #31 replaces the build-to-gates turn; #5 moves the role start into code, which is where a resume choice would sit; #39 changes only what a PR-review return validates.
- `adr-index.test.mjs` requires a row in `docs/adr/README.md` for every record.
