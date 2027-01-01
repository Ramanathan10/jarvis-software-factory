# Ablation pre-registration

Written before any scored run. Base commit: 26c9035.

## Arms
Each run is a fresh one-commit repository with no remote or history, made from the base commit.
- A: the base commit unchanged.
- B: `AGENTS.md` replaced by `arms/domain.md`; `.agents/`, `docs/specs/` and `CONTRIBUTING.md` removed.
- C: `AGENTS.md` replaced by `arms/minimal.md`; every other `.md` file removed, including skills, ADRs and READMEs.

## Runs
Claude Code headless, `claude-sonnet-5-6`, effort medium, project settings only, no MCP, no auto memory, budget USD 5 and 25 minutes per run, 3 replicates per arm per task, interleaved. A run is rerun once only if it ends from an API or harness error before finishing; any other failure is scored as it stands.

## Tasks
`tasks.json` holds the exact prompts.

## Score, 0 to 10
- 6 times the fraction of the task's hidden probes that pass (`probe-note.mjs`, `probe-review.mjs`).
- 1 if the code tests in `tasks.json` `regression` all pass, else 0.
- 0 to 3 from a judge (Codex CLI, default model) that sees only the task and the diff, with every `.md` hunk removed and run IDs randomised: 1 correct beyond the happy path, 1 smallest clean change that follows the codebase's conventions, 1 tests that would catch a real regression.

## Prune rule
Per task, take the median of the three scores; average the two task medians.
1. Keep the text B adds over C only if B's average is at least 2.0 points above C's.
2. Keep the text A adds over the winner of 1 only if A's average is at least 2.0 points above it.
Text that fails is deleted. Shipped product skills under `skills/` are outside this rule: these tasks cannot exercise them.

## Amendment 1, after one unscored pilot, before any scored run
Probes and regression tests run on a fresh base tree with the run's diff applied (`AGENTS.md` hunks excluded), so a test that reads a removed document cannot fail an arm. Regression failures whose test name mentions the README are reported but not scored: arm C has no README to update. The pilot scored 9 of 10 on the smallest arm, so a ceiling is likely.
