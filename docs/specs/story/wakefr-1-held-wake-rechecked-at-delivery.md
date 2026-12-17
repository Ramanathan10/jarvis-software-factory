# WAKEFR-1: An in-app wake is never queued behind a busy Jarvis chat, so it cannot arrive stale

Work item: WAKEFR-1. Branch `story/wakefr-1-held-wake-rechecked-at-delivery`, base `29508cd`. Rebase onto `origin/main` (`08f9956`, which changed `skills/jarvis/RUNBOOK.md`) before editing the RUNBOOK. Spec: `docs/specs/story/wakefr-1-held-wake-rechecked-at-delivery.md`.

## Problem

In the GitHub Copilot app, `session.send` to a busy Jarvis chat queues the message, and nothing can recall it. STALEW-1 holds stuck-story and quiet-worker wakes until `session.idle`, but some paths still send while busy. The wake then lands stale, for example "no worker assigned" for a story already staffed. The owner saw this after a 30+ minute Jarvis turn. The owner-decision forward has the same flaw in its text: it states the worker as at send time.

## Reproduction

`repro.test.mjs` in the story folder runs the real extension with a stub SDK whose `send` queues while busy and delivers at `session.idle` (output: `reproduction.txt`). Both cases fail on `29508cd`. In R1 (stall bound), a "no worker assigned" wake is sent while busy, past `stallMs`. In R2 (load mid-turn), it is sent at 17 ms. In each, the story is then staffed, and the idle delivers the stale revision-1 wake. The issue's literal case already passes on main.

## Root cause

- R1: `adapters/copilot/extension.mjs:41`, `ready: () => !busy || Date.now() - since >= stallMs`. Past the bound, `check()` (`command-center/in-app.mjs:169`, 199, 203) sends while the chat is in a turn.
- R2: `extension.mjs:13`, `let busy = false`. A turn running at load is invisible.
- R3, found in plan critique: `check()` reads `ready()` once per pass (`in-app.mjs:169`). At an idle it sends a wake for every qualifying story in that pass. The first message starts a Jarvis turn, so the rest queue behind it.
- SDK docs: `turn_start` and `turn_end` fire per model call (`session-events.d.ts:1516`, `:1825`), and an abort ends in `session.idle` (`:388`). Only `session.idle` ends a chat turn.
- Forward text: `extension.mjs:29-33`.

## Settled decisions

1. At the bound, send nothing to the chat. Keep holding and tell the owner. A story nobody works on gets the existing Done/Hold card, and the dashboard notice says the Jarvis chat has been in one turn for 30+ minutes. Held wakes go at the next idle and are rechecked then (`wakefr-r1-bound`).
2. Start busy, timed from load. The first `session.idle` releases held wakes. With no idle, decision 1's bound applies (`wakefr-r2-load`).
3. Forwards are in scope, text only. The forward stops stating the worker and tells Jarvis to read the handover, forward to the worker assigned then, or start one if none is. Forwards are still sent at once (`wakefr-forwards`).
4. The delivery model is not applicable and is unchanged (`wakefr-delivery-model`).
5. The busy tracking and the bound move into the watch in `in-app.mjs`, fed by a new chat-state option. The extension only forwards SDK events. A new e2e step fails on main for the real reason (`wakefr-e2e`).
6. No before-and-after and no architecture diagram (`wakefr-run-decisions`).
7. Planner: every message the watch hands to the chat marks it busy at once, so one idle releases at most one held wake. This fixes R3, which follows from decision 1's intent.
8. Planner: Hawkeye wakes (`look()`) stay unheld, as in ADR 0050, but they also mark the chat busy (decision 7).
9. Planner: one bound card per story per busy stretch. A busy stretch runs from the first busy moment (load, a `turn_start`, or our own send) to `session.idle`. The carded set is in memory and cleared only at idle. A restart starts a fresh stretch with a fresh clock, so it cannot card again within `stallMs`.

## Fix

### command-center/in-app.mjs

- Remove the `ready` option. Add the option `busy` (default `true`): the chat's state at creation. The watch keeps `since` (the last busy mark, which the bound counts from, as ADR 0050 does) and `stretch` (the first busy mark since the last idle, which the minutes in the card and notice count from). Both are set to `now()` at creation when busy.
- `watch.turnStarted()` marks the chat busy: busy is set, `since = now()`, and `stretch` is set if it was unset. It clears nothing.
- `watch.chatIdle()` clears busy, `stretch`, the carded set and the notice list, and runs no check. `watch.idle(reconnecting)` calls `chatIdle()`, then `check(reconnecting)`.
- `start()` polls `check` (with `idle()`'s error catch), and its first pass is `check(true)`. A poll never clears busy.
- `check()` reads busy live for each story, not once per pass.
- `send()`, `decide()` before calling `notifyDecision`, and `look()` before calling `wake` mark the chat busy before the call, the way `turnStarted()` does, but only when it is not busy already. A message queued behind a running turn starts no turn, so it does not move `since`. The mark is synchronous, before the first `await`, so the next story in the same pass sees busy. If the call throws, the watch restores the busy, `since` and `stretch` it had before, but only when no `turnStarted()` or `chatIdle()` came in meanwhile (a counter).
- When busy and `now() - since >= stallMs` (past the bound), nothing is sent.
  - A story where `unstaffed()` holds, with no `prior`, `quiet >= quietMs`, not `held()`, and not in the carded set, gets the `action-jarvis-<seq>` Done/Hold question with this prompt: "Action for you: nobody is working on <id> in <phase>, and the Jarvis chat has been busy for <n> minutes with no idle, so it has not been told. Start a worker or tell Jarvis what to do, then choose Done." The story joins the carded set. No `told` entry is written.
  - A stalled-worker story with no `prior` and `quiet >= stallMs` joins the notice list.
- `warning()`, while past the bound with the carded set or notice list not empty, adds: "The Jarvis chat has been busy for <n> minutes with no idle, so it has not been told about <ids>." `<ids>` are the notice list and the carded set, in snapshot order. The list is rebuilt each check. It goes when the stretch ends, or when a `turn_start` moves `since` back inside the bound.
- Before the bound, while busy, nothing is sent and nothing is recorded, as before.
- These stay unchanged: the `prior`/`askMs` card after a sent wake, `decide()`'s reservations and retries, and the selection and text in `look()`.

### adapters/copilot/extension.mjs

- Drop `busy`, `since` and `ready`, and pass no `busy` (the default).
- `assistant.turn_start` calls `watch.turnStarted()`. `session.idle` calls `watch.idle()` while the canvas is open (`stopWatch`), and `watch.chatIdle()` otherwise.
- The forward text becomes: "[Mission Console event] the owner recorded <types> on story <story> (event seq <seqs>). Read the story's handover now, then forward these events with send_session_message (delivery_mode immediate) to the worker session assigned then, telling it to read the console, act on these events, ack them and continue. If no worker is assigned, start or resume the story worker per the ai-sdlc Copilot app harness runbook. Do not do the phase work yourself." `in-app.mjs` still passes `session`, which the extension ignores.

### skills/jarvis/RUNBOOK.md (GitHub Copilot app rows, as on `origin/main`)

- Wake the coordinator: replace "naming the story, event seqs and worker session, and Jarvis forwards it with `send_session_message`. If the story has no worker, the message says so and Jarvis starts or resumes one." with "naming the story and event seqs, even while the chat is busy. Jarvis reads the story's handover when it arrives and forwards it with `send_session_message` to the worker assigned then, or starts or resumes one when none is."
- In the same row, after "Hawkeye messages are not held.", insert: "The extension also holds from the moment it loads until the chat's first idle, and sends at most one held message per idle. When the chat has been busy for 30 minutes with no idle, it still sends nothing: it asks the owner with the Done or Hold card for a story nobody works on, and the dashboard notice names the stories Jarvis has not been told about." Keep the sentences `in-app-hold-docs.test.mjs` pins.
- Stuck stories: after "Done or Hold." add "When the chat has been busy for 30 minutes with no idle, the extension asks that card at once, without waking the chat."

### e2e/README.md

Line 20: after "...that a story nobody works on and a quiet worker each wake the chat once," add "that a story staffed while the chat is busy past the bound is sent no wake, only the owner's card,".

### docs/adr

A new ADR takes the next free number (0053 now): "In-app wakes are never queued behind a turn". It covers decisions 1, 2, 5, 7 to 9, the SDK evidence, and the trade-off: a chat idle at load is woken only at its first idle, or the owner gets the card after `stallMs`. ADR 0050 gets "Amended by 0053" under Status. Its "starts not busy" and "Bound" bullets are marked superseded, and its Where list moves turn tracking to `in-app.mjs`. Add a row to `docs/adr/README.md`.

## Acceptance criteria

1. R1 and R2 of the reproduction pass. With a queueing stub, no `session.send` carrying a stuck-story or quiet-worker wake is made while the chat is busy, whether busy past `stallMs` or loaded with no `turn_start` seen. A story staffed before the idle gets no no-worker wake.
2. A wake whose condition still holds at the idle is sent once at that idle, after a load with no turn seen and after a turn.
3. With two unstaffed, quiet stories, one idle sends exactly one wake. The second goes at the next idle, if its condition still holds then. This uses a stub whose delivered send emits `turn_start`.
4. Past the bound, an unstaffed, quiet, unheld story gets exactly one `action-jarvis-` card with the Fix prompt, and nothing is sent. A later check in the same stretch raises no second card, including after another `turn_start` and after the bound passes again. A Hold answer keeps the next idle from waking it. After a Done answer, an idle at least `quietMs` later wakes it once if it is still unstaffed.
5. Past the bound, a stalled worker gets no send and no card. At the idle, its wake goes if it is still quiet, and not if the worker has recorded something.
6. `warning()` holds the chat notice, naming the carded and stalled stories, only while past the bound with either set non-empty. After an idle, or after a `turn_start` within the bound, it does not.
7. The forward contains "Read the story's handover now" and "If no worker is assigned". It contains neither "No worker session is assigned" nor the worker's session id. It is still sent while the chat is busy.
8. Hawkeye wakes are still sent while busy. A poll tick while busy sends no stuck-story or quiet-worker wake and leaves the chat busy (a guard for the new design, not red on base).
9. The RUNBOOK rows and e2e README read as in Fix, and `in-app-hold-docs.test.mjs` asserts the new sentences. ADR 0053 exists and is checked for "recall", "session.idle", "30 minutes|stallMs", "Done or Hold" and "turn_start".
10. e2e: a new step, first in `e2e/in-app.mjs`, uses its own console service, database, wake file and watch, created with no `ready`, and never starts that watch. It calls only APIs main has (`createInAppWatch`, `check`, `idle`, `recordEvent`, `warning`). An unstaffed story passes `quietMs`, then the bound, gets its card, and is staffed, and then `idle()` runs. No no-worker wake is ever sent for it. On `29508cd` it fails at its first check with "sent a no-worker wake while it was busy".

## Test level

Red on `29508cd` comes only from tests that use main's API: `extension.test.mjs` child-process tests that emit real SDK events, `in-app.test.mjs` tests whose watch has no `ready` (the `busy` option is ignored on main), and the e2e step. Tests of `turnStarted()` or `chatIdle()` are guards. Plan: AC 1–5 and 7 red in `extension.test.mjs` with a queueing stub based on the reproduction's. AC 6 red in `in-app.test.mjs` (`warning()` past the bound). AC 9 red in the docs test. AC 10 red in e2e.

Existing tests that assert the old contract change in the same commit:
- `extension.test.mjs`:
  - "before any turn has started ... the first check wakes" now sends nothing until the first idle.
  - "a later turn start restarts the stall clock ... sends as before" now raises the card.
  - "an owner decision with no worker ... says none is assigned" and "... names the worker session" change to AC 7.
  - The tests that expect a wake with no idle (`homeFile`, `userHomeFile`, `firstCheck` and others) emit `session.idle` first.
  - "a turn that started exactly the stall time ago" moves to `in-app.test.mjs`, because the watch's clock is fixed at load.
- `in-app.test.mjs`:
  - `rig()` replaces `ready` with `busy` and calls `turnStarted()`/`idle()`.
  - Tests that expect a wake from `start()` or `check()` with no idle pass `busy: false`, which main ignores. These are 236, 262, 488, 540, 572 and 583.
  - Tests that move `ahead` to `STALL` or beyond while "busy" (284, 308) call `turnStarted()` after moving time, so they stay inside the bound.
- Decision 7: each stand-in chat models the app's queue, as the reproduction's stub does. A message sent while the stand-in is idle is delivered, and the stand-in goes idle afterwards on a later tick (`setImmediate`), never inside the `send` call. A message sent while it is busy is queued and causes no idle until the test ends the turn. The `extension.test.mjs` stub emits `session.idle` this way. In `in-app.test.mjs` and `e2e/in-app.mjs`, the stand-in idles the watch that made the send: build the options per watch, or pass the watch into the stand-in. It never idles a shared one. The test author greps for tests that expect two or more wakes, or a wake after a forward or Hawkeye message, with no idle between, and lists them in the handoff.
- `e2e/in-app.mjs`: the shared watch passes `busy: false`. `ready = false` becomes `watch.turnStarted()`, and `ready = true; await watch.check()` becomes `await watch.idle()`. The restarted watch passes `busy: false`.

Focused: `node --test command-center/in-app.test.mjs adapters/copilot/extension.test.mjs command-center/in-app-hold-docs.test.mjs`, then `node e2e/run.mjs in-app-story-to-merge`.

## Gates and expected time

- Test author: 45–60 min, with red shown on `29508cd` as above.
- Implementation: 30–45 min.
- Quick gate, `node affected-tests.mjs`: 15–25 min. `install.test.mjs`, `extension.test.mjs` and `in-app.test.mjs` rerun, and the models do not, since neither reads these files. Add 30–40 min if this machine's lifecycle-model cache predates the rebase. Waiting for a slot is extra; report it.
- Secrets, `gitleaks git --no-banner --log-opts=origin/main..HEAD`: under 10 s.
- Mutation, on the changed lines of `in-app.mjs` and `extension.mjs` from `mutation-ranges.mjs ranges origin/main`: about 60–100 lines and 25–50 min. `extension.test.mjs` is slow per mutant. Report the lines and the time.
- Review, two Claude Code seats: 20–30 min.
- Publishing: `node e2e/run.mjs` takes about 10 min. The required pipeline "Tests" takes 45–60 min if Actions is not blocked by billing.

## Run decisions

No before-and-after (`comparison` false); the red-to-green reproduction is the evidence, and the notice reuses the existing element. No diagram.

## Out of scope

- The delivery model, the store, `roles.mjs` and the Jarvis phase table.
- `getMessages()`, `mode: "immediate"`, Hawkeye wake selection and text.
- Files owned by parallel stories: INSTFL-1, ADOKEY-1 and ADOCI-1.

## Plan critique

Two Claude Code seats (same provider; cross-model off, so no second provider). Fixed: R3 (decision 7, AC 3); existing e2e and unit tests assuming an idle start (Test level); the e2e step's own watch (AC 10); red from new methods only (Test level, AC 8 a guard); the notice missing carded stories; `turn_start` per model call no longer clears cards or notice; Done needs `quietMs` (AC 4); gate estimates raised.

## Context pack

### Summary

- The issue's literal "Done when" case already passes on main. STALEW-1 (#275) holds stuck-story and quiet-worker wakes while the chat is in a turn and rechecks them on `session.idle`. The tests `a story that is staffed while the chat is busy gets no no-worker wake when the chat goes idle` (`adapters/copilot/extension.test.mjs:458`) and `a story that is staffed while the chat is busy gets no stale no-worker wake when the chat is ready again` (`command-center/in-app.test.mjs:297`) pass on 29508cd. They cannot be this story's red test.
- The owner's inbox note gives the steps: keep the Jarvis chat busy for 30 minutes or more while a story is unstaffed, staff the story before the chat is free, and the queued "no worker assigned" wake still arrives. The note says the 12-14 build already stopped repeats, so the owner saw this with STALEW-1 installed. The extension installed on this machine matches main byte for byte (CRLF aside).
- Two paths still call `session.send` while the chat is busy. Both reproduce on main (see Reproduction):
  - R1, the stall bound: `ready: () => !busy || Date.now() - since >= stallMs` (`adapters/copilot/extension.mjs:41`). After `stallMs` (30 minutes, `AI_SDLC_STALL_MINUTES`) from the last `assistant.turn_start` with no `session.idle`, the watch treats the chat as ready. It sends a wake that the SDK enqueues behind the running turn. This matches the owner's "30 minutes or more" exactly.
  - R2, load mid-turn: the extension starts with `busy = false` (`extension.mjs:13`). When it loads while a Jarvis turn is already running, the first `check()` sends at once and the message queues behind that turn. ADR 0050 accepted this ("a turn already running at load behaves as before").
- Once `session.send` has queued a message, nothing can recall it. SDK 1.0.40 (`~/.copilot/pkg/universal/1.0.40/copilot-sdk`) has no API that lists, edits or removes pending messages. It has only the `pending_messages.modified` event (empty payload, `generated/session-events.d.ts:1457-1481`), `abort()` (it aborts the current turn), `getMessages()` (the session's event history, `session.d.ts:364`) and `send`'s `mode: "enqueue" | "immediate"` (`types.d.ts:1190-1195`). So "recheck at delivery" can only mean that no wake is handed to `session.send` while the chat may be busy, or that its text defers the condition to the moment Jarvis reads it. Which of these the owner wants is a decision for the planner to put to the owner.
- Owner-decision forwards (`notifyDecision`, `extension.mjs:29-34`) are sent while the chat is busy, by design (ADR 0050). When the story has no worker, their text says "No worker session is assigned; start or resume the story worker". If Jarvis or the owner staffs the story before the queued forward lands, that line is stale in the same way. STALEW-1 left forwards out of scope ("an owner decision stays true however late it lands"). Whether this story reaches them is a scope decision.

### Reproduction

- `repro.test.mjs` in the story folder is a copy of the harness in `adapters/copilot/extension.test.mjs` (the real extension, console service, store and watch, with a stub SDK). It adds a stand-in for the app's queue: a `session.send` made while the chat is busy is enqueued and delivered at `session.idle`. Output: `reproduction.txt`. Run it with `node --test <story folder>/repro.test.mjs` from the worktree.
- R1 (`AI_SDLC_STALL_MINUTES=0.02`): `0ms assistant.turn_start`, `1253ms session.send while chat busy -> enqueued: ... no worker assigned ...`, story staffed at revision 2, then `session.idle` delivers the wake "Raised at story revision 1". The test fails on main.
- R2 (no `turn_start` before load): the send is enqueued at 17 ms, the story is staffed at revision 2, and idle delivers the revision-1 wake. The test fails on main.
- Control: the two existing "staffed while busy" tests above pass on main (`reproduction-control.txt`).

### Files and entry points

- `adapters/copilot/extension.mjs`: `busy` and `since` (13-14), `stallMs` (15), `notifyDecision` and `wake` built on `session.send` (29-35), `ready` (41), the `file` path (42), `assistant.turn_start` and `session.idle` handlers (157-164). Only code the app must load lives here (AGENTS.md: harness-specific code goes under `adapters/`).
- `command-center/in-app.mjs`: `createInAppWatch` (29). `send()` records `told` before calling `wake` (76-85). `check()` reads `ready()` once per pass as `open` (169) and gates the unstaffed (196-202) and stalled (203-207) wakes on it. `idle()` (211). `start()` polls `idle` every `pollMs` (251-269). `unstaffed()` (70-72) and `stalled()` (74) are the conditions a recheck would reuse. `waiting()` (162) drives the card's "waiting on Jarvis".
- `command-center/in-app.test.mjs`: unit tests with an injected `ready`, 284-366 for the hold.
- `adapters/copilot/extension.test.mjs`: child-process tests through a stub SDK (`stub`, 14-38; `run`, 95-128). The idle and hold tests are at 410-631. The stub's `send` only records prompts and does not model the queue.
- `e2e/in-app.mjs`: the one in-app e2e scenario, `in-app-story-to-merge`. It injects `ready` as a plain flag (49, 59). Step `a story staffed while the chat is busy gets no stale no-worker wake...` is at 93-115. It never loads `extension.mjs`, so it cannot see R1 or R2 while the busy and stall logic lives in `extension.mjs`. An e2e step that fails on main needs that logic, or the new recheck, reachable from `command-center/in-app.mjs` (`e2e/README.md:20`).
- `skills/jarvis/RUNBOOK.md:93` (GitHub Copilot app, Wake the coordinator) says: "The extension holds a stuck-story or quiet-worker message while the chat is in a turn and sends it only if it still holds when the chat goes idle; Hawkeye messages are not held. A message can still arrive late, so compare that revision with the handover". Change it if the behaviour changes.
- `docs/adr/0050-in-app-wakes-wait-for-an-idle-chat.md`: decisions "starts not busy" and "Bound: stallMs ... treats the chat as ready and sends as before". Superseded or amended if R1 or R2 changes. A new ADR takes the next free number at publish time.
- `docs/specs/story/stalew-1-in-app-wake-rechecked-at-delivery.md`: decisions 6 and 7 are the two paths that leak.

### Rules that apply

- AGENTS.md: changes to how Jarvis is woken are tried end to end with `node e2e/run.mjs`, and a bug found in a live story gets a scenario (here a step in `e2e/in-app.mjs`, the in-app scenario) that fails without the fix. No source comments (comment ratchet). Tests stop only processes they started and remove only folders they created. A test that opens a Command Center or database closes it before removing its folder, in one `t.after`. Keep the store harness-neutral. Keep org, project, repo and work item names out of files.
- Delivery model: `.agents/skills/verify-decision-delivery/SKILL.md` triggers on `hand`, `notify`, `deliverPending` (`console-service.mjs`), `deliver` and `onDecision` (`serve.mjs`), `messageWorker`, `startWorker` and `turns` (`harnesses.mjs`), and `idle` and `sweep` (`supervisor.mjs`). `in-app.mjs` and `extension.mjs` are not on that list, and the model covers worker decision delivery on command-line harnesses, not the in-app Jarvis wake. A fix confined to `in-app.mjs` and `extension.mjs` leaves the model unchanged. The issue still asks for it, so `node affected-tests.mjs` runs it whenever a file it reads changes. The planner should say "not applicable, unchanged" for the owner to confirm, not invent a model change.
- No store change is expected, so the lifecycle model and the `event.detail` readers are untouched. If the fix touches `store.mjs`, `roles.mjs` or the Jarvis phase table, the lifecycle model applies.
- Gate and check mismatches between the profile and the instruction files: none. AGENTS.md names `node affected-tests.mjs` as the quick test gate and `node e2e/run.mjs` as the final check, as the profile does.
- Stryker cannot activate mutants in `command-center/ui`, which is not touched here. `extension.mjs` runs in a child process with a built environment in `extension.test.mjs`. The `run()` helper spreads `process.env` into `childEnv`, so `__STRYKER_ACTIVE_MUTANT__` reaches the child. Check this during mutation.

### Commands

- Focused: `node --test command-center/in-app.test.mjs adapters/copilot/extension.test.mjs`. e2e step only: `node e2e/run.mjs in-app-story-to-merge`.
- Quick gate, test: `node affected-tests.mjs`, in the foreground.
- Quick gate, secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`, with ranges from `mutation-ranges.mjs ranges origin/main`.
- Final check in publishing: `node e2e/run.mjs`, then the required pipeline "Tests".
- Delivery model, if wanted on its own: `SF_MODEL_CHECK=1 node --test command-center/delivery-model.test.mjs`. `affected-tests.mjs` already runs it when a file it reads changes.

### Similar earlier changes

- STALEW-1 (#275, fc68a83): hold until idle, the stall bound, the `in-app-wakes.json` record and ADR 0050.
- #292 (38b6827): retry Copilot notifications. Added `queued`, `decide`, `reserveWake` and `finishWake` for owner-decision forwards.
- PRWAKE-1 (#309, 2815126): owner PR replies wake Jarvis. It changed `store.mjs` observation compare only, and `in-app.mjs` `look()` was unchanged.
- #233 (2c6215e): the first stale-wake fix, which added the revision and send stamp to the wake text.

### Risks

- Unverified (SDK `types.d.ts:1190-1195`, a two-word doc comment): what `mode: "immediate"` does while a turn runs. It may steer the message into the running turn, interrupt it, or be refused. It cannot be probed headless here.
- Unverified (the app's loaded SDK): which SDK version the app loads. This machine has 1.0.4, 1.0.5, 1.0.8, 1.0.10 and 1.0.40 under `~/.copilot/pkg/universal`, and STALEW-1 cited 1.0.40.
- Settled from the SDK docs, not a runtime probe (planner): `AssistantTurnStartData.turnId` is "Identifier for this turn within the agentic loop, typically a stringified turn number" (`generated/session-events.d.ts:1516`), and `assistant.turn_end` carries the matching `turnId` (`:1825`). Both fire once per model call inside one chat turn, so neither marks the end of a chat turn, and a send at `turn_end` would still queue behind the loop. `IdleData.aborted` (`:388`) shows that an abort ends in `session.idle`, so `abort` gives no separate escape. R1 is reached only when one step, such as a long tool call, runs `stallMs` with no new model call. `session.idle` fires "with no background agents in flight" (`:385`).
- Unverified (SDK `session.d.ts:364`): whether `getMessages()` works from an extension session and ends with a `session.idle` when the chat is idle. If so, it could seed `busy` at load (R2) and confirm idleness at the bound (R1) without the guess.
- Removing the stall bound outright brings back the risk ADR 0050 guarded against: a missed `session.idle` silences stuck-story and quiet-worker wakes for good. Any fix needs another way out of a missed idle.
- Starting busy at load (for R2) sends nothing until the first idle. If the chat is idle at load and no turn ever starts, nothing is sent. ADR 0050 rejected this for that reason. The owner chose it anyway (`wakefr-r2-load`), because the bound now raises the owner's card and the dashboard notice instead of sending, so nothing goes silent.
- R3, found in plan critique: `check()` reads `ready()` once per pass (`command-center/in-app.mjs:169`), so one idle sends a wake for every qualifying story. The first message starts a Jarvis turn, and the rest queue behind it. The plan marks the chat busy on every message the watch hands it.
- A message the extension sends is still delivered as a user turn. If the chosen design keeps sending something, such as a "check the console" ping whose content is resolved when Jarvis reads it, the issue's "no wake is delivered" criterion needs rewording. That is a decision for the owner.
- The test stub's `send` does not model the app's queue. New tests need a queueing stand-in, like `repro.test.mjs`, or an assertion on "no `send` while the stub says busy".
- Parallel stories INSTFL-1 (`install.mjs`, `install.test.mjs`), ADOKEY-1 (`skills/ai-sdlc-setup`), CPPROV-1 (`skills/jarvis/RUNBOOK.md`, the proven table) and ADOCI-1 may touch nearby files. CPPROV-1 edits the same RUNBOOK, so expect a rebase conflict there.
- Side note, out of scope: `~/.ai-sdlc/in-app-wakes.json` on this machine holds a `STORY-1` test entry dated 2026-12-12. An early test run before home isolation may have written it. It is harmless and left alone.
