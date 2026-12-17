# 0032. The Tests workflow raises the Node heap to 4 GB

Status: Accepted
Date: 2026-11-29

## Context
`mission-console/lifecycle-model.test.mjs` explores about 300,000 story states and holds them while it builds a second copy for the shipping model and a third for Jarvis. On the macOS runner, whose default heap is about 2 GB, the file ran out of memory after 560 seconds. `explore()` now shares each state's id string across its edges, which cut it to 702 MB under a 1000 MB heap, but the whole file still needs more than 1000 MB and passes at 2000 MB with little room.

## Decision
The `node --test` step of `.github/workflows/test.yml` sets `NODE_OPTIONS=--max-old-space-size=4096` for all three runners. The reason lives here.

## Consequences
- The macOS run has about twice the heap it failed at. A model that grows further will meet this limit instead.
- `node --test` on a developer machine uses Node's default heap; the file passes at 2000 MB.

## Where
- `.github/workflows/test.yml` — the `node --test` step
- `mission-console/lifecycle-model.mjs` — `explore`
