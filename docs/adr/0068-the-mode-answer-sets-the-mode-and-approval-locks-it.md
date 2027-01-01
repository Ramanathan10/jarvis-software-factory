# 0068. The mode answer sets the mode, and approval locks it

Status: Accepted
Date: 2026-12-31

## Context
The mode decides which checks run. Until now it was set only on `create`, or by a `replan` to Strict, so nothing asked the owner for it.

## Decision
The planner asks with a `question` carrying `modeChoice: true`. An answer that picks an option sets the story's mode in the store, so the mode is the owner's own choice and does not depend on a worker copying it. A typed answer changes nothing; the planner reads it and sends `mode` on `plan`.

`approve` marks the story approved. From then on the mode may only change to `strict`, also after a replan, so no worker can lower the checks the owner approved. A story approved before this mark existed is recognized by the `approve` event in its history, and `handover` reports it as approved however old that event is.

Before the first approval the mode stays the owner's to change, even after a `replan` to Strict.

## Consequences
- The store does not require a mode, so stories and recordings without one still work.
- The store does not check which checks ran. The skill says that.

## Where
- `mission-console/store.mjs`, `question`, `answer`, `plan`, `approve`, `replan`
- `skills/ai-sdlc/SKILL.md`, "Planning sequence" and "Checks by mode"
