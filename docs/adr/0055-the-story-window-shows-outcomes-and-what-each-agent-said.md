# 0055. The story window shows outcomes and what each agent said

Status: Accepted. The Plan stage and where captures show are extended by ADR 0056. The pane order is superseded by ADR 0070.
Date: 2026-12-16

## Context
The story window (#330) gave each of the 18 phases a pane with a list of raw events. A reader could see that a stage ended, but not what its agent concluded or produced. Every document sat under "Before and after", even in planning. The retro panes stayed empty after a merge, because the timeline ends there, and every finished stage read "Done", whether it passed, was sent back or never ran.

## Decision
- The rail shows stages, not phases. Writing tests takes in `red`, Gates takes in `mutation`, Pull request takes in `publishing`, `ci` and `merge`, Before and after takes in `comparison-choice`, and Retro takes in `lessons`. This is display only: the store's phases and transitions do not change. Before and after, Architecture diagram and PR review appear once planned or reached.
- A pane leads with why the story came back to the stage, then its result, what the agent said, what it produced, and one collapsed log.
- What the agent said is the last message of each turn, read from the harness's own session record. The turn log is the fallback for a finished single turn of a harness whose log is prose. When neither has text, the pane shows the worker's closing note.
- `GET /api/message` takes a story and a worker, never a path. The session and the log come from the store's events, a session ID must be a plain name, and a log must lie inside the workers folder.
- Each harness describes how to read its record in its row in `adapters/harnesses.mjs`, as `said`.
- Events after `merged` are attributed to Retro by the page. The timeline still ends at the merge, so time totals do not change.
- A gates or mutation `handoff` takes optional `notRun`, the reason its tests or mutants did not run. The store refuses it beside `counts` and from any other phase, and keeps it on the event.
- "Before and after" heads captures only. Documents are listed under "Produced" in the stage that made them and under "Documents" in Whole story.

## Consequences
- Opening a story loads its full history once for each revision, so a pane no longer misses events beyond the 40 the snapshot keeps.
- A message disappears when the harness deletes its session record, and the closing note takes its place.
- Gates read "Passed" only when the newest test run recorded counts with nothing failing. Stories recorded without counts read "Done".
- GitHub Copilot app workers have no record to read, so they show the closing note.

## Where
- `command-center/ui/stages.js`: stages, outcomes, returns and questions
- `command-center/ui/app.js`: `stagePane`, `wholeStory`
- `command-center/console-service.mjs`: `/api/message`
- `adapters/harnesses.mjs`: `sessionSaid`
- `mission-console/store.mjs`: `notRunOf`
