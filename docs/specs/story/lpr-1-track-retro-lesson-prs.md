# LPR-1: A merged story whose retro opens lesson pull requests waits in a new Retro lane until they merge

Work item: none (the owner's words in the Jarvis chat). Branch `story/lpr-1-track-retro-lesson-prs`, base `285114a`. Spec: `docs/specs/story/lpr-1-track-retro-lesson-prs.md`.

## Problem

When a story's PR merges before or during its retro, the retro worker lands its lessons in a separate PR and the story closes. Nothing records that PR, so a comment, failed check or conflict on it reaches nobody, and the board shows the story as done. ORIG-1 and PROF-1 are closed today while #123 and #124 are open.

## Settled decisions

1. `lpr-wait-shape` + `lpr-retro-phase`: a new store phase `lessons` follows `retro`. `retro` and `lessons` share a new "Retro" lane between PR review and Archive.
2. `lpr-close-unmerged`: a lesson PR closed unmerged wakes Jarvis, who asks the owner: close the story or keep waiting. Keep waiting means the watcher keeps reading it, so a reopen and merge are seen.
3. `lpr-count` + `lpr-lesson-list`: a story records a list of lesson PRs and waits for every one. Follow-up stories and updates to other stories do not hold it; the retro detail lists them.
4. `lpr-source`: a lesson PR is recorded only when `story.retro.mergedAt` is set.
5. `lpr-existing`: #123 and #124 get nothing.
6. `lpr-cleanup` + `lpr-branch`: the first lesson PR in the story's own repository uses the story's branch and worktree (reset to `origin/main`, commit, push the same name, open a new PR) where the host deleted the merged branch. Any other lesson PR, or a host that kept the branch, uses its own worktree. #128 tracks Clear for those.
7. `lpr-feedback`: a lesson PR comment, failed check or conflict wakes Jarvis, who starts a retro worker in `lessons`.
8. `lpr-card`: the card reads "Waiting on lesson PRs", with each PR's number as a link and its state.
9. `lpr-register`: the retro worker records `lesson-pr` with the URL right after it opens the PR.
10. `lpr-before-after`: screenshots, as in Run decisions.
11. `lpr-diagram`: the retro to closed path with the lesson PR.
12. Planner, not asked: a lesson PR's merge does not close the story by itself. Jarvis records the closing `handoff` in `lessons`, as it does for the merged retro, so the board never closes a story behind an open worker or question.
13. Profile, not asked: gates `node --test` and gitleaks, pipeline Tests, Claude-only review, implementation full, review round limit 3.

## Design

### mission-console/store.mjs

- `lessons` joins `workerPhases`, with `workerEvents.lessons = ['question', 'lesson-pr', 'release-worker']`. `retro` gains `lesson-pr`. `activity` works there as in any worker phase.
- `lesson-pr`: allowed in `retro` with `retro.mergedAt` set, and in `lessons`. It comes from the current assignment, or from Jarvis when no worker is assigned (Jarvis records one the released lessons name but the worker missed). The URL is stored as `pullRequestUrl(url).canonical`. It is refused when it does not parse, equals `story.pr`, or is already recorded. It carries `worktree` and `branch`, defaulting to the story's, appends `{ url, worktree, branch, at }` to `story.retro.lessonPrs`, and wakes Jarvis.
- `handoff` in a merged `retro`: goes to `lessons` when `retro.lessonPrs` is non-empty, otherwise to `closed` as today. The open-PR retro is unchanged.
- `handoff` in `lessons` (Jarvis, no worker assigned, no open question): allowed only when every lesson PR's last observation is `merged` or `closed`; goes to `closed` with the detail. Refused otherwise, naming the open PRs.
- `merged` is refused in `lessons` ("The merge is already recorded"); today it would close the story through `retro.completedAt`.
- `pr-observed` for a lesson URL in `lessons`: stored on that list entry as `observation`, with its own `seen` and `posted` keys; `prObservation`, `prSeen` and `prPosted` stay the main PR's. The event carries `url` and that PR's observation, not `story.prObservation` (today `store.mjs:695` always attaches the main one). It wakes on fresh review keys, a failed check, a new conflict, a merge or a closure. Outside `lessons` a lesson URL is refused with 409.
- `activity` with `posted` and a lesson `url` adds the IDs to that PR's `posted`, so the worker's own replies never wake Jarvis.
- `watchTargets` also returns `lessons` stories.

Routes out of and back into the steps that keep `retro.lessonPrs`:

| Route | lessonPrs |
| --- | --- |
| merged retro: `lesson-pr` (worker, or Jarvis with no worker) | added |
| merged retro: `handoff` → `lessons` | kept |
| merged retro: `handoff` → `closed` (none recorded) | n/a |
| `lessons`: `lesson-pr` | added |
| `lessons`: `pr-observed`, `activity` with `posted` | that entry updated |
| `lessons`: `assign-worker`, `release-worker`, `question`, `answer`, `blocked`, `resume` | kept |
| `lessons`: `handoff` → `closed` | kept, read-only |
| `replan` | refused (mergedAt set), so never cleared |
| `merged`, `retro-start`, `pr-review-start`, `diagram-start`, `return-to-build` in `lessons` | refused |
| open-PR retro: `lesson-pr` | refused |
| cleanup on a `lessons` story | as for any open story; the watcher stops |

### mission-console/watcher.mjs

For a `lessons` story, read every lesson PR, closed ones included, and not `story.pr`. Each read passes that PR's posted keys and records against the story's current revision, re-read after each record, so a second lesson PR changed in the same poll is not lost to a 409. The main PR's merged-skip stays for other phases.

### command-center/coordinator.mjs, command-center/supervisor.mjs

- `unstaffed` exempts `lessons` like `ci`.
- `waitsOnSomebody` does not exempt it: a lesson worker that ends its turn still assigned wakes Jarvis once, then asks the owner, as in any worker phase. The STALL-1 doc sentence and `stalled-turn-docs.test.mjs` stay as they are.
- In `needs`, a lesson `pr-observed` reaches Jarvis past an assigned worker on feedback, a conflict, a merge, a closure, and a failed check.
- A feedback worker starts in `story.worktree`. For a lesson PR with its own worktree, Jarvis's kickoff names that worktree and branch; a restricted worker refused there records an `action-` question, as the runbook says.

### command-center/clear.mjs

`mergedHead` also returns the head of each lesson PR observed merged, so a story branch reused for its lesson PR clears.

### mission-console/roles.mjs

- `phases.retro` = `['coordinator', 'Retro', 'Retro', 'PR']`.
- New `phases.lessons` = `['coordinator', 'Waiting on lesson PRs', 'Retro', 'PR']`.
- Both move after `pr-review`, before `closed`.
- `phaseTiers.lessons` = `standard`.
- `roles.test.mjs:47` changes to `['Ship', 'PR review', 'Retro', 'Archive']`.

### command-center/ui/app.js, mission-console/console.mjs

- The `lessons` card lists each lesson PR as a link with its state: open, checks failing, conflicting, merged or closed.
- `idleReasons` in `app.js` and `status()` in `console.mjs` gain a `lessons` entry, "Waiting on lesson PRs", instead of falling back to "no active worker".

### mission-console/lifecycle-model.mjs

Two abstract lesson-PR slots, each unrecorded, open, merged or closed. Edges: `lesson-pr` (worker and Jarvis), a lesson observation per state, the `lessons` handoff, and `merged` in `lessons`. If the state count passes 300,000, raise the limit to the measured count plus 10% and record why in ADR 0035. Properties match the acceptance criteria below.

### Skills and docs (one change)

- `skills/ai-sdlc/SKILL.md` phase 9: "When `story.retro.mergedAt` is set, land repository lessons in a lesson PR and record `lesson-pr` with its URL. The first one in the story's repository goes on the story's branch, reset to `origin/main`, when the host deleted that branch on merge; any other gets its own worktree, recorded with the PR. Report replies you post on a lesson PR in `activity` with `posted` and its `url`. A follow-up story or an update to another story goes in the lessons, not in a lesson PR."
- `skills/jarvis/SKILL.md` phase table: the `9. Retro` row lists phases `retro` and `lessons`, so `jarvisTable` checks its events. It says the closing `handoff` "moves the story to `lessons` when it recorded a lesson PR", and names `lesson-pr` and the closing `handoff` from `lessons`.
- `skills/jarvis/RUNBOOK.md` and `BACKGROUND.md` retro paragraphs: the same, plus the lesson PR wake and its feedback worker, the owner question on a lesson PR closed unmerged, Jarvis recording a missed `lesson-pr`, and the closing `handoff` from `lessons`.
- `mission-console/README.md`: the `lesson-pr` event, the `lessons` phase and lane, and the lesson observation.
- `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md`: the `lessons` route and its properties.

## Acceptance criteria

1. A merged retro that recorded a lesson PR moves to `lessons` on its closing `handoff`; one with none closes as today.
2. `lesson-pr` is refused in an open-PR retro, for `story.pr` or its `/files` or upper-case-host form, for a URL already recorded, from a stale assignment, and in every other phase. Jarvis may record it in a merged retro with no worker.
3. The watcher reads each lesson PR of a `lessons` story. A fresh comment, failed check, conflict, merge or closure records a waking `pr-observed` carrying that PR's URL and observation, which reaches Jarvis, including while a lesson worker is assigned. Two lesson PRs changed in one poll give two events. A reply the worker posted and reported does not wake.
4. A `lessons` story with no worker gets no `unstaffed` wake or No-news question; a lesson worker that ends its turn still assigned wakes Jarvis once.
5. `handoff` in `lessons` closes the story only when every lesson PR shows merged or closed; otherwise it is refused, naming the open ones.
6. `merged` is refused in `lessons`.
7. Clear removes a story branch whose last commits are the merged lesson PR's head.
8. The board shows `retro` and `lessons` in a Retro lane between PR review and Archive. The `lessons` card links each lesson PR with its state, and the idle text reads "Waiting on lesson PRs".
9. Each doc in "Skills and docs" carries the wording above, and `jarvisTable` returns a row whose phases include `lessons`.
10. The lifecycle model passes with the lesson-PR properties, within its stated limit.
11. GitHub issue #128 tracks Clear for lesson worktrees outside the story's own (filed during planning).

## Test level

- Unit tests, written first:
  - `store.test.mjs`: criteria 1, 2, 5 and 6, and each row of the routes table.
  - `watcher.test.mjs`: criterion 3.
  - Coordinator and supervisor tests: criteria 3 and 4.
  - `clear.test.mjs`: criterion 7.
  - `roles.test.mjs`: criterion 8 and the lane order.
  - A doc text test: criterion 9.
- Lifecycle model: criterion 10.
- e2e scenario `merged-retro-waits-on-lesson-pr`: a merged retro records a lesson PR, waits in `lessons` with no worker and no owner question, wakes Jarvis on the merge, and closes on Jarvis's handoff.
- Focused: `node --test mission-console/store.test.mjs mission-console/watcher.test.mjs mission-console/roles.test.mjs command-center/clear.test.mjs`.
- Model: `node --test mission-console/lifecycle-model.test.mjs` (about 15 minutes).
- Full: `node --test`, then `node e2e/run.mjs`.

## Run decisions

- Before and after: screenshots of a throwaway Command Center on its own port and database, seeded with a story whose retro merged and opened a lesson PR. Before (today's build, captured right after approval): the story is closed and only in Archive. After: the story in the Retro lane, with "Waiting on lesson PRs" and the PR link.
- Architecture diagram: the retro to closed path with the lesson PR, in the PR description: `merged` → `retro` → `lesson-pr` → `handoff` → `lessons` → watcher wake → `handoff` → `closed`.

## Out of scope

- #123 and #124.
- Clear for lesson worktrees outside the story's own (#128).
- TURN-1's turn-started and release cases in `store.mjs` and `lifecycle-model.mjs`. Merge origin/main before publishing.

## Plan critique

Cross-model sharing is off, so no second provider ran. One independent Claude seat (Plan agent) reviewed the plan against the code. I checked all nine findings in the code, and each is fixed above:

1. A lesson `pr-observed` would carry the main PR's observation (`store.mjs:695`), so the coordinator would read the wrong status. The event now carries that PR's URL and observation.
2. A failed check never gets past an assigned worker in `needs`. `lessons` now lets it through.
3. The worker's own replies would wake Jarvis and could loop. `activity.posted` now takes a lesson `url`.
4. Exempting `lessons` from `waitsOnSomebody` would silence a stuck lesson worker. That exemption is dropped.
5. Two lesson PRs in one poll would get a 409 on a stale revision. The watcher re-reads it.
6. Lesson URLs were compared raw. They are now canonicalized.
7. A "9b." table row escapes `jarvisTable`. `lessons` goes in the `9. Retro` row.
8. A lesson PR the worker never registered had no recovery. Jarvis may now record `lesson-pr` when no worker is assigned.
9. A feedback worker for a lesson PR in another worktree had nowhere to start. Each entry now records its worktree and branch.

The seat also named `roles.test.mjs:47` and the `idleReasons` and `status()` entries; both are now in Design.

## Context pack

Scout summary: when a story's PR merges before or during its retro (`story.retro.mergedAt` set), the retro worker lands skill lessons in a separate PR cut from main and opens it before it releases. Jarvis then records the closing `handoff` and the story goes to `closed`. Nothing records that lesson PR: no field on the story, no `pr-observed`, no card. ORIG-1 (#119) and PROF-1 (#118) are closed today while their lesson PRs #123 and #124 are open, green, mergeable and uncommented. The lesson PR's URL appears only in prose in the release `detail`. Evidence: `ORIG-1-handover.json`, `PROF-1-handover.json`, `watcher-view.json`, `open-prs.json` and `past-lesson-prs.txt` in this folder. The watcher's only target today is STALL-1 (#125, in retro). All 10 lesson PRs to date (8 merged, plus #123 and #124) had 0 comments and 0 reviews. The gap is a PR left unwatched, not comment traffic.

### Files and entry points

- `mission-console/store.mjs`
  - `workerEvents.retro` (line 34): `question`, `handoff`, `release-worker`.
  - `handoff` in retro (350-357): goes to `closed` when `retro.mergedAt` is set, otherwise back to `retro.returnPhase`.
  - `retro-start` (367).
  - `merged` (473-492): in retro it sets `retro.mergedAt`. A second `merged` is refused with "The merge is already recorded". After `retro.completedAt` it closes the story.
  - `replan` is refused once `retro.mergedAt` is set (399).
  - `observePr` (127-170) accepts only `input.url === story.pr`. It keeps review evidence only in `ci`, `merge` and `pr-review`; elsewhere only a `merged` or `closed` observation changes the story. `prObservation`, `prSeen` and `prPosted` all belong to the main PR.
  - `watchTargets` (587) returns stories with `story.pr` that are not closed and not in cleanup.
- `mission-console/watcher.mjs`
  - `watchOnce` (257-281) reads `story.pr` only. It skips any story whose `prObservation.status === 'merged'`, so a merged-retro story is skipped whole.
  - The readers are GitHub (`readGitHubPr`) and Azure DevOps (`readAzurePr`).
- `mission-console/roles.mjs`
  - `phases.retro` = coordinator, "Retro", lane Ship.
  - `phases.closed` = "Merged", lane Archive.
  - `phaseTiers.retro` = deep.
- Dashboard labels:
  - `command-center/ui/app.js` 157-165 (`mergedInRetro`, `phaseLabel` "Merged · finishing retro") and 388 (`mergedAt`).
  - `mission-console/console.mjs` `status()` (74-104).
- `command-center/coordinator.mjs`
  - `unstaffed` (90-92): a worker phase other than `ci` with no worker wakes Jarvis and then asks the owner (ADR 0024).
  - `needs` (63-73) wakes Jarvis on a `pr-observed` with feedback, a conflict, merged or closed.
- `command-center/supervisor.mjs` `waitsOnSomebody` (16): only `ci` is exempt from the STALL-1 stall rule.
- `command-center/clear.mjs` 56 and 167: cleanup checks only `story.worktree` and `story.branch`. A lesson PR's worktree and branch (for example `story/orig-1-retro-lessons` on `retro/orig-1-lessons`) are not tracked or removed.
- `mission-console/lifecycle-model.mjs` and `lifecycle-model.test.mjs`: the lifecycle model.
- `e2e/scenarios/merge-during-retro-keeps-question.mjs` and `merge-during-diagram.mjs`: the closest scenarios.

### Rules that apply

- `AGENTS.md`:
  - Run `node --test` in the foreground.
  - No comments, held by `comment-ratchet.json`.
  - No package dependencies.
  - The store and Command Center stay harness-neutral.
  - Phase changes update the store's transitions and the Jarvis phase table together, and a phase's lanes in `roles.mjs`.
  - A change to how a phase ends changes `skills/ai-sdlc/SKILL.md`, `skills/jarvis/SKILL.md`, `skills/jarvis/RUNBOOK.md`, `skills/jarvis/BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md` and `.agents/skills/verify-story-lifecycle/SKILL.md` in one change.
  - A change to how Jarvis is woken gets an e2e scenario (`node e2e/run.mjs`).
  - No real names in skills ("the owner").
  - ADRs only for a reason the code cannot show, numbered at publish time. The next free number today is 0035.
- Profile:
  - Gates: `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`. The others are declined.
  - Spec at `docs/specs/story/lpr-1-track-retro-lesson-prs.md`, committed as the branch's first commit.
  - Pipeline: Tests.
  - No review bot.
  - Cross-model review is off; the review seats are Claude models.
  - Implementation level full. Review round limit 3.
  - Team rule: reply to every PR comment before resolving it.
- The installed `~/.claude/skills/ai-sdlc/SKILL.md` lags the repo copy by two STALL-1 lines. Edit the repo copy.

### Commands

- Focused: `node --test mission-console/store.test.mjs mission-console/watcher.test.mjs mission-console/roles.test.mjs`.
- Lifecycle model: `node --test mission-console/lifecycle-model.test.mjs`. It takes about 15 minutes.
- Full: `node --test` in the foreground, then `node e2e/run.mjs`. One scenario runs as `node e2e/run.mjs "Claude Code" <scenario>`.

### Similar earlier changes

- RETRO-1 (#86): holds a retro open when its PR merges, so the owner can answer.
- RETRO-2 (#87): watches every open phase for a merge, and `merged` holds the story in the retro.
- PRR-1 (#43) and ADR 0020: the `pr-review` detour run by Hawkeye.
- MRG-1 (#112): `return-to-build` from ci and merge. Its retro lesson asks to list every route out of and back into new state.
- STALL-1 (#125): the stall rule that exempts only `ci`.

### Risks

- The lifecycle model explores about 297,600 states against a 300,000 cap. Any new guarded field is likely to overflow it. Keep the lesson PR abstract (one boolean, at most one PR) or justify a higher cap.
- A story waiting in `retro` with no worker trips `unstaffed` and the No-news owner question. A story with an idle worker trips the STALL-1 stall question. The wait must be exempt the way `ci` is, which brings `coordinator.mjs` and `supervisor.mjs` into scope.
- The lesson PR can be in another repository than `story.repo`: a story in an application repository lands skill lessons in software-factory. Registration should not require the same repository.
- A second `merged` is refused in a merged retro, so the lesson PR's merge needs its own path, not the main PR's `merged`.
- Who answers comments: the `pr-review` detour is keyed on `story.pr` and returns to `ci`, so it does not fit a lesson PR as it stands.
- Parallel work:
  - TURN-1 is still changing `store.mjs` (the turn-started and release cases) and `lifecycle-model.mjs`.
  - STALL-1 (#125) and AZMRG-1 (#120) are already on main.
  - FAIL-1 and MUT-1 touch the Jarvis skill files.
  - Merge origin/main before publishing.
