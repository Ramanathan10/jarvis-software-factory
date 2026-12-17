# 0050. In-app wakes wait for an idle chat

Status: Accepted. Amended by [0053](0053-in-app-wakes-are-never-queued-behind-a-turn.md).
Date: 2026-12-11

## Context
The Copilot app extension wakes the Jarvis chat with `session.send`, whose default mode enqueues the message until the chat's current turn ends. While the chat was busy, wakes waited 30 minutes or more and arrived after the story had changed, such as a "no worker assigned" message for a staffed story (STALEW-1, #243). Nothing can recall a queued message. After an extension restart the in-memory record of sent wakes was empty, so one story revision was woken three times.

## Decision
- The watch holds a stuck-story or quiet-worker wake while the chat is in a turn. It raises nothing and records nothing, so the condition is read from a fresh snapshot when the chat goes idle. `watch.idle()` runs one check; the extension calls it on `session.idle` while the canvas is open, and `chatIdle()` otherwise. Amended by 0053: past the bound the owner gets the card at once, without a wake.
- The extension tracks the chat from SDK events: `assistant.turn_start` sets busy and stamps the time, `session.idle` clears it. It starts not busy, so a turn already running at load behaves as before: the message is queued until that turn ends. Superseded by 0053: the watch tracks the chat and starts busy; the extension only forwards these events.
- Superseded by 0053, which sends nothing at the bound. Bound: `stallMs` (30 minutes) after the last `assistant.turn_start` with no idle, the watch treats the chat as ready and sends as before. A missed idle event cannot silence the watch for good, and a stuck turn would not deliver a queued message either. Timing from the last turn start keeps a long multi-turn run held.
- The idle that follows our own wake finds the record set for that revision and sends nothing.
- Sent wakes are kept in `in-app-wakes.json` under the AI SDLC home, with revision, time, reason and whether the owner was asked, so a restart neither resends a wake nor raises a second Done or Hold card. A missing or corrupt file loads as empty, a failed write is logged, and entries for stories that are closed, not in-app or gone are removed. This is a file and not a store event: the store, its lifecycle model and every `event.detail` reader stay unchanged.
- Hawkeye pull request wakes and owner-decision forwards are not held. Jarvis checks a Hawkeye wake's event seq against pending, and an owner decision stays true however late it lands.
- The wake text keeps its revision and send time, and the runbook keeps its stale-revision rule as a backstop.

## Consequences
- A message to a busy chat is not sent, so the owner's Done or Hold card (raised `askMs` after a wake was sent) is not raised either while Jarvis is working. Superseded by 0053: past the bound the owner gets the card at once, without a wake.
- Two Jarvis chats with the extension loaded on one machine would share the file and overwrite each other's entries; the app runs one per owner.

## Where
- `command-center/in-app.mjs` — turn tracking (moved there by 0053), `file`, `idle()`
- `adapters/copilot/extension.mjs` — forwards SDK events, the file path
- `skills/jarvis/RUNBOOK.md` — Wake the coordinator, Stuck stories, Quiet workers
