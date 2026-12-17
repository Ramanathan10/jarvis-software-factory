# STDIN-1: the five remaining stdin readers fail within 5 seconds when no input arrives, instead of waiting forever

Work item: #154. Branch `story/stdin-1-stdin-readers-time-out`, base `594a087`. Spec: `docs/specs/story/stdin-1-stdin-readers-time-out.md`.

## Problem

Five commands read stdin with `readFileSync(0)`, which returns only at end of input. Run with stdin open and nothing sent, as in a harness's background shell, each waits until the harness kills it. When Jarvis or a worker runs one, its turn stays alive, and the story's next worker start waits behind it. REC-1 fixed this for `jarvis.mjs record` only and deferred these five here (REC-1 decision 4). Expected: a call that receives no input fails within a bounded time, says what to send on stdin, and changes nothing.

## Reproduction

`node ~/.ai-sdlc/stories/STDIN-1/repro.mjs <worktree> 15000` starts each reader with a stdin pipe it never writes to or closes, and kills it by its own child handle after 15 s. On `594a087` (`reproduction.txt`):

| Reader | Today |
|---|---|
| `serve.mjs start <story>` | still waiting after 15 s |
| `harnesses.mjs start <harness> <worktree>` | still waiting after 15 s |
| `check-story.mjs <id> --repo <r> --snapshot` | still waiting after 15 s |
| `e2e/scripted.mjs` | still waiting after 15 s, no `scripted-calls.jsonl` line |
| `e2e/gh-stand-in.mjs <state> pr comment --body-file -` | still waiting after 15 s, state unchanged |

## Root cause

A synchronous read of file descriptor 0 cannot be timed out:

- `command-center/serve.mjs:397`: `requestStart(story, readFileSync(0, 'utf8')...)`, before the HTTP post.
- `adapters/harnesses.mjs:422`: `startWorker({ ..., prompt: readFileSync(0, 'utf8') })`.
- `readiness-sync/check-story.mjs:42`: `JSON.parse(readFileSync(0, 'utf8'))`, only with `--snapshot`.
- `e2e/scripted.mjs:21`: `const prompt = readFileSync(0, 'utf8')` at top level.
- `e2e/gh-stand-in.mjs:36`: the default `stdin` of `gh()`, read by `bodyFrom` for `--body-file -`.

SRVT-1 did not fix the `serve.mjs` read; it changed the HTTP reply to `queued`. REC-1's `readEventInput` (`mission-console/jarvis.mjs:36-60`) is the approach to reuse.

## Settled decisions

1. One new module, `mission-console/read-stdin.mjs`, beside `is-main.mjs`, which all four CLIs already import. `jarvis.mjs` keeps REC-1's copy, so this story does not touch STAGE-1's file; moving REC-1's copy onto the module is a later cleanup. Owner, `stdin-helper`: "One new shared module for the five readers; `jarvis.mjs` keeps REC-1's copy for now (recommended)".
2. Limit: 5 seconds, covering only the wait for the first byte; once input starts, the reader reads to its end. A caller that sends part of its input and never closes stdin still waits. Settled by the planner on the owner's REC-1 answers (`wait-limit`, `limit-scope`); a kickoff piped by Jarvis arrives at once.
3. Input that ends empty or holds only whitespace is refused with the same hint, as in REC-1. Settled by the planner: the daemon already refuses an empty kickoff ("Send the kickoff prompt."), `check-story.mjs` fails on it with a JSON parse error, `scripted.mjs` with "The prompt names no story.", and no rig caller pipes an empty body.
4. Fix both test rigs too. Their real callers always close stdin, so they hang only when run by hand, but the issue lists them and the change is a few lines each. Owner, `rigs`: "Fix both rigs too, a few lines each (recommended)".
5. One scenario in which a scripted Jarvis turn runs `serve.mjs start` with stdin open; it generalizes the `stray` step in `e2e/scripted.mjs` (STAGE-1's file). Owner, `e2e-scenario`: "Add one scenario for `serve.mjs start` in a Jarvis turn (recommended)".
6. No before and after, no architecture diagram. Owner, `before-after`: "None (recommended)"; `diagram`: "None (recommended for a bug fix)".
7. The `serve.mjs start` CLI read runs before `requestStart`, so the HTTP route, `startWorker`, `deliver` and the decision-delivery model do not change; `verify-decision-delivery` does not apply. Settled by the planner.

## Fix

### mission-console/read-stdin.mjs (new)

`readStdin(what, hint)` returns a promise of the text on stdin. It arms a 5-second timer when reading starts; the first chunk clears it; chunks are joined with `Buffer.concat` and decoded once, so a character split across chunks survives. On the timer it destroys stdin and rejects with a plain `Error`: "No <what> arrived on stdin within 5 seconds. <hint>". Input that ends empty or whitespace-only rejects with "The <what> on stdin is empty. <hint>". A stdin error rejects with that error. The timer is cleared on end and on error, so a good call exits at once. It throws `Error`, not `InputError`: that class lives in `store.mjs`, which would pull the store into `harnesses.mjs` and `gh-stand-in.mjs`, and every CLI prints only `error.message`.

### command-center/serve.mjs

Only the `start` branch of the CLI block (`:397`): `await readStdin('kickoff', 'Send the kickoff prompt on stdin, for example: <kickoff> | node serve.mjs start <story> [port].')`, then the existing BOM strip and `requestStart`. `deliver`, the route and the daemon start are unchanged. The existing catch prints the message and sets exit code 1. STALE-1 changes this file's daemon start; this touches only the one line.

### adapters/harnesses.mjs

Inside the existing `try` of the `start` path (`:421-428`), await `readStdin('kickoff', 'Send the kickoff prompt on stdin, for example: <kickoff> | node harnesses.mjs start <harness> <worktree>.')` before `startWorker`, so a refusal starts nothing and the catch's `process.exit(1)` runs after the read settles. The `models` path and `startWorker` are unchanged.

### readiness-sync/check-story.mjs

Inside the existing `try` (`:41-49`), with `--snapshot`, `JSON.parse(await readStdin('snapshot', 'Send the snapshot as JSON on stdin, for example: <json> | node check-story.mjs <id> --repo <owner/name> --snapshot.'))`. The profile read stays before it, so PROF-1's "with --snapshot a broken profile answers without reading stdin" still holds. The catch prefixes "The story could not be read: " and exits 1.

### e2e/scripted.mjs

`const prompt = await readStdin('prompt', 'Send the prompt on stdin.')` with a catch that calls `fail`, before the `scripted-calls.jsonl` append, so a refused call logs no call. The `exited` line in `scripted-turns.jsonl` is still written on every exit; that is the rig's bookkeeping.

### e2e/scripted.mjs `stray` step

`stray(deadline)` takes the kind: `record` keeps today's program, arguments and expected hint; a new `start` runs `process.execPath` with `book.serve`, `start`, the story id and `book.port`, with a stdin pipe it never writes to or closes, and requires exit 1 with "Send the kickoff prompt on stdin". Both record an activity naming the refused command. `perform` dispatches `{ "stray": "start" }`.

### e2e/gh-stand-in.mjs

`gh()` stays synchronous and keeps its `stdin` option (`gh-stand-in.test.mjs` calls it synchronously). The `isMain` block, only when `parse(args.slice(2)).values['body-file'] === '-'` (the same test `bodyFrom` uses, so `--body-file -`, `--body-file=-` and `-F -` all count), awaits `readStdin('body', 'Send the body on stdin for --body-file -.')` and passes `stdin: () => text`. A refusal exits 1 before `gh()` runs, so `calls.log` and `pulls.json` stay as they were. RBMG-1 also changes this file.

### e2e/scenarios/stray-start-in-jarvis-turn.mjs

Modelled on `stray-record-in-jarvis-turn`: a scout ends its turn still assigned and wakes Jarvis; the scripted Jarvis turn runs `{ "stray": "start" }`, then records an activity. The activity must come after the refused start. On unchanged code the start holds the Jarvis turn to its deadline, the step fails the turn, and the activity never comes. That nothing was posted is checked in the process test, where it can fail.

### e2e/README.md

The `stray` step line names both kinds; the scenario table gains the new row.

## Acceptance criteria

1. The reproduction no longer waits: each reader in it exits on its own within 15 s.
2. `serve.mjs start <story> <port>` with stdin open and nothing sent exits 1 within 15 s (measured against the test's 30-second kill by its own child handle), prints "Send the kickoff prompt on stdin", and sends no request to a test HTTP server listening on that port.
3. `harnesses.mjs start "Claude Code" <temp worktree>`, run with its own temporary `AI_SDLC_HOME` and a `PATH` that holds no harness program (so no case, red or green, can start a real worker the test could not stop), with stdin open and nothing sent exits 1 within 15 s, prints "Send the kickoff prompt on stdin", and starts no worker: no folder `workers` or log appears under that `AI_SDLC_HOME`.
4. `check-story.mjs 14 --repo owner/name --snapshot` with stdin open and nothing sent exits 1 within 15 s and prints "The story could not be read: No snapshot arrived on stdin within 5 seconds. Send the snapshot as JSON on stdin".
5. Each of the three, with stdin closed after nothing or after only whitespace, exits 1 with its hint, and changes nothing as in 2 and 3.
6. `readStdin` resolves input whose first part arrives at once and whose last part arrives 6 s later, split inside a two-byte UTF-8 character, with the character intact; input piped at once resolves and the child exits less than 4 s after `readStdin` was called, measured inside the child from the call to its exit (so Node start-up does not count), below the limit, so no timer is left armed.
7. `serve.mjs start` with a kickoff piped at once still posts it and prints the daemon's reply (existing behaviour, a BOM still stripped).
8. `scripted.mjs` with stdin open and nothing sent exits 1 within 15 s, prints "Send the prompt on stdin" and writes no `scripted-calls.jsonl` line; `gh-stand-in.mjs <state> pr comment 1 --body-file -` likewise exits 1 with "Send the body on stdin", and so do `pr comment 1 --body-file=-` and `pr comment 1 -F -`; and leaves `calls.log` and `pulls.json` unchanged; `gh-stand-in.test.mjs` passes unchanged.
9. `stray-start-in-jarvis-turn` passes on Claude Code and Codex, and fails with only `serve.mjs` reverted to `594a087` (the new `stray` kind kept), with the turn killed at its deadline by the start variant of the "still running" message, not with "Unknown playbook step"; `stray-record-without-input` and `stray-record-in-jarvis-turn` still pass; `e2e/README.md` lists the `start` kind and the scenario.
10. Docs that say the input goes "on stdin" do not change, since piping still holds: `README.md:39`, the usage lines at `harnesses.mjs:407` and `check-story.mjs:31`, `skills/jarvis/RUNBOOK.md:16` and `:186`, `skills/jarvis/BACKGROUND.md:17` (RBMG-1's files), ADR 0004, 0005 and 0013.
11. `node affected-tests.mjs --e2e` and `node --test` pass.

## Test level

Process level, because the bug is a process that does not exit. Each reader gets a test in its own test file (`command-center/serve.test.mjs`, `adapters/harnesses.test.mjs`, `readiness-sync/check-story.test.mjs`, `e2e/scripted.test.mjs` and `e2e/gh-stand-in.test.mjs`) that spawns the CLI with a stdin pipe left open, waits for exit with a 30-second limit, and kills only its own child by its handle. Criterion 6 is a new `mission-console/read-stdin.test.mjs` that spawns a small Node program importing the helper. Each no-input test fails on `594a087` by reaching the kill limit. Windows console stdin is checked once by hand (`node command-center/serve.mjs start X` in a terminal, nothing typed); if it does not exit, the timeout path ends the process after its message.

Focused: `node --test mission-console/read-stdin.test.mjs command-center/serve.test.mjs adapters/harnesses.test.mjs readiness-sync/check-story.test.mjs e2e/scripted.test.mjs e2e/gh-stand-in.test.mjs`, and `node e2e/run.mjs "Claude Code" stray-start-in-jarvis-turn`. Full: `node affected-tests.mjs --e2e`, `node --test`.

## Run decisions

- Before and after: none (decision 6). Nothing in the Command Center shows the bug; the process tests show it fixed.
- Architecture diagram: none (decision 6).

## Out of scope

- `jarvis.mjs` and REC-1's `readEventInput` (decision 1); `readJson` and the HTTP routes.
- `serve.mjs deliver`, the daemon start (STALE-1), `startWorker` and the decision-delivery model.
- Fake worker programs in `adapters/harnesses.test.mjs:850` and `command-center/supervisor.test.mjs:304`; their parents always close stdin.
- A caller that sends part of its input and never closes stdin (decision 2).
- Shared files: `serve.mjs` (STALE-1), `e2e/scripted.mjs` (STAGE-1), `e2e/gh-stand-in.mjs` (RBMG-1), `e2e/README.md`. Each change here is the stdin read or the `stray` step only. Whichever story publishes second rebases onto the first.

## Plan critique

Two Claude seats of distinct classes (Opus and Sonnet), each given the same neutral packet separately. Cross-model review is off in the profile, so no second provider reviewed the plan. Findings and what changed:

1. Both seats, confirmed in `e2e/gh-stand-in.mjs:5-22,63`: `parse` also maps `-F -` and `--body-file=-` to a body from stdin, so a raw-argument check would leave both hanging. The early read now uses `parse(...).values['body-file'] === '-'`, and criterion 8 covers all three spellings.
2. Opus, confirmed in `adapters/harnesses.mjs:289-296`: on `594a087` an empty prompt goes straight to `startWorker`, which spawns the real `claude` detached, so a red run of criterion 5 could leave a worker the test cannot stop. Criterion 3 now runs the CLI with its own `AI_SDLC_HOME` and a `PATH` holding no harness program.
3. Opus: on `594a087` the scenario would fail on "Unknown playbook step", proving nothing. Criterion 9 now reverts only `serve.mjs` and names the expected failure.
4. Both seats: a 4 s bound measured from spawn counts Node start-up and could flake under parallel runs. Criterion 6 now measures inside the child from the `readStdin` call.

## Context pack

Registered by the scout: `~/.ai-sdlc/stories/STDIN-1/context-pack.md`. Summary: five readers reproduced as above; REC-1 (`13bf691`) is the precedent; `gh()` must stay synchronous; `harnesses.mjs` exits with `process.exit`, so the read is awaited first; `scripted.mjs` writes its `exited` line on every exit; shared files with STALE-1, STAGE-1 and RBMG-1.

## Context pack

STDIN-1, issue #154. Base `594a087` (origin/main). Scout: Black Widow.

### Files and entry points

The five readers that still wait forever (current lines; the issue's numbers have drifted):

- `command-center/serve.mjs:397`: `serve.mjs start <story> [port]` calls `requestStart(story, readFileSync(0, 'utf8').replace(/^\uFEFF/, ''), port)`. The read runs before the HTTP post, so a timeout there sends nothing to the daemon. STALE-1 also changes this file (daemon start); touch only this line's read.
- `adapters/harnesses.mjs:422`: `node harnesses.mjs start <harness> <worktree>` calls `startWorker({ ..., prompt: readFileSync(0, 'utf8') })`. The read is evaluated before `startWorker`, so a timeout there launches nothing. The CLI exits with `process.exit`, so an async read must finish before `startWorker` and before any exit. Usage line `:407` says "(kickoff prompt on stdin)".
- `readiness-sync/check-story.mjs:42`: only with `--snapshot`; `JSON.parse(readFileSync(0, 'utf8'))`. Errors go to "The story could not be read: <message>", exit 1. Caller: `skills/jarvis/RUNBOOK.md:186` tells Jarvis to run it again with the snapshot JSON on stdin for Linear (`inApp`). No `check-story.test.mjs` test drives the CLI's stdin today (check before planning).
- `e2e/scripted.mjs:21`: `const prompt = readFileSync(0, 'utf8')` at module top level. The real spawner (`adapters/harnesses.mjs:295`, `child.stdin.end(prompt)`) always ends stdin, so the rig only hangs when run by hand. Its `process.on('exit')` at `:10` appends `{event: 'exited'}` to `scripted-turns.jsonl` on any exit, including a timeout exit; `e2e/daemon.mjs:9` and `e2e/rig.mjs:99` read that file. STAGE-1 also changes this file.
- `e2e/gh-stand-in.mjs:36`: `gh(state, args, { stdin = () => readFileSync(0, 'utf8') })`. Read lazily by `bodyFrom` (`:63`) only for `--body-file -`, used by `pr create` (`:87`), `pr edit` (`:105`) and `pr comment` (`:114`). `gh()` is a synchronous export: `e2e/gh-stand-in.test.mjs:39-68` calls it synchronously, so it must stay sync. The low-ripple fix reads stdin asynchronously in the `isMain` block (`:131-143`) only when `--body-file -` is present and passes the text as `stdin`. RBMG-1 also changes this file.

Already fixed, the precedent to reuse: `mission-console/jarvis.mjs:36-60` `readEventInput()` (REC-1, commit `13bf691`, spec `docs/specs/story/rec-1-record-without-input-waits.md`). A 5 s timer armed when reading starts; the first chunk clears it; chunks joined with `Buffer.concat` and decoded once; on timeout `process.stdin.destroy()` and reject with an `InputError` "No event arrived on stdin within 5 seconds. Send the event as JSON on stdin, for example: ..."; empty or whitespace-only input rejects with the same hint. `jarvis.mjs` is in the expected files only if the plan moves `readEventInput` into a shared module; STAGE-1 changes `jarvis.mjs`, so that is a decision, not a given.

Correction to the kickoff: SRVT-1 (#55, `docs/specs/story/srvt-1-serve-start-deliver-timeout.md`) did not fix the `serve.mjs` stdin reader. It made `start` and `deliver` reply `queued` at once instead of holding the HTTP reply behind a running turn. `serve.mjs:397` still calls `readFileSync(0)`. The approach to reuse is REC-1's.

Not in scope, listed so nobody sweeps it: `adapters/harnesses.test.mjs:850` (a fake worker program that reads `readFileSync(0)`; its parent always ends stdin) and `command-center/supervisor.test.mjs:304`.

### Rules that apply

- `AGENTS.md`: `node affected-tests.mjs` before committing; the test gate is `node affected-tests.mjs --e2e`. No package dependencies. Source files carry no comments (`comment-ratchet.json`). A bug found in a live story gets an e2e scenario that fails without the fix (`e2e/README.md`); a change to how workers start is tried end to end with `node e2e/run.mjs`. Keep the store and Command Center harness-neutral. Stryker cannot activate mutants in `command-center/ui` (not touched here).
- Kickoff: touch only the stdin reads in files other stories change (`serve.mjs` STALE-1, `jarvis.mjs` and `e2e/scripted.mjs` STAGE-1, `e2e/gh-stand-in.mjs` RBMG-1). Tests that start processes stop only processes they started, by their own child handle, not a recorded PID. ADR only if the fix needs a reason the code cannot show; next free number at publish time (0046 today).
- Profile: cross-model review off; implementation level full; mutation by Stryker on changed ranges; before-and-after and diagram: ask, recommend none.
- Issue's expected behaviour: "a call that receives no input fails within a bounded time, says what to send on stdin, and changes nothing."

### Commands

- Reproduction: `node ~/.ai-sdlc/stories/STDIN-1/repro.mjs <worktree> 15000`; output in `reproduction.txt` beside it.
- Focused tests: `node --test mission-console/jarvis.test.mjs adapters/harnesses.test.mjs command-center/serve.test.mjs readiness-sync/check-story.test.mjs e2e/scripted.test.mjs e2e/gh-stand-in.test.mjs`.
- E2E: `node e2e/run.mjs "Claude Code" <scenario>`; full `node e2e/run.mjs`.
- Gate: `node affected-tests.mjs --e2e` (run detached and wait in chunks; it exceeds one command's limit). Full: `node --test`.

### Similar earlier changes

- REC-1 (`13bf691`): the same bug for `jarvis.mjs record`. Process-level tests in `mission-console/jarvis.test.mjs:13-140` spawn the CLI with a 30 s kill limit via the child handle and check exit code, message, timing, a split UTF-8 character after the limit, a stdin error, empty input and a BOM. E2E: `stray` step in `e2e/scripted.mjs:125-142` and scenarios `stray-record-without-input.mjs`, `stray-record-in-jarvis-turn.mjs`. REC-1 decision 4 deferred these five readers to this issue.
- SRVT-1: `serve.mjs start` CLI output shape (`queued` replies, exit codes) that a timeout path must not disturb.

### Risks

- Windows console stdin: REC-1 flagged that `destroy()` might not end the process; it added a fallback exit on the timeout path. Carry that forward per reader.
- `harnesses.mjs` and `check-story.mjs` exit with `process.exit`/`process.exitCode`; an async read must be awaited before the existing exit, or the process exits before the timer or ends with the timer still armed.
- `scripted.mjs` writes `scripted-turns.jsonl` on every exit, so "changes nothing" for that rig means no `scripted-calls.jsonl` line and no store write; the `exited` line is the rig's bookkeeping.
- Keeping `gh()` synchronous; changing its signature breaks `gh-stand-in.test.mjs` and any rig caller.
- Shared-file conflicts: STALE-1 (`serve.mjs`), STAGE-1 (`jarvis.mjs`, `e2e/scripted.mjs`), RBMG-1 (`e2e/gh-stand-in.mjs`). Rebase onto whichever publishes first.
- A first-byte limit leaves a caller that sends part of the input and never closes stdin waiting forever, as REC-1 decision 3 accepted.

Open decisions for the planner and owner (not settled by the scout):

1. One shared helper (for example moving `readEventInput` into a module that `jarvis.mjs` and the four CLIs import) or a copy per file. A shared module touches `jarvis.mjs` (STAGE-1).
2. The same 5 s first-byte limit everywhere, or a different one for kickoff prompts.
3. Whether the two test rigs (`scripted.mjs`, `gh-stand-in.mjs`) are fixed or left, since their real callers always end stdin.
4. Which live path gets an e2e scenario (AGENTS.md: a live-story bug gets one), for example a new `stray` kind in `scripted.mjs` running `serve.mjs start` with no input, which touches STAGE-1's file.
5. Before-and-after and diagram: recommend none (nothing in the Command Center shows the bug).
