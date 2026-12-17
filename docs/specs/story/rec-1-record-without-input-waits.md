# REC-1: `jarvis.mjs record` with no input fails within 5 seconds instead of holding the worker's turn

Work item: #121. Branch `story/rec-1-record-without-input-waits`, base `064960f`. Spec: `docs/specs/story/rec-1-record-without-input-waits.md`.

## Problem

A worker that runs `node mission-console/jarvis.mjs record <db>` without piping an event waits on stdin forever. In a harness's background shell stdin stays open, so the call ends only when the harness kills it (10 minutes in Claude Code). The worker's turn stays alive the whole time, and the next worker's start for that story is held behind it. Expected: `record` with no input fails within 5 seconds with a message that says to send the event as JSON on stdin, and records nothing.

## Reproduction

`node ~/.ai-sdlc/stories/REC-1/repro.mjs mission-console/jarvis.mjs` spawns `record` against a scratch database three ways, each with a time limit, and kills by pid:

| Case | Today |
|---|---|
| stdin open, nothing sent | still running at 8000 ms, killed |
| event sent in two parts, 1.5 s and 4 s after start, then closed | exit 0 after 4024 ms, `seq 1` recorded |
| stdin closed, nothing sent | exit 1 after 84 ms, "Unexpected end of JSON input" |

Output saved as `reproduction-before.txt` in the story folder.

## Root cause

`mission-console/jarvis.mjs:148`: `JSON.parse(readFileSync(0, 'utf8')...)`. A synchronous read of file descriptor 0 blocks until end of input and cannot be timed out, so an open pipe or terminal with no writer holds the process, and with it the worker's turn.

## Settled decisions

1. Fix the `record` path only, not `readJson`: an HTTP body always ends, and changing that route would need its own request scenario. Settled by the scout.
2. Waiting limit: 5 seconds. Owner, `wait-limit`: "5 seconds (recommended)".
3. The limit covers only the wait for the first byte; once input starts, `record` reads to its end, so a slow event is always recorded. A caller that writes part of an event and never closes stdin still hangs; no reproduction or live story has shown one. Owner, `limit-scope`: "First byte only (recommended)".
4. Fix `record` only. The other `readFileSync(0)` readers (`command-center/serve.mjs:332`, `adapters/harnesses.mjs:365`, `readiness-sync/check-story.mjs:42`, `e2e/scripted.mjs:21`, `e2e/gh-stand-in.mjs:36`) stay as they are, and Jarvis files a follow-up issue for them. Owner, `other-readers`: "Fix `record` only; Jarvis files a follow-up issue for the others (recommended)".
5. No before and after, no architecture diagram (see Run decisions).

## Fix

### mission-console/jarvis.mjs

Replace the synchronous read in `record` with an asynchronous read of `process.stdin`, in one small function that returns the input text. Arm a 5-second timer when reading starts; the first chunk clears it, and the read then collects the chunks as buffers to end of input and decodes them once with `Buffer.concat`, so a character split across chunks survives. When the timer fires, destroy stdin and reject with an `InputError` whose message is "No event arrived on stdin within 5 seconds. Send the event as JSON on stdin, for example: `<json> | node jarvis.mjs record <db>`." Input that ends empty or holds only whitespace rejects with an `InputError` that also contains "Send the event as JSON on stdin". Clear the timer on end of input and on error, so a good call exits at once. The BOM strip, `JSON.parse` and the `AI_SDLC_ACTOR` handling stay as they are, and the store still closes in the existing `finally`. Malformed JSON keeps today's `JSON.parse` message.

### e2e/scripted.mjs

Add a playbook step `{ "stray": "record" }` that runs `process.execPath` with the playbook's own `console` path, `record` and `db` path (not `{{...}}` placeholders, which `fill` turns into empty strings because only `save` fills them), with a stdin pipe it never writes to or closes, as a harness's background shell does, and waits for it to exit before the turn goes on, as a harness holds a turn on that shell. It fails the scripted turn unless the program exits 1 with "Send the event as JSON on stdin" on stderr. It gives up at the turn deadline and kills the child by pid, so a failing run ends and leaves no process behind. `perform` becomes async and takes the turn deadline from its caller; both loops, in `work` and `coordinate`, await it. The other steps keep their behaviour.

### e2e/scenarios/stray-record-without-input.mjs

A scout runs the stray `record`, then records `release-worker` and its `handoff`. The steps wait for the handoff within the turn time limit and then for the planner's assignment within 60 s, as `clean-handoff-with-no-jarvis-chat` does. With the fix the stray step returns in about 5 s. On unchanged code it never returns before the turn deadline, so the scripted scout fails its turn, never hands off, and the scenario fails at the handoff step. That no event is recorded is checked in the process test, where it can fail.

### mission-console/README.md and e2e/README.md

`mission-console/README.md:111` gains the limit (acceptance criterion 6). `e2e/README.md` gains the `stray` step in the playbook step list and a row in the scenario table.

## Acceptance criteria

1. `record` with stdin open and nothing sent exits 1 on its own within 15 s (the 5-second limit plus startup, which a loaded Windows runner can stretch), measured by the process exiting before the test's 30-second kill limit, prints a message containing "Send the event as JSON on stdin", and the database holds no new event.
2. `record` with stdin closed after nothing, or after only whitespace, exits 1 with a message containing "Send the event as JSON on stdin" and records nothing.
3. `record` with an event whose first part arrives at once and whose last part arrives 6 s later (past the limit), split inside a two-byte UTF-8 character of its `detail`, records it with the character intact, exits 0 and prints its `seq`.
4. `record` with an event piped at once exits 0 within 4 s, below the 5-second limit, so no timer is left armed.
5. The new e2e scenario passes on Claude Code and Codex and fails on unchanged code.
6. `mission-console/README.md` reads: "Send one JSON event to `record` on stdin. `record` fails with exit code 1, recording nothing, when no input arrives within 5 seconds or the input is empty." `skills/jarvis/RUNBOOK.md:119` does not change: it tells workers to pipe JSON, which stays true.
7. `e2e/README.md` lists the `stray` step and the new scenario.
8. `node --test` and `node e2e/run.mjs` pass.

## Test level

Process level, because the bug is a process that does not exit. A new `mission-console/jarvis.test.mjs` spawns `jarvis.mjs record` against a temporary database for criteria 1 to 4, each with its own time limit and a kill by pid; criterion 1 fails on unchanged code. The e2e scenario covers criterion 5 and the held start. Focused: `node --test mission-console/jarvis.test.mjs`, `node e2e/run.mjs "Claude Code" stray-record-without-input`, `node e2e/run.mjs Codex stray-record-without-input`. Full: `node affected-tests.mjs`, `node --test`, `node e2e/run.mjs`.

The tests drive stdin through pipes. A Windows console stdin is checked by hand once during implementation (`node mission-console/jarvis.mjs record <scratch db>` in a terminal, nothing typed): if the process does not exit on its own after the limit, the timeout path ends the process with exit code 1 after the store closes.

## Run decisions

- Before and after: none. Owner, `before-after`: "None (recommended)". Nothing in the Command Center shows the bug; the tests and the e2e scenario show it fixed.
- Architecture diagram: none. Owner, `diagram`: "None (recommended for a bug fix)".

## Out of scope

- `readJson` and the `/api/decision` route.
- The other `readFileSync(0)` readers listed in decision 4; Jarvis files the follow-up issue. `command-center/serve.mjs` and `adapters/harnesses.mjs` belong to SRVT-1, which is running now, and this story does not touch them.
- A caller that sends part of an event and never closes stdin (decision 3).
- #55, the "fetch failed" start after five minutes.
- Runbook text (CIRB-1).
- No parallel story changes `jarvis.mjs` or `e2e/scripted.mjs`. `e2e/README.md` and `mission-console/README.md` may conflict with other stories' doc edits; merge `origin/main` before publishing.

## Plan critique

Two Claude seats of distinct classes (Opus and Sonnet), each given the same neutral packet separately. Cross-model review is off in the profile, so no second provider reviewed the plan. Findings and what changed:

1. Both seats, confirmed in `e2e/scripted.mjs:103-111`: `fill` turns `{{console}}` and `{{db}}` into empty strings, so the stray step would run `node "" record ""` and fail with or without the fix. The step is now `{ "stray": "record" }` and takes both paths and `process.execPath` from the playbook.
2. Both seats: the 7 s handoff window from `turn-started` would flake on a slow Windows runner and adds nothing, because unchanged code fails at the turn deadline anyway. Dropped; the scenario waits within the turn time limit.
3. Both seats: criterion 4's 2 s bound could flake on a cold start. Raised to 4 s, still below the 5-second limit.
4. Opus: the e2e "recorded nothing" check could never fail, since no version of `record` records an event from empty input. Dropped from the scenario; criterion 1's process test keeps it.
5. Opus: decoding chunk by chunk would corrupt a character split across chunks. The read now uses `Buffer.concat`, and criterion 3 splits inside a two-byte character.
6. Opus: a Windows console stdin might keep the process alive after `destroy()`; the seat confirmed a pipe exits. Added a manual console check with a fallback exit on the timeout path.
7. Sonnet: `perform` cannot see the turn deadline. It now takes the deadline from its caller, and both loops await it.
8. Sonnet: whitespace sent on a stdin left open clears the timer and then waits, the case decision 3 accepts. Criterion 2 now says stdin is closed.

## Context pack

### Files and entry points

- `mission-console/jarvis.mjs:147-150`: the `record` command. It reads the event with `readFileSync(0, 'utf8')`, a synchronous read of stdin that returns only at end of input and cannot be timed out. This is the bug's root cause.
- `mission-console/jarvis.mjs:21-34`: `readJson`, the HTTP body reader for `POST /api/decision`. Issue #121's agent notes name it, but it is not on the `record` path, and an HTTP request body always ends. Leave it alone; changing that route would trigger the AGENTS.md rule for a refused/accepted request scenario.
- `mission-console/jarvis.mjs:164-171`: the CLI entry catches an error, prints `error.message` and sets `process.exitCode = 1`. An open stdin handle would keep the process alive after that, so a fix must destroy stdin.
- `mission-console/store.test.mjs:272-300`: the existing CLI test that spawns `jarvis.mjs record` with `execFileSync` and piped input. It is the pattern for a process-level test.
- `e2e/scripted.mjs:38-50`: scripted workers record through `cli()`, which uses `spawnSync` with `input`, so stdin always closes. `e2e/scripted.mjs:126-130`: the `run` step uses `spawnSync` with no input, which also closes stdin. No current step can leave stdin open, so the scenario needs a new step.
- `e2e/README.md`: the scenario table and the playbook step list. A new step and scenario each get a line there.
- `e2e/scenarios/released-scout-keeps-planning.mjs` and `release-waits-for-handoff.mjs`: the closest scenarios, a scout that releases and hands off, followed by the planner's staffing.
- Other `readFileSync(0)` readers with the same pattern: `command-center/serve.mjs:332` (`serve.mjs start`, the kickoff on stdin; SRVT-1 owns this file), `adapters/harnesses.mjs:365` (SRVT-1), `readiness-sync/check-story.mjs:42`, `e2e/scripted.mjs:21`, and `e2e/gh-stand-in.mjs:36`.

### Rules that apply

- AGENTS.md: a bug found in a live story gets an e2e scenario that fails without the fix (`e2e/README.md`, "A bug becomes a scenario"). A change to how worker turns start is tried with `node e2e/run.mjs`.
- AGENTS.md: no comments in source files (comment ratchet), no package dependencies, harness-neutral store and Command Center, no names or real work details, and `node affected-tests.mjs` before committing.
- Docs that restate the stdin contract: `mission-console/README.md:111` ("Send one JSON event to `record` on stdin.") and `skills/jarvis/RUNBOOK.md:119` (console access for workers; CIRB-1 is editing runbook text).
- Profile gates: test `node --test`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, and mutation with StrykerJS on the changed ranges. Lint, typecheck, build, dependencies and static analysis are declined.
- Team rule: reply to every pull request comment before resolving it.
- ADRs: the next free number is taken at publish time, only if the fix needs a reason the code cannot show (the last is 0040).

### Commands

- Reproduction: `node ~/.ai-sdlc/stories/REC-1/repro.mjs mission-console/jarvis.mjs` (scratch database in the temp folder, an 8 s limit per call, kill by pid). Output: `reproduction-before.txt` beside it.
- Focused: `node --test mission-console/store.test.mjs` (or the new CLI test file) and `node e2e/run.mjs "Claude Code" <scenario>` and `node e2e/run.mjs Codex <scenario>`.
- Full: `node affected-tests.mjs`, `node --test`, `node e2e/run.mjs`.

### Similar earlier changes

- 073e06e LAUNCH-1 (#115): assign a worker before its program starts; stop a start that cannot be assigned. Same area, how worker turns start, and it added an e2e scenario.
- 802c997 E2E-1 (#45): the scripted-worker e2e rig.
- `e2e/scenarios/release-waits-for-handoff.mjs`: measures that Jarvis is not woken by a release alone, which is the same timing a stray call would disturb.

### Risks

- On Windows, a destroyed pipe stdin or a TTY stdin may still keep the process alive; the fix must be measured by process exit, not by the message alone.
- A timer left armed after a good read keeps every successful `record` alive for the full limit; it must be cleared on end of input.
- PowerShell pipes and `JSON.stringify | node` write at once, but a loaded machine may delay the first byte. Too short a limit would refuse real events.
- The e2e scenario waits out the limit on two harnesses, about 2 × (limit + quiet period) of run time.
- Parallel stories: no listed story changes `jarvis.mjs`. `e2e/README.md` (scenario table) and `mission-console/README.md` may conflict with other stories' doc edits; merge `origin/main` before publishing.
