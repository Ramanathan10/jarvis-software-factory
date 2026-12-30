# 0063. The store refuses a gates handoff with failed tests

Status: Accepted
Date: 2026-12-30

## Context
The store accepted a gates handoff that counted failed tests. Only skill text said to fix them.

## Decision
A gates `handoff` whose `counts.failed` is above 0 is refused. `return-to-build` still takes the story back. Surviving mutants are not refused, since some change no behavior and the worker explains them.

## Consequences
The store checks only the counts a worker sends. A handoff with no `counts`, or with `notRun`, is still accepted.

## Where
- `mission-console/store.mjs` — `handoff`
