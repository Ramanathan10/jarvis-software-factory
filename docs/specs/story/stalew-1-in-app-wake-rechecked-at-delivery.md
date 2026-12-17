# STALEW-1: An in-app wake is sent only while its condition still holds, and never twice for one revision across an extension restart

Work item: GitHub issue 243. Branch `story/stalew-1-in-app-wake-rechecked-at-delivery`, base `4fc294e`. Spec: `docs/specs/story/stalew-1-in-app-wake-rechecked-at-delivery.md`.

## Problem

Observed: while the Jarvis chat in the GitHub Copilot app is busy, Command Center wakes queue up and arrive 30 minutes or more later, after the story has changed. One said "no worker assigned" for a story that was staffed by then. After an extension restart, the same wake arrived three times for one story revision.

Expected: the extension does not deliver a wake whose condition no longer holds, and a wake already sent for a story revision is not sent again after a restart.

Affects the owner running stories in the Copilot app: Jarvis spends turns on stale wakes and can act on them (staffing an already staffed story).

## Reproduction

1. Restart repeat, run on base `4fc294e`. A scratch script opens a console service on a temp database, creates story REPRO-1 with harness "GitHub Copilot app" and no worker, then builds two `createInAppWatch` watches on that service with `now` two minutes ahead (past `quietMs`). The first watch runs `check()` twice; the second, standing in for a restarted extension, runs `check()` once. Output:
   - `story phase scout revision 1 worker none`
   - `2 wakes:`
   - `first watch: Story REPRO-1 is in scout with no worker assigned ... Raised at story revision 1, sent 2026-12-11T23:43:08.749Z. ...`
   - `second watch (restart): Story REPRO-1 is in scout with no worker assigned ... Raised at story revision 1, sent 2026-12-11T23:43:08.750Z. ...`
   The first watch's second `check()` correctly sends nothing; the restarted watch wakes again for the same revision.
2. Late wake. This half runs only inside the Copilot app, so it was not run here. In the app, `wake` is `session.send({ prompt })` with no `mode`; the SDK's default mode is "enqueue" (`~/.copilot/pkg/universal/1.0.40/copilot-sdk/types.d.ts:1190-1195`), so the message waits until the chat's current turn ends. The issue reports one arriving 30+ minutes late saying "no worker assigned" for a staffed story. On base, `check()` calls `wake()` as soon as the condition holds, whatever the chat is doing.

## Root cause

- `adapters/copilot/extension.mjs:37`: `wake: ({ text }) => session.send({ prompt: ... })` enqueues. Once queued, nothing can recall or recheck the message.
- `command-center/in-app.mjs:27`: `const told = new Map()` is in memory only, so a restart loses which wakes were sent and whether the owner was already asked.

## Settled decisions

1. Hold, then recheck (owner, `stalew-delivery`): while the Jarvis chat is in a turn the watch sends nothing; when the chat goes idle it rechecks every story against a fresh snapshot and sends only the wakes still true.
2. Hawkeye pull request wakes (`look()`) and owner-decision forwards (`onDecision`) are unchanged (owner, `stalew-scope`). Jarvis already checks a Hawkeye wake's event seq against pending, and an owner decision stays true however late it lands.
3. Sent wakes are remembered in a small JSON file under the AI SDLC home; a missing or corrupt file means start empty; no store change (owner, `stalew-persist`).
4. No held-message buffer (planner). A wake held while the chat is busy is simply not raised yet. The next `check()` after idle reads a fresh snapshot, so the condition is rechecked by the existing code, with no separate recheck API.
5. Busy is tracked by the adapter from SDK events (planner): `assistant.turn_start` sets busy, `session.idle` clears it. Listeners are registered once after `joinSession`, not in canvas `open`, so the state is known before the canvas opens.
6. The extension starts not busy (planner). A turn already running when it loads behaves as today: the wake is queued until that turn ends. Starting busy would send nothing at all if no idle event ever arrived.
7. Bound (planner): when `stallMs` (30 minutes) has passed since the last `assistant.turn_start` with no idle, the watch treats the chat as ready and sends as today. Timing from the last turn start, not the first, keeps a long multi-turn run held until idle; only one stuck turn or a missed idle reaches the bound. A missed idle event then cannot silence the watch for good; a truly stuck turn would not deliver an enqueued message either.
8. No loop (planner): the idle that follows our own wake runs `check()`, which finds the record already set for that revision and sends nothing.
9. The file keeps `asked` with each entry (planner). `ask()` keys its question id on the story's top seq, so a restart that forgot `asked` would raise a second Done/Hold card.
10. `waiting()` keeps its meaning (planner): "woken at this revision, since X". It now survives a restart, so the board's "Waiting on Jarvis" mark does too.
11. `ask()` is unchanged (planner): the owner's card comes `askMs` after a wake was actually sent. While the chat is busy no wake is sent, so no card is raised; Jarvis is working.
12. The wake text keeps its revision and send stamp, and the runbook keeps its stale-revision rule as a backstop (planner).
13. No before-and-after capture (owner, `stalew-comparison`); the failing-then-passing e2e step is the evidence.
14. No architecture diagram (owner, `stalew-diagram`).

## Fix

### command-center/in-app.mjs

- `createInAppWatch` takes two new options: `ready` (a function, default `() => true`) and `file` (a path, default none).
- `check()`: when `ready()` returns false it raises no wake and records nothing. `ask()` for an existing record still runs, since it does not message the chat.
- The watch exposes `idle()`, which runs `check()` once (through the same error-logging path as the poll timer).
- With `file` set: `told` is loaded at creation from JSON `{ [storyId]: { revision, at, why, asked } }`. A missing file, unreadable file, invalid JSON or wrong shape loads as empty. After any change to `told` (send, failed send rollback, ask, delete) the whole map is written back; a failed write is logged, not thrown. `check()` also drops entries for stories missing from the snapshot, so the file cannot grow without bound. Without `file` the watch stays in memory, as today.

### adapters/copilot/extension.mjs

- Keeps `busy` and `since`. After `joinSession`: `session.on("assistant.turn_start", ...)` sets busy and sets `since` to now on every turn start; `session.on("session.idle", ...)` clears busy and calls `watch.idle()`.
- Passes `ready: () => !busy || Date.now() - since >= stallMs` and `file: join(home, "in-app-wakes.json")`, where `home` is `AI_SDLC_HOME` or `~/.ai-sdlc` (the expression the file already uses for `copilot-models.json`, moved up so both share it).
- `onDecision` and `look()` are unchanged.

### docs/adr/0050-in-app-wakes-wait-for-an-idle-chat.md

Why the watch holds a wake until the chat is idle instead of recalling a queued one (the SDK cannot), why it starts not busy with a 30-minute bound, why the record is a file and not a store event, and why Hawkeye and decision messages are left as they are.

### skills/jarvis/RUNBOOK.md

- Line ~93 (Wake the coordinator), replace "and the chat can deliver it late, after a long run of turns" with: "The extension holds a stuck-story or quiet-worker message while the chat is in a turn and sends it only if it still holds when the chat goes idle; Hawkeye messages are not held. A message can still arrive late, so compare..." (the rest of the row unchanged).
- Stuck stories bullet: add "The wake and the 'Waiting on Jarvis' mark survive an extension restart."
- Line ~99 (Quiet workers): after "It wakes Jarvis once when an assigned worker has recorded nothing for 30 minutes and is not waiting on the owner", add "; like a stuck-story message, it waits for the chat to go idle and is dropped if the worker has recorded something by then".
- Checked, no change: `mission-console/README.md` (its wake text is about the background watcher and Hawkeye) and `e2e/README.md` (its wake rows are daemon scenarios, not the in-app watch).

## Acceptance criteria

1. The reproduction no longer fails: with the chat busy, a story that is unstaffed and then staffed before the chat goes idle gets no "no worker assigned" wake.
2. While `ready()` is false, `check()` sends no wake and records nothing for any story.
3. On `idle()`, a story whose condition still holds gets exactly one wake, and the idle after that wake sends nothing more.
4. A second watch on the same `file` sends no wake for a story revision the first already woke, and raises no second Done/Hold card when `asked` was set.
5. A missing file, an empty file and invalid JSON each load as empty without throwing; the next send writes a valid file.
6. An entry for a story that is closed, no longer in-app, or missing from the snapshot is removed from the file on the next `check()`.
7. In the extension, `assistant.turn_start` holds wakes, `session.idle` releases them and runs a check, a later `assistant.turn_start` restarts the `stallMs` clock, and `stallMs` after the last turn start with no idle sends as today.
8. `look()` and `onDecision` messages are sent exactly as before.
9. RUNBOOK.md and ADR 0050 carry the wording above.

## Test level

Written first by a separate subagent after approval, each failing before the fix:
- Unit, `command-center/in-app.test.mjs`: criteria 1 to 6 and 8 with the existing fake `wake`, `now` and service, plus a temp folder for `file` (closed and removed in one `t.after`, per AGENTS.md).
- Adapter, `adapters/copilot/extension.test.mjs`: the `joinSession` stub gains `on(type, handler)` and a way to emit `assistant.turn_start` and `session.idle`; criterion 7. Its child already runs with `AI_SDLC_HOME` in a temp folder (line 112), so `in-app-wakes.json` never touches the owner's real home; the test checks the file lands there.
- End to end, `e2e/in-app.mjs`: passes `file` under the run's own temp `home`. A new step holds `ready` false while a story goes unstaffed, assigns a worker, then sets `ready` true and runs `check()`, and expects no "no worker assigned" wake; a second watch on the same file expects no repeat. It drives the hold through `ready` and `check()`, not `idle()`, so on main it fails because a wake was sent, not with a `TypeError`.
- Text: a test that RUNBOOK.md's Wake the coordinator row states the hold.
- Focused: `node --test command-center/in-app.test.mjs adapters/copilot/extension.test.mjs` and `node e2e/run.mjs`.
- Full gate: `node affected-tests.mjs --e2e`.

## Run decisions

1. Before and after: none (owner, `stalew-comparison`). The new `e2e/in-app.mjs` step fails on main (a stale wake is sent; a restart resends it) and passes with the fix; the PR shows that test output. Sent as `comparison: false`.
2. Architecture diagram: none (owner, `stalew-diagram`). ADR 0050 and the runbook explain the hold in words. No `diagram` sent.

## Out of scope

- Hawkeye wakes and owner-decision forwards (decision 2).
- Background Jarvis and `coordinator.mjs`: it records `jarvis-woken` durably and does not use this watch.
- The store, its events and the lifecycle model: unchanged.
- Two Jarvis chats with the extension loaded on one machine would share `in-app-wakes.json` and overwrite each other's entries. The app runs one Jarvis chat per owner; not designed for.
- HWAKE-1 (#241) changes `observed()`/`look()` in the same file; this story rebases onto it if it merges first and greps the changed names after each rebase. RELOAD-1 (#246) may touch the extension; same rule.

## Plan critique

No second provider ran: the owner has limited this work to Claude Code with no cross-model review. The plan was checked by a stronger Claude reviewer, which proposed gating `check()` instead of buffering held messages (decision 4), persisting `asked` (decision 9) and registering listeners at `joinSession` (decision 5). Its second pass added: timing the bound from the last turn start (decision 7), the Quiet workers runbook line, test home isolation, an e2e step that fails on main by sending a wake rather than by a missing method, and running the restart reproduction.

## Context pack

### Files and entry points

- `command-center/in-app.mjs`: `createInAppWatch`, `check()`, `send()`, `ask()`, `waiting()`, `look()`, `start()`.
- `adapters/copilot/extension.mjs`: builds the watch with `wake: session.send`; `joinSession`; `onDecision`.
- Tests: `command-center/in-app.test.mjs`, `adapters/copilot/extension.test.mjs`, `e2e/in-app.mjs`.
- Docs: `skills/jarvis/RUNBOOK.md` (Wake the coordinator row, Stuck stories, Quiet workers), `docs/adr/`.

### Rules that apply

- `AGENTS.md`: source files carry no comments; tests close a held folder and database in one `t.after` hook before removing it; never kill a process ID read from a file; keep the application free of package dependencies.
- Gate: `node affected-tests.mjs --e2e`.

### Commands

- Focused: `node --test command-center/in-app.test.mjs adapters/copilot/extension.test.mjs`, `node e2e/run.mjs`.
- Full: `node affected-tests.mjs --e2e`.

### Similar earlier changes

- ADR 0049 (lesson PR comments ask the owner); the `action-jarvis-` notice and Hold handling in `in-app.mjs`.

### Risks

- HWAKE-1 (#241) and RELOAD-1 (#246) may change the same files; grep the changed names after each rebase.
- Tests that sleep on timers flake under load; use polling with a deadline.
