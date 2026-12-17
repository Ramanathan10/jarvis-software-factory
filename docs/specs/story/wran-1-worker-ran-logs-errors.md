# WRAN-1: an error reading what a worker ran on is logged once per session, and a story with an unknown harness is skipped

Work item: original issue 16. Branch `story/wran-1-worker-ran-logs-errors`, base `328ce0e`. Spec: `docs/specs/story/wran-1-worker-ran-logs-errors.md`.

## Problem

The dashboard shows which model each worker session ran on. `workerRan` in the Command Center asks `ran` (by default `sessionRan`) and throws away any error it gets. A story whose harness name the harness table does not know, a `ran` that throws, and a bug in a harness row's `record` or `ran` all look the same: the card shows no model and the daemon writes nothing. Because a failed read caches nothing, every five-second poll tries again and hides the error again. The owner loses the model label and has no way to find out why.

## Reproduction

Scout's script `~/.ai-sdlc/stories/WRAN-1/repro.mjs` on `328ce0e`: a throwaway Command Center (`start({ port: 0 })` on a temporary database) with two assigned stories, `UNK-1` with harness `Nonexistent` and the real `sessionRan`, and `BOOM-1` (Claude Code) with an injected `ran` that throws `boom`. Three `api/stories` polls 5.2 s apart: `worker.ran` is undefined on both, `ran` is called three times per session, and nothing is written to stderr. Called directly, `sessionRan('Nonexistent', ...)` throws `"Nonexistent" is not a known harness.`

## Root cause

- `command-center/serve.mjs:322`: `try { value = ran(story.harness, session); } catch {}` in `workerRan` swallows everything `ran` throws.
- `adapters/harnesses.mjs:187`: `sessionRan` calls `row(harness)`, which throws for an unknown name (line 169), before its own `try`; that is how an unknown harness reaches the empty catch. The store accepts any harness string (`mission-console/store.mjs:777`, `:276`).
- `adapters/harnesses.mjs:188-212`: `sessionRan`'s own `try { ... } catch {}` wraps the row's `record` (line 191) and `ran` (line 204) calls as well as the file reads, so a bug in either is swallowed there and never reaches `workerRan`.

## Settled decisions

1. Spec path is `docs/specs/story/wran-1-worker-ran-logs-errors.md`: the profile's `specDir` (`docs/specs`) plus the branch name, flat like every earlier spec. From the profile; not asked.
2. The fix reaches into `sessionRan`: its catch covers only opening and reading the record file, so an error thrown by a harness row's `record` or `ran` leaves `sessionRan`, reaches `workerRan` and is logged once per session. A missing or unreadable record still shows nothing. Settled by the owner (`wran-scope`, seq 14836).
3. A story whose harness the table does not know is skipped without calling `ran` and without a log line, as the issue's fix asks. Other daemon paths already throw a clear error for such a story when it starts a worker. Settled by the planner from the issue.
4. The log line names the story and session and carries the error's message, in the daemon's existing style: `The model the worker on <story> (session <session>) ran on could not be read (<message>).` It is written once per session id for the daemon's life; later failures for that session are not logged. Settled by the planner from the issue's criterion.
5. No before-and-after and no architecture diagram: test output proves the fix, and there is no new structure to draw. The `plan` event carries no `diagram`. Settled by the owner (`wran-run`, seq 14837).

## Fix

### adapters/harnesses.mjs

- Export `harnessName(harness)`: the table's name for a harness name or id, matched as `row` matches it today, or `undefined`. `row` uses it and keeps its error text.
- `sessionRan`: the swallowing `try` covers only opening and reading the record file. The row's `record({ session, env })` is called outside it. The row's `ran(line)` runs inside the read loop, between reads, so it cannot simply move out: an error it throws is kept, the loop stops, the file is closed, and that error is thrown after the swallowing catch, never swallowed by it. A missing or unreadable record (open, stat or read fails) still returns `undefined`. A line that does not parse, or parses to something other than an object (`null`, a number), is skipped as a partial line is today, so the row's `ran` sees only objects and a stray `null` line does not turn into a logged error. The row's `record` already returns `undefined` for a missing config folder (`list` swallows `readdirSync` errors), so a machine with no harness history stays quiet.

### command-center/serve.mjs (`workerRan` only)

- Return `undefined` before calling `ran` when `harnessName(story.harness)` is `undefined`.
- Replace the empty `catch {}` with a catch that writes the decision 4 line with `console.error` the first time a session fails, and records the session in a set so later failures stay quiet. `workerRan` still never throws, because `console-service.mjs:206` calls it for every story on every snapshot.
- The `lastRan` cache and its five-second retry are unchanged.

### docs/adr/0006-a-worker-model-is-read-from-the-harness-record.md

Consequences line "Errors from reading are swallowed in `serve.mjs` more broadly than this decision needs; issue #16 tracks narrowing that." becomes: "A record that cannot be opened or read shows nothing. An error thrown by a harness row's `record` or `ran`, or by the `ran` the daemon is given, is logged once per session; a story whose harness the table does not know is skipped without a log line."

## Acceptance criteria

1. With an injected `ran` that throws `boom`, `api/stories` still answers, the story has no `worker.ran`, and exactly one `console.error` line names that story's session, and it carries the story and `boom`, across polls that call `ran` at least twice.
2. A story whose harness is `Nonexistent` with a worker session: `api/stories` answers, the story has no `worker.ran`, `ran` is never called for it, and no `console.error` line names the story or its session.
3. Two sessions whose `ran` throws each get their own one line.
4. A session whose `ran` returns a value after an earlier failure shows that value; the earlier line is not repeated.
5. `sessionRan` throws when the harness row's `record` throws, and when its `ran` throws on the newest line of a readable record; in the second case the record file is closed: the next `openSync` returns the descriptor `sessionRan` used (removing the file is no proof on Windows, where Node opens files with delete sharing).
6. `sessionRan` still returns `undefined` for a record that does not exist, a record path that is a directory (opens, then the read fails with `EISDIR` on Windows), a harness with no `record`, and a missing session; the existing `harnesses.test.mjs` record test passes unchanged.
7. A Claude Code record whose newest line is `null`, above a valid assistant line, still returns that line's model, and `sessionRan` does not throw.
8. `harnessName` returns the table's name for a name in any case and for an id, and `undefined` for an unknown name; `row` still throws its existing message for an unknown name.
9. `workerRan` contains no empty `catch`; the comment ratchet passes with no count raised.
10. ADR 0006's Consequences line reads as in the Fix section, and no other file restates the old line (`git grep -n "issue #16"`).

## Test level

Unit and integration, in the files that own the code:

- `command-center/serve.test.mjs`, appended at the end (CODEXQ-1 edits this file): a `start({ port: 0, ran })` Command Center on a temporary database, with stories created through `createConsoleService`, polling `api/stories`. It passes a `launch` stub that records calls, as the file's other tests do, so no real harness program can start, and a `codeCheckMs` far above any clock jump, so the code watcher stays quiet. `console.error` is captured with `t.mock.method`, and assertions count only lines naming the test's stories or sessions: the supervisor, coordinator and code watcher also write there. To make `ran` be called again without waiting five real seconds, the test moves `Date.now` forward monotonically (`t.mock.method(Date, 'now', ...)`, not `t.mock.timers`, which would also freeze the server's own timers) and restores it before closing the Command Center, in one `t.after` hook ahead of folder removal. Covers criteria 1 to 4.
- `adapters/harnesses.test.mjs`: `sessionRan` with a row's `record` or `ran` replaced through `t.mock.method(harnesses['Claude Code'], ...)` (the entry is not frozen and `row` spreads it per call) and fresh session ids (the record path cache is keyed by session). Covers criteria 5 to 8.
- Red on `328ce0e`: criteria 1, 3, 5 and 8 fail (no log line; `sessionRan` swallows; `harnessName` missing). Criterion 2 passes on the base for the log and model, so its red is `ran` being called for the unknown harness when the test injects `ran`. Criterion 4's red is its missing log line on the first failure. Criterion 7 is red on the base too: the Claude Code `ran` throws on `null.type`, the outer catch swallows it, and `sessionRan` returns `undefined` instead of the model. Criterion 6 passes on the base and guards against the fix over-reaching.

Focused: `node --test command-center/serve.test.mjs adapters/harnesses.test.mjs`. Gate: `node affected-tests.mjs --e2e`. Mutation: Stryker on the changed ranges of `serve.mjs` and `harnesses.mjs`. No e2e scenario: this changes neither how workers start nor how decisions reach them.

## Run decisions

- Before and after: none (owner, `wran-run`).
- Architecture diagram: none (owner, `wran-run`); no `diagram` on the `plan` event.
- Owner checks: none; every criterion is checked by tests.

## Out of scope

- Other `row(story.harness)` calls in `serve.mjs` (lines 65, 71, 100, 337, 342, 354) that throw for an unknown harness, and the store accepting any harness string.
- `testingKickoff` in `serve.mjs` (NULLSPEC-1) and existing tests in `serve.test.mjs` (CODEXQ-1). This story appends tests only; whichever story publishes second rebases.
- The five-second retry policy of `lastRan`.
- Overlap: `adapters/harnesses.mjs` is changed by no other open story in the brief. `sessionRan`'s only caller is `serve.mjs`, so its new throws reach no other path.

## Plan critique

Two Claude seats (Opus and Sonnet), each given the issue, AGENTS.md and the plan separately. Cross-model review is off by the owner's rule, so no second provider reviewed the plan. Each finding was checked against the code; all were taken:

- `ran` runs inside the read loop, so "call it outside the try" was not implementable as written. The Fix now says its error is kept, the file closed, and the error thrown after the swallowing catch.
- A record line that parses to `null` would make the Claude Code `ran` throw and, after the fix, be logged while losing a readable model. Non-object lines are now skipped (criterion 7, red on the base).
- Removing an open file succeeds on Windows, so it cannot prove the file was closed. Criterion 5 now checks descriptor reuse.
- Stderr assertions over a live Command Center would catch the supervisor's, coordinator's and code watcher's lines. Criteria 1 and 2 now count only lines naming the test's stories or sessions; the test passes a `launch` stub and a large `codeCheckMs`, and restores `Date.now` before closing.
- A record path that opens but cannot be read (a directory: `EISDIR`) is added to criterion 6.

The seats confirmed: the red claims for criteria 2 and 4 hold on `328ce0e`; the `harnesses['Claude Code']` mocks reach `sessionRan`; the existing record test still passes; no file other than ADR 0006 restates the old behaviour; no conflict with AGENTS.md.

## Context pack

### Files and entry points

- `command-center/serve.mjs:315-326`: `lastRan` cache and `workerRan`. Line 322 is the bug: `try { value = ran(story.harness, session); } catch {}`. `workerRan` is passed to `createConsoleService` at line 389. `ran` defaults to `sessionRan` (line 247) and is injectable through `start({ ran })`. Line 7 already imports `harnesses` and `row`.
- `command-center/console-service.mjs:206`: `shown()` calls `workerRan(story)` for every story with a worker on every `api/stories` request and every 1 s SSE tick with a client. A throw there fails the whole snapshot, so `workerRan` must never throw.
- `adapters/harnesses.mjs:166-170`: `row(harness)` throws `"<name>" is not a known harness. Known: ...` for an unknown name (line 169).
- `adapters/harnesses.mjs:184-213`: `records` cache and `sessionRan`. Line 187 calls `row(harness)` before the `try`, so an unknown harness throws out of `sessionRan` into `workerRan`'s catch. Returns `undefined` for a harness with no `record` (Cursor, GitHub Copilot app) or no session. Its own `try { ... } catch {}` (lines 188-212) wraps the file reads and also the row's `record` (line 191) and `ran` (line 204) calls, so a bug in either is swallowed there and never reaches `workerRan`.
- `adapters/harnesses.mjs:85-90, 116-121`: Claude Code and Codex `record` and `ran`.
- `mission-console/store.mjs:777` (`createStory`) and `:276` (`select-harness`): any `harness` string up to 100 characters is stored; nothing checks it against the harness table, so an unknown name is reachable.
- `docs/adr/0006-a-worker-model-is-read-from-the-harness-record.md`: the decision behind `sessionRan`/`workerRan`. Its Consequences line "Errors from reading are swallowed in `serve.mjs` more broadly than this decision needs; issue #16 tracks narrowing that." becomes untrue after the fix and changes in the same commit. Its Decision line "When the record cannot be read, nothing is shown." stays true.
- Tests: `command-center/serve.test.mjs:80-104` (injected `ran`, `worker.ran` shown, read-once cache) and `:879-905` (`ran` not asked for a session not yet known); `command-center/console-service.test.mjs:858-895` (the `workerRan` option); `adapters/harnesses.test.mjs:365-396` (`sessionRan` against real-shaped records).

### Rules that apply

- AGENTS.md: no source comments (comment ratchet; the removed catch carries none). No package dependencies. Test gate `node affected-tests.mjs --e2e`, foreground. A test signals only a process it spawned and holds. Store and Command Center stay harness-neutral; harness specifics stay in `adapters/`.
- Event text: the fix logs to stderr and writes no event, so no `event.detail` reader is affected.
- Profile: gates test and secrets; Stryker mutation on changed ranges; lint, typecheck, build, dependencies and static analysis declined. Cross-model review off; review seats are Claude models of distinct classes. Spec committed as the branch's first commit after approval; existing specs sit flat at `docs/specs/story/<id-slug>.md`, though the profile's pattern with this branch name reads `docs/specs/story/story/wran-1-worker-ran-logs-errors.md`.
- Lane: NULLSPEC-1 changes `testingKickoff` in `serve.mjs`; CODEXQ-1 changes `serve.test.mjs`. Touch only `workerRan` in `serve.mjs`; append new tests at the end of `serve.test.mjs`. Whoever publishes second rebases; merges are squash or rebase only.
- Logging convention in `serve.mjs`: `console.error('<sentence> (' + error.message + ').')`.

### Commands

- Focused: `node --test command-center/serve.test.mjs`, `node --test adapters/harnesses.test.mjs`
- Gate: `node affected-tests.mjs --e2e`
- Reproduction: `node ~/.ai-sdlc/stories/WRAN-1/repro.mjs <worktree path> <scratch dir>`; output saved as `repro-output.txt` beside it.

### Similar earlier changes

- The change that added `workerRan` and `sessionRan` under ADR 0006 (`git log -S sessionRan`).
- `7f637b7` STDIN-1 and `ae325e6` STALE-1 touched `serve.mjs` recently.

### Risks

- Logging inside `workerRan` on every read would write a line every 5 s per story; the issue asks for once per session id.
- Narrowing `sessionRan`'s catch to read errors must still return `undefined` for a missing or unreadable record (ENOENT, EACCES, a record removed mid-read), which `harnesses.test.mjs` and ADR 0006 expect.
- Removing `workerRan`'s catch alone surfaces only the unknown harness and an injected `ran` that throws; a bug in a harness row's `record` or `ran` stays swallowed inside `sessionRan` unless that file changes too.
- `serve.mjs` lines 65, 71, 100, 337, 342 and 354 also call `row(story.harness)` and throw for an unknown harness; those paths are outside this issue.
