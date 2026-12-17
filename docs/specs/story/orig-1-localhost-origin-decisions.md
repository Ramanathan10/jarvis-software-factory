# ORIG-1: The Command Center opened at localhost accepts the owner's decisions

Work item: GitHub issue #60. Branch `story/orig-1-localhost-origin-decisions`, base `073e06e`. Spec: `docs/specs/story/orig-1-localhost-origin-decisions.md`.

## Problem

An owner who opens `http://localhost:<port>` sees the board, but every action fails with 403: approve, answer, clear, attach. The page works only at `http://127.0.0.1:<port>`. It affects any owner who types or bookmarks localhost.

## Reproduction

`~/.ai-sdlc/stories/ORIG-1/repro.mjs` starts a throwaway Command Center on its own port and database at 073e06e (Node 24.18.0) and posts to each guarded route with each Origin (output in `reproduction.txt`):

| Origin | decision | clear | deliver | worker/start | attachment |
|---|---|---|---|---|---|
| `http://localhost:<port>` | 403 | 403 | 403 | 403 | 403 |
| `http://127.0.0.1:<port>` | 200 | 200 | 200 | 404 (no starter wired) | 400 (bytes not an image) |
| `http://localhost:<port+1>` | 403 | 403 | 403 | 403 | 403 |
| `http://evil.example` | 403 | 403 | 403 | 403 | 403 |
| `http://localhost.evil.example:<port>` | 403 | 403 | 403 | 403 | 403 |
| none | 403 | 403 | 403 | 403 | 403 |

`GET http://localhost:<port>/` returns 200, so the board loads. The 404 and 400 on 127.0.0.1 show the guard passed.

## Root cause

`command-center/console-service.mjs:173` builds the one accepted origin as `'http://' + host + ':' + port` with `host = '127.0.0.1'` (line 16). Lines 189, 201, 208, 211 and 218 refuse unless `request.headers.origin` equals it exactly. A page loaded from localhost sends `Origin: http://localhost:<port>`.

## Settled decisions

1. Fix shape (`orig1-fix-shape`): accept exactly two Origins on all five routes, `http://127.0.0.1:<port>` and `http://localhost:<port>`, each compared as a whole string. Every other origin stays refused.
2. Tests (`orig1-tests`): a table test in `command-center/console-service.test.mjs` over all five routes, plus an e2e scenario. The owner chose the scenario over the recommendation.
3. ADR (`orig1-adr`): add one.
4. Before and after (`orig1-before-after`): screenshots, as under Run decisions.
5. Architecture diagram (`orig1-diagram`): add a diagram of the origin check. The owner chose it over the recommendation.
6. Settled by the planner: `http://[::1]:<port>` stays refused, because the daemon listens on 127.0.0.1 only and nothing it serves carries that Origin. The `serve.mjs start|deliver` CLI keeps posting with the 127.0.0.1 origin.
7. Settled by the planner: the e2e scenario answers through a request sent to `http://localhost:<port>` with `Origin: http://localhost:<port>`, the way a browser tab opened at localhost does, so it also shows localhost reaches the 127.0.0.1 listener.

## Fix

### command-center/console-service.mjs

Accept a set of the two origins built from the daemon's port and test membership in all five guards in place of the single-string comparison. URL parsing keeps using the 127.0.0.1 origin. Error messages stay.

### e2e/rig.mjs

`rig.decide` takes an optional origin, `'localhost'` or a full origin string, and sends the request to that address with that Origin. Its default stays `http://127.0.0.1:<port>`, so no existing scenario changes. On refusal it still throws with the server's error.

### e2e/scenarios/answer-from-localhost-reaches-worker.mjs

New scenario. A worker asks a question and ends its turn. A decision posted with `Origin: http://evil.example` is refused and records no answer. The owner then answers through `http://localhost:<port>`; the answer is recorded, the same session resumes, acts on it and acknowledges it, and Jarvis is never woken. Red on 073e06e at the localhost answer step.

### e2e/README.md

A row for the new scenario in the Scenarios table, and a note in step 3 that `decide` takes an origin.

### mission-console/README.md

Line 28, "Serve it only on its printed address.", becomes: "Open it at its printed address or at `localhost` on the same port; it refuses every other origin."

### docs/adr/<next number>-the-command-center-accepts-localhost.md

Next free number at publish time (0033 today). Records: the match is an exact whole-string match of two origins, never a prefix, hostname or pattern match; `[::1]` and other ports stay refused; why localhost adds no trust a local process lacks (a page at localhost on this port is this daemon or another local program, and any local program can already forge an Origin; DNS rebinding sends the attacker's own Origin, which stays refused).

## Acceptance criteria

1. A POST with `Origin: http://localhost:<daemon port>` to `/api/decision`, `/api/clear`, `/api/deliver`, `/api/worker/start` and `/api/attachment` is not refused for its origin: decision, clear and deliver return 200, worker/start reaches a stub starter, attachment stores a valid PNG.
2. The same POSTs with `Origin: http://127.0.0.1:<daemon port>` still succeed.
3. `http://localhost:<other port>`, `http://evil.example`, `http://localhost.evil.example:<daemon port>`, `http://127.0.0.1.evil.example:<daemon port>`, `http://[::1]:<daemon port>` and a missing Origin are refused with 403 on every one of the five routes, and record nothing.
4. The scenario `answer-from-localhost-reaches-worker` passes on every command-line harness: the foreign-origin decision is refused with no answer recorded, and the localhost answer resumes the same worker session, which acknowledges it, with no Jarvis wake.
5. `mission-console/README.md` line 28 carries the new wording above, and `e2e/README.md` lists the new scenario and the `decide` origin.
6. The ADR exists with the content above.
7. `node --test` and `node e2e/run.mjs` pass, and `gitleaks git --no-banner --log-opts=origin/main..HEAD` finds nothing.

## Test level

Written first by a separate test-author subagent:

- HTTP-level table test in `command-center/console-service.test.mjs` against `startServer(0)` with a temp database, an `onStartWorker` stub and real PNG bytes, so a passing guard is told apart from a broken route. Red today on criterion 1.
- The e2e scenario above, with the `rig.decide` origin option it needs (test infrastructure, not production code). Red today at the localhost answer step.

Focused: `node --test command-center/console-service.test.mjs command-center/clear.test.mjs` and `node e2e/run.mjs answer-from-localhost-reaches-worker`. Full: `node --test`, `node e2e/run.mjs`.

## Run decisions

- Before and after: screenshots by headless Edge over CDP, the way `question-card.browser.test.mjs` drives a browser. Screen: the dashboard opened at `http://localhost:<port>/`, a story with a pending question, the owner answering it. Before: 073e06e shows the refusal error. After: the answer is recorded. Environment: a throwaway Command Center on its own port and database, never 4174. Before reference: 073e06e, captured right after approval and before any change.
- Architecture diagram: scope is the origin check. The browser address the owner opens (127.0.0.1, localhost, or a foreign page), the Origin it sends, the five guarded POST routes, the accepted set of two, and the refused cases (other port, `[::1]`, lookalike host, foreign site, missing Origin), with the GET routes shown unguarded.

## Out of scope

GET routes, a `Host` header check, IPv6 listening, the CLI's origin, and the files the parallel stories own (STALL-1, PROF-1, AZMRG-1, TURN-1, MUT-1). The delivery model is not touched: the guard sits before `hand`, `notify` and `deliverPending`.

## Plan critique

Cross-model review is off by the owner's choice, so no second provider critiqued the plan. Review later uses Claude seats only.

## Context pack

### Files and entry points

- `command-center/console-service.mjs`: `const host = '127.0.0.1'` (line 16). `startServer` builds `origin = 'http://' + host + ':' + server.address().port` per request (line 173) and listens on `host` only (line 240). Five POST routes refuse unless `request.headers.origin === origin`: `/api/clear` (189), `/api/decision` (201), `/api/deliver` (208), `/api/worker/start` (211), `/api/attachment` (218). GET routes have no Origin check.
- `command-center/serve.mjs:306-318`: `requestStart` and `requestDelivery` (the `serve.mjs start|deliver` CLI Jarvis uses) post with `Origin: http://127.0.0.1:<port>`; unaffected by the fix.
- `command-center/ui/app.js`: the dashboard posts with relative URLs, so the browser sends the Origin of whatever address the owner typed.
- Tests that post with an Origin: `command-center/console-service.test.mjs:112` (decision, rejects `http://evil.test`), `:319` (attachment), `command-center/clear.test.mjs:429` (clear rejects other origins), `serve.test.mjs:306`, `coordinator.test.mjs:443,560`, `restart-delivery.test.mjs:56-316`, `e2e/rig.mjs:81,162`. All use the 127.0.0.1 origin.
- `command-center/question-card.browser.test.mjs`: drives headless Chrome/Edge over CDP against a throwaway Command Center; a model for a before-and-after capture. Edge and Chrome are both installed on this machine.
- `mission-console/README.md:28`: "It rejects cross-origin browser decisions and is intended for one local operator. Serve it only on its printed address." Restates the behaviour.
- `docs/adr/0021-the-command-center-clears-shipped-stories.md:11`: `/api/clear` "from the console's own origin".

### Rules that apply

- `AGENTS.md`: run `node --test` (spec summary output, foreground); no package dependencies; source files carry no comments (`comment-ratchet.mjs`; `console-service.mjs` is not in `comment-ratchet.json`, so its count is 0); keep tracked files free of personal names; reasons the code cannot show go in an ADR under `docs/adr/` (next free number at publish time; currently 0033).
- A change to how decisions reach a worker is checked by `.agents/skills/verify-decision-delivery/SKILL.md`. Its scope is `hand`, `notify`, `deliverPending`, `onDecision`, `messageWorker`, `startWorker`, turns, `idle` and `sweep`. The Origin guard sits before all of them and changes none, so the delivery model does not apply. `node e2e/run.mjs` runs in CI on every pull request regardless.
- `e2e/README.md:52`: a bug found in a live story gets a scenario. This bug came from an audit, not a live story.
- Profile: required gates `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; spec at `docs/specs/story/<branch-name>.md` as the first commit; pipeline "Tests"; no review bot; cross-model review off (Claude seats of distinct classes); implementation level full; review round limit 3; team rule: reply to every PR comment before resolving it.
- Brief: area is only the Origin check in `console-service.mjs`; keep it strict for every other origin; tests must show a foreign origin and a lookalike host still refused; offer a before-and-after capture.

### Commands

- Focused: `node --test command-center/console-service.test.mjs command-center/clear.test.mjs`
- Full: `node --test`; `node e2e/run.mjs`
- Reproduction: `node ~/.ai-sdlc/stories/ORIG-1/repro.mjs <worktree> <commit>` (output in `reproduction.txt` beside it).

### Similar earlier changes

- `ddcdcec` (ARC-1, #44) added `/api/clear` with the same exact-match guard and `clear.test.mjs:429` for other origins.
- `84905d4` (#10) and `05c45f7` (#7) added the deliver and worker-start routes and their guards.

### Risks

- Security boundary: the guard is the only thing stopping a page from another origin deciding for the owner. Any loosening must be an exact string match on `http://localhost:<daemon port>`; no prefix, suffix, hostname-only or regex match (`http://localhost.evil.example:<port>` and `http://localhost:<other port>` must stay refused).
- Accepting `localhost` adds no new trust: a page on `http://localhost:<port>` is either this daemon or another local program bound to `[::1]:<port>`, and any local program can already post with a forged Origin. DNS rebinding sends the attacker's own Origin, which stays refused.
- `localhost` resolves to `::1` first on this machine; the daemon listens on 127.0.0.1 only, and browsers and Node fall back to it (reproduction: GET on localhost returned 200).
- Five stories run in parallel; none is listed as touching `console-service.mjs`'s Origin guard, but rebase on `origin/main` before publishing.
