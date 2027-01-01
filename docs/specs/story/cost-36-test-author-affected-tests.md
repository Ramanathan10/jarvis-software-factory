# COST-36: the test author runs only the tests and scenarios the change touches

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/36. Branch `story/cost-36-test-author-affected-tests`, base `4753862`. Spec: `docs/specs/story/cost-36-test-author-affected-tests.md`.

Mode: Fast (chosen by the owner). Touches risky code: no, the change is skill and doc text plus one docs test.

## Problem

`2. Test-first handoff` sets no limit on what the test author runs. On COST-13 at least 18 of about 28 minutes went on two whole-suite runs and a run of every end-to-end scenario.

## Settled decisions

1. Mode is Fast (question `mode`).
2. Planner: "full test suite" means the whole of the repository's tests, allowed once each time the story is in testing, so a test author after a return has its own allowance.
3. Planner: `skills/jarvis/BACKGROUND.md` does not change. It already checks a handoff against that phase's gate in `ai-sdlc`.

## Design

### `skills/ai-sdlc/SKILL.md`, `2. Test-first handoff`

Add a paragraph after the one that begins "Run the focused tests against the unchanged implementation" (text in criterion 1). The other paragraphs stay as they are, including the scratch-copy run.

### `e2e/README.md`

Append a pointer to step 5 of "A bug becomes a scenario" (criterion 2). Its every-harness sentence stays.

### `AGENTS.md`

Append a pointer to the "Changing the factory" bullet about end-to-end runs (criterion 3).

In the bullet that begins "Run `node affected-tests.mjs` before committing.", add after that sentence: "A story's test author runs what `2. Test-first handoff` of `ai-sdlc` names instead."

### `skills/ai-sdlc/test-author-runs-docs.test.mjs`

New docs test for criteria 1 to 3. It also asserts the pointer after the before-committing sentence in `AGENTS.md`.

## Acceptance criteria

1. `2. Test-first handoff` says: "The test author runs the new and changed tests, the existing tests that read the files the change touches, and the end-to-end scenarios it added or changed. It leaves the rest of the test suite and every other end-to-end scenario to the later phases, with one exception: when the change breaks tests too widely to list them by reading, it may run the full test suite once each time the story is in testing, and after that it reruns only the tests that failed and the ones it edited. When it changes a file that end-to-end scenarios share and none of the scenarios it edited uses the changed part, it also runs one that does; running every scenario is left to publishing, under Affected final checks. The testing handoff names the tests and scenarios that ran, why the full suite ran when it did, and each test it could not run in this phase, so gates or publishing covers it. These limits change neither the red each new test shows nor what gates, publishing and CI run."
2. Step 5 of `e2e/README.md` ends with: "What a story's test author runs is in `2. Test-first handoff` of the `ai-sdlc` skill."
3. The end-to-end bullet in `AGENTS.md` ends with: "What to run while writing tests is in `2. Test-first handoff` of `ai-sdlc`."
4. The new docs test fails on the base commit, and fails if any of the three texts is removed.

## Test level

Text tests on the docs, as the change is text only.

- Write first: `skills/ai-sdlc/test-author-runs-docs.test.mjs`.
- Also changed: the test author's size limit in `skills/jarvis/kickoff-sections-docs.test.mjs` goes from 9000 to 10000 bytes (ADR 0060), because the paragraph in criterion 1 brings its sections to 9483 bytes.
- Focused: `node --test skills/ai-sdlc/test-author-runs-docs.test.mjs skills/ai-sdlc/test-author-isolation-docs.test.mjs skills/ai-sdlc/spec-location-docs.test.mjs skills/jarvis/kickoff-sections-docs.test.mjs command-center/e2e-every-harness-docs.test.mjs checks-by-mode-docs.test.mjs plan-template.test.mjs`
- Full quick gate, run by the gates stage (phase 4): `node affected-tests.mjs`
- Local final check for publishing: `node e2e/run.mjs`. Fast skips it here because the `Tests` pipeline runs it.

## Run decisions

- Before and after: none (`comparison: false`). Nothing on a screen changes.
- Architecture diagram: none. No component changes.

## Out of scope

- What gates, publishing and CI run.
- GATE-49 (PR #50, open): the implementer's runs, the plan template and long-command timeouts. It does not touch phase 2.
- A tool that finds which tests read a file.

## Plan critique

Skipped: Fast mode.

## Context pack

### Files and entry points

- `skills/ai-sdlc/SKILL.md`, `## 2. Test-first handoff` (lines 111-133). Line 121: a changed contract, and the scratch-copy run of "the existing tests that read each file the fix changes". Line 133: run the focused tests and show red. Nothing there limits the full suite or the end-to-end run, and nothing says what the testing handoff lists.
- Same file, line 141 (`3. Implement`) and line 149 (`4. Required gates`) already limit those stages. `Gates` > `Affected final checks` (line 225) narrows publishing.
- `e2e/README.md` step 5 (line 111): "Run a new or changed scenario with no harness name, as `node e2e/run.mjs <scenario>`, before handing it off". `## Which scenarios a story affects` (line 24) is headed "Publishing uses this" and says a change to `run.mjs`, `rig.mjs`, `daemon.mjs`, `scripted.mjs` or `gh-stand-in.mjs` affects every scenario.
- `AGENTS.md`, "Changing the factory": the bullet "A change to how workers start ... is also tried end to end: `node e2e/run.mjs` runs each scenario" names the whole run with no phase.
- `skills/jarvis/RUNBOOK.md:179`: a test author reads `2. Test-first handoff` and `Gates`, so a rule in phase 2 reaches it.
- `skills/jarvis/BACKGROUND.md:11`: Jarvis checks a handoff against "that phase's gate in the `ai-sdlc` skill", so it needs no copy of the rule.

### Rules that apply

- `AGENTS.md`: one story-specific test gate (`node affected-tests.mjs`); the end-to-end run is a final check that runs in publishing. No comments in source files (`comment-ratchet.mjs`). Skills say "the owner".
- `~/.claude/CLAUDE.md`: plain, concise wording.
- Team rule: reply to every pull request comment before resolving it.
- Gate or check mismatches: none.

### Commands

- Focused: `node --test skills/ai-sdlc/<new test> command-center/e2e-every-harness-docs.test.mjs`.
- `test`: `node affected-tests.mjs`. `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. `mutation`: `stryker run ... --mutate "{ranges}"` (no production code changes here).
- Local final check: `node e2e/run.mjs`. Required pipeline: `Tests`.

### Similar earlier changes

- #32 (E2ENAR-1): publishing runs only the affected final checks; added `## Which scenarios a story affects`.
- GATE-49, PR #50, **open** on 2027-01-01 (not merged): rewrites the "Run the focused tests, then the tests of the files you changed" sentence in `3. Implement`, the `## Test level` paragraphs of the plan template, the `node affected-tests.mjs` bullet in `AGENTS.md`, and adds a Claude Code note on long commands. It does not touch phase 2 or `e2e/README.md`.

### Risks

- Text pinned by tests that must keep passing: `skills/ai-sdlc/spec-location-docs.test.mjs` (first paragraph of phase 2), `skills/jarvis/kickoff-sections-docs.test.mjs` (first paragraph and the "Assign a separate subagent" paragraph), `test-author-isolation-docs.test.mjs`, `checks-by-mode-docs.test.mjs:98`, `command-center/e2e-every-harness-docs.test.mjs` (the step 5 sentence above).
- PR #50 edits `AGENTS.md` two bullets above the one this story edits; a merge conflict is unlikely but possible.
