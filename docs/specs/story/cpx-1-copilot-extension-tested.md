# CPX-1: A broken Copilot extension makes `node --test` fail, and the extension reports truthfully who it told

Work item: GitHub issue #25. Branch `story/cpx-1-copilot-extension-tested`, base `093f67e`. Spec: `docs/specs/story/cpx-1-copilot-extension-tested.md`.

## Problem

`adapters/copilot/extension.mjs` runs only inside the GitHub Copilot app, and nothing in `node --test` executes it. In a scratch copy, a syntax error, a wrong console-service path, an action calling a missing service method and a canvas without `open` all passed every related test (reproduction.txt). A contributor can break the Command Center for Copilot users and ship it.

`onDecision` also returns whatever `session.send` returns as `told`. That is not a value the service knows (`worker`, `coordinator`, `acknowledged`, `queued`, `nobody`, ADR 0002), and a decision raised before the chat session has joined is reported as handed though nobody was told.

## Settled decisions

1. Stub-SDK test of the shipped file, including the `[Mission Console event]` wake message (q1-approach).
2. Fix the `onDecision` return in this story (q2-told).
3. Architecture diagram only; no before-and-after (q3-evidence).
4. `onDecision` returns `coordinator` once `session.send` resolves, and `nobody` when there is no session yet or `send` throws (q4-told-value).
5. Diagram scope: the extension's wiring and wake path, with the test's stub in place of the app (q5-diagram).
6. One new ADR covering why the test stubs the SDK and why the extension returns `coordinator`, linked from ADR 0002 (q6-adr).
7. The extension test is this path's end-to-end check; no e2e scenario, and the PR says so (q7-e2e).

## Design

### `adapters/copilot/extension.test.mjs` (new)

Each case runs a short driver in a child `node` process, so the SQLite store the extension opens at import closes when the process exits (the extension never closes its store, and Windows refuses to delete an open database). The driver registers a resolve hook with `module.register` (Node 22.13 floor) that maps `@github/copilot-sdk/extension` to a stub module the test writes to a temporary folder. The stub's `joinSession`, `createCanvas` and `CanvasError` capture what the extension passes; `joinSession` returns a fake session whose `send` records each prompt and can be told to throw. The driver calls the captured actions, `open` and `onClose`, and reports results as JSON on stdout. The child's env is `{ ...process.env, AI_SDLC_CONSOLE_DB, AI_SDLC_HOME }`, so the affected-tests preload (`NODE_OPTIONS`, `AFFECTED_TESTS_OWNER`) still records `extension.mjs` as read. The driver closes the server in a `finally` and calls `process.exit` after writing its JSON (the server's poll interval and the batch timer would otherwise keep it alive); the parent kills a child that outlives a timeout before removing the temporary folder with `rm({ recursive, force, maxRetries })`. HTTP calls send `Origin: http://127.0.0.1:<port>` (the routes answer 403 without it) and consume each response body. No dependency, no `node_modules`, nothing written to the repository.

Cases:
1. Repository layout: the tracked `extension.mjs` imported in place (the `../../command-center/console-service.mjs` branch).
2. Installed layout: `install({ home, skillsDir, only: ['copilot'] })` into a temporary home with an existing empty `skillsDir` (without `only`, install skips a harness it cannot find); assert `<home>/.copilot/extensions/ai-sdlc-console/extension.mjs` and its `command-center/console-service.mjs` exist, then the installed copy (the `./command-center/console-service.mjs` branch) loads and registers.
3. Registration: exactly one canvas, id `ai-sdlc-console`; actions `get_snapshot`, `create_story`, `record_event`, `pending`, `ack`, `handover`, `attachments`, each with a handler; `typeof open` and `typeof onClose` are `'function'`.
4. Actions reach the service: `create_story` then `get_snapshot` lists the story; `record_event` records a question; `pending`, `ack`, `handover` and `attachments` return the service's answers for it.
5. Errors, both directions: an `activity` with `revision: 0` on an existing story (store 409) throws `CanvasError` with code `story_changed`; `record_event` on an unknown story (404) throws `input_invalid`.
6. `open` returns a `url` whose `GET /` answers 200; a second `open` returns the same `url`; after `onClose` for both instances a connect to the port is refused (retried briefly).
7. Wake with a worker: the driver records a `question` and an `assign-worker` with a `session`, then posts the `answer` to `/api/decision`. It never calls deliver; it waits for the stub's `send` to signal (batch delay 1500 ms, fixed because the extension does not pass `decisionDelayMs`). The prompt starts `[Mission Console event]` and names the story, the seq and that exact session id; `send` is called once.
8. Wake with no worker: same, without `assign-worker`; the prompt says no worker session is assigned.
9. Return value via deliver: a question answered through the store (not the HTTP route, so no batch timer runs), then `POST /api/deliver`: with a worker assigned it answers 200 `told: coordinator`; with `send` throwing it answers 200 `told: nobody`, the decision is still pending, and a second deliver with `send` working answers `coordinator`; with `joinSession` resolving to `undefined` (no session) it answers `told: nobody`. The stub's `send` resolves `undefined`, so on the base these assertions are red (base answers `told` undefined, and 500 when `send` throws).

### `adapters/copilot/extension.mjs`

`onDecision` becomes async: with no `session`, return `'nobody'`; otherwise `await session.send({ prompt })` and return `'coordinator'`; if `send` throws, return `'nobody'`. The prompt text is unchanged. No other change.

### `docs/adr/00NN-the-copilot-extension-is-tested-against-a-stub-sdk.md` (new)

Next free number at publish time (0043 today). Context: the SDK exists only inside the app. Decision: the test stubs `@github/copilot-sdk/extension` through a resolve hook in a child process; the stub encodes this repository's view of the SDK's API, so it catches breaks in the extension, not drift in the SDK (#29). The extension returns `coordinator` because it wakes the Jarvis chat, not the worker, and Copilot reports no worker turns the service could wait on; `worker` would keep the decision claimed in `sent` forever. `nobody` when no message was sent keeps the decision deliverable. Where: the two files above. Plus its row in `docs/adr/README.md`.

### `docs/adr/0002-decisions-reach-a-worker-through-the-daemon.md`

The Copilot line becomes: "In the Copilot app the extension's `onDecision` wakes the Jarvis chat directly, since workers there are started in-app, and resolves to `'coordinator'`, or `'nobody'` when no message was sent (ADR 00NN)."

## Acceptance criteria

1. `node --test adapters/copilot/extension.test.mjs` passes on the changed branch without the Copilot app installed.
2. In a scratch copy, each of the four reproduced breaks (dropped closing brace, `console-servce.mjs`, `service.snapshots`, `open` renamed) makes that test fail; the PR shows the output.
3. Removing an action, renaming the canvas id, or breaking the `guard` error mapping makes the test fail.
4. `onDecision` resolves to `coordinator` after a successful send and `nobody` with no session or a failed send; a decision whose send failed is handed again on the next deliver.
5. No `package.json`, `node_modules` or dependency is added; `git status` is clean after the test runs.
6. `extension.test.mjs` carries no comments; the comment ratchet passes.
7. ADR 00NN exists with its README row, and ADR 0002's Copilot line reads as above.
8. The PR description carries the architecture diagram and says the extension test is the end-to-end check and why no e2e scenario was added.

## Test level

Integration: the real extension, console service, store and HTTP server in a child process, with only the SDK stubbed. Written first (red on the base for cases 7-9's `told` assertions; cases 1-6 pass on the base and are proved by the scratch-copy breaks). Focused: `node --test adapters/copilot/extension.test.mjs`. Related: `node --test install.test.mjs command-center/delivery-model.test.mjs`. Full: `node affected-tests.mjs --e2e`. Mutation: Stryker on the changed lines of `extension.mjs` with `{tests}` = the new test.

## Run decisions

- Before and after: none (owner, q3).
- Architecture diagram: Copilot app (stood in by the stub SDK) loading `extension.mjs`; canvas actions calling the console service and store; `open` serving the Command Center; the wake path from an owner decision through `notify`, `hand` and `onDecision` to `session.send` and the Jarvis chat, marked `coordinator` / `nobody` (owner, q5).

## Out of scope

- Testing the Copilot app or the installer's copy against the real app (#29).
- Any change to `install.mjs` or `adapters/harnesses.mjs` (WIN-1), `command-center/console-service.mjs` (DLVF-1), `e2e/` (E2ED-1), `skills/jarvis/RUNBOOK.md` (DIAG-2). RUNBOOK line 37 omits `coordinator` from the `deliver` replies; pre-existing and left to its owner.
- Overlap to watch: `docs/adr/README.md` is also edited by ADRN-1 (rebase on conflict); case 2 depends on WIN-1's copy step staying compatible.

## Plan critique

Two Claude seats (Opus and Sonnet), each given the requirements and this plan separately. No second provider reviewed the plan: cross-model review is off for this run. Findings, each checked against the code and folded into Design:

1. Both: `install()` without `only` skips Copilot in an empty home (`install.mjs:62`), so case 2 would install nothing. Fixed: `only: ['copilot']`, existing `skillsDir`, existence asserts.
2. Both: the HTTP routes need an `Origin` header (`console-service.mjs:219-220`). Fixed.
3. Both: a child spawned with a fresh env drops the affected-tests preload, so editing `extension.mjs` would not rerun the test. Fixed: inherit `process.env`.
4. Both: an open server or pending batch timer keeps the child alive on a failed case. Fixed: driver exits in `finally`; parent timeout kill before `rm`.
5. Both: deliver racing the batch timer makes `told` and the send count flaky. Fixed: wake cases never call deliver; deliver cases record the answer through the store so no timer runs.
6. Opus: no case covered the no-session branch. Fixed: case 9 with `joinSession` resolving `undefined`.
7. Sonnet: case 7 needs a question and a worker with a session first, or it silently tests case 8; 409 must be reached past earlier checks; red on base needs `send` to resolve something other than `coordinator`. Fixed in cases 5, 7, 9.

## Context pack

### Files and entry points

- `adapters/copilot/extension.mjs` (126 lines): imports `CanvasError, createCanvas, joinSession` from `@github/copilot-sdk/extension`, a package only the Copilot app provides. Loads `./command-center/console-service.mjs` when it exists beside it (the installed layout), else `../../command-center/console-service.mjs` (the repository layout). Creates one console service at load with `dbPath` from `AI_SDLC_CONSOLE_DB`, and an `onDecision` that calls `session.send({ prompt })` with a `[Mission Console event]` message naming the story, seqs and worker session, or saying no worker is assigned. Calls `joinSession({ canvases: [createCanvas({ id: 'ai-sdlc-console', ... })] })` with seven actions: `get_snapshot`, `create_story`, `record_event`, `pending`, `ack`, `handover`, `attachments`, each wrapped by `guard`, which turns a thrown error into `CanvasError('story_changed')` for status 409 and `CanvasError('input_invalid')` otherwise. `open` starts one shared server (`service.startServer(0)`) and returns its `url`; `onClose` closes it when the last instance closes.
- `command-center/console-service.mjs`: `createConsoleService` (line 71) returns `snapshot`, `pending`, `ack`, `handover`, `listAttachments`, `createStory`, `recordEvent`, `startServer`, `close`. `onDecision` receives `{ story, seqs, types, session, assignment, stale, carriedBy, queue }` and its return value is `told`; the extension returns whatever `session.send` returns, never `'worker'`.
- `install.mjs:15,117-121`: the Copilot row (`adapters/harnesses.mjs:69-71`) copies `extension.mjs` plus `command-center`, `mission-console`, `readiness-sync` and `adapters/harnesses.mjs` into `<home>/.copilot/extensions/ai-sdlc-console`. `install({ home, skillsDir })` is callable from a test, as `install.test.mjs:170-182` does.
- No `package.json`, no `node_modules`. Node resolves a bare specifier by walking up `node_modules` folders from the importing file, so a stub `@github/copilot-sdk` package in a temporary folder above a copied extension would let a test import the shipped file unchanged, with no dependency.
- Docs that describe the extension: `README.md:41`, `skills/jarvis/RUNBOOK.md:65-79` (Copilot section: canvas actions, the `[Mission Console event]` wake, "the extension only runs while its canvas is open"), ADR 0002 (`onDecision`), ADR 0008 (the console-service import).

### Rules that apply

- `AGENTS.md`: no package dependencies; source files carry no comments (`comment-ratchet.mjs`, a new file starts at 0); `node affected-tests.mjs` before committing; keep the store and Command Center harness-neutral, harness-specific code under `adapters/`; no owner names or real work details in tracked files (`private-details.test.mjs`).
- Test naming: sibling `foo.test.mjs` beside `foo.mjs`, so `adapters/copilot/extension.test.mjs`. The mutation gate's `{tests}` takes the sibling.
- Profile gates: test `node affected-tests.mjs --e2e`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, mutation with Stryker on changed ranges. Stryker can mutate `extension.mjs` only if the test loads it.
- Issue #25 acceptance criteria: a break in how the extension loads or registers its commands makes `node --test` fail; tests run without the Copilot app; no package dependencies; or the extension is reduced to wiring too thin to break, stated next to it.
- Team rule: reply to every PR comment before resolving it. Cross-model review is off: every review seat is a Claude model.
- ADR only if the fix needs a reason the code cannot show (for example, why the test stubs the SDK); next free number at publish time (0043 today).

### Commands

- Focused: `node --test adapters/copilot/extension.test.mjs`
- Related: `node --test install.test.mjs adapters/harnesses.test.mjs adapters/harness-models.test.mjs`
- Full: `node affected-tests.mjs --e2e` (the profile's test gate; run in the foreground or detached and waited on). CI runs `node --test` and `node e2e/run.mjs`.
- Reproduction: `node <scratchpad>/repro.mjs <scratch copy>`; its output is in `reproduction.txt`.

### Similar earlier changes

- `install.test.mjs:170-182` installs into a temporary home and imports the installed `command-center/serve.mjs` to prove the copy runs on its own: the pattern for testing the installed layout.
- INST-1 (`docs/specs/story/inst-1-installer-backup-skills.md`) made the extension copy byte-for-byte comparable; MUT-1 named the extension as untested.
- The extension itself has changed three times (b172120, 05c45f7, b614a82); none added a test.

### Risks

- A stub SDK encodes this repository's view of the `@github/copilot-sdk/extension` API (`joinSession({ canvases })`, `createCanvas`, `CanvasError(code, message)`, actions with `name`/`inputSchema`/`handler(ctx)`, `open(ctx)` returning `url`, `onClose(ctx)`). It catches breaks in the extension, not drift in the real SDK; proving the real app is out of scope (#29).
- The extension runs top-level `await joinSession(...)` and opens a SQLite store at import. A test must point `AI_SDLC_CONSOLE_DB` at a temporary file, import a fresh copy per case (a module loads once per URL), and close the server and store so the test process exits.
- `onDecision` fires after `decisionDelayMs` (1500 ms) and only for decisions recorded through the HTTP routes, not canvas `record_event` (RUNBOOK line 76). A test of the wake message must wait for it or stay out of scope.
- `onDecision` returns `session.send`'s result as `told`, never `'worker'`, so `hand` releases the seqs each time. That may be intended for this harness (Jarvis forwards by message); flag it to the planner, do not widen scope without the owner.
- Parallel stories: WIN-1 changes `install.mjs` and `adapters/harnesses.mjs`; DLVF-1 changes `command-center/console-service.mjs`. This story should change neither. A test that calls `install()` depends on WIN-1's copy step staying compatible.
- `affected-tests-trace.mjs` ignores files outside the repository and under `node_modules`, so a stub package in a temporary folder does not affect test selection; the test reruns when `extension.mjs` or anything it imports changes.
- Before-and-after: the change is not visible in the Command Center; recommend none. Architecture diagram: recommend none.
