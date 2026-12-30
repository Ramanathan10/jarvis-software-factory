# 0063. The owner picks Quick or Full, and failed gates stop a story

Status: Accepted
Date: 2026-12-30

## Context
Every story ran mutation testing and the review panel, whatever its risk. The store also accepted a gates handoff that counted failed tests; only skill text said to fix them.

## Decision
`approve` takes an optional `rigor`, `full` or `quick`. Full is the default. The store keeps `quick` on the story until `replan`. A quick story's gates `handoff` goes where a review `handoff` would, so it enters neither `mutation` nor `review`. Every other gate still runs.

A gates `handoff` whose `counts.failed` is above 0 is refused. Surviving mutants are not refused, since some change no behavior and the worker explains them.

## Consequences
- A quick story reaches its pull request with no model review. The pull request says so.
- The store checks only the counts a worker sends. A handoff with no `counts`, or with `notRun`, is still accepted.
- The store does not check who records `approve`, as before.

## Where
- `mission-console/store.mjs` — `approve`, `handoff`, `rigors`
- `command-center/ui/app.js`, `mission-console/console.mjs` — Approve as Quick
