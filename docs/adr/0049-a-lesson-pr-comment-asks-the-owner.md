# 0049. A lesson PR comment asks the owner

Status: Accepted
Date: 2026-12-11

## Context
In `lessons`, a comment on a lesson PR woke Jarvis, who staffed a retro worker that fixed or replied, resolved the thread and released. The owner never saw a question, unlike PR review on the story's own PR (LPRQ-1, #236). Lesson PR titles also followed no format, so the owner could not tell which story a lesson PR came from.

## Decision
- A comment on a lesson PR runs PR review in the `pull-request` skill on that PR, through a retro worker, with a paragraph for the differences. No new flow, store event or phase.
- Question ids are `lpr-<lesson PR number>-<pass>-<n>`, not `pr-<pass>-<n>`. The store refuses `pr-` ids once the merge is recorded (MRGQ-1) and every lesson PR exists only after it. The number names the PR a question is about, but lesson PRs can live in different repositories and share a number, so each question's prompt names its lesson PR (repository and number) and a withdrawal matches on that, not on the id. The worker takes the next pass from the `lpr-` questions already on the story.
- A failed check or conflict on a lesson PR is still fixed without a question.
- Jarvis acks a lesson PR comment, failed check or conflict while a lesson worker is assigned only when that worker is still assigned, its turn has ended and one of its `lpr-` questions is open. The watcher marks a lesson comment seen when it records it, so an early ack loses the comment; the worker's re-read of every open lesson PR before release covers the rest. When Jarvis checks that worker's release it acks the observations recorded before the worker's last turn started and staffs a new retro worker only for later news. The exception (OWNANS-1) is the owner's reply in a thread an open `lpr-` question covers: Jarvis releases the lesson worker with that question open and staffs a new retro worker, whose PR review withdraws the question. The observation names the thread's opener, so Jarvis reads the thread's newest comment to tell the owner's reply from the opener's. A merge or closure follows the withdraw rule below.
- When a lesson PR merges or closes with `lpr-` questions about it open, Jarvis records `withdraw-question` for each and releases the worker only when no `lpr-` question stays open and its turn has ended (otherwise it leaves the merge or closure unacked until the turn ends), so a moot question never holds the closing `handoff`. That release skips the worker's re-read, so Jarvis staffs one new retro worker when a lesson PR comment, failed check or conflict it acked early while the worker waited (recorded after its last turn started) is on a lesson PR still open; one worker covers them all, because assign-worker is refused while a worker is assigned and its re-read reads every open lesson PR.
- An answer that asks for more than a small fix becomes a follow-up story: the worker replies, resolves the thread, leaves the lesson PR and names the follow-up in its `release-worker`. Jarvis reports it when it checks that release, since the handover shows only the last 10 events; background Jarvis records a `followup-<lesson PR number>-<n>` question (n the next among the `followup-<number>-` questions on the story, since the store refuses an id already used) (Seen or Talk it over in chat), and either answer is acked with no further action. Every question Jarvis asked in `lessons`, those `followup-` questions and its close-or-keep-waiting question for a lesson PR closed unmerged, is Jarvis's: the lesson worker leaves it, acks nothing for it and does not wait on it to release.
- Lesson PRs are titled `Retro: <three or four words on what the story is> - #<story PR number>`.

## Consequences
- ADR 0038's "no owner question" in `lessons` now means no unstaffed-story question; a lesson PR comment can open `lpr-` questions.
- No store, `roles.mjs` or Jarvis phase table change, so the lifecycle model is unchanged.
- The `lesson-pr-comment-asks-owner` end-to-end scenario guards the delivery path.

## Where
- `skills/pull-request/SKILL.md`, `skills/ai-sdlc/SKILL.md` — PR review's lesson PR paragraph, the Retro title rule
- `skills/jarvis/SKILL.md`, `RUNBOOK.md`, `BACKGROUND.md`; `mission-console/README.md`; `e2e/README.md`
