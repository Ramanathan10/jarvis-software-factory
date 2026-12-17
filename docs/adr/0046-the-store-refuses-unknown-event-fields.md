# 0046. The store refuses an event field it does not know

Status: Accepted
Date: 2026-12-04

## Context
The store read the fields each event needed and ignored the rest, answering success. A gates `handoff` with its results in `commands` lost them, and the gates ran again.

## Decision
- Each event type has one list of fields, `eventFields`. A field outside it and the shared envelope is refused, not kept: nothing shows a kept field, so its content would still be missed.
- The check runs after the receipt lookup, so a replay of a key recorded earlier still returns its receipt.
- It runs after the story checks, so a stale or misdirected write is told that first.
- A key whose value is `undefined` counts as absent: in-process callers pass them, and JSON drops them.
- Every type accepts `detail`, because writers send a reason on types that have their own text; it is shown after that text.

## Consequences
- A writer that adds a field must add it to `eventFields` and to the README event table.
- A model-driven writer that sends a stray field has to resend without it.

## Where
- `mission-console/store.mjs` — `eventFields`, `checkFields`
- `mission-console/README.md` — the event table
