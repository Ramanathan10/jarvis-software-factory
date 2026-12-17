# 0038. A merged retro waits in lessons for its lesson PRs

Status: Accepted
Date: 2026-11-29

## Context
When a story's PR merged before or during its retro, the retro worker landed the lessons in a separate PR and the story closed. Nothing recorded that PR, so a comment, failed check or conflict on it reached nobody (ORIG-1 #123, PROF-1 #124).

## Decision
- The retro worker records each lesson PR with `lesson-pr`, only once the story's own PR has merged. The closing `handoff` of that retro moves the story to a new worker phase, `lessons`, instead of closing it.
- `lessons` shares a Retro lane with `retro`. The story waits there with no worker and no owner question (amended by ADR 0049); the watcher reads every lesson PR, including closed ones, and stores each observation on its own entry.
- A comment, failed check, conflict, merge or closure wakes Jarvis, who staffs a retro worker for feedback or asks the owner about a PR closed unmerged. Passing checks do not wake.
- The story closes only on Jarvis's `handoff` from `lessons`, once every lesson PR shows merged or closed and no worker or question is open.
- The lifecycle model abstracts lesson PRs as two URL slots (absent, open, merged, closed) and drops the main PR's observation detail, readiness, diagram and PR review once a lesson PR is recorded, since no guard reads them there. It explores 557,833 states, so the limit in `explore` rises from 540,000 to 570,000, a margin of 2.2% over the measured count.

## Consequences
- Lessons that are follow-up stories or updates to other stories do not hold the story open.
- Clear reaches a reused story branch through the merged lesson PR's head. Worktrees for other lesson PRs are tracked in issue #128.
- The model run is larger, about 30 minutes.
- `lessons` joins the `ci` exemption of ADR 0024: no "nobody is working on it" wake or owner question.

## Where
- `mission-console/store.mjs`, `mission-console/watcher.mjs`, `mission-console/roles.mjs`
- `command-center/coordinator.mjs`, `command-center/clear.mjs`, `command-center/ui/app.js`
- `mission-console/lifecycle-model.mjs`
- `e2e/scenarios/merged-retro-waits-on-lesson-pr.mjs`
