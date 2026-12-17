# SUMM-1: The end-to-end summary counts only the scenarios each harness ran

Work item: GitHub issue #271. Branch `story/summ-1-e2e-summary-per-harness-count`, base `9d1171b`. Spec: `docs/specs/story/summ-1-e2e-summary-per-harness-count.md`.

## Problem

`node e2e/run.mjs` ends with one summary line that gates workers quote as evidence. It prints one scenario count for every command-line harness, so it overstates what Claude Code ran: a full run runs 43 scenarios as Claude Code and 44 as Codex but prints `Claude Code, Codex, 44 scenarios each`. A run that runs nothing at all still prints PASSED and exits 0.

## Reproduction

On 9d1171b:

1. `node e2e/run.mjs codex-start-without-session-stops` runs only the Codex copy (Claude Code skips the Codex-only scenario) and prints `PASSED: Claude Code, Codex, 1 scenarios each, 5 steps`, exit 0, in about 7 s.
2. `node e2e/run.mjs "Claude Code" codex-start-without-session-stops` prints no scenario header and `PASSED: Claude Code, 1 scenarios each, 0 steps`, exit 0.
3. Full run: 44 scenario files, one (`codex-start-without-session-stops.mjs:5`, `export const harnesses = ['Codex']`) Codex-only, so 43 run as Claude Code, 44 as Codex, and the line says `44 scenarios each`.

## Root cause

`e2e/run.mjs:82` skips a scenario whose `harnesses` export leaves out the current harness, but the summary at `e2e/run.mjs:102-106` prints `selected.length`, the count before that skip, once for all command-line harnesses. Nothing counts what each harness ran, and nothing notices a run with nothing to run.

## Settled decisions

1. `summ-zero-run`: "Refuse before starting: exit 2 with the usage text, naming each scenario and the harnesses it runs on, as other wrong arguments do."
2. `summ-before-after`: "No comparison. The handoff and PR quote the summary line before and after from the two repro commands and the final gate's full run."
3. `summ-diagram`: "No diagram."
4. Planner: the PASSED line gives each command-line harness its own count, always, not only when counts differ. No program parses the line (only `e2e/run.mjs:105` writes it; `affected-tests.mjs` and `.github/workflows/test.yml` read the exit status only), so the wording may change. The `PASSED:`/`FAILED:` prefixes, the FAILED line, the step count and exit codes 0 and 1 stay as they are.
5. Planner: a run where at least one chosen harness runs something stays a pass and shows the harness that ran none as `0 scenarios`, so README step 5's every-harness run of a Codex-only scenario still passes.
6. Planner: the README and the runner's usage text stop saying every scenario runs on every command-line harness. The historical specs (`docs/specs/story/e2e-1-scripted-workers.md:13`, `hnote-1-...md:34`) stay as written.

## Fix

### e2e/run.mjs

- Exported pure helpers, so the test author and implementer agree on names:
  - `selectRuns(harnessNames, scenarios)`: `scenarios` is `[{ name, harnesses }]` in the selected order, `harnesses` absent or a list. Returns `[{ harness, scenarios: [name, ...] }]` in `harnessNames` order. A scenario without `harnesses` runs on every harness given; one with it runs only on those it names.
  - `refusal(runs, appNames, scenarios)`: `''` when any run list is non-empty or `appNames` is non-empty; otherwise `None of the chosen harnesses runs these scenarios: ` + one `<name> runs only on <harnesses joined with ", ">` per scenario (`<name> runs on no harness` when its list is empty), joined with `; `, + `.`.
  - `passedLine(runs, appNames, steps)`: `PASSED: ` + one `<harness>, <n> scenario(s)` per run (`1 scenario`, otherwise `<n> scenarios`, including `0 scenarios`), then `<app names joined with ", ">, in-app-story-to-merge` when `appNames` is non-empty, all joined with `; `, then `, <steps> steps`.
- `main()`: after argument parsing and its `try`, and before the in-app run, load every selected scenario once (outside that `try`: a module that fails to import rejects `main()` as today, exit 1 with a stack trace, now before the in-app run instead of after it), call `selectRuns`, then `refusal`. A non-empty refusal goes to stderr followed by the usage text, and `main()` returns 2 before anything starts. The command-line loop runs each harness's list from `selectRuns`, with no skip of its own, and the PASSED line comes from `passedLine` with those lists. The FAILED line and exit codes 0 and 1 are unchanged.
- Usage text line 22 becomes `'Without a harness, every scenario runs once for each harness whose workers start from the command line (' + commandLine.join(', ') + '), except those its harnesses export leaves out\n'`.
- `process.exitCode = await main()` runs only when `isMain(import.meta.url)` (`mission-console/is-main.mjs`), the repository's entry-point check, so importing the file runs nothing. `cli-entry.test.mjs` then finds `run.mjs` and checks it through a junction with `--not-an-option` (exit 2 with usage, no rig).

### e2e/README.md

- Line 15, `[harness]` row: "Without it, every scenario runs once as a story in each harness whose workers start from the command line, Claude Code and Codex, except a scenario that names its harnesses (step 1 of "A bug becomes a scenario"), and `in-app-story-to-merge` runs once as a GitHub Copilot app story."
- Line 22: after "The run prints one line per step and exits 0 only when every scenario passed." add "Its last line is `PASSED:` with how many scenarios each harness ran and the step count, or `FAILED:` naming each failed scenario. Naming only scenarios that none of the chosen harnesses runs exits 2 before anything starts."
- Step 5's pinned sentence (`command-center/e2e-every-harness-docs.test.mjs:10`) is untouched; no test pins lines 15 or 22 today.

## Acceptance criteria

1. Reproduction 1 exits 0 and its last stdout line matches `/^PASSED: Claude Code, 0 scenarios; Codex, 1 scenario, \d+ steps$/` (5 steps at 9d1171b); no `# Claude Code:` header prints.
2. Reproduction 2 starts nothing, prints no `PASSED:` line, exits 2, and its stderr's first line is exactly `None of the chosen harnesses runs these scenarios: codex-start-without-session-stops runs only on Codex.`, the next line starting `Usage: node e2e/run.mjs`.
3. A full `node e2e/run.mjs` prints `PASSED: Claude Code, <A> scenarios; Codex, <B> scenarios; GitHub Copilot app, in-app-story-to-merge, <N> steps`, where B is the number of `.mjs` files under `e2e/scenarios/` and A is B minus those whose `harnesses` leave out Claude Code: 43 and 44 at 9d1171b, recounted after every rebase.
4. `selectRuns(['Claude Code', 'Codex'], [a (no harnesses), b (['Codex']), c (['Claude Code'])])` gives Claude Code `[a, c]` and Codex `[a, b]`; an empty `harnesses` list runs nowhere.
5. `refusal`: returns `''` for an in-app-only run (no command-line runs, one app name), for a mixed run (Claude Code empty, Codex one, one app name) and for reproduction 1's shape; returns the criterion 2 line for reproduction 2's shape; joins two scenarios with `; ` and a scenario naming two harnesses as `runs only on Claude Code, Codex`.
6. `passedLine`: `1 scenario`, `0 scenarios`, `2 scenarios`; command-line parts then the in-app part joined with `; `; in-app only gives `PASSED: GitHub Copilot app, in-app-story-to-merge, 7 steps`, as today.
7. The usage text's line starting `Without a harness` is the line given under Fix. Other wrong arguments still exit 2 with their message and the usage text; a FAILED run's line and exit 1 are unchanged.
8. Importing `e2e/run.mjs` starts no run; running it as a script, also through a junction (`cli-entry.test.mjs`), does.
9. `e2e/README.md` lines 15 and 22 carry the wording under Fix; `node --test command-center/e2e-every-harness-docs.test.mjs` still passes.

## Test level

Two new files, staged with `git add` before any test run:

- `e2e/run.test.mjs` imports nothing from `run.mjs`, so each test shows its own red on the base. It spawns reproduction 2 (criterion 2; red on the base: exit 0 and PASSED) and reproduction 1 (criterion 1; one scripted Codex rig, about 7 s; red on the base: `1 scenarios each`), each with `execFile`/`spawn` held by the test, a timeout, and `env` inherited from `process.env` so Stryker's active mutant reaches the child. It reads the usage line from reproduction 2's stderr (criterion 7) and `e2e/README.md` (criterion 9). Reproduction 1 is the check on `main()`'s wiring: a loop or summary that ignores `selectRuns` fails it.
- `e2e/run-summary.test.mjs` imports `selectRuns`, `refusal` and `passedLine` with static named imports (criteria 4 to 6, 8). On the base the file fails to link before `run.mjs` evaluates, so no e2e run starts; never import `run.mjs` dynamically.

The rig takes a free port (`freePort()` in `e2e/rig.mjs`) and its own temporary folder, so the spawn can run beside other test files and Stryker workers.

No new e2e scenario: the bug is the runner's own report. The final gate's full run shows criterion 3.

Commands: focused `node --test e2e/run.test.mjs e2e/run-summary.test.mjs command-center/e2e-every-harness-docs.test.mjs cli-entry.test.mjs`. Quick gate: `node affected-tests.mjs`, gitleaks, and Stryker with `--mutate` limited to the changed lines of `e2e/run.mjs`, leaving out the `isMain` guard line (a mutant there would run the whole suite inside the test process; `cli-entry.test.mjs` and criterion 8 cover it). Final gate: `node e2e/run.mjs`, then the Tests pipeline (required).

## Run decisions

Before and after: none (`summ-before-after`); `comparison` false. The handoff and PR quote the summary line before and after from both reproductions and the final gate's full run. Architecture diagram: none (`summ-diagram`).

## Out of scope

The in-app summary part, the FAILED line, `affected-tests.mjs`, the historical specs, and HOOKS-1's `command-center/*.browser.test.mjs` files (parallel story). A `harnesses` export naming an unknown or in-app harness is not validated.

## Plan critique

Two Claude seats, given the requirement, constraints and draft separately; cross-model review is off, so no second provider reviewed the plan. Findings and changes:

1. Static imports and the spawn tests in one file: on the base the file fails to link, so the spawn tests never show red. Split into `run.test.mjs` (no import) and `run-summary.test.mjs`.
2. Nothing checked `main()`'s wiring: a loop or summary still using `selected.length` passed every test. Added the reproduction 1 spawn with its exact line.
3. The refusal check "names the scenario and Codex" passed on the usage text alone. Criterion 2 now pins the first stderr line; the usage pin reads only the `Without a harness` line.
4. No test kept an in-app-only or mixed run from being refused. `refusal` is a helper with those cases (criterion 5).
5. Import failure placement was ambiguous: loading is outside the argument `try`.
6. Spawned children must inherit `process.env` for Stryker; mutation limited to changed lines, without the entry guard.
7. Criterion 3 hard-coded 43/44: now counted from the files after each rebase.
8. The repository's entry check is `isMain`, which `cli-entry.test.mjs` uses to find and check CLIs; it replaces `import.meta.main`.
9. Multi-harness wording in the refusal was unspecified: pinned as `, `-joined.

## Context pack

# SUMM-1 context pack

Bug: GitHub issue #271, "The end-to-end summary overstates Claude Code coverage". Base: origin/main 9d1171b.

## Reproduction (unchanged code, 9d1171b)

Reproduced. Output saved beside this file.

1. `node e2e/run.mjs codex-start-without-session-stops` (repro-both.txt). Only the Codex header prints; Claude Code skips the Codex-only scenario. The summary reads `PASSED: Claude Code, Codex, 1 scenarios each, 5 steps`, exit 0. Claude Code ran none.
2. `node e2e/run.mjs "Claude Code" codex-start-without-session-stops` (repro-zero.txt). No scenario header at all. The summary reads `PASSED: Claude Code, 1 scenarios each, 0 steps`, exit 0. Nothing ran, yet the run reports a pass.
3. Full run, by inspection: 44 files under `e2e/scenarios/`, one of them (`codex-start-without-session-stops.mjs:5`, `export const harnesses = ['Codex']`) Codex-only. A full run therefore runs 43 as Claude Code and 44 as Codex but prints `Claude Code, Codex, 44 scenarios each`. The issue saw the same shape at 0adda909 (38 vs 39).

Root cause: `e2e/run.mjs:82` skips a scenario whose `harnesses` export leaves out the current harness, but the summary at `e2e/run.mjs:102-106` prints `selected.length`, the count before that filter, once for every command-line harness. Nothing counts what each harness actually ran, and nothing notices when a harness, or the whole run, ran zero scenarios.

## Files and entry points

- `e2e/run.mjs`: the runner. `main()` parses arguments (26-59), runs in-app entries (66-78), loops command-line harnesses × selected scenarios with the eligibility skip at 82 (79-101), prints the summary (102-106). Line 110 runs `main()` at import (`process.exitCode = await main()`), so nothing in it can be imported by a test today. No test file exists for it.
- `e2e/scenarios/*.mjs`: 44 scenarios; only `codex-start-without-session-stops.mjs` exports `harnesses`.
- `adapters/harnesses.mjs`: harness rows; `workers: 'command-line'` (Claude Code, Codex) or `'in-app'` (GitHub Copilot app).
- `e2e/in-app.mjs`: the single in-app scenario `in-app-story-to-merge`; its summary part is `<app harness>, in-app-story-to-merge` and is not affected.
- `e2e/README.md`: line 15 says "Without it, every scenario runs once as a Claude Code story and once as a Codex story", which the Codex-only scenario already contradicts; line 83 states the `harnesses` rule correctly; line 22 says "The run prints one line per step and exits 0 only when every scenario passed."

## Readers of the summary line

`git grep -n "scenarios each\|PASSED"`: only `e2e/run.mjs:105` produces it; `docs/specs/story/e2e-1-scripted-workers.md:32` and `stall-1-...md:201` mention `PASSED` in prose (historical specs, not readers). `affected-tests.mjs` runs `e2e/run.mjs` and reads only its exit status (lines 273-298). `.github/workflows/test.yml:33` runs it and reads only the exit status. No installed skill quotes `scenarios each`. So no program parses the line; gate workers quote it in handoffs as evidence only. The wording can change freely; the `PASSED:` / `FAILED:` prefixes and the exit codes are what people and CI rely on.

## Rules that apply

- AGENTS.md: run `node affected-tests.mjs` before committing; story `test` gate is the profile's quick gate (`node affected-tests.mjs`, gitleaks, Stryker), final gate `node e2e/run.mjs` then the Tests pipeline.
- AGENTS.md: source files carry no comments (comment ratchet); no package dependencies; a new file under e2e is tracked by `git add` before tests (install copies only tracked files; e2e is not installed, but stage anyway).
- AGENTS.md: tests stop only processes they spawned and still hold; a test that spawns `node e2e/run.mjs` must hold its own child.
- `command-center/e2e-every-harness-docs.test.mjs:10` pins README step 5 wording "Run a new or changed scenario with no harness name, as `node e2e/run.mjs <scenario>`, before handing it off, so it runs on every harness it supports". That workflow is the normal way a Codex-only scenario is run, so running a scenario no harness name with one harness ineligible must stay a pass.
- Memory: docs-test regexes span neighbouring sentences; an edit to README line 15 must keep adjacent pinned wording.
- Profile: before-and-after `ask` (recommend none: the bug is console output, not the Command Center); architecture diagram `ask` (recommend none for a bug fix). Cross-model review off. Implementation level full. Review round limit 3.

## Commands

- Focused: `node --test e2e/run.test.mjs e2e/run-summary.test.mjs command-center/e2e-every-harness-docs.test.mjs cli-entry.test.mjs` (the first two are new).
- Repro: the two commands above (seconds each; the zero case runs no rig).
- Quick gate: `node affected-tests.mjs`. Final gate: `node e2e/run.mjs` (about three minutes per harness).

## Probes

- Node 24.18 supports `import.meta.main` (a probe printed `true` run directly, `false` imported), but the plan uses the repository's own entry check, `isMain(import.meta.url)` from `mission-console/is-main.mjs`, which `cli-entry.test.mjs` uses to find each CLI and check it through a junction.

## Similar earlier changes

- `d555232` (#232) added the in-app part of the summary (`apps`) and the `entries.length &&` guard.
- `073e06e` (LAUNCH-1, #115) added the Codex-only scenario and the `scenario.harnesses` skip at line 82 without changing the count.
- `802c997` (E2E-1, #45) introduced the runner and the `N scenarios each` summary.

## Decisions (settled)

1. Per-harness counts, always: `PASSED: Claude Code, 43 scenarios; Codex, 44 scenarios; GitHub Copilot app, in-app-story-to-merge, N steps`, singular `1 scenario` (planner).
2. summ-zero-run (owner): refuse before starting, exit 2 with the usage text, naming each scenario and the harnesses it runs on. A run where at least one harness runs something passes and shows `0 scenarios` for the other.
3. `e2e/README.md:15` and the usage text are corrected in the same change (planner).
4. summ-before-after (owner): no comparison. summ-diagram (owner): no diagram.

## Risks

- A test that spawns real scenarios is slower; the plan spawns only reproduction 1 (one scripted Codex rig, about 7 s) to check main()'s wiring, plus reproduction 2 (no rig), and unit-tests pure helpers in a separate file so the spawn tests show red on the base.
- Guarding `main()` with `isMain` changes how `run.mjs` starts; CI and `affected-tests.mjs` run it as a script, so it still runs there. A Stryker mutant of the guard would run the whole suite inside a test process, so the guard line stays out of `--mutate`.
- `affected-tests.mjs` caches e2e by files read; adding `e2e/run.test.mjs` changes nothing it reads at runtime.
- Singular `1 scenario`: settled in the plan.
