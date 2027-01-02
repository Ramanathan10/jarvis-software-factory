# Architecture decision records

Each record explains one decision the code cannot show by itself. Code in this repository carries no comments (0001); when you need a reason, look here, and when you make a decision a reader would not guess, add a record.

| No. | Decision |
|---|---|
| [0001](0001-code-carries-no-comments.md) | Code carries no comments; the reasons behind it live in ADRs |
| [0002](0002-decisions-reach-a-worker-through-the-daemon.md) | The owner's decisions reach a worker only through the daemon, one turn per session at a time |
| [0003](0003-the-daemon-watches-every-worker-turn.md) | The daemon watches every worker turn and records how it ended |
| [0004](0004-how-a-worker-program-is-started.md) | A worker's program runs detached, is watched for ten seconds, and is never started through a shell |
| [0005](0005-each-agent-harness-is-one-row.md) | Each agent harness is one row in one table |
| [0006](0006-a-worker-model-is-read-from-the-harness-record.md) | The model a worker ran on is read from the harness's own record, not stored |
| [0007](0007-one-phase-table-drives-lanes-and-model-tiers.md) | One phase table drives the dashboards' lanes and each phase's model tier |
| [0008](0008-install-links-skills-and-copies-only-when-needed.md) | Skills are linked where a harness allows, copied where it does not, and nothing of yours is deleted |
| [0009](0009-entry-points-compare-real-paths.md) | Entry points compare real paths, and skill scripts stand alone |
| [0010](0010-the-dashboards-build-every-node.md) | The dashboards build every node themselves and never render a bare count |
| [0011](0011-badges-role-colors-and-notifications.md) | Badges, role colours and notifications show state without relying on motion or a second look |
| [0012](0012-jarvis-is-woken-only-for-news.md) | Jarvis is woken only for news, by a background wait that ends |
| [0013](0013-readiness-checks-only-read.md) | Readiness checks only read the tracker, and decide from a snapshot |
| [0014](0014-what-preflight-treats-as-a-problem.md) | What preflight treats as a problem, and where a repository's settings live |
| [0015](0015-model-checks-for-delivery-and-lifecycle.md) | Exhaustive model checks guard decision delivery and the story lifecycle |
| [0016](0016-private-details-are-found-without-being-written-down.md) | Private details are found without being written into the repository |
| [0017](0017-existing-story-databases-stay-where-they-are.md) | Existing story databases stay where they are, and the store holds its file open |
| [0018](0018-approved-plans-start-an-independent-test-worker.md) | Approved plans start an independent test author in the originating harness |
| [0019](0019-a-background-jarvis-session-is-woken-for-news.md) | A background Jarvis session is woken for news, so a story never waits on a chat |
| [0020](0020-pr-review-is-a-detour-run-by-hawkeye.md) | PR review is a detour phase run by Hawkeye, and the poller only reads GitHub |
| [0021](0021-the-command-center-clears-shipped-stories.md) | The Command Center archives shipped stories and clears them itself, with fixed checks |
| [0022](0022-end-to-end-checks-run-scripted-workers.md) | End-to-end checks run scripted workers and a scripted Jarvis, with no model |
| [0023](0023-a-decision-goes-to-the-worker-assigned-when-it-is-delivered.md) | A decision goes to the worker assigned when it is delivered |
| [0024](0024-a-story-with-nobody-working-on-it-wakes-jarvis-once.md) | A story with nobody working on it wakes Jarvis once per idle spell, then asks the owner |
| [0025](0025-the-azure-reader-validates-instead-of-escaping.md) | The Azure DevOps reader validates what it sends to `az` instead of escaping it |
| [0026](0026-hawkeye-opens-the-pull-request.md) | Hawkeye opens the pull request |
| [0027](0027-a-sent-decision-is-released-when-its-turn-ends.md) | A sent decision is released when its turn ends, so a failed turn no longer blocks redelivery |
| [0028](0028-start-up-delivers-waiting-decisions-to-every-staffed-story.md) | Start-up delivers waiting decisions to every staffed story |
| [0029](0029-maintainer-skills-live-in-agents-skills.md) | Maintainer skills live in .agents/skills, where Codex and Copilot find them |
| [0030](0030-the-watcher-runs-az-with-equals-in-its-safe-set.md) | The watcher runs `az` with `=` in its safe set |
| [0031](0031-a-worker-is-assigned-before-its-program-starts.md) | A worker is assigned before its program starts, and a start that fails after the spawn stops the program |
| [0032](0032-the-tests-workflow-raises-the-node-heap.md) | The Tests workflow raises the Node heap to 4 GB |
| [0033](0033-the-command-center-accepts-localhost.md) | The Command Center accepts localhost as well as 127.0.0.1 |
| [0034](0034-a-worker-turn-that-ends-without-a-phase-change-wakes-jarvis-once.md) | A worker turn that ends without a phase change wakes Jarvis once, then the owner |
| [0035](0035-the-openclaw-hook-adds-its-reminder-to-every-bootstrap.md) | The OpenClaw hook adds its reminder to every bootstrap |
| [0036](0036-a-worker-keeps-one-recorded-turn-and-a-released-turn-records-its-end.md) | A worker keeps one recorded turn, and a released turn records its end |
| [0037](0037-a-release-holds-the-wake-while-the-released-turn-runs.md) | A release holds the wake while the released turn runs |
| [0038](0038-a-merged-retro-waits-in-lessons-for-its-lesson-prs.md) | A merged retro waits in lessons for its lesson PRs |
| [0039](0039-a-story-shows-where-its-time-went.md) | A story shows where its time went |
| [0040](0040-tests-run-only-when-a-file-they-read-changed.md) | A test file runs only when a file it read has changed |
| [0041](0041-heavy-runs-share-two-slots-on-a-machine.md) | Heavy runs share two slots on a machine |
| [0042](0042-start-and-deliver-reply-queued-behind-a-running-turn.md) | `start` and `deliver` reply `queued` at once while a turn of the story runs |
| [0043](0043-the-copilot-extension-is-tested-against-a-stub-sdk.md) | The Copilot extension is tested against a stub SDK and reports that it told the coordinator |
| [0044](0044-a-worker-program-installed-by-npm-starts-from-its-shims-target.md) | A worker program installed by npm starts from its shim's target |
| [0045](0045-phase-8-is-its-own-pull-request-skill.md) | Phase 8 is its own `pull-request` skill |
| [0046](0046-the-store-refuses-unknown-event-fields.md) | The store refuses an event field it does not know |
| [0047](0047-the-staged-demo-reuses-the-end-to-end-rig.md) | The staged demo reuses the end-to-end rig and records the pull request itself |
| [0048](0048-a-question-can-be-withdrawn-without-an-answer.md) | A question can be withdrawn without an answer |
| [0049](0049-a-lesson-pr-comment-asks-the-owner.md) | A lesson PR comment asks the owner |
| [0050](0050-in-app-wakes-wait-for-an-idle-chat.md) | In-app wakes wait for an idle chat |
| [0051](0051-the-last-mutation-pass-is-a-git-ref-in-the-worktree.md) | The last mutation pass is a git ref in the worktree |
| [0052](0052-a-legacy-azure-devops-section-moves-only-on-the-owners-yes.md) | A legacy Azure DevOps section moves only on the owner's yes |
| [0053](0053-in-app-wakes-are-never-queued-behind-a-turn.md) | In-app wakes are never queued behind a turn |
| [0054](0054-stage-results-are-kept-on-the-event-that-ends-the-stage.md) | Stage results are kept on the event that ends the stage |
| [0055](0055-the-story-window-shows-outcomes-and-what-each-agent-said.md) | The story window shows outcomes and what each agent said |
| [0056](0056-the-story-window-has-one-plan-stage.md) | The story window has one Plan stage |
| [0057](0057-pull-requests-show-captures-uploaded-with-gh.md) | Pull requests show captures uploaded with gh |
| [0058](0058-the-console-shows-a-storys-changes-from-local-git.md) | The console shows a story's changes from local git |
| [0059](0059-claude-code-workers-start-with-the-tools-a-story-uses.md) | Claude Code workers start with the tools a story uses |
| [0060](0060-the-ai-sdlc-skill-stays-one-file.md) | The `ai-sdlc` skill stays one file, and each kickoff names the sections to read |
| [0061](0061-the-store-holds-the-review-round-limit.md) | The store holds the review round limit |
| [0062](0062-workers-have-full-control-by-default-and-setup-asks-less.md) | Workers have full control by default, and setup asks less |
| [0063](0063-the-store-refuses-a-gates-handoff-with-failed-tests.md) | The store refuses a gates handoff with failed tests |
| [0064](0064-the-tests-workflow-runs-on-windows-and-linux.md) | The Tests workflow runs on Windows and Linux |
| [0065](0065-publishing-runs-the-affected-final-checks.md) | Publishing runs the affected final checks |
| [0066](0066-scouting-is-the-first-step-of-planning.md) | Scouting is the first step of planning, in the planner's session |
| [0067](0067-a-new-assignment-starts-a-new-session.md) | A new worker assignment starts a new session |
| [0068](0068-the-mode-answer-sets-the-mode-and-approval-locks-it.md) | The mode answer sets the mode, and approval locks it |
| [0069](0069-a-profile-can-replace-a-phase-skill.md) | A profile can replace a phase skill |
| [0070](0070-a-stage-summary-is-recorded-on-the-event-that-ends-it.md) | A stage summary is recorded on the event that ends it |
| [0071](0071-a-sent-back-thread-owes-a-reply.md) | A sent-back thread owes a reply |
| [0072](0072-the-command-center-follows-checks-left-running-at-a-merge.md) | The Command Center follows checks left running at a merge |
