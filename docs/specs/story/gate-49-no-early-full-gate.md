# GATE-49: implementers leave the full quick gate to the gates stage, and Claude Code workers set long enough timeouts

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/49. Branch `story/gate-49-no-early-full-gate`, base `4753862`. Spec: `docs/specs/story/gate-49-no-early-full-gate.md`.

Mode: Fast (chosen by the owner). Touches risky code: no. The change is prompt and skill text; `adapters/harnesses.mjs` gains one string and no logic.

## Problem

An implementer ran the whole quick gate while building, because the spec's Test level listed it, and lost the run to Claude Code's 10-minute background timeout.

## Settled decisions

1. Mode is Fast (question `mode`).
2. Planner: the timeout rule is a second note on Claude Code's row, so the skills stay harness-neutral. Resumed turns need no copy; the session already holds it.
3. Planner: the plan template and phase 3 both change. The template stops a spec handing the full gate to the implementer, and phase 3 covers specs that still name it.
4. Planner: phase 3 currently says phase 4 runs the end-to-end run, which phase 4 forbids. The rewritten sentence sends final checks to publishing.
5. Planner: `AGENTS.md` does not change for the timeout, which is specific to Claude Code. Amended by decision 6.
6. Owner, after review (question `review-agents-md`): "Fix the AGENTS.md sentence". Wording amended by decision 7.
7. Owner, after PR review (question `pr-1-1`): "Fix with that wording". It replaces the sentence from decision 6, which did not say whether the test author's commits wait for the full gate.

## Design

### `adapters/harnesses.mjs`

Add a second entry to Claude Code's `notes` (text in criterion 1).

### `skills/ai-sdlc/references/plan-template.md`

Rewrite the start of both `## Test level` paragraphs (criterion 2).

### `skills/ai-sdlc/SKILL.md`, `3. Implement`

Rewrite one sentence (criterion 3).

### `skills/jarvis/RUNBOOK.md`

Describe the second note (criterion 4).

### `AGENTS.md`, "Changing the factory"

The sentence "Run `node affected-tests.mjs` before committing." becomes "Outside a story, run `node affected-tests.mjs` before committing. In a story, phase 4 runs it, and no earlier commit waits for it." The rest of the bullet is unchanged (decisions 6 and 7).

### Tests

`adapters/harnesses.test.mjs` and `e2e/rig.mjs` expect both notes. New `skills/ai-sdlc/gate-run-docs.test.mjs` checks the skill, template, runbook and `AGENTS.md` text.

## Acceptance criteria

1. A Claude Code first turn ends with the notes paragraph holding the existing note and then: "Start a command that can run longer than 10 minutes, such as a whole test or mutation run, with run_in_background: true and a timeout long enough for it, up to 7200000 ms. Claude Code stops a background command at its timeout, which is 10 minutes when you set none." Codex prompts and resumed turns are unchanged.
2. In `plan-template.md`:
    1. The Feature Test level begins: "The level chosen and why, the tests to write first, the focused commands, the full quick gate as its command marked "run by the gates stage (phase 4)" (the implementer runs only what `3. Implement` of `ai-sdlc` says), and each local final check the profile lists to run in publishing".
    2. The Bug Test level begins: "The failing test that reproduces the bug, the focused commands, the full quick gate as its command marked "run by the gates stage (phase 4)" (the implementer runs only what `3. Implement` of `ai-sdlc` says), and each local final check the profile lists to run in publishing".
    3. The rest of each paragraph is unchanged.
3. Phase 3 says: "Run the focused tests, then the tests of the files you changed. Leave the full suite to phase 4, which runs it on the same head, and the local final checks, such as an end-to-end run, to publishing, even when the spec or context pack names their commands."
4. In `RUNBOOK.md`, the sentence about Claude Code's note reads: "Claude Code's notes tell the worker to pass `run_in_background: false` when it starts a subagent, because a headless turn that ends stops a background subagent, and to start a command that can run longer than 10 minutes in the background with a timeout long enough for it, up to 7200000 ms."
5. Tests assert criteria 1 to 4 and fail on the base commit.

## Test level

Unit tests on the prompt `startWorker` builds, and text tests on the docs.

- Write first: the updated `claudeNotes` in `adapters/harnesses.test.mjs` and `gate-run-docs.test.mjs`.
- After review (decision 6): a text test in `gate-run-docs.test.mjs` for the `AGENTS.md` sentence, failing before the edit.
- After PR review (decision 7): the same test asserts the new sentence, failing before the edit.
- Focused: `node --test adapters/harnesses.test.mjs skills/ai-sdlc/gate-run-docs.test.mjs private-details.test.mjs`
- Full quick gate, run by the gates stage (phase 4): `node affected-tests.mjs`
- Local final check for publishing: `node e2e/run.mjs`. Fast skips it here because the Tests pipeline runs it on every pull request.

## Run decisions

- Before and after: none (`comparison: false`). Nothing on a screen changes.
- Architecture diagram: none. No component changes.

## Out of scope

- Specs already written.
- Timeout advice for Codex and the GitHub Copilot app.
- The foreground command limit, which `AGENTS.md` already covers.

## Plan critique

Skipped: Fast mode.

## Context pack

### Entry points

- `adapters/harnesses.mjs:87-123`: Claude Code's row. `notes` at line 96 holds one note (subagents run in the foreground).
- `adapters/harnesses.mjs:473`: `startWorker` appends a row's `notes` to every first turn under `Notes for <harness>:`. `messageWorker` (resume) adds none; the session already holds them.
- `skills/ai-sdlc/SKILL.md:141` (`3. Implement`): "Run the focused tests, then the tests of the files you changed. Leave the full suite and any end-to-end run to phase 4, which runs them on the same head."
- `skills/ai-sdlc/references/plan-template.md:46` (Feature) and `:100` (Bug), `## Test level`: both ask for "the focused and full commands" with no word on who runs the full one. This is what put "Full quick gate: `node affected-tests.mjs`" into a spec as work for the implementer. The installed copy is identical to the repository's.
- `skills/ai-sdlc/references/plan-template.md:132`: the context pack's Commands line, "The focused and full test commands; for each gate and check, the profile's command."

- `skills/ai-sdlc/SKILL.md:141` also says phase 4 runs the end-to-end run, which contradicts `:149` (final checks run only in publishing).

### Copies of the facts this story changes

- Claude Code's note text: `adapters/harnesses.mjs:96`; `adapters/harnesses.test.mjs:18` (`claudeNotes`) and `:395`; `e2e/rig.mjs:13` (`claudeNote`, and `:247` expects exactly one note); described in `skills/jarvis/RUNBOOK.md:50`.
- `.agents/skills/verify-decision-delivery/SKILL.md:111` describes how `startWorker` appends notes. It does not state the text and stays true.
- Who runs the full suite: `skills/ai-sdlc/SKILL.md:141`; `:179` (review cites the gate's results).

### Rules that apply

- `AGENTS.md`: anything specific to one harness belongs under `adapters/`; no code comments; run `node affected-tests.mjs` before committing (in a story, phase 4 does); a change to how workers start is also tried end to end (`node e2e/run.mjs`); skills name no person.
- `CONTRIBUTING.md:24-27` is contributor guidance (`node --test`, then `node affected-tests.mjs`), not an agent instruction file.
- Team rule: reply to every pull request comment before resolving it.
- Gate or check mismatches: none.
- Shared resources: 127.0.0.1:4174, the live story database, 127.0.0.1:4180.

### Commands

- Focused: `node --test adapters/harnesses.test.mjs <new docs test>`
- `test`: `node affected-tests.mjs`
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Final check End-to-end: `node e2e/run.mjs`
- Required pipeline: Tests (`.github/workflows/test.yml`), which runs `node --test` and `node e2e/run.mjs` unconditionally on pull requests. Review bot: none.

### Earlier changes

- Docs wording tests sit beside their skill, such as `skills/ai-sdlc/spec-location-docs.test.mjs`.
- Tests that pin nearby text and must keep passing: `skills/ai-sdlc-setup/gate-stages-docs.test.mjs:75`, `skills/ai-sdlc/profile-gate-precedence-docs.test.mjs:62`, `skills/pull-request/affected-checks-docs.test.mjs:130`, `plan-template.test.mjs`.
- `adapters/harnesses.test.mjs:523` already covers a second note joined as its own line.

### Probes

- Claude Code 2.1.358. Its Bash tool description states that with `run_in_background`, `timeout` defaults to 600000 ms (10 minutes) and allows up to 7200000 ms. `BASH_MAX_TIMEOUT_MS` can raise the maximum.
- A headless `claude -p` turn that started a 45-second background command and ended its reply did not exit until the command finished; the command completed. So a background run survives a headless turn, unlike a background subagent as the existing note describes.

### Risks

- A note is an instruction to a model; tests can check only that the worker receives it.
- Specs written before this story may still list the full command for the implementer.
