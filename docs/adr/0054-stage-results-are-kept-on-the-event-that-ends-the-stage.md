# 0054. Stage results are kept on the event that ends the stage

Status: Accepted
Date: 2026-12-14

## Context
The story window has one pane for each stage (#330). Four things its design shows were recorded only as free text: the earlier versions of a plan, a review's findings, the threads a PR review settled, and the totals of a gate or mutation run. `story.plan` held the latest plan only, and a `plan` event's own text is a fixed sentence.

## Decision
- A gates or mutation `handoff` takes optional `counts`, a reviewer's `return-to-build` optional `findings`, and a PR review `handoff` or `return-to-build` optional `threads`. The store checks each shape, refuses it from any other phase, and keeps it on the event, never on the story.
- `detail` stays required and unchanged on all three, so every reader of an event's text works as before, and an event without the new fields is recorded exactly as it was.
- Story state is left alone because the snapshot sends every story on each frame and the lifecycle model explores story state: a list that grows with each round would grow both.
- A thread's `outcome` is `fixed`, `replied`, `needs-owner` or `to-build`. PR review fixes nothing in place, so the threads a `return-to-build` sends to the implementer need `to-build`; a `handoff` refuses it.
- Plan versions need no new field. The events table already keeps each request as it was sent, so `planVersions` reads the text of every `plan` request, and `/api/history` adds it to the plan events as `plan`. `history()` itself is unchanged, since the coordinator, the supervisor and the timeline read it often.
- The window numbers plan versions in the order they were submitted and gives each the next `approve` or `plan-feedback` as its outcome. It numbers review rounds by the `return-to-build` events of the review stage.

## Consequences
- A story recorded before this change gets plan versions too, because its requests were kept. It gets no findings, threads or counts, and those panes look as they did.
- The snapshot keeps 40 events for a story, so a pane opened from it can miss early rounds; picking a stage loads the full history, and a plan stage opened first loads it itself.
- Threads carry no key, so a thread read on two passes is listed once for each.
- A cleared story loses its plan versions with its events.

## Where
- `mission-console/store.mjs`: `countsOf`, `findingsOf`, `threadsOf`, `planVersions`
- `command-center/console-service.mjs`: `/api/history`
- `command-center/ui/app.js`: `stagePane`
