# 0066. Scouting is the first step of planning, in the planner's session

Status: Accepted
Date: 2026-12-30

## Context
A separate scout and planner read much of the same material. In three measured stories the plan phase cost about $6.85 each, and about 40% of what the planner read the scout had already read.

## Decision
Every story is scouted, as the required first step of planning, in the planner's session. A new story starts in `planning`. The planner scouts by itself, and starts a scout subagent, on the `standard` tier, when it judges the repository large or unfamiliar.

The `scout` phase stays for stories an earlier version created. A story that never entered it shows no scout stage.

## Consequences
- The saving has not been measured. It comes only from reading less.
- `create` records `startPhase`, because the Mission Console holds only the last 40 events and cannot tell from them whether a story entered `scout`.
- Removing the `scout` phase needs its own change.
- `evals/replay.mjs` starts a recorded story in `scout` when its `create` step expects that phase, so older recordings still replay.

## Where
- `skills/ai-sdlc/SKILL.md`, "Scout"
- `mission-console/store.mjs`, `create`
