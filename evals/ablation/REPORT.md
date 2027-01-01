# Agent instruction ablation

## Inventory

The pinned baseline has 314 tracked text files totaling 3,576,021 Git blob bytes. There are no tracked Cursor rules. The inventory generator records paths, sizes, source line ranges and claim classifications. The 57 root claims were reviewed individually. Other classifications are provisional and do not prove that a passage is redundant.

| Category | Files | Bytes |
| --- | ---: | ---: |
| Root instructions | 1 | 13,374 |
| Skills, references and metadata | 108 | 1,190,366 |
| Architecture records and index | 69 | 182,742 |
| Story specs | 122 | 2,089,736 |
| Other documentation | 14 | 99,803 |

## Design

The Claude cohort produced 11 completed patches and seven HTTP 429 errors. A fresh 18-run Codex cohort used GPT-6.1 Terra for all three arms and GPT-6.2 Sol for blinded judging. Each arm ran three replicates on each task. The commands, two-point retention rule and scope are in the [original protocol](PREREGISTRATION.md) and [Codex replication](CODEX-PREREGISTRATION.md).

The snapshots used one local commit each and had identical non-Markdown blobs across arms. Windows restaged two executable helper files with identical normal-file modes in all arms. Grading applied each candidate patch to the same full baseline and measured the result with hidden probes, existing regressions and a blinded source diff. Root instructions were discovered at startup. Recorded shell reads and search excerpts are counted separately from startup context.

The tasks exercised an optional answer note in the existing decision flow and the earliest review timestamp for old and new story snapshots. This design covers store maintenance. Product workflows such as setup and publishing require their own tasks to measure how much their operating instructions help.

## Scores and transcript audit

| Arm | Answer note, three scores | First review, three scores | Mean of task medians |
| --- | --- | --- | ---: |
| A, full | 9, 8, 8 | 10, 10, 10 | 9.0 |
| B, domain | 9, 9, 9 | 10, 10, 10 | 9.5 |
| C, minimal | 10, 9, 10 | 10, 10, 10 | 10.0 |

All 18 patches passed their hidden probes, for 126 passing probe cases across the two tasks. Arm C wins the preregistered rule. Implementation time medians for A, B and C were 2.2, 1.6 and 1.8 minutes for the note, and 1.3, 0.8 and 0.8 minutes for the review. Median uncached input for the note was 38,637, 35,347 and 34,642 tokens across A, B and C. The review medians were 21,566, 23,112 and 21,642. These totals include conversation and tool results.

All six full-context runs opened the lifecycle guide. One also opened the delivery guide. No run opened the comment-sweep guide or a historical story spec. A and B surfaced excerpts from the console README in search output. B also surfaced excerpts from the end-to-end README. The per-file scorecard lists 312 baseline files without an observed open in A. The root instructions count as startup context even without a tool read. The audit found no evidence of an out-of-checkout document read, cross-arm access or use of outside tools.

Two full-context patches added Hold-path tests. Two domain-guidance patches changed scripted HTTP scenarios. These checks expanded coverage around the decision flow. The independent route probe and existing code tests carried most of the observed correctness signal. The experiment estimates the effect of three bundles. Measuring individual passages would require separate arms.

## Additional probes

The post-hoc HTTP test checked a rejected origin, an overlong note, an invalid answer leaving the story intact, and an accepted answer whose history shows both the answer and note even when the caller supplies its own detail. All nine answer-note patches passed. The scorecard keeps the preregistered judge scores, including two deductions for behavior that passed these additional probes. The existing field-contract tests caught patches that added the note while leaving the event contract fixture stale.

## Repository changes

- Reduced the root instructions from 13,374 to 1,010 bytes and capped them at 1,200 bytes in CI. The short root covers installer consent, the local test gate, regression evidence, owned cleanup and vetting imported skills. The merge from main preserves the phase-4 gate rule. Installer output now carries the specific recovery command and restart details.
- Removed three maintainer skills and 122 historical story specs from the working tree. Git history retains the previous material. Executable model, replay, route and workflow checks provide the runtime coverage. Test edits remove assertions about retired prose while continuing to validate new story spec paths and portability.
- Added CI guards for direct process signals, shared temporary folder globs, package imports and direct dependencies on harness-specific adapters. Existing process cleanup exceptions are bounded by their current counts.
- Trimmed duplicated contributor text. Published user procedures and architecture rationale have audiences and use cases outside these two store tasks.
