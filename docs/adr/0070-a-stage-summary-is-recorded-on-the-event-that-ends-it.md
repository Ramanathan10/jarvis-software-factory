# 0070. A stage summary is recorded on the event that ends it

Status: Accepted. Supersedes the pane order of ADR 0055 and extends ADR 0054.
Date: 2027-01-01

## Context
Most stage panes led with the agent's closing message, written for the next agent. A developer could not see what the stage produced.

## Decision
- The event that ends a stage carries `summary`, with named fields for its phase, and `notes`. Both stay on the event, never on the story, as ADR 0054 keeps other stage data. `skills/ai-sdlc/references/stage-summary.md` gives the shapes.
- The store refuses a wrong shape, and text holding a commit hash or an event number. It accepts an ending event with no summary, so stories in flight and older installed skills keep working.
- A pane with a summary shows alerts, decisions and the return reason, then Summary, Notes and one collapsed Stage log. The agent's messages, answered questions, documents and plan history move into the log, and PR review's log lists the threads of every pass with their commits. The Plan pane takes this order for every story. Without a summary, every other pane is as ADR 0055 describes.
- A stage entered again shows no summary until the new pass records one. Pull request keeps the newest `pr-opened` summary until a `return-to-build` or `replan`.
- The PR watcher records each check by name with its result. A change to that list alone never wakes Jarvis.

## Consequences
Changing what a stage shows needs a change to the store and the page. A worker that sends no summary leaves the older pane.
