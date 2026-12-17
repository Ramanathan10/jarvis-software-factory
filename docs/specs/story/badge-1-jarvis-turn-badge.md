# BADGE-1: Jarvis's own turn events show the Jarvis badge in the Command Center feed in every phase

Work item: BADGE-1 (console story). Branch `story/badge-1-jarvis-turn-badge`, base `064960f` (origin/main). Spec: `docs/specs/story/badge-1-jarvis-turn-badge.md`.

## Problem

In the Command Center feed, the rows for Jarvis's own turn events (`jarvis-woken`, `jarvis-turn-started`, `jarvis-turn-ended`) show the badge of whichever crew role owns the story's current phase. Seen on INST-2: the "Jarvis ended its turn" row showed the tester's flask badge because the story was in testing. Expected: these rows always show Jarvis's (coordinator) badge. It misleads the owner about who acted.

## Reproduction

`node ~/.ai-sdlc/stories/BADGE-1/repro.mjs` evaluates `eventRoles` from `command-center/ui/app.js`, applies the feed's role expression with `phases` from `mission-console/roles.mjs`, and lists every Jarvis turn event and phase pair whose badge is not coordinator. On base `064960f`: 45 of 57 pairs are wrong (for example `jarvis-turn-ended` in `testing` resolves to `tester`). Only coordinator-owned phases (`red`, `retro`, `lessons`, `closed`) look right. Output: `repro-before.txt`.

## Root cause

`command-center/ui/app.js:821` (`renderFeed`) picks a row's role as `eventRoles[event.type] ?? meta.phases[event.phase]?.[0] ?? 'coordinator'`. `eventRoles` (`app.js:12-17`) has no entry for the three Jarvis turn events listed in `mission-console/store.mjs:196`, so they fall through to the phase owner.

## Settled decisions

1. Map the three Jarvis turn events to `coordinator` in `eventRoles`; do not change the fallback expression. Settled by the planner from the brief.
2. `turn-started`, `turn-ended` and `activity` keep the phase fallback: they belong to the current worker. Settled by the planner from the brief and the store's rules.
3. Before and after: a screenshot pair from a throwaway Command Center (owner's answer to `badge-1-before-after`).
4. Architecture diagram: a small flow diagram of how a feed row picks its badge (owner's answer to `badge-1-diagram`).

## Fix

### command-center/ui/app.js

Add `'jarvis-woken': 'coordinator', 'jarvis-turn-started': 'coordinator', 'jarvis-turn-ended': 'coordinator'` to the `eventRoles` literal, keeping it a single `const eventRoles = { ... };` block the test's regex still matches. No other line changes.

### command-center/feed-ui.test.mjs

Add a test that sends its own frame with one story in a worker phase holding, for every event in `mission-console/store.mjs`'s `jarvisTurnEvents`, one event of that type in each phase of `roles.mjs`'s `phases`, plus `turn-started`, `turn-ended` and `activity` events in `testing`. It asserts every Jarvis turn row's `data-role` is `coordinator`, and the three worker rows' `data-role` is `tester`. This drives the real role expression at `app.js:821` through `renderFeed` rather than a copy of it. `store.mjs` does not export `jarvisTurnEvents` and the store is outside this story's area, so the test reads the `const jarvisTurnEvents = [...]` literal from `store.mjs` source and asserts it includes the three events; checking every event it lists means a fourth added later without a mapping fails. The test restores the shared frame (or runs last) so the file's other tests keep their rows.

`command-center/event-roles.test.mjs` is not changed. It copies the `eventRoles` block out of `app.js` source into `new Function`, which breaks once Stryker rewrites that block with its helper calls; leaving it out of the story's changed tests keeps it out of the mutation run.

## Acceptance criteria

1. The reproduction script reports 0 of 57 Jarvis turn event/phase pairs with a badge other than coordinator.
2. The new test in `node --test command-center/feed-ui.test.mjs` fails on base `064960f` and passes after the fix.
3. In every phase, a `jarvis-woken`, `jarvis-turn-started` or `jarvis-turn-ended` row in the feed shows the Jarvis badge.
4. `turn-started`, `turn-ended` and `activity` rows still show the phase owner's badge (in `testing`, the tester's).
5. The existing `pr-opened` test still passes; no other `eventRoles` entry changes.
6. Required gates pass: `node --test`, `gitleaks git --no-banner --log-opts=origin/main..HEAD`, and StrykerJS mutation on the changed lines of `app.js` with `{tests}` set to `command-center/feed-ui.test.mjs`. If Stryker cannot instrument or run a mutant on those lines, each of the three new entries is mutated by hand under the skill's phase 4 rule (change the value, confirm the new test fails, restore) and recorded in the verification notes.
7. No docs or agent instructions describe the feed's per-event badge, so no doc changes (checked: the only statement is the code).

## Test level

UI unit: `command-center/feed-ui.test.mjs`, which imports `app.js` with a stub DOM and renders feed rows carrying `data-role`. Focused: `node --test command-center/feed-ui.test.mjs`. Full: `node affected-tests.mjs`, then `node --test` and `node e2e/run.mjs` in gates. No e2e scenario: the change affects only which badge the feed draws, not how decisions reach workers, how turns start, or how Jarvis is woken.

## Run decisions

- Before and after: screenshots. Screen: the Command Center feed, one `jarvis-turn-ended` row on a story in `testing` (tester's flask badge before, Jarvis's badge after). Environment: a throwaway Command Center started from the story worktree on its own free port and a scratch database (`AI_SDLC_CONSOLE_DB=<scratch>.sqlite node command-center/serve.mjs <port>`), seeded with one story in `testing` whose events include a Jarvis turn event; never the live console database or its port. The profile's default environment (`npm run dev`, port 3000) does not apply to this repository. Before reference: base `064960f`, captured right after approval and before any code change; after: the story head. The throwaway Command Center is stopped by pid and its database deleted after each capture.
- Architecture diagram: a small flow diagram for the PR description showing how a feed row picks its badge: the event type looked up in `eventRoles` (now including the three Jarvis turn events, giving coordinator), else the owner of the event's phase from `phases`, else coordinator. Scope: `renderFeed` at `app.js:821`, `eventRoles`, and `roles.mjs` `phases`; nothing else.

## Out of scope

- The fallback expression at `app.js:821`, cards and track rows (`app.js:375-475`) and the story window's event list (`app.js:939-940`): they badge the phase owner or draw no badge, correctly.
- The `action-jarvis-<seq>` question after a failed Jarvis turn (a `question` event, planner badge).
- Store, roles, phases, Jarvis phase table, delivery and lifecycle models.
- MEDIA-1 may also change `app.js`; this story merges origin/main before publishing and resolves any conflict near `eventRoles`. SRVT-1, MRGQ-1, CIRB-1, INST-2 and REC-1 are untouched.

## Plan critique

Cross-model sharing is not authorized, so two Claude seats reviewed the packet separately; no second provider reviewed the plan.

1. Both seats: the first draft put the test in `event-roles.test.mjs`, which evaluates the `eventRoles` block copied from `app.js` source. Stryker rewrites that block with helper calls defined elsewhere in the file, so the copied block throws or the regex misses, the initial run fails, and the mutation gate never runs. Verified against the test's `new Function` extraction. Changed: the test moved to `feed-ui.test.mjs`, which imports `app.js` and renders real rows; `event-roles.test.mjs` is left unchanged; a hand-mutation fallback is named.
2. Seat B: the test checked `turn-started` and `activity` but not `turn-ended`, which criterion 4 names, so mapping `turn-ended` to coordinator would pass. Changed: the test also asserts `turn-ended` in `testing` is `tester`.

## Context pack

Bug: in the Command Center feed, Jarvis's own turn events (`jarvis-woken`, `jarvis-turn-started`, `jarvis-turn-ended`) carry the badge of the phase owner instead of Jarvis's. Reproduced on base `064960f` (origin/main).

### Files and entry points

- `command-center/ui/app.js:12-17`: `eventRoles` maps an event type to the crew role whose badge a feed row shows. It has no entry for the three Jarvis turn events.
- `command-center/ui/app.js:821` (`renderFeed`): `const role = eventRoles[event.type] ?? meta.phases[event.phase]?.[0] ?? 'coordinator';`. The only place a feed row's role is chosen; `eventRoles` is used nowhere else.
- `mission-console/roles.mjs:43-62`: `phases` gives each phase's owning role as element 0. Jarvis is `coordinator` (`roles.coordinator.alias = 'Jarvis'`). Phases owned by coordinator: `red`, `retro`, `lessons`, `closed`, so the bug is invisible there.
- `mission-console/store.mjs:196`: `jarvisTurnEvents = ['jarvis-woken', 'jarvis-turn-started', 'jarvis-turn-ended']`, recorded by the Command Center for the story's background Jarvis session (`store.mjs:344-356`). They change no phase and are never pending.
- `command-center/event-roles.test.mjs`: the existing unit test. It extracts the `eventRoles` literal from `app.js` source with a regex and evaluates it; one test today (`pr-opened` is `watcher`).
- `command-center/ui/feed.js`: builds feed entries; does not pick roles.
- The feed row (`app.js:826`) is the only place that draws a badge per event. Cards and track rows (`app.js:375-475`) badge the story's phase owner, and the story window's event list (`app.js:939-940`) draws no badge.

### Rules that apply

- `AGENTS.md`: run `node affected-tests.mjs` before committing; no package dependencies; source files carry no comments (`comment-ratchet.mjs`, `comment-ratchet.json`); no personal names or private details in tracked files (`private-details.test.mjs`); keep the store and Command Center harness-neutral.
- A change to how decisions reach workers, how turns start or how Jarvis is woken needs the delivery model and an e2e scenario. This fix changes only which badge the feed draws, so neither applies.
- The `ai-sdlc` phases, store transitions and Jarvis phase table are untouched, so the lifecycle model does not apply.
- Profile: required gates `node --test` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with StrykerJS on `{ranges}`; lint, typecheck, build, dependencies and static analysis declined. Spec at `docs/specs/story/badge-1-jarvis-turn-badge.md`, committed first after approval. Pipeline "Tests" (`node --test` and `node e2e/run.mjs`). Cross-model review off. Implementation level full. Review round limit 3. Team rule: reply to every PR comment before resolving it.
- ADR only if the fix needs a reason the code cannot show; this one does not.

### Commands

- Reproduction (outside Git): `node ~/.ai-sdlc/stories/BADGE-1/repro.mjs`. It evaluates `eventRoles` from `app.js`, applies the line-821 expression with `phases` from `roles.mjs`, and lists every Jarvis turn event and phase whose badge is not coordinator. Output on base: `repro-before.txt`, "45 of 57 Jarvis turn event/phase pairs get a badge other than coordinator"; `turn-started` and `activity` in testing resolve to `tester`, which is correct.
- Focused test: `node --test command-center/event-roles.test.mjs`.
- Full: `node affected-tests.mjs`, then `node --test` and `node e2e/run.mjs` in gates.

### Similar earlier changes

- `0be3b30` (PUB-1, #77) added `event-roles.test.mjs` and mapped `pr-opened` to `watcher` so the feed stopped showing it as Jarvis: the same shape of fix in the same map.

### Risks

- MEDIA-1 (before-and-after viewer) likely edits `command-center/ui/app.js`; a merge conflict near `eventRoles` is possible. Merge origin/main before publishing.
- Over-reach: `turn-started`, `turn-ended` and `activity` belong to the worker and must keep the phase fallback. The `action-jarvis-<seq>` question that follows a failed Jarvis turn is a `question` event and shows Captain America's badge; it is not one of the three turn events.
- The test reads `app.js` source by regex; a reformatted `eventRoles` literal must still match `^const eventRoles = \{[\s\S]*?^\};$`.
