# FAIL-1: a story whose worker turn failed or was lost shows it, with the error, on its card, track row and detail view

Work item: #23. Branch `story/fail-1-story-failure-notice-every-time`, base `acf0446`. Spec: `docs/specs/story/fail-1-story-failure-notice-every-time.md`.

## Scout summary

The store and supervisor already handle a late failure. `turnVerdict` marks any non-zero exit as failed at any time. `turn-ended` clears `worker.turn`, sets `worker.lastTurn = { outcome, at, code }` and wakes Jarvis. Its `detail` holds the exit code, the last 3 log lines and the log path. What remains is in the UI only. `command-center/ui/app.js` and `command-center/ui/app.css` change. The brief's `styles.css` does not exist; the stylesheet is `app.css`. No store, supervisor, skill or doc change is needed.

## Problem

When a worker's session fails after its first seconds, the owner's board card says "Idle · no <role> session active", dimmed like any idle story, with no failure marker and no error. The detail view says "Worker turn: Failed 0s ago" with no reason. The track row shows the error only until the next event, such as Jarvis being woken, replaces it. A stopped story looks like a waiting one.

## Reproduction

`~/.ai-sdlc/stories/FAIL-1/repro.mjs` sets up a throwaway console service and the real supervisor. A real worker process exits 1 after 11.3 s and logs "Error: API overloaded (529)". The script renders the resulting snapshot through `app.js` with the DOM stub from `card.test.mjs`. On `acf0446`:

1. Store: `worker.lastTurn = { outcome: "failed", code: 1 }`; latest event `turn-ended`, "Worker turn failed (exit code 1).\nworking\nError: API overloaded (529)\nSee <log>.".
2. Board card: class `card idle`, text "Idle · no scout session active", no error paragraph.
3. Detail "Worker turn" row: "Failed 0s ago".
4. Track row: "Scouting · idle, no scout session active", with the error as its last line.
5. After `jarvis-woken`: the track row's last line is "Jarvis woken for news up to event 4." and the card reads "Jarvis is checking". The error is gone from the board.

Reproduced.

## Root cause

- `app.js:277-282,296,300` `storyCard` treats a worker with a failed `lastTurn` and no `turn` as idle. It renders `.last` only for waiting or blocked stories.
- `app.js:362-379,384` `renderTrack` labels the row idle and shows `events[0].detail`, which is the failure only while it is the newest event.
- `app.js:772-777` `turnOf` prints the outcome and age only.
- The error text is in the `turn-ended` event, not in `lastTurn`. The UI must find that event (same `at` as `lastTurn`) in the 40 events the snapshot carries, and fall back to `lastTurn.code` when it has scrolled out.

## Settled decisions

Answered by the owner in the console:

1. A `lost` turn (process gone, no exit code) gets the marker too, worded "Stopped, cause unknown" in place of "Failed · exit N".
2. The card shows the owner line "Failed · exit N" and a red paragraph with the last log line. The log path stays off the card. The detail view shows the full failure text (exit code, log tail) and the log path.
3. While Jarvis checks a failed story, the owner line shows both: "Failed · exit 1 · Jarvis is checking" (and "Stopped, cause unknown · Jarvis is checking" for a lost turn).
4. Before and after: yes, as a short video, not screenshots.
5. Architecture diagram: yes, a small diagram of how a failed turn reaches the card.

Settled by the planner without asking: blocked and waiting-on-you keep precedence over the marker, because they need the owner's action and already show the latest event. The marker shows only while `worker.lastTurn.outcome` is `failed` or `lost` and `worker.turn` is absent. It clears on `turn-started` (a new turn), on a later turn that ends cleanly, and on `release-worker` (worker deleted). The UI adds no state of its own: it reads `worker.lastTurn` and the events the snapshot already carries. The store and supervisor stay unchanged.

## Fix

### command-center/ui/app.js

- Add `failedTurn(story)`: returns the worker's `lastTurn` when its outcome is `failed` or `lost` and no turn runs. Add `failureText(story)`: the matching `turn-ended` event's detail, or, when the event is not in the window, "Worker turn failed (exit code N)." built from `lastTurn` (for a lost turn, "Worker session stopped, cause unknown.").
- `storyCard`: a failed story gets class `failed`, not `idle`. The owner line says "Failed · exit N", or "Stopped, cause unknown" for a lost turn, followed by " · Jarvis is checking" when `jarvisStatus` reports it. A `.last.failure` paragraph shows the failure line and the last log line.
- `renderTrack`: same class and wording. The last line shows the failure text in place of `events[0]` while the marker holds.
- `turnOf`: "Failed <ago> · exit 1 · <last log line>", or "Stopped, cause unknown <ago>" for a lost turn. The full detail and log path go in a row below it.

### command-center/ui/app.css

`.card.failed` and `.track.failed` get the red border that `.blocked` uses, and are not dimmed. `.last.failure` uses `--red`.

## Acceptance criteria

1. The reproduction no longer shows "Idle": the card and track row of a story whose latest worker turn failed after 11 s show "Failed · exit 1", with class `failed` and not `idle`.
2. A story whose latest worker turn was lost shows "Stopped, cause unknown" with class `failed`, and no exit code.
3. The card shows the last log line of the failure without opening the log, and not the log path. This holds after a `jarvis-woken` event follows the failure, when the owner line reads "Failed · exit 1 · Jarvis is checking".
4. When the `turn-ended` event is outside the snapshot's events, the card still shows "Failed" and the exit code from `lastTurn`.
5. The detail view's "Worker turn" row includes the exit code and the last log line, and the log path is shown in the detail view.
6. The marker clears when a new turn starts (`worker.turn` set), when a later turn ends cleanly, and when the worker is released.
7. A blocked or waiting-on-you story with a failed last turn still shows "Blocked" or "Waiting on you".
8. `no-html.test.mjs`, `ui-lint.test.mjs` and the full `node --test` pass. No doc restates the card wording, so no doc changes.

## Test level

UI unit tests in `command-center/card.test.mjs`, using its DOM stub and fixtures: one story with `lastTurn` failed and a `turn-ended` event followed by `jarvis-woken`, one with a lost `lastTurn`, one with no `turn-ended` event in the window, one blocked and one waiting on you, plus a running, a cleanly ended and a released variant for clearing. They check the card class and text, the track row, and the detail rows. Focused: `node --test command-center/card.test.mjs command-center/no-html.test.mjs command-center/ui-lint.test.mjs`. Full: `node --test`, then `node e2e/run.mjs`. No e2e scenario: the bug is in rendering, and the rig has no DOM.

## Run decisions

- **Before and after: a short video of each.** Environment: a throwaway Command Center on its own port and database (never the live console), served from this worktree, in a dedicated Chrome window at a fixed size. A seed script drives the reproduction's events into that database in order: worker turn started, worker turn failed after a few seconds with "Error: API overloaded (529)", then Jarvis woken. The clip records the board card through those three states, then opens the story's detail view. Recording: `ffmpeg` (installed, 8.1.2) with `gdigrab` on that Chrome window only, about 15 s, per the before-and-after skill; read frames from each clip before registering it. Before reference: unchanged `acf0446`, recorded right after approval and before any code changes it. After: the same seed and steps on the implemented branch.
- **Architecture diagram: yes.** Scope: how a failed worker turn reaches the card. Worker process exits non-zero → supervisor `turnVerdict` → `turn-ended` event (`worker.lastTurn`, detail with exit code and log tail) → snapshot → `app.js` `failedTurn`/`failureText` → card, track row and detail view; with `jarvis-woken` alongside. Drawn with `diagram-design` for the PR description, before the PR opens; not committed.

## Out of scope

- Store, supervisor, Jarvis skills and docs. Retrying or restarting a failed session. Detecting a live but stuck session (STALL-1, #82).
- Worker-turn start and delivery (TURN-1 #62), Azure merge (AZMRG-1 #113), mutation (MUT-1).
- Jarvis's own failed turns (`jarvis.lastTurn`); they already raise an `action-jarvis-<seq>` question.

## Plan critique

Cross-model review is off by the owner's choice, so no second provider ran. A Claude-only critique is not a cross-model panel.

## Context pack

### Files and entry points

- `command-center/ui/app.js`: `isBusy` (171), `storyCard` (274), `renderTrack` (356), `turnOf` and `turnOutcomes` (772), `openDetail` (790). The UI uses `el()` only and never parses HTML.
- `command-center/ui/app.css`: `.card.idle` (422), `.card.blocked` (169), `.track.blocked` (220), `.last` (177, 2-line clamp), `--red` token (used by `.archive-info .blocked-note`, 435).
- `command-center/ui/jarvis.js`: `jarvisHold`, `jarvisStatus`. Read only.
- `command-center/card.test.mjs`: a DOM stub that imports `app.js` and pushes fixture stories through the `stories` EventSource listener. It has helpers `card(state)`, `boardCard(id)`, `wordsOf(id)`, `useView`, `press` and `detailRows(story)`. New tests belong here.
- `mission-console/store.mjs` and `command-center/supervisor.mjs`: the source of `worker.lastTurn` and the `turn-ended` detail. Read only for this story.

### Rules that apply

- `AGENTS.md`: run `node --test` before committing. No package dependencies. No comments in source (`comment-ratchet.mjs`). No owner names or private details (`private-details.test.mjs`). Keep the store and Command Center harness-neutral. A phase-ending change updates seven files together; this story changes no phase flow, so none of them change.
- `command-center/no-html.test.mjs`: no `innerHTML` and similar calls in `app.js`.
- `command-center/ui-lint.test.mjs`: no `x.length && el(...)`. Write `x.length > 0 && el(...)`.
- Profile gates: test `node --test`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Lint, typecheck, build, dependencies, static analysis and mutation were declined. Required pipeline "Tests" also runs `node e2e/run.mjs`.
- Spec at `docs/specs/story/fail-1-story-failure-notice-every-time.md`, committed as the branch's first commit after approval.
- Team rule: reply to every PR comment before resolving it.
- No e2e scenario is needed: the bug is in rendering, not in how workers start or decisions reach them. The e2e harness has no DOM.
- ADR only if the fix needs a reason the code cannot show. None is expected.

### Commands

- Focused: `node --test command-center/card.test.mjs command-center/no-html.test.mjs command-center/ui-lint.test.mjs`
- Full: `node --test` (spec summary output; run it in the foreground), then `node e2e/run.mjs`.
- Reproduction: `node ~/.ai-sdlc/stories/FAIL-1/repro.mjs <worktree>`.

### Similar earlier changes

- #10 / ADR 0003: the daemon watches worker turns; `turn-ended` and `lastTurn` came from it.
- DLV-2 (#79): e2e `failed-turn-answer-redelivered` shows a failure after the settle window.
- MRG-1 (#112) added "Merge conflict with main" to the card through `reviewState` and `phaseLabel`. It is the closest pattern for a red state label on a card.
- BAA-1 (#95), RETRO-1 (#86): card wording changes tested in `card.test.mjs` through `wordsOf` and `.last`.

### Risks

- `app.js` is shared with parallel stories. STALL-1 (#82) and TURN-1 (#62) may touch worker-turn display; keep the diff small and local to card, track and `turnOf`.
- The `turn-ended` event can fall out of the 40-event window after heavy Jarvis traffic. The UI must still show "Failed" and the exit code from `lastTurn` when the event is not in the window.
- `jarvisStatus` can show "Jarvis is checking" while the failed worker is still assigned. The failed marker must not hide it, or the reverse.
- The `.last` clamp is 2 lines, but the detail runs to 5 lines with the log path. The card needs the failure line and the last log line visible; the log path is noise on the card.
- `lost` (process gone, cause unknown) is a session that ended too. Whether it gets the same marker is an owner decision.
