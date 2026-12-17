# PROF-1: an unreadable profile.json is reported with its path and error, never treated as no profile

Work item: GitHub #14. Branch `story/prof-1-unreadable-profile-not-silent`, base `073e06e`. Spec: `docs/specs/story/prof-1-unreadable-profile-not-silent.md`.

## Problem

Two readers of `~/.ai-sdlc/profile.json` swallow every error. A missing profile and one that does not parse get the same answer.

- Workers start restricted, on the harness's default model and default tiers, and nothing says so.
- The readiness check reports "No tracker is set", which sends the owner to the wrong place.

The owner can recover only once they find the typo.

## Reproduction

1. Set `AI_SDLC_HOME` to a temp folder and write `{ "workerPermissions": "unrestricted", }` to `profile.json` there.
2. Run `node -e "import('./adapters/harnesses.mjs').then(m=>console.log(m.workerSettings()))"`. It prints `permissions: 'restricted'`, `models: {}` and default `phaseTiers`, with no error.
3. Run `node readiness-sync/check-story.mjs 14 --repo owner/name`. It prints `{"skipped": "No tracker is set for owner/name, …"}` and exits 0.

Controls: a missing profile gives the same two answers, which is correct; a valid profile with the same content gives `unrestricted`.

## Root cause

- `adapters/harnesses.mjs:146`: `try { profile = JSON.parse(readFileSync(join(home(env), 'profile.json'), 'utf8')); } catch {}`.
- `readiness-sync/check-story.mjs:36`: the same empty catch.

Neither checks for `ENOENT`, so a parse error and a read error such as `EACCES` both become `{}`.

## Settled decisions

1. Only `ENOENT` means "no profile yet". Any other read error, including `EISDIR` and `ENOTDIR` (the AI SDLC home is a file), throws `Error("Machine profile at <path> could not be read: <message>")`. A JSON parse error throws `"… is not valid JSON: <parse message>"`. A file that parses to anything but a plain object (`null`, an array, a number) throws `"… must hold a JSON object"`. Preflight treats `ENOTDIR` as no profile (`preflight.mjs:60` uses `existsSync`); this reader is stricter on purpose, because a file where the folder should be is a mistake to fix, not a fresh machine. Settled by the issue's acceptance criteria and the plan critique.
2. One shared reader, `readProfile(env)`, goes in a new neutral module `mission-console/profile.mjs`, next to `is-main.mjs`. Both callers import it. `install.mjs:15` copies all of `mission-console/`, so the import resolves in the installed extension as `harnesses.mjs`'s existing `../mission-console/roles.mjs` import does. It is not in `harnesses.mjs`, because that would tie the readiness check to harness and spawn code and widen this story's footprint in that file. `preflight.mjs` keeps its own reader, because it ships inside the installed skill and cannot import repository files. Settled by the planner.
3. `workerSettings` calls `readProfile` and lets its error propagate. Its output for a missing or valid profile is unchanged. Settled by the planner.
4. `check-story.mjs` reads the profile through `readProfile` before anything else. On a profile error it prints `{"problem": "<message>"}` on stdout, sets exit code 1, and returns before reading stdin or calling `checkStory`. This fits the runbook's existing `problem` row (`skills/jarvis/RUNBOOK.md:185`) and follows ADR 0025, which rejected a thrown "The story could not be read" because it has no fix path. No runbook change is needed. Settled by the plan critique (both seats).
5. **Scope extension: `command-center/serve.mjs`.** `GET /api/meta` must still answer when the profile is broken. Without a change, `modelPlan` throws, `console-service.mjs:230-231` answers 500, the dashboard fails to load (`app.js:876-877` reads `meta.columns`), and `serve.mjs:343` reports a running Command Center as "another program". `serve.mjs` is outside this story's named area, but no open story edits it (ORIG-1 changes only `console-service.mjs`), and the only alternative is to accept a blank dashboard. The fix: `serve.mjs:262` catches a `modelPlan` error and returns the default `phaseTiers` with no models. Plan approval approves this extension. Settled by the planner.
6. **Where the owner sees the error: B, a dashboard banner.** Settled by the owner (question `prof-1-error-surface`, event 6618). The plan critique showed the draft's option A overstated its coverage. Where the error reaches the owner today, once the fix is in:
   - A manual worker start records `release-worker` with the message and the request returns 502.
   - The automatic test-author start after plan approval records `blocked` with the message (`serve.mjs:232-239`).
   - A failed background Jarvis wake records `jarvis-turn-ended` failed and asks an `action-jarvis-<seq>` question naming the error.
   - **Not reached:** an owner decision for a story whose worker is assigned. `deliver` (`serve.mjs:42-58`) cannot build the worker command, real adapters have no `wakeCoordinator`, and the coordinator ignores decisions while a worker is assigned. The decision stays pending and the reason goes only to the daemon's log. Also, the dashboard shows every story on default tiers with no models, with no warning.
   - **Chosen (B):** `/api/meta` carries `profileProblem` (the reader's message) when the profile cannot be read. The dashboard shows it as a banner naming the file and the error. The dashboard re-fetches `/api/meta` on each `/events` message, so the banner appears after the next store change and clears once the file is fixed. Adds a small amount of code in `app.js` and a before-and-after screenshot pair.
   - Not chosen (A): nothing new in the UI, leaving the fourth route silent on the dashboard.

## Fix

### mission-console/profile.mjs (new)

`readProfile(env = process.env)` returns the parsed object, or `undefined` on `ENOENT`, and throws the messages in decision 1 otherwise. The path is `env.AI_SDLC_HOME || ~/.ai-sdlc` + `profile.json`, the same as `harnesses.mjs`'s `home()`.

### adapters/harnesses.mjs (workerSettings only)

Replace the try/catch at `:146` with `const profile = readProfile(env) ?? {};`. `readProfile` returns `undefined` only for `ENOENT`, so `?? {}` cannot hide a `null` profile. Nothing else in the file changes.

### readiness-sync/check-story.mjs

Replace the empty catch at `:35-36` with a `readProfile` call as decision 4 describes.

### command-center/serve.mjs

At `:262`: `modelPlan: () => { try { return models(); } catch { return { phaseTiers, models: {} }; } }`, with `phaseTiers` from `roles.mjs` or `modelPlan({})`. The exact form is left to the builder. The catch also returns `profileProblem: error.message`.

### command-center/ui/app.js

Show `meta.profileProblem` as a banner; re-fetch `/api/meta` on each `/events` message and update `meta` and the banner.

## Acceptance criteria

1. With the trailing-comma profile, `workerSettings()` throws an error whose message contains the profile's full path and the JSON parse message.
2. With no `profile.json` (ENOENT), `workerSettings()` returns `restricted`, tools `git, gh, node`, no readable folders, no models and default tiers, with no error. A valid profile gives the same values it gives today. The existing harnesses and model-choice tests pass unchanged.
3. `readProfile` returns `undefined` for ENOENT and the parsed object for a valid JSON object. It throws, naming the path, when the path is a directory (EISDIR), when `AI_SDLC_HOME` is a file (ENOTDIR), and when the file holds `null` or `[]`.
4. `node readiness-sync/check-story.mjs 14 --repo owner/name` with the malformed profile exits 1 and prints JSON on stdout whose `problem` names the profile path and the parse error, with no `skipped` result. With `--snapshot` it returns without reading stdin. With no profile it still prints the "No tracker is set" skip and exits 0.
5. `startStoryWorker` with a malformed profile spawns no program. It records `release-worker` whose `detail` names the profile path and the parse error, and rejects with status 502 and that message.
6. `GET /api/meta` with a malformed profile returns 200 with `roles`, `phases`, `columns` and default `phaseTiers`.
7. `harnesses.mjs` and `check-story.mjs` both import the reader from `mission-console/profile.mjs`. Neither contains its own `profile.json` read.
8. `node --test` and `node e2e/run.mjs` pass.

9. `GET /api/meta` with a malformed profile carries `profileProblem` with the reader's message; with a valid or missing profile it carries none.
10. The dashboard shows `profileProblem` as a banner naming the file and the error, and hides it after the file is fixed and the next `/events` message arrives.

## Test level

Unit and contract, written first by the test author.

- `mission-console/profile.test.mjs` (new): missing, malformed, directory, home-is-a-file, `null`, `[]` and valid cases (AC 1-3).
- `adapters/harnesses.test.mjs`: a malformed-profile case beside the existing "restricted without one" test (AC 1-2).
- `readiness-sync/check-story.test.mjs` (new): runs the script in a subprocess with a temp `AI_SDLC_HOME` for the missing and malformed cases, parsing stdout as JSON (AC 4).
- `command-center/serve.test.mjs`: the start path (AC 5) and `/api/meta` (AC 6 and 9).

The start-path test passes `launch: (input, options) => startWorker(input, { ...options, settings: workerSettings(localEnv) })`, so it never changes `process.env`; `options.env` reaches only `logFor` (`harnesses.mjs:319`). A test that must set `process.env.AI_SDLC_HOME` restores it in `t.after`. AC 7 is checked by a static read of the two files. AC 10 is shown by the screenshot pair.

No e2e scenario: this bug came from an audit, not a live story. `node e2e/run.mjs` still runs as a regression check.

- Focused: `node --test mission-console/profile.test.mjs adapters/harnesses.test.mjs readiness-sync/ command-center/serve.test.mjs`
- Full: `node --test`, then `node e2e/run.mjs`

## Run decisions

- Before and after: a screenshot pair of the dashboard with a malformed profile, on a throwaway Command Center on its own port and database, never 4174. The before reference is 073e06e's broken load, captured right after approval.
- Architecture diagram: none, recommended for a bug fix.

## Out of scope

- `preflight.mjs`'s reader, which ships with the installed skill.
- Schema validation of the profile beyond "a JSON object".
- Recording a console event when `deliver` cannot message a worker; that is the decision-delivery path and its own story.
- The harness rows and the rest of `harnesses.mjs`.
- `console-service.mjs` (ORIG-1), `supervisor.mjs` and `coordinator.mjs` (STALL-1), `store.mjs` (TURN-1), `watcher.mjs` (AZMRG-1).

## Plan critique

Ran with two Claude seats from one provider. This is not a cross-model panel: cross-model review is off by the owner's choice, and no second provider took part. Both seats got the same neutral packet (issue, scope constraints, draft plan, context pack) and reviewed independently. Each finding was checked against the code.

- Agreed, verified: the plan edits `serve.mjs`, outside the named area. Now decision 5, a stated extension.
- Agreed, verified: stderr plus exit 1 has no runbook row. Now a `problem` on stdout (decision 4).
- Agreed, verified: the AC 5 test note would push the test author to change `process.env`. Now injected `settings`.
- Seat 1, verified: "a decision delivery wakes Jarvis" was false for real adapters. Option A corrected; recommendation moved to B, which the owner chose.
- Seat 2, verified: `readProfile(env) ?? {}` would make a `null` profile a new silent case. The reader now rejects non-objects (decision 1, AC 3).
- Seat 2, verified: the dashboard silently shows default models under the fallback. Stated in item 6.
- Seat 2, verified: ENOTDIR was unsettled. Settled in decision 1, tested in AC 3.
- Advisor, verified: `app.js:876` fetches meta once, so a banner shown only at load would miss a profile that breaks later. The banner re-fetches on `/events`.
- Contradicted: none. Install paths, private-details and comment-ratchet tests, and the start and Jarvis-wake routes were checked by both seats and hold.

## Context pack

PROF-1, issue #14. Base origin/main 073e06e. Reproduced on unchanged code: ~/.ai-sdlc/stories/PROF-1/reproduction.txt.

### Files and entry points

- `adapters/harnesses.mjs:142` `home(env)` and `:144-156` `workerSettings(env)`: `try { profile = JSON.parse(readFileSync(<home>/profile.json)) } catch {}` swallows every error. Its callers are the defaults of `modelFor` (`:165`), `modelPlan` (`:169`) and `commandFor` (`:208`). `startWorker` (`:318`) and `messageWorker` (`:270`) reach it through `commandFor`.
- `readiness-sync/check-story.mjs:35-36`: the same empty catch, run only under `isMain`, so `profile = {}` and the result is "No tracker is set for <repo>". The outer catch at `:43` labels every other error "The story could not be read".
- `skills/ai-sdlc-setup/scripts/preflight.mjs:59-67` `readJson`: the existing model. It returns undefined on a missing file and reports `<label> at <path> is not valid JSON: <message>`. It ships inside the installed skill, so it cannot import repository files, and it stays as it is.
- Paths that would show a thrown profile error to the owner after the fix:
  - Worker start: `command-center/serve.mjs:61` `startStoryWorker` records `assign-worker`, then `launch`. `commandFor` throws before any spawn, so `abandon` sees no child, records `release-worker` with the message as `detail`, and the requester gets a 502 with the message exposed (`serve.mjs:126-128`).
  - Decision delivery: `serve.mjs:35` `deliver` catches the `messageWorker` error and wakes the coordinator.
  - Jarvis wake: `command-center/coordinator.mjs:160-199` `wake`. A throw from `launch` or `messageWorker` goes to `end(id, 'failed', …, 'Jarvis could not start.\n' + message)`, which records `jarvis-turn-ended` failed and `ask`s the owner an `action-jarvis-<seq>` question (`:108-117`). This is the path that reaches the owner.
  - `GET /api/meta` (`command-center/console-service.mjs:193`) spreads `modelPlan?.()`. `serve.mjs:262` passes `modelPlan: () => models()`. A throw there gives a 500, which breaks two things:
    - The dashboard: `command-center/ui/app.js:876-877` does `meta = await (await fetch('/api/meta')).json(); columns = meta.columns;`.
    - The already-running probe at `serve.mjs:343`, which would say "in use by another program".
    - `app.js:782-784` already reads `meta.phaseTiers?.` and `meta.models?.`, so a meta without models is safe.
- Tests: `adapters/harnesses.test.mjs:104-109` ("worker settings come from the profile, and are restricted without one") uses a `home(t, profile)` helper. `skills/ai-sdlc-setup/scripts/model-choice.test.mjs:226-233` also calls `workerSettings` with a temp home. `readiness-sync/` has `engine.test.mjs` and `trackers.test.mjs` but no `check-story.test.mjs`. `command-center/serve.test.mjs` covers `startStoryWorker`.

### Rules that apply

- `AGENTS.md`:
  - Run `node --test` before committing; it prints `ℹ pass N` / `ℹ fail N`.
  - Add no package dependencies.
  - Source files carry no comments, enforced by `comment-ratchet.mjs`.
  - Keep the store and Command Center harness-neutral; harness-specific code goes under `adapters/`.
  - A change to how workers start is tried end to end with `node e2e/run.mjs`.
  - A bug found in a live story gets an e2e scenario. This bug came from an audit, so a scenario is optional.
  - Never commit a profile or database. `private-details.test.mjs` checks this.
  - An ADR only when the fix needs a reason the code cannot show; take the next free number at publish time. The highest today is 0032.
- Profile:
  - Required gates: `node --test`, and `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
  - Spec at `docs/specs/story/prof-1-unreadable-profile-not-silent.md`, committed as the first commit.
  - Required pipeline: Tests, which also runs e2e.
  - Before-and-after and architecture diagram are set to `ask`.
  - Cross-model review is off, so every review seat is Claude.
  - Implementation level: full. Review round limit: 3.
  - Team rule: reply to every PR comment before resolving it.
- Brief: stay inside `workerSettings` in `harnesses.mjs` (HNOTE-1 may edit the harness rows) and `check-story.mjs`.

### Commands

- Focused: `node --test adapters/harnesses.test.mjs readiness-sync/ command-center/serve.test.mjs skills/ai-sdlc-setup/scripts/model-choice.test.mjs`
- Full: `node --test` and `node e2e/run.mjs`
- Reproduction: see reproduction.txt (temp `AI_SDLC_HOME`, `{ "workerPermissions": "unrestricted", }`).

### Similar earlier changes

- `preflight.mjs` `readJson` already distinguishes a missing profile from invalid JSON. Copy its message shape.
- LAUNCH-1 (073e06e, ADR 0031) made a start that fails before spawn record `release-worker` with the reason. That is the route a profile error takes.
- MODELS-1 (18880a5) added `models` and `phaseTiers` to `workerSettings`.

### Risks

- The `/api/meta` fallback is required. Without it, a malformed profile blanks the dashboard and misreports the running-server probe.
- The fallback belongs in `serve.mjs:262`, not in `console-service.mjs`, which ORIG-1 is editing.
- `commandFor`'s default `settings = workerSettings()` reads `process.env`, not `options.env`. Start-path tests must pass `options.settings` or set `AI_SDLC_HOME`.
- `check-story.mjs` reads the profile only under `isMain`. Test it in a subprocess with a temp `AI_SDLC_HOME`, or move the read into an exported function.
- Its profile error needs its own message, not "The story could not be read".
- Where the shared reader lives:
  - `readiness-sync` importing `adapters/harnesses.mjs` couples it to spawn and harness code.
  - A small neutral module, in the manner of `mission-console/is-main.mjs`, avoids that.
- A profile that parses to `null` already throws a TypeError in `workerSettings`. This story does not change that.
- Parallel stories:
  - ORIG-1: `console-service.mjs`.
  - STALL-1: `supervisor.mjs` and `coordinator.mjs`.
  - TURN-1: `store.mjs`.
  - AZMRG-1: `watcher.mjs`.
  - HNOTE-1: the harness rows.
  - None of them touches `workerSettings`, `check-story.mjs` or `serve.mjs:262`.
