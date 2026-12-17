# CPPROV-1: RUNBOOK lists the GitHub Copilot app as proven on Windows

Work item: original issue 320. Branch `story/cpprov-1-copilot-app-proven-row`, base `29508cd`. Spec: `docs/specs/story/cpprov-1-copilot-app-proven-row.md`.

Problem: skills/jarvis/RUNBOOK.md:32 reads "| GitHub Copilot app | Unproven: no story has run there yet | Unproven | Unproven |". The owner has since run two stories end to end in the GitHub Copilot app on Windows, on an Azure DevOps repository, through retro, and both merged, in December 2026.

Decision taken without a question: those runs meet the RUNBOOK.md:26 bar (worker starts, records progress, commits in its worktree, resumes after the owner answers a decision). A story cannot reach retro without the owner approving its plan and a worker resuming after that approval, so "through retro" covers the decision step. The owner reported the runs and filed the issue as proven. If the owner disagrees, the plan approval is the place to say so.

Changes (two files, nothing else):
1. skills/jarvis/RUNBOOK.md:32
   Before: | GitHub Copilot app | Unproven: no story has run there yet | Unproven | Unproven |
   After:  | GitHub Copilot app | Proven: two stories ran end to end through retro on an Azure DevOps repository in December 2026 | Unproven | Unproven |
2. command-center/proven-harnesses-docs.test.mjs:39: the pinned table row becomes the "After" line above. This is the red test: it fails on the base commit, where the runbook still says Unproven, and passes after change 1.

Unchanged, checked: RUNBOOK.md:26 (already "As of December 2026"), RUNBOOK.md:34 (about scripted tests, still true), RUNBOOK.md:42 (still true), README.md:99 (points to the section, restates nothing). git grep finds no other copy of the row outside docs/specs and docs/retros history. No ADR.

Privacy: the row names no organization, project, repository, person or work item; private-details.test.mjs runs in the gate.

Order: testing writes the red test change and confirms it fails with node --test command-center/proven-harnesses-docs.test.mjs; build edits RUNBOOK.md:32; quick gate node affected-tests.mjs (foreground); mutation covers 0 source lines (Markdown and a test only), so it is a recorded no-op; gitleaks on origin/main..HEAD; node e2e/run.mjs in publishing. Rebase onto origin/main before publishing (parallel WAKEFR-1 may edit the RUNBOOK Copilot section far below line 32).

Before-and-after: none (comparison false; nothing visible in the Command Center). Diagram: none.

Out of scope: RUNBOOK.md:227 on the Azure DevOps readiness reader having run only against a stand-in; ADOKEY-1 and ADOCI-1 own that area.

## Context pack

### Files and entry points

- `skills/jarvis/RUNBOOK.md:24-42`, section "## Proven harnesses and operating systems". Today, line 32 reads, word for word:
  `| GitHub Copilot app | Unproven: no story has run there yet | Unproven | Unproven |`
  The other rows: line 30 `| Claude Code | Proven | Unproven | Unproven |`; line 31 `| Codex | Unproven: ran one story end to end in November 2026 on an older version; not run live since the start path changed | Unproven | Unproven |`.
- `skills/jarvis/RUNBOOK.md:26` defines proven: "A harness and operating system pair is proven once a story, run by a model in that harness on that system, has gone the full loop: the worker starts, records its progress on the story, commits in its worktree, and resumes after the owner answers a decision. Scripted tests alone do not prove a pair. As of December 2026:". The date already says December 2026, so it needs no change.
- `skills/jarvis/RUNBOOK.md:42`: "A pair becomes proven when a story on it completes that loop; the story that proves it updates this table." Here a later story updates the table for two earlier ones; the sentence still reads true and needs no change.
- `command-center/proven-harnesses-docs.test.mjs:33-42` pins the whole table with `assert.deepEqual` on every `|` line of the section. Line 39 holds the Copilot row word for word. This is the only test that pins the row (`git grep "no story has run"` finds only RUNBOOK.md:32 and this test).
- Every copy of the stated fact: `git grep -n -i "no story has run"` and `git grep -n -i proven -- '*.md'` outside `docs/specs` and `docs/retros` find only RUNBOOK.md:32. `README.md:99` points to the section without restating the table ("Which harness and operating system pairs have run a real story...") and stays true. Older specs under `docs/specs/story/` are history and are not updated.
- `skills/jarvis/RUNBOOK.md:34` says "No scripted test starts a GitHub Copilot app worker; one scripted scenario runs the watch its extension starts..." That is about scripted tests, not live proof, and stays true; the test pins it at line 45.

### Rules that apply

- AGENTS.md: keep the repository free of organization, people, repository and work item names (`private-details.test.mjs` checks owner names and `PRIVATE_WORDS`). The new row names only "an Azure DevOps repository", per the kickoff.
- AGENTS.md: run `node affected-tests.mjs` before committing; it is the quick `test` gate. Source files carry no comments (the ratchet).
- ai-sdlc: a text-only story still gets a red test on the text it adds. The red test is the updated table assertion in `proven-harnesses-docs.test.mjs`, which fails on the base commit.
- ai-sdlc: when a story corrects a stated fact, list every copy. Only one copy exists (above).
- No gate or check mismatch: AGENTS.md names `node affected-tests.mjs` as the quick gate, matching the profile. AGENTS.md names `node e2e/run.mjs` as a final check in publishing, matching the profile.
- Team rule: reply to every pull request comment before resolving it.

### Commands

- Focused: `node --test command-center/proven-harnesses-docs.test.mjs`
- Quick gate (test): `node affected-tests.mjs` (foreground, wait for exit)
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- Mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`. The change touches only Markdown and a test file; there are no source lines to mutate, so mutation is expected to cover 0 lines.
- Final gate in publishing: `node e2e/run.mjs`, then the required pipeline "Tests" (`.github/workflows/test.yml`). The Actions billing block may refuse CI.
- Lint, typecheck, build, dependencies and static analysis are declined in the profile.

### Similar earlier changes

- `2c4bb3b` PROVEN-1 (#226) added the section, the table and `proven-harnesses-docs.test.mjs`.
- `d555232` (#232) last edited the test, for the Copilot app scripted-scenario sentence.
- The Codex row is the model for wording a row with its evidence: "<status>: ran ... in <month year> ...".

### Risks

- Unverified (source: issue #320 and the kickoff, from the owner's note): two stories ran end to end in the GitHub Copilot app on Windows through retro and both merged, in December 2026. The scout cannot reach those sessions. The definition at RUNBOOK.md:26 also requires the worker to resume after the owner answers a decision; "through retro" implies plan approval and later decisions, but neither source says so explicitly.
- Out of scope, possible follow-up: RUNBOOK.md:227 says the Azure DevOps readiness reader "has run only against a stand-in for `az`". Whether the owner's stories ran the readiness check against real Azure DevOps is unknown; parallel stories ADOKEY-1 (#319) and ADOCI-1 (#322) own that area.
- Parallel stories may edit other parts of RUNBOOK.md (WAKEFR-1, #321, the Copilot app section). A rebase onto main before publishing may conflict; the proven table is far from the Copilot section (line 85 onward).
- `install --check` and installed skills link to `C:/repos/software-factory`, not this worktree; irrelevant to a docs change.

## Proposed change (for the planner)

- RUNBOOK.md:32 becomes: `| GitHub Copilot app | Proven: two stories ran end to end through retro on an Azure DevOps repository in December 2026 | Unproven | Unproven |`
- `proven-harnesses-docs.test.mjs:39` asserts the same line.
- No other file changes. No ADR. Before-and-after and diagram: recommend none (not visible in the Command Center or card).
