# 0053. In-app wakes are never queued behind a turn

Status: Accepted
Date: 2026-12-14
Amends: [0050](0050-in-app-wakes-wait-for-an-idle-chat.md)

## Context
`session.send` to a busy Jarvis chat queues the message, and nothing can recall it. ADR 0050 held stuck-story and quiet-worker wakes until `session.idle`, but three paths still sent while the chat was in a turn, and the wake then landed stale, such as "no worker assigned" for a story already staffed (WAKEFR-1, #321):
- At the bound, `stallMs` (30 minutes) after the last `assistant.turn_start`, the watch treated the chat as ready and sent. A single long tool call runs that long in one turn.
- The extension started not busy, so a turn already running at load was invisible.
- `check()` read readiness once per pass. At an idle it sent a wake for every qualifying story, and the first message started a turn, so the rest queued behind it.

The SDK fires `assistant.turn_start` and `assistant.turn_end` once per model call inside one chat turn, and an abort also ends in `session.idle`. Only `session.idle` ends a chat turn, so no second end-of-turn signal exists to send on.

## Decision
- The watch starts busy, timed from load. The first `session.idle` releases held wakes. A chat that was idle at load is woken only at its first idle, or the owner gets the card after `stallMs`.
- Busy tracking and the bound live in the watch (`busy` option, `turnStarted()`, `chatIdle()`), not in the extension, which only forwards SDK events. `turnStarted()` marks the chat busy and moves the bound's clock. `chatIdle()` clears busy without a check, which is what the extension calls while the canvas is closed. `idle()` is `chatIdle()` then a check. A poll never clears busy.
- Every message the watch hands to the chat marks it busy at once, including Hawkeye wakes and owner-decision forwards, which stay unheld. The mark is synchronous, so the next story in the same pass sees busy and one idle releases at most one held wake. Each flip from idle to busy counts its own sends. A send made while the chat is already busy joins the current flip if there is one. A failed send undoes only its own flip, and only while that flip is still current, none of its sends is in flight and none was delivered. A `turn_start` or idle ends the flip. Otherwise a failed send could reopen the chat under a delivered one, or leave it busy when nothing was delivered. A message queued behind a running turn starts no turn, so it does not move the bound's clock.
- At the bound the watch sends nothing. A story nobody works on, quiet and not held, gets the Done or Hold card once per busy stretch, saying the Jarvis chat has been busy for that many minutes. Which stories were carded is kept in memory and cleared at idle, so a `turn_start` cannot raise it twice, and a restart, with its fresh clock, cannot raise it again within `stallMs`. A quiet worker's story is only named in the dashboard notice. Held wakes are rechecked at the next idle and go if their condition still holds.
- The notice names the carded and quiet-worker stories only while the chat is past the bound.
- The owner-decision forward stops stating the worker. It tells Jarvis to read the handover and forward to the worker assigned at that time, or start one if none is. Forwards are still sent at once.

## Consequences
- A chat that stays in one turn for 30 minutes gets no stuck-story or quiet-worker wake. Once 30 minutes (`stallMs`) pass with no `assistant.turn_start` and no idle (the clock also starts at load and at our own send that flips the chat from idle to busy), the owner sees the card or the notice instead.
- The delivery model, the store, `roles.mjs` and the Jarvis phase table are unchanged: no file they model changed.

## Where
- `command-center/in-app.mjs` — `busy`, `turnStarted()`, `chatIdle()`, the bound
- `adapters/copilot/extension.mjs` — forwards `assistant.turn_start` and `session.idle`, the forward text
- `skills/jarvis/RUNBOOK.md` — Wake the coordinator, Stuck stories, Quiet workers
