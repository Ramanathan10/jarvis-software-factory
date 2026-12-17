# PROVEN-1: The runbook says which harness and operating system pairs have run a real story, and what to expect on the rest

Work item: #21 (with the two criteria it took over from #24). Branch `story/proven-1-runbook-states-proven-harnesses`, base `eca4d3d`. Spec: `docs/specs/story/proven-1-runbook-states-proven-harnesses.md`.

## Problem

The factory says stories run in Claude Code, Codex and the GitHub Copilot app, on any operating system, but nothing says which of those pairs has actually run a story with a model. Only Claude Code on Windows has run many. An owner on Codex, macOS or Linux is the first tester and finds out mid-story. Issue #21 also says Codex's "first turn never finished"; a later Codex story on Windows did finish its turns, on an older version.

## Settled decisions

1. No Codex run in this story; Codex stays unproven and its proof criteria move to a new issue. Owner, in the Jarvis chat ("Skip Codex").
2. No macOS or Linux run; that criterion moves to the same new issue. Owner, in the Jarvis chat ("No Linux proof").
3. One new issue carries every moved criterion, including the two #24 criteria. Jarvis files it after approval and before publishing. Story brief.
4. Codex on Windows reads "Unproven" with its history: ran one story end to end in November 2026 on an older version; not run live since the start path changed. Owner, `codex-wording`.
5. The statement lives in a new runbook section, "Proven harnesses and operating systems", before "Harnesses driven from the command line", with one README sentence at the end of Install pointing to it; AGENTS.md is unchanged. Owner, `where-stated`.
6. "Proven" means what #21's first criterion describes: a story run by a model in that harness on that system starts, records its progress on the story, commits in its worktree, and resumes after the owner answers a decision. Planner's reading of the issue, not asked; overrule in review if wrong.
7. The new issue covers the pairs #21 named (Codex, and Claude Code on macOS or Linux) and nothing more. A story run in the GitHub Copilot app is named in its Out of scope as having no issue yet. Planner's choice, not asked, because the owner moved only #21's criteria; overrule in review to add a criterion.
8. No repository name or PR number from the November 2026 Codex story appears in the repository, the new issue or the PR. Shared-repo rule (AGENTS.md).
9. Before-and-after: none. Architecture diagram: none. Cross-model review off. Story brief.

## Design

### skills/jarvis/RUNBOOK.md

A new section, `## Proven harnesses and operating systems`, between the intro's "It prints" table and `## Harnesses driven from the command line`. It touches neither the Azure DevOps sentence (ADO-1) nor the Copilot section (FIRSTRUN-1). Text:

> A harness and operating system pair is proven once a story, run by a model in that harness on that system, has gone the full loop: the worker starts, records its progress on the story, commits in its worktree, and resumes after the owner answers a decision. Scripted tests alone do not prove a pair. As of December 2026:
>
> | Harness | Windows | macOS | Linux |
> |---|---|---|---|
> | Claude Code | Proven | Unproven | Unproven |
> | Codex | Unproven: ran one story end to end in November 2026 on an older version; not run live since the start path changed | Unproven | Unproven |
> | GitHub Copilot app | Unproven: no story has run there yet | Unproven | Unproven |
>
> For Claude Code and Codex, the Command Center, the story store and the worker start path are tested on every operating system: the Tests workflow runs every test and the scripted end-to-end scenarios, which start workers through both harness rows without a model, on Windows, macOS and Linux for each pull request when GitHub Actions runs. No scripted test starts a GitHub Copilot app worker, and no test covers a real model session on any pair: its sign-in, its sandbox, its usage limits and how it runs the worker's commands.
>
> On an unproven pair, expect to be the first to try it. Start with a small story and watch its first worker turn on the board. In Claude Code or Codex, a sign-in, model or argument problem makes the start call fail within ten seconds and print the program's last lines; a turn that fails later is recorded on the story as a `turn-ended` event with its log. Open an issue with that output, the harness and the operating system.
>
> In Codex, check before the first story that your account can use each model the profile names for Codex, by running one short Codex prompt with it: `node <harnesses> models codex` lists the models Codex knows, not the ones your account may use. In the November 2026 story the account refused the profile's models and usage limits ended several worker turns.
>
> Whether a Codex Jarvis chat wakes on its own when a worker's turn ends is not known. The design does not rely on it: the daemon wakes the story's background Jarvis in the story's harness (see "Background Jarvis"), and the Jarvis chat reads the console feed at the start of each turn. In the November 2026 Codex story, on that older version, the background Jarvis woke on a worker's release and staffed the next role; that has not been seen on the current version.
>
> A pair becomes proven when a story on it completes that loop; the story that proves it updates this table.

Cursor is left out: README "Install" already says stories cannot run there.

### README.md

One sentence at the end of "Install", after the paragraph that starts "Then restart the harness": "Which harness and operating system pairs have run a real story, and what to expect on one that has not, is in the [factory runbook](skills/jarvis/RUNBOOK.md#proven-harnesses-and-operating-systems)."

### command-center/proven-harnesses-docs.test.mjs (new)

Follows `stalled-turn-docs.test.mjs`: reads the files and checks with `includes` and `indexOf`. Each paragraph and table row of the new section is pinned whole, so a dropped clause fails. One test per acceptance criterion it covers, named by what it guards. No comments.

### docs/specs/story/proven-1-runbook-states-proven-harnesses.md (new)

This plan with the context pack appended, first commit after approval.

### New issue (Jarvis files after approval, before publishing)

Title: "Codex, and Claude Code on macOS or Linux, run a real story on the current version"

Body:

> ## User story
> As an owner choosing a harness, I want the harness and operating system I use to have run a real story on the current factory version, so that I do not discover a broken path halfway through my own work.
>
> ## Where things stand
> The factory runbook's "Proven harnesses and operating systems" section lists what has run. Claude Code on Windows has run many stories end to end. Codex on Windows ran one story end to end in November 2026, on an older version: its turns finished, it committed, it resumed after owner answers, and its pull request merged; usage limits and model access broke several turns. The Codex start path has changed since without a live run. Nothing has run with a model on macOS or Linux.
>
> #21 said Codex's first turn never finished; that was before the November 2026 story, whose turns did finish.
>
> ## Acceptance criteria
> - [ ] A real Codex session on the current version completes a turn, records its progress on the story, commits in its worktree, and resumes after the owner answers a decision.
> - [ ] Anything Codex's sandbox prevents is either fixed or stated plainly in the runbook, with what the owner should do about it.
> - [ ] The same full loop has been seen working in Claude Code on macOS or Linux.
> - [ ] It is known, and written in the runbook, whether a Codex Jarvis chat wakes when a worker's turn ends. (The runbook says today that it is not known.)
> - [ ] In a harness where the chat does not wake, Jarvis still learns of a finished turn promptly, without the owner prompting it. (The background Jarvis did this in Codex in November 2026 on an older version; confirm it on the current version.)
> - [ ] The runbook's proven table is updated for each pair proven.
>
> ## Out of scope
> - Cursor workers: stories cannot run in Cursor, and no issue is open for it.
> - Starting sessions from an npm install on Windows: done in #22.
> - A story run in the GitHub Copilot app: no issue yet. #161 checks its install, not a story run.
>
> ## Notes
> Moved from #21 (its first three criteria) and #24 (its two wake criteria, by way of #21).

## Acceptance criteria

1. `skills/jarvis/RUNBOOK.md` has the heading `## Proven harnesses and operating systems`, after the "It prints" table and before `## Harnesses driven from the command line`.
2. The section contains, whole, the definition paragraph quoted in Design.
3. The section contains the three table rows exactly as quoted in Design, every cell included.
4. The section contains, whole, the paragraph on what is tested ("For Claude Code and Codex, ...") and the paragraph on what to expect ("On an unproven pair, ...").
5. The section contains, whole, the Codex model-access paragraph.
6. The section contains, whole, the Codex chat-wake paragraph, including "is not known" and "that has not been seen on the current version".
7. The section contains "A pair becomes proven when a story on it completes that loop; the story that proves it updates this table."
8. `README.md` contains the pointer sentence quoted in Design, after "Then restart the harness" and before `## State and the profile`, and its anchor `#proven-harnesses-and-operating-systems` matches the runbook heading.
9. `AGENTS.md` is unchanged.
10. Neither the November 2026 story's repository name nor its PR number appears in the branch's diff, the new issue or the PR body.
11. The PR description lists #21's four criteria and #24's two. For #21's fourth: met. For "it is known, and written in the runbook, whether a Codex chat wakes": the runbook now records "not known"; finding it out moved to the new issue. Every other criterion: moved to the new issue, by its number.

## Test level

Docs test, the repository's pattern for text-only stories. Write `command-center/proven-harnesses-docs.test.mjs` first, covering criteria 1 to 8, with position checks by `indexOf` for 1 and 8. It is red on `eca4d3d`, because none of the text exists.

- Criterion 9: `git diff origin/main -- AGENTS.md` is empty.
- Criterion 10: `private-details.test.mjs` does not cover it (it checks owner names and `PRIVATE_WORDS`). Before publishing, `git grep -i` for the repository name and `git diff origin/main | grep` for its PR number, both empty; the publisher checks the issue and PR bodies the same way. The name comes from the context pack, never from the repository.
- Criterion 11: checked at publishing against the filed issue's number.
- Focused: `node --test command-center/proven-harnesses-docs.test.mjs`
- Full: `node affected-tests.mjs --e2e`; `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: no production file changes, so Stryker does not apply; each pinned passage is deleted by hand once and the test must fail.

## Run decisions

Before-and-after: none (`comparison: false`). Architecture diagram: none.

## Out of scope

Any Codex, macOS or Linux run, and the criteria that need one (moved to the new issue). A Copilot app story run. Cursor workers. The Azure DevOps text (ADO-1) and the Copilot install check (FIRSTRUN-1). Whichever of PROVEN-1 and ADO-1 publishes second rebases onto the first; merge by squash or rebase only.

## Plan critique

Cross-model review is off for this run, so no second provider reviewed the plan. Two Claude seats reviewed the same packet separately. Changes made:

1. Both: the failure advice said a failed turn is always a `turn-ended`; a start that fails in its first ten seconds prints its error instead and records none (runbook "The start call watches..."). Fixed.
2. Both: "the worker start path is still tested" covered the Copilot app, which no scripted test starts and which records no daemon turn events. Now limited to Claude Code and Codex.
3. Both: `private-details.test.mjs` cannot catch the other repository's name or PR number. Criterion 10 now has its own grep.
4. Both: the CI claim is now conditional on GitHub Actions running.
5. Seat A: the new issue reused #21's exact title, and cited #20 (deleted) and #22 (closed). New title; out-of-scope lines corrected.
6. Seat A: criterion 11 had the Codex-wake criterion both met and moved. Now split.
7. Seat B: the Cursor sentence restated README "Install". Dropped.
8. Seat B: criteria 4 and 6 did not pin exact text, and README position was untested. Each paragraph is now pinned whole, with an `indexOf` position check.
9. Seat B: "It does not need to" overstated the November evidence. Now says the design does not rely on it and the wake has not been seen on the current version; the issue says the same.
10. Seat B: the Copilot app is unproven with no issue to prove it. Named in the new issue's Out of scope (decision 7).
11. Seat B: criterion 11 needs the issue's number. The issue is filed before publishing.

## Context pack

### Files and entry points

- `skills/jarvis/RUNBOOK.md` (factory runbook). Intro and harness table lines 1-22; "Harnesses driven from the command line" line 24; "GitHub Copilot app" line 65. No statement today of which harness/OS pairs are proven. ADO-1 (#28) edits this file in parallel; keep to a section of our own.
- `README.md` "Install" lines 78-97: "run one command, on any operating system" (line 80); harness list (line 90). No proven/unproven statement. The former "Known gaps" list was removed earlier (issue #21 notes).
- `AGENTS.md:15`: "Tell them stories run in Claude Code, Codex or the GitHub Copilot app." Restates harness support; may need a pointer if the plan qualifies support.
- `install.mjs:194`: installer message "stories run in a harness that can start workers" (does not name harnesses; no change needed).
- `adapters/harnesses.mjs`: one row per harness (`workers: 'command-line' | 'in-app' | 'none'`).
- `.github/workflows/test.yml`: the three-OS matrix.
- Doc tests that pin runbook sentences: `command-center/*-docs.test.mjs` (e.g. `stalled-turn-docs.test.mjs`, `ci-failure-docs.test.mjs`) read RUNBOOK/README text with `includes`. This is the repository's pattern for a docs-only acceptance test.

**What the evidence says today**

| Harness and OS | Real model-driven story evidence | Source |
|---|---|---|
| Claude Code on Windows | Proven. 89 stories closed in the live store, 64 with a merged PR, across every phase including resume after an owner decision, background Jarvis wakes, and lessons. | Live store `~/.ai-sdlc/console/jarvis-missions.sqlite`, all stories `harness: "Claude Code"` |
| Codex on Windows | One full story: HOME-2 (another repository, 2026-11-23 to 11-24). Daemon-started Codex workers ran scout, planning (questions answered, worker resumed: seqs 215-223), testing, building, gates, mutation, review, diagram, publishing; committed in a Codex worktree; its PR merged (seq 1000). The background Jarvis ran in Codex and woke on a worker's release and staffed the next role (seqs 879-883). Problems seen: usage limits ended four worker turns; the ChatGPT account refused the profile's models (background Jarvis failed 8 times, seqs 812-845); one tester ran "in native Codex" outside the daemon (seq 815). Nothing live in Codex since: the owner's standing rule bars Codex stories (WIN-1 seq 10628: "A live Codex turn is barred by your standing rule"). Codex start code has changed since (LAUNCH-1 provisional assignment and session-id handling, WIN-1 npm route, STDIN-1, CODEXQ-1), none run live. | Backup `~/.ai-sdlc/console/backup-20261124-151932/jarvis-missions.sqlite`, events table, story HOME-2; dump saved as `scout/home-2-codex-events.txt` |
| GitHub Copilot app | No story has ever been recorded with harness "GitHub Copilot app" in the live store or any backup. The extension's loading is covered by automated tests (CPX-1, #176). The by-hand check that the app picks up the install is #161, open; FIRSTRUN-1 runs it in parallel now. | Live store, backups, `gh` search |
| Claude Code on macOS or Linux | Never run with a model. CI's Tests workflow runs `node --test` and `node e2e/run.mjs` (scripted workers for both the Claude Code and Codex rows, no model) on windows-latest, macos-latest and ubuntu-latest (`.github/workflows/test.yml`; ADR 0022; `e2e/README.md:20`). Several PRs record green runs on all three (e.g. MODELS-1 run 45348058261). CI is now often refused by an Actions billing block, so recent heads have no macOS/Linux result (REC-1, SRVT-1, BADGE-1). Claude Code is not installed in WSL here. | Store events, workflow file |
| Codex on macOS or Linux | Never run with a model; scripted e2e only, as above. | Same |
| Cursor | Skills only; `workers: 'none'` in `adapters/harnesses.mjs:75`; installer says stories cannot run there. | `install.mjs:194` |

**Does a Codex chat wake when a worker turn ends? (#24 criteria now on #21)**

- The question is partly overtaken by design. Since WAKE-1 (#41) and IDLE-1 (#74), the Jarvis chat does not need to wake: the daemon wakes a background Jarvis session in the story's harness (`skills/jarvis/RUNBOOK.md` "Report an idle worker" row and "Background Jarvis"; "The Jarvis chat runs no background `wait-any` here; at the start of each turn it reads the console feed"). That covers the second #24 criterion ("Jarvis still learns of a finished turn promptly") for command-line harnesses.
- Evidence that the background Jarvis wakes in Codex: HOME-2 seqs 879 `release-worker` -> 880 `jarvis-woken` -> 881 `jarvis-turn-started` -> 882 `handoff` by jarvis -> 883 `assign-worker`, within 70 s, on 2026-11-24. Nine successful Codex Jarvis turns in that story.
- Whether an interactive Codex chat (the owner's Jarvis chat) itself wakes when a worker's turn ends: no evidence either way. Unknown.

### Rules that apply

- `AGENTS.md`: no personal or real work details (organization, people, repository names) in the shared repo. The evidence comes from another repository: the runbook must describe it without the repository name (for example "one story in another repository, November 2026"). `private-details.test.mjs` guards owner names and `PRIVATE_WORDS`.
- `AGENTS.md`: every harness is described once in the factory runbook; keep one statement of each rule (ai-sdlc phase 1). A proven/unproven table belongs in one place (the runbook) with README pointing to it, or the reverse, not both.
- Source files carry no comments (comment ratchet); a new `*.test.mjs` adds none.
- ADR only if the change needs a reason the code cannot show; take the next free number at publish time (last today: 0047).
- Gates: `node affected-tests.mjs --e2e`, gitleaks on `origin/main..HEAD`. Mutation: docs-only story changes no production file, so the mutation gate is not applicable; a docs test added is checked by reverting the guarded passage by hand.
- Merges by squash or rebase only; second of PROVEN-1/ADO-1 to publish rebases onto the first.
- Spec at `docs/specs/story/proven-1-runbook-states-proven-harnesses.md`, first commit after approval.

### Commands

- Focused: `node --test command-center/<new>-docs.test.mjs`
- Full gate: `node affected-tests.mjs --e2e` (foreground, or detached and waited for).
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Evidence queries (read-only `node:sqlite`): `scout/q.mjs <db>` (stories by harness), `scout/story.mjs <db> <id>` (event list), `scout/grep.mjs <db> <regex>` under this story folder.

### Similar earlier changes

- INST-2 (#168): added the installer's "Stories cannot run in" message and the AGENTS.md line 15 wording.
- WAKE-1 (#41), IDLE-1 (#74): background Jarvis; closed #24 by moving its Codex criteria to #21.
- CPX-1 (#176): Copilot extension tests. WIN-1 (#183): npm-installed Claude Code/Codex on Windows, no live Codex turn.
- `*-docs.test.mjs` stories (STALL, CLOSEDQ, RBMG): docs sentence pinned by a test.

### Risks

- **Conflict with the owner's choice.** The owner chose "Skip Codex ... the runbook says Codex is unproven". The store shows Codex on Windows ran one full story to a merged PR (HOME-2), on an older factory version, with usage-limit and model-access failures, and nothing live since. Calling Codex simply "unproven" would understate that; calling it "proven" would overstate it, since the Codex start path has changed four times since without a live run. The planner should put the wording to the owner (recommend: "ran one story end to end on Windows in November 2026; not run live since the start path changed; treat as unproven on the current version").
- **Copilot app.** The kickoff suggests the Copilot app may have real evidence; the store has none. FIRSTRUN-1 may produce an install check during this story, but an install check is not a story run. Wording must not claim stories have run there.
- **Parallel edit of RUNBOOK.md by ADO-1.** Put the new text in its own section to keep the rebase trivial.
- **Private details.** HOME-2's repository and PR number must not appear in the shared repo; the PR description may cite the issue only.
- **Facts that go stale.** A table of proven pairs is a claim with a date. Say "as of" with the factory version or date, and say how a pair becomes proven (a real story merged on that pair), so a later story can update it.
- **CI billing block.** CI may not run on the PR; run gates locally and say so.
