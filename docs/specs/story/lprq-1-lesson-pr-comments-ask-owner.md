# LPRQ-1: A comment on a lesson PR reaches the owner as a question before the worker acts on it

Work item: #236. Branch `story/lprq-1-lesson-pr-comments-ask-owner`, base `2c6215e`. Spec: `docs/specs/story/lprq-1-lesson-pr-comments-ask-owner.md`.

## Problem

In `lessons`, a review comment on a lesson PR wakes Jarvis, who staffs a retro worker that fixes or replies, resolves the thread and releases. The owner never sees a question (RUNBOOK:167, BACKGROUND:11, ai-sdlc:160). On the story's own PR, PR review asks the owner about every finding first. Lesson PR titles also follow no format, so the owner cannot tell at a glance which story a lesson PR came from.

## Settled decisions

1. Reuse "PR review" in `skills/pull-request/SKILL.md` for a lesson PR, with one added paragraph for the differences; no new flow (Jarvis kickoff; planner).
2. Question ids on a lesson PR are `lpr-<lesson PR number>-<pass>-<n>`, not `pr-<pass>-<n>`; the worker takes the next pass from the `lpr-` questions already on the story, so a later worker never reuses an id, and the id names the PR it is about. The store refuses `pr-` ids once the merge is recorded (MRGQ-1), and every lesson PR exists only after it. So no store, `roles.mjs`, lifecycle-model or Jarvis-phase-table change, and the MRGQ-1 rule and its pinned sentences stay (planner). A throwaway store run in `lessons` accepted every write this flow needs: an `lpr`-style `question`, `answer`, `artifact`, the worker's and Jarvis's `withdraw-question`, a second `question` after an answer, `activity` with `posted`, `release-worker`; the closing `handoff` was refused while a question was open.
3. Failed checks and conflicts on a lesson PR keep today's handling: the retro worker fixes them without asking (planner, the issue's default). They are not review findings; PR review already sends checks elsewhere.
4. A comment, failed check or conflict on a lesson PR observed while a lesson worker is assigned: Jarvis acks it and starts no one only when, at Jarvis's turn, that worker is still assigned, its turn has ended and one of its `lpr-` questions is open, because the worker reads every open lesson PR again (feedback, checks and merge state) before it releases. Otherwise Jarvis leaves the event unacked until the worker's turn ends; once the worker has released, Jarvis staffs a new retro worker for it as today. A lesson observation marks its review keys seen when recorded, so the watcher never raises that comment again: the event in hand is the only notice (planner, from the plan critique).
5. A lesson PR that merges or closes while one of its `lpr-<number>-` questions is open: Jarvis records `withdraw-question` for each, its `detail` saying the lesson PR merged (or closed). It then releases the lesson worker only when no `lpr-` question stays open on the story; otherwise the worker stays assigned for the remaining answers. A moot question never holds the closing `handoff`. A close unmerged still asks the owner to close the story or keep waiting (planner).
6. Bot and human comments are both asked about, grouped as PR review step 4 says (planner).
7. An answer that asks for more than a small fix: the worker replies in each thread it covers that the change becomes a follow-up story, resolves the thread, leaves the lesson PR as it is, and names the follow-up story in its `release-worker` detail. Jarvis reports it when it checks that release, while the release is the news in hand (the handover shows only the last 10 events, so the closing turn may not see it): chat Jarvis tells the owner; background Jarvis, for whom anything for the owner is a console question, records a question naming the follow-up and its lesson PR with the options Seen (recommended) and Talk it over in chat (owner, lprq-bigger-fix: "Reply and name a follow-up story instead").
8. Lesson PR titles are `Retro: <three or four words on what the story is> - #<story PR number>`, where the number is the story's own PR, the one the retro came from; for example `Retro: First run reaches setup - #229` (owner, lprq-title-repo, answered "Retro: <Title> - <PR Number>", which replaces the issue's `Retro - ... - ...`). Planner's reading, confirmed by approving this plan: the title stays three or four words as the issue said, and the number keeps its `#`, as the issue's example did; the owner did not take the full `<owner>/<repo>#` form for another repository, so it is always `#<number>`.
9. No before-and-after capture (owner, lprq-comparison). No architecture diagram (owner, lprq-diagram).

## Design

### skills/pull-request/SKILL.md (PR review)

Add one paragraph after step 9, the one statement of the lesson PR rule: on a lesson PR, the retro worker Jarvis staffs in `lessons` runs steps 1 to 7 on that PR, in its recorded worktree and branch, with `lpr-<lesson PR number>-<pass>-<n>` ids and the PR named in each prompt. Step 2 skips the comment ids in that lesson PR's `posted` list on the story, not `prPosted`. Step 5 runs the gates the lesson change affects (`test` and `secrets` at least). Step 8 becomes decision 7. Step 9 becomes: read the feedback, checks and merge state of every open lesson PR the story recorded again, fix a failed check or conflict, ask about anything new and end the turn; when nothing is new and no `lpr-` question is open, record `release-worker`, naming any follow-up story. No `seen`, `return-to-build` or `handoff`. Never release with an `lpr-` question open. A failed check or conflict on a lesson PR is fixed without a question. The opening line of PR review ("Run this when Jarvis starts the `pr-review` phase") gains "or a retro worker for a lesson PR comment".

### skills/ai-sdlc/SKILL.md (9. Retro)

The last sentence of the retro bullet list's closing paragraph splits: a comment is handled as PR review's lesson PR paragraph says; a failed check or conflict is fixed, replied to before resolving, reported in `activity`, then `release-worker`. Add the title rule as its own sentence after the pinned phase 9 sentence (which stays byte for byte): "Title each lesson PR `Retro: <three or four words on what the story is> - #<story PR number>`, the story's own PR, for example `Retro: First run reaches setup - #229`."

### skills/jarvis/RUNBOOK.md and BACKGROUND.md

- RUNBOOK:167 and BACKGROUND:11: "In `lessons` the story waits with no worker and no owner question" becomes "In `lessons` the story waits with no worker until a lesson PR needs one". For a comment, the retro worker's kickoff runs PR review on that lesson PR as the pull-request skill's lesson PR paragraph says; it asks the owner and the story keeps waiting. A failed check or conflict is unchanged. Add decisions 4, 5 and 7 (Jarvis's part: when to ack a lesson PR observation while a lesson worker is assigned; withdraw and release on merge or close; reporting a follow-up story when it checks the release). "retro worker" stays in both.
- BACKGROUND:19 (ack rule): a lesson PR observation is acked while a lesson worker is assigned only under decision 4's condition.

### skills/jarvis/SKILL.md

Line 81 (lessons paragraph): "The story waits in `lessons` with no worker" gains "until a lesson PR needs one; a comment reaches the owner as `lpr-` questions through a retro worker". The phase table row stays unchanged.

### mission-console/README.md

`lesson-pr` row (154): a comment's retro worker asks the owner one `lpr-<lesson PR number>-<pass>-<n>` question per finding (pull-request skill, PR review), and the closing `handoff` from `lessons` waits until none is open. Row 139 stays.

### e2e

New scenario `e2e/scenarios/lesson-pr-comment-asks-owner.mjs`, seeded as `merged-retro-waits-on-lesson-pr` is: a story in `lessons` with one lesson PR. Record a feedback `pr-observed` on the lesson PR through the store (the gh stand-in serves no review threads). Every Jarvis wake is planned in the playbook, since an unplanned wake starts a worker whenever none is assigned and no question is open (`e2e/scripted.mjs`): wake 1, for the feedback, starts the retro worker; the wake after the release only acks. The worker asks `lpr-2-1-1` and ends its turn, still assigned. A Jarvis closing `handoff` is refused with exactly "The story has open questions.", the guard the store checks first in `lessons` (`store.mjs:468`), so the match proves the open question, not the open PR or the assigned worker, refused it. The owner's answer through `rig.decide` resumes the same session, which records `activity` with `posted` and the lesson `url`, then `release-worker`; the story stays in `lessons`, and exactly one retro worker was assigned. A row in `e2e/README.md`. `merged-retro-waits-on-lesson-pr` stays: it has no comment, so it still waits with no question.

### docs/adr

ADR 0049 "A lesson PR comment asks the owner": why `lpr-` ids rather than `pr-`, and why Jarvis acks a comment while a lesson worker is assigned. ADR 0038's bullet "The story waits there with no worker and no owner question" gains "(amended by ADR 0049)". Its ADR 0024 bullet stays: that "no owner question" is the unstaffed-story question.

### Unchanged, checked

`mission-console/store.mjs`, `roles.mjs`, the Jarvis phase table, `.agents/skills/verify-story-lifecycle/SKILL.md` (restates no lesson PR comment rule), the dashboard (shows lesson PRs as "Lesson #n", not titles) and the demo stories.

## Acceptance criteria

1. `skills/pull-request/SKILL.md` PR review has the lesson PR paragraph naming `lpr-<lesson PR number>-<pass>-<n>`, the retro worker, the lesson PR's `posted` list in place of `prPosted`, the re-read of feedback, checks and merge state on every open lesson PR before release, `release-worker` with no `handoff`, the follow-up story for a larger answer, never releasing with an `lpr-` question open, and a failed check or conflict fixed without a question.
2. `skills/ai-sdlc/SKILL.md` Retro sends a lesson PR comment to that paragraph, keeps the pinned phase 9 sentence unchanged, and says "Title each lesson PR `Retro: <three or four words on what the story is> - #<story PR number>`" with the example `Retro: First run reaches setup - #229`.
3. RUNBOOK and BACKGROUND no longer contain "waits with no worker and no owner question"; both contain "until a lesson PR needs one", name `lpr-` questions, decision 4's ack condition, `withdraw-question` on a lesson PR merge or close with the release only when no `lpr-` question stays open, and the follow-up story reported when Jarvis checks the release, and keep "retro worker".
4. `skills/jarvis/SKILL.md` and `mission-console/README.md` say a lesson PR comment reaches the owner as `lpr-` questions.
5. The new e2e scenario passes: `lpr-2-1-1` is open in `lessons`, the closing `handoff` is refused with "The story has open questions.", the answer resumes the same worker session, one retro worker is assigned in all, and the story stays in `lessons` after the release.
6. `command-center/lesson-pr-docs.test.mjs`, `command-center/merge-withdraws-docs.test.mjs` and the lifecycle model are unchanged and pass.
7. None of `skills/ai-sdlc/SKILL.md`, `skills/pull-request/SKILL.md`, `skills/jarvis/SKILL.md`, `RUNBOOK.md`, `BACKGROUND.md` or `mission-console/README.md` contains "waits with no worker and no owner question" or "answers or fixes the PR". ADRs, specs and the `merged-retro-waits-on-lesson-pr` scenario (which has no comment) keep their wording.

## Test level

Docs test plus one e2e scenario. Red first: `command-center/lesson-pr-questions-docs.test.mjs` pins acceptance criteria 1 to 4 and 7 in each named file and fails on main. The e2e scenario passes on main's store, so it guards the delivery path in `lessons` rather than reproducing a defect; it is written with the docs test. Focused: `node --test command-center/lesson-pr-questions-docs.test.mjs command-center/lesson-pr-docs.test.mjs command-center/merge-withdraws-docs.test.mjs` and `node e2e/run.mjs "Claude Code" lesson-pr-comment-asks-owner`. Full: `node affected-tests.mjs --e2e`; secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: no production code changes, so reported not applicable, with each pinned passage reverted by hand to show the docs test fails.

## Run decisions

Before and after: none (`comparison: false`). Architecture diagram: none.

## Out of scope

Store changes; watching lesson PRs before `lessons`; titles of lesson PRs already open; ACTQ-1 (`command-center/ui/app.js`).

## Plan critique

Two Claude seats, each given the issue, the owner's answers, AGENTS.md constraints and the draft separately; no second provider reviewed the plan (cross-model review is off). Changed from their findings: ack only under decision 4's condition, since a lesson comment is marked seen when observed and an early ack loses it; a failed check or conflict seen while the worker waits is covered by the worker's re-read; ids carry the lesson PR number and a pass taken from the story; release on a lesson PR merge only when no `lpr-` question stays open; a follow-up story is reported when the release is checked, not at closing, because the handover shows only 10 events; the lesson PR's `posted` list replaces `prPosted`; the e2e scenario plans every Jarvis wake and matches the open-question refusal text; criterion 7 names the files it greps. Every criterion was re-checked against the revised plan.

## Context pack


Work item: GitHub issue #236. Branch `story/lprq-1-lesson-pr-comments-ask-owner`, base `2c6215e` (origin/main). Enhancement, feature lane.

## What happens today with a lesson-PR comment (unchanged code)

1. A merged retro records `lesson-pr`; Jarvis's closing `handoff` moves the story to `lessons` (`mission-console/store.mjs:481`).
2. In `lessons` the watcher reads every lesson PR (`mission-console/watcher.mjs:273`). A new review key gives `pr-observed` with `url`, `feedback: true` and "New feedback · N items" (`store.mjs:196-252`). The key is written to the lesson entry's `seen` at once (`store.mjs:244-247`), because `reviewing` is true only in `pr-review`.
3. The coordinator wakes Jarvis for that `pr-observed`, even with a worker assigned (`command-center/coordinator.mjs:75-79`).
4. Jarvis staffs a retro worker naming the PR, worktree and branch (`skills/jarvis/RUNBOOK.md:167`, `skills/jarvis/BACKGROUND.md:11`). The worker "answers or fixes the PR (reply before resolving)", reports replies in `activity` with `posted` and `url`, and records `release-worker` (`skills/ai-sdlc/SKILL.md:160`). No owner question is asked. The docs say outright "In `lessons` the story waits with no worker and no owner question" (RUNBOOK:167, BACKGROUND:11, ADR 0038:11, e2e README:50).

Store repro on a throwaway database (`lessons-repro.mjs` and `lessons-today-repro.txt` in this folder):

- `pr-observed` on the lesson PR with one thread: `feedback=true`, the lesson's `seen` already holds the key.
- `assign-worker` in `lessons` gives role `coordinator` (`roles.mjs:61`), not Hawkeye.
- `question` `pr-1-1` from the lesson worker: **refused**, 409 "The PR merged; a PR review question is moot." (`addQuestion`, `store.mjs:127`, from MRGQ-1 `c5df295`).
- `question` `lesson-1-1`, the owner's `answer`, `activity` with `posted` + lesson `url`, and `release-worker`: all **accepted**; the story stays in `lessons`.

So the store already allows a lesson worker to ask, receive an answer and release in `lessons`. Only the `pr-<pass>-<n>` id is refused.

## Files and entry points

- `skills/pull-request/SKILL.md:36-52` "PR review": steps 1-9. The reuse target. Step 4 makes one `pr-<pass>-<n>` question per finding; step 8 ends with `return-to-build`; step 9 ends with `handoff` + `seen`.
- `skills/ai-sdlc/SKILL.md:153-162` "9. Retro"; line 160 holds the lesson-PR comment rule.
- `skills/jarvis/SKILL.md:79` (phase table row 9) and `:81` (lessons paragraph).
- `skills/jarvis/RUNBOOK.md:163` (review wake; ends "A `pr-observed` with a `url` is a lesson PR, handled as the paragraph starting 'Each lesson PR' says"), `:165` (merge withdraws `pr-<pass>-<n>` during retro), `:167` (lesson PR paragraph).
- `skills/jarvis/BACKGROUND.md:11` (lesson PR bullet), `:19` (ack rule naming "a finished lesson worker's release").
- `mission-console/README.md:139` (`question` row: "A `pr-<pass>-<n>` question is refused once the merge is recorded."), `:154` (`lesson-pr` row: "`lessons` is a worker phase (`question`, `lesson-pr`, `release-worker`)"), `:161` (merge withdrawal), `:162` (`pr-observed`).
- `e2e/README.md:50` (`merged-retro-waits-on-lesson-pr` row), `.agents/skills/verify-story-lifecycle/SKILL.md:15,17`.
- `mission-console/store.mjs`: `workerEvents.lessons` (35), `pullRequestQuestion` (116), `withdrawQuestions` (118), `addQuestion` (124-135), `lessonEntry` (190-194), `observePr` (196-252), lessons `handoff` (467-476), `merged` refused in lessons (622).
- `command-center/coordinator.mjs:68-80` (`needs`/`forJarvis`), `:109` (`unstaffed` excludes `lessons`), `:117` (`stalled`).
- `docs/adr/0038-a-merged-retro-waits-in-lessons-for-its-lesson-prs.md:11` restates "no worker and no owner question".
- e2e: `e2e/scenarios/merged-retro-waits-on-lesson-pr.mjs` (title line 8 and step line 77 say "no owner question"; line 82 asserts no unanswered question while waiting), `merge-during-retro-keeps-question.mjs` (worker asks, owner answers via `rig.decide`, same session resumes), `e2e/gh-stand-in.mjs:134` (graphql review query returns empty `reviewThreads` and `comments`).

## Rules that apply

- AGENTS.md: this changes how a phase ends, so `skills/ai-sdlc/SKILL.md`, `skills/pull-request/SKILL.md`, `skills/jarvis/SKILL.md`, `RUNBOOK.md`, `BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md` change together, traced through the story worker, chat Jarvis and background Jarvis on each harness.
- A store, `roles.mjs` phase or Jarvis phase table change is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`). Jarvis phase table: backticked words in rows are read as store events.
- A store change that makes it refuse an event it accepted greps every writer after each rebase.
- Docs tests pin wording: `command-center/lesson-pr-docs.test.mjs` (phase 9 sentence at line 8, which does not include line 160; "retro worker" in RUNBOOK and BACKGROUND), `command-center/merge-withdraws-docs.test.mjs:7,39` (the `pr-<pass>-<n>` withdrawal and refusal sentences).
- Skills say "the owner"; no comments in source (`comment-ratchet.mjs`); stage new files with `git add` before tests; `t.after` close-before-remove; tests stop only processes they started.
- Event `detail` readers: `git grep -n "event.detail"` before changing any event text.
- Team rule (profile): reply to every pull request comment before resolving it.
- ADR only if the fix needs a reason the code cannot show; take the next free number at publish time.

## Commands

- Focused: `node --test command-center/lesson-pr-docs.test.mjs command-center/merge-withdraws-docs.test.mjs mission-console/store.test.mjs`; one e2e scenario: `node e2e/run.mjs "Claude Code" <scenario>`.
- Full gate: `node affected-tests.mjs --e2e` (foreground, or detached and waited on; it prints a spec summary). Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation (profile command) applies only to production code lines; a docs-only change reports it not applicable and hand-reverts each guarded passage.

## Similar earlier changes

- LPR-1 / ADR 0038 (`lessons` phase, `lesson-pr`, lesson watcher). `docs/specs/story/` holds its spec.
- MRGQ-1 `c5df295` (#158): merge withdraws PR review questions; added the `pr-<pass>-<n>` refusal after merge.
- HFLD-1: an event `detail` change broke the coordinator's match on a Hold answer.

## Risks

1. **`pr-` ids are refused in `lessons`.** Every lesson PR exists only after the merge, so `addQuestion` refuses `pr-<pass>-<n>` there. Reusing PR review's ids needs a store change (and the lifecycle model and `merge-withdraws-docs.test.mjs`); a distinct prefix needs none.
2. **PR review steps 8-9 do not fit `lessons`.** `return-to-build` and a worker `handoff` are refused there; the lesson worker ends with `release-worker`. There are no `seen` keys to copy: the lesson entry's `seen` is written when the comment is observed. Step 5's gates are written for the story's code; a lesson PR is usually docs only.
3. **The lesson worker's role is `coordinator`** (`roles.mjs:61`), not Hawkeye. PR review is written for Hawkeye's worker.
4. **A second comment while the lesson worker waits on the owner wakes Jarvis** (feedback is suppressed only in `pr-review`), and `assign-worker` is refused while a worker is assigned. The docs must say what Jarvis does then.
5. **Comments on a lesson PR before the story reaches `lessons` are not watched:** the watcher targets lesson PRs only in `lessons`; in a merged retro it reads only the story's PR. The retro worker is still assigned then.
6. **Closing waits on open questions already:** the closing `handoff` from `lessons` is refused while a question is open (`store.mjs:468`), as the issue expects. A worker that releases with a question still open leaves no one to take the answer; the existing `worker-releases-before-asking` path wakes Jarvis to staff a replacement, but `unstaffed` and the "No news" path exclude `lessons`.
7. **The e2e stand-in serves no review threads** (`gh-stand-in.mjs:134`). A scenario seeds the feedback `pr-observed` through the store (`rig.record`) instead of the watcher.
8. **Wording copies to change together:** "no owner question" at RUNBOOK:167, BACKGROUND:11, ADR 0038:11, e2e README:50, scenario title and step; "answers or fixes the PR (reply before resolving)" at RUNBOOK:167, BACKGROUND:11; ai-sdlc:160; README:139, 154; jarvis SKILL:79, 81.
9. Parallel story ACTQ-1 touches `command-center/ui/app.js` only; no overlap expected.
