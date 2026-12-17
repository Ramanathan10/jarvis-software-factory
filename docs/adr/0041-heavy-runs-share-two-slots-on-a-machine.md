# 0041. Heavy runs share two slots on a machine

Status: Accepted
Date: 2026-12-01

## Context
Six stories reached their gates within the same hour on a 16-core machine. Each ran the whole of `node --test`, which starts 15 test processes, beside mutation runs of six processes and end-to-end runs. One story's suite took 47 minutes of wall clock for 13 minutes of test time, and each story spent 68 to 77 minutes in gates against 5 to 8 building.

The profile's `test` gate was still `node --test`, so the gate ran every test file whatever the story changed, and some workers then ran `node affected-tests.mjs` as well.

## Decision
- Before `node affected-tests.mjs` runs a test file or the end-to-end run, it takes one of two slots shared by every checkout on the machine, and waits while both are held. `RUN_SLOTS` sets another number.
- A slot is a file named for its number that holds the holder's process id, in `run-slots` under the system's temporary folder, or in `RUN_SLOT_DIR`. A slot whose holder is no longer running is taken over, so a killed run blocks nobody.
- A run sets `RUN_SLOT_HELD` for everything it starts, so a test that itself starts the runner takes no second slot and cannot wait on its own parent.
- `--list`, and a run with nothing to run, take no slot.
- Since GSTAGE-1 (#300), a story's quick `test` gate for this repository is `node affected-tests.mjs`, and `node e2e/run.mjs` is a final check that runs in publishing, after review. CI still runs the whole of `node --test` and `node e2e/run.mjs` on every pull request (ADR 0040).

## Consequences
- A third run waits and says so once. Its wait is counted in the story's gate time.
- `node --test`, a mutation run and `node e2e/run.mjs` started directly take no slot. The limit holds only for runs started through `affected-tests.mjs`.
- A process id that the system has given to another program keeps a dead holder's slot until that program ends.
- A test file the trace cannot see a reason to rerun is first run again by CI, not by the gate.

## Where
- `run-slot.mjs`, `run-slot.test.mjs`
- `affected-tests.mjs`, `affected-tests.test.mjs`
- `AGENTS.md`
