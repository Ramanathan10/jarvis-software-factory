# Codex replication

The Claude cohort had 11 completed runs and seven HTTP 429s. This is a fresh cohort. Its scores decide pruning on their own. Preserve the Claude results as a partial comparison and do not fill Claude cells with Codex scores.

Use the same base commit, A/B/C text changes, tasks, hidden probes, regression checks, three runs per task and arm, 25-minute timeout, scoring weights and two-point threshold as in the original pre-registration. Run Codex CLI 0.180.0 with GPT-6.1 Terra at medium effort for all 18 runs. Score the redacted diffs using fresh GPT-6.2 Sol sessions in a read-only directory. Reject judge responses if they use tools or fail to return all three binary scores.

Use one clean Git snapshot, process scratch directory and ephemeral session per run. Disable user configuration, user skills, plugins, hooks, web search, memories and subagents. Keep repository skill discovery enabled. Codex enforces a workspace-write sandbox. The Claude CLI dollar limit has no direct Codex equivalent. Record token use for each completed turn.

The setup canary checked that local instructions and a local skill appeared without user skills, and a write canary checked that the Windows sandbox allowed a workspace write. These canaries use separate repositories and are excluded from the scored cohort.

API and harness errors may be retried once with the same arm, task and model in a new snapshot, preserving both attempts. Leave the score unavailable if the retry cannot complete. Apply the prune rule only when all per-task medians are available. The two store-related tasks cannot measure workflows in shipped product skills. The original exclusion for these skills applies to this cohort too.
