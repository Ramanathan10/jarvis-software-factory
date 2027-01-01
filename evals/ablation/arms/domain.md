# Jarvis Software Factory

The software factory: lifecycle skills under `skills/` and the Command Center application (`command-center/`, `mission-console/`, `adapters/`). Node 24, no package dependencies.

## Domain rules

- The story store (`mission-console/store.mjs`) and the Command Center are harness-neutral. Anything specific to one agent harness belongs under `adapters/`; every harness is one row in `adapters/harnesses.mjs`.
- An event's `phase` is the phase the story is in after the event. A reviewer's passing `handoff` carries the next phase, never `review`.
- Every accepted write appends to `story.events` and moves `revision` and `updatedAt`.
- The text the store keeps on an event (`detail`) is read back by the coordinator, supervisor, `serve.mjs`, `clear.mjs` and the dashboard; `git grep -n "event.detail"` finds the readers.
- A recorded story must still replay after a store change (`evals/replay.mjs`).
- A change to the HTTP route a decision or worker start arrives on, or to a check that guards it, adds a scenario under `e2e/scenarios/` that sends one request the check refuses and one it accepts.
- `install.mjs` copies only the files git tracks.
- Source files carry no comments; reasons go in `docs/adr/`.
