# HFLD-1: The store refuses any event field it does not know, naming it

Work item: original issue 145. Branch `story/hfld-1-store-keeps-unknown-handoff-fields`, base `c482f7e` (origin/main after RBMG-1; the branch is reset to it after approval). Spec: `docs/specs/story/hfld-1-store-keeps-unknown-handoff-fields.md`.

## Problem

A worker that records a `handoff` with its gate results in a field the store does not know, such as `commands` or `result`, gets a success and the results are lost. In LPR-1 this happened twice (events 7952 and 8222); Jarvis saw command names with no outcomes and started a gates worker each time, about 42 and 47 minutes of rerun. Every other event type drops unknown fields the same way: the live database holds `actor`, `phase`, `storyId`, `expectedRevision`, `files`, `caption`, `role` and others, none kept. Expected: the store refuses the write and names the field, so the writer resends with the content where the store reads it.

## Reproduction

`node ~/.ai-sdlc/stories/HFLD-1/repro.mjs <scratch dir>` on unchanged `594a087` (the handoff path is unchanged on `c482f7e`): a throwaway `openStore` takes a story to `gates` and records a `handoff` with `command`, `commands: [{command, result}]` and `result`. The store answers `{"seq":8,"revision":8}`, moves the story to `mutation`, and the stored event holds only `detail` and `command`.

## Root cause

`mission-console/store.mjs` `record()` checks the envelope and calls `apply()`, and each `case` in `apply()` reads only the fields it needs; nothing looks at the other keys. The event build at the end of `record()` copies a fixed set (`command`, `question`, `by`, `file`), so every other field stays only in the raw `request` column, which no reader shows.

## Settled decisions

1. Scope (hfld-1-scope, hfld-1-field-table, owner): one field table in `store.mjs`, enforced on every event type in this story, kept in step with the README event table.
2. Envelope (hfld-1-envelope, hfld-1-detail-everywhere, owner): every type accepts `story`, `key`, `type`, `revision`, `by`, `harness`, `assignment` and `detail`. `assignment` is not compared with the worker on types that do not check it today (out of scope).
3. Refuse (hfld-1-refuse, owner): status 400, nothing stored, revision unchanged; the message names each unknown field in sorted order and the fields the type takes, for example "handoff does not take commands, result. It takes detail, command, seen." A handoff refusal adds "Put each result in detail."
4. Each type's own fields are the ones its code reads today (planner, from the audit below). Two fields the store reads but the README does not document join the README: `pipeline` on `activity` and `host` on `assign-worker`; `plan-feedback` gets a README row (`comments`, `note`).
5. `command` stays accepted on `activity` (planner): the event keeps it and shows it, 11 live gate-result activities carry it, and the README says gate results are `activity` events.
6. Where the check runs (planner, from the critique): after the receipt lookup, so a replay of a key recorded before this change still returns its receipt; and after the existing story checks (`Story already exists` for `create`; `Story does not exist`, the revision and harness checks otherwise), so a stale write still gets "Story changed" first and today's 404 and 409 answers keep their order. A key whose value is `undefined` counts as absent: in-process callers such as `createStory` pass them, and JSON drops them.
7. `detail` on every type (hfld-1-detail-everywhere, owner): on a type whose own list does not name `detail`, a sent `detail` must be a nonempty string of at most 4000 characters, and the stored event shows it after the store's own text, joined by " · ", for example "Before-and-after declined. · The profile says never.". Those types are `select-harness`, `approve`, `request-cleanup`, `question`, `answer`, `plan-feedback`, `assign-worker`, `worker-session`, `turn-started`, `jarvis-woken`, `jarvis-turn-started`, `lesson-pr`, `assign-worktree`, `comparison-choice`, `pr-opened` and `pr-observed`. Live writes send it on 70 of 97 `comparison-choice` and 56 of 84 `pr-opened` events, and two e2e scenarios, `serve.test.mjs` and STAGE-1's demo do too.
8. Before and after (hfld-1-before-after, owner): skip. Architecture diagram (hfld-1-diagram, owner): leave it out.
9. The AGENTS.md rule for the route a decision arrives on applies (planner, from the critique): `/api/decision` reaches `store.record`, so the new check guards it. The e2e scenario sends one dashboard decision the check refuses and one it accepts.
10. An ADR records the reasons the code cannot show (planner, from the critique): unknown fields are refused rather than kept, the check runs after the receipt lookup and the story checks, and an `undefined` value counts as absent.
11. The e2e scenario is required (planner): AGENTS.md says a bug found in a live story gets one that fails without the fix.

## Fix

### mission-console/store.mjs

- Add `eventFields`: the envelope list and, per type, the fields it takes:
  - `create`: title, detail, branch, worktree, repo
  - `select-harness`, `approve`, `request-cleanup`: none beyond the envelope
  - `question`: question, prompt, options, recommended
  - `answer`: question, answer
  - `draft-plan`: detail; `plan`: detail, diagram; `plan-feedback`: comments, note
  - `activity`: detail, file, change, diff, posted, url, pipeline, command
  - `artifact`: kind, path, detail
  - `assign-worker`: session, provisional, host; `worker-session`: session; `release-worker`: detail, stopped
  - `turn-started`: pid, log; `turn-ended`: outcome, code, detail, wake
  - `jarvis-woken`: handled; `jarvis-turn-started`: session, pid, log; `jarvis-turn-ended`: outcome, code, detail
  - `handoff`: detail, command, seen; `return-to-build`: detail, seen
  - `lesson-pr`: url, worktree, branch; `assign-worktree`: branch, worktree; `comparison-choice`: run
  - `pr-opened`: url; `pr-ready`: detail, head; `pr-observed`: url, observation
  - `diagram-start`, `retro-start`, `pr-review-start`, `return-to-testing`, `replan`, `blocked`, `resume`, `pr-recheck`, `merged`, `cleanup-blocked`, `complete-cleanup`: detail
- In `record()`, at the point decision 6 names, refuse a known type whose input has a key, with a defined value, outside the envelope and its list. An unknown type keeps today's "Unknown event type." No `case` in `apply()` changes.
- `detail` joins the envelope; the event build appends a sent `detail` to the event text of a type whose list does not name it (decision 7).

### mission-console/README.md

- Above the event table: "Every event takes `story`, `key`, `type`, `revision`, and optionally `by`, `harness`, `assignment` and `detail`, plus the fields its row names. An event whose row does not name `detail` shows a sent `detail` after its own text. The store refuses an event that carries any other field and names it."
- `handoff` row: drop ": the store drops fields it does not know", so it reads "...and put each result in `detail`. From `pr-review`, ...".
- `activity` row: add "Optional `pipeline` is the https URL of the story's pipeline run; optional `command` names the command a reported result came from."
- `assign-worker` row: add "`host` must match the story's harness when sent." The row already names `provisional` and `stopped` as `provisional: true` and `stopped: true`; the doc test matches a field name at the start of a backticked span.
- `activity` row: add "Optional `url` names a recorded lesson PR whose comments `posted` lists."
- `pr-observed` row: name `url` (the registered PR or a recorded lesson PR) and `observation` in backticks.
- New `plan-feedback` row: "`comments` (at most 50 `{quote, comment}`) and `note`; the dashboard records it when the owner requests plan changes. Returns the plan to planning."

### Existing tests and the e2e

- New scenario `event-names-unknown-fields`: a scripted gates worker releases, then sends a `handoff` with `command`, `commands: [{command, result}]` and `result` as a `refused` step matching `commands, result`, then the same handoff with the result in `detail`, which is accepted. The scenario also posts one dashboard decision through `rig.decide` with an unknown field (`actor`), refused naming it, and the same decision without it, accepted. A row in the `e2e/README.md` scenario table.
- `docs/adr/<next>-the-store-refuses-unknown-event-fields.md` (decision 10).
- The test author updates any existing test or scenario that sends a field outside the table, in the same commit as the new tests.

## Acceptance criteria

1. The reproduction no longer passes: a gates `handoff` with `command`, `commands` and `result` is refused with status 400, the message names `commands` and `result`, the story stays in `gates` at the same revision, and no event is stored.
2. For every type in `eventFields`, an input with one extra field (for example `actor`) is refused with a message naming it; an input with only the envelope and the type's fields gets past the check (refused, if at all, by the type's own rules, not by the field check).
3. A `comparison-choice` with `run: false` and `detail: "The profile says never."` is accepted and its event reads "Before-and-after declined. · The profile says never."; a `pr-opened` with `detail` is accepted and shows it after the PR text. An empty or non-string `detail` on these types is refused. On a type whose list names `detail`, the event text is unchanged.
4. Every code writer still records: the Command Center (`serve.mjs`, `supervisor.mjs`, `coordinator.mjs`, `clear.mjs`, `console-service.mjs createStory`), the watcher's `pr-observed`, the dashboard's decisions (`answer`, `approve`, `plan-feedback`, `comparison-choice`), the e2e rigs and the lifecycle model's `eventInputs`. Their existing tests and scenarios pass unchanged, including `story-to-pull-request`, `pr-opened-needs-planned-diagram` and `serve.test.mjs`, which send `detail` on `comparison-choice` or `pr-opened`.
5. After a refusal, a resend with the same `key` and a corrected body is accepted; a replay of a key recorded before the change returns its receipt.
6. A test reads the README event table and finds each type's fields from `eventFields` at the start of a backticked span in a row that names that type (rows can name several types), and the envelope sentence above the table.
7. A key whose value is `undefined` passes the check (in-process `record()`).
8. A dashboard decision posted to `/api/decision` with an unknown field is refused with 400 naming it; the same decision without it is accepted.
9. `mission-console/README.md` reads as in Fix; `skills/ai-sdlc/SKILL.md` and `skills/jarvis/SKILL.md` (results go in `detail`) are unchanged and still true.
10. The new e2e scenario fails on `c482f7e` and passes with the fix; every e2e scenario and the lifecycle model pass.

## Test level

Unit tests in `mission-console/store.test.mjs` on a scratch `openStore` (criteria 1, 2 table-driven over `eventFields`, 3, 5, 7) and a doc test for criterion 6. Contract: the new e2e scenario through `jarvis.mjs record` and `/api/decision` (criteria 1 and 8). The lifecycle model skips refusals that carry a status, so it cannot prove the table; criterion 2's table-driven test does and is not weakened. Writers in criterion 4 are covered by their existing tests and the e2e run.

- Focused: `node --test mission-console/store.test.mjs` and `node e2e/run.mjs event-names-unknown-fields`
- Model: `node --test mission-console/lifecycle-model.test.mjs` (foreground, can pass 20 minutes)
- Full gate: `node affected-tests.mjs --e2e`, then `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- Mutation: Stryker on the changed ranges of `mission-console/store.mjs`.

## Run decisions

- Before and after: none (owner). Nothing on a Command Center screen changes.
- Architecture diagram: none (owner); no `diagram` on the `plan` event.

## Out of scope

- Checking `assignment` against the worker on types that do not check it today.
- Changing where a type keeps a field: the only new stored text is decision 7's `detail` on the event.
- Model-driven writers: workers and Jarvis chats that send stray fields today (`actor`, `phase`, `role`, `storyId` and so on) get a refusal naming the field and resend; no skill text changes, since none tells them to send those fields.
- Parallel stories: CAPT-1 changes the store's capture case and `media.mjs`; a field it adds must join `eventFields` and the README row, and whichever publishes second rebases. STDIN-1 and STAGE-1 change `jarvis.mjs`, the e2e rigs and a new `demo/`; this story adds a scenario and one `e2e/README.md` row and does not touch the rigs. STAGE-1's `demo/run.mjs` sends `detail` on `comparison-choice` and `pr-opened`, and an `undefined` `detail` on `approve`: decision 7 covers the first, decision 6 the second. CAPT-1 adds no field.

## Plan critique

Two Claude seats, each given the requirements, the owner's decisions and this plan separately; cross-model review is off, so no second provider reviewed it. Seat 1 applied the table to a scratch copy of `c482f7e` and ran the unit tests and the e2e run. Both seats confirmed every `input` field the store reads and every code writer fit the table.

Findings and changes:

1. Both: `detail` on `comparison-choice` and `pr-opened` is sent on most live stories and by two scenarios, `serve.test.mjs` and STAGE-1; strict refusal costs a retry on most stories. Put to the owner (hfld-1-detail-everywhere): `detail` is accepted on every type and shown on the event (decision 7, criterion 3).
2. Both: the README doc test would fail on `activity.url`, `pr-observed.url` and `observation`, and on `provisional: true` and `stopped: true`. README changes and criterion 6 added.
3. Both: an `undefined` value would be refused by an `Object.keys` check (`createStory`, STAGE-1's demo). Decision 6 and criterion 7 added.
4. Both: the check guards `/api/decision`, so the route rule applies. Decision 9 and criterion 8 added.
5. Seat 1: a check before the revision check changes which refusal comes first and breaks the stale-revision test in `store.test.mjs`. The check now runs after the story checks (decision 6).
6. Seat 1: the gates handoff is refused while a worker is assigned; the scenario now releases first and matches `commands, result`.
7. Seat 2: no ADR for the reasons the code cannot show. Decision 10 added.
8. Seat 2: the lifecycle model skips refusals with a status, so it cannot prove the table. Noted in Test level.

## Context pack

### Files and entry points

- `mission-console/store.mjs`
  - `record(input)` at line 680: envelope checks (`story`, `key`, 32 KiB cap, `revision`, `by`, `harness`), then `apply(story, input, now)`.
  - `case 'handoff'` at line 378: reads `detail`, `command` (required in red, building, gates, mutation, line 414), `seen` (pr-review, via `markSeen`). No unknown-field check anywhere.
  - Event build at lines 772-789: copies only `command`, `question`, `by`, `file` (plus phase-derived fields) from the input onto the event; everything else stays only in the raw `request` column, which no reader shows.
  - `workerEvents` (line 20) and `transitions` (line 10) are the phase tables; `InputError` / `requireThat` give 400 refusals with a message.
- `mission-console/README.md` line 152: the `handoff` row says "put each result in `detail`: the store drops fields it does not know". This sentence changes with the fix. The event table (lines 136-158) is the list of documented fields per type that acceptance criterion 2 checks against.
- `mission-console/README.md` line 185 (Phases): "Gates and mutation handoffs require the `command` run; gate results are recorded as ordinary `activity` events." Restates where results go; check it agrees with the new wording.
- Restatements of "results go in `detail`" (the set PR #146 / `9700aae` touched, lines in this worktree): `mission-console/README.md:152`, `skills/ai-sdlc/SKILL.md:129` ("put the results in the handoff's `detail`, with the head they ran on"), `skills/jarvis/SKILL.md:73` (phase table row 4: "`handoff` with each gate's command, and its result in the detail"). Only the README sentence says the store drops fields; the two skill lines stay correct after the fix. `skills/jarvis/SKILL.md` is also on RBMG-1's list; leave it alone unless the planner finds a reason.
- Writers of handoff today, checked: `mission-console/jarvis.mjs record` (CLI, stdin JSON; adds `by: 'jarvis'` under `AI_SDLC_ACTOR=jarvis`, line 204); `command-center/console-service.mjs` `recordEvent` (adds `key`, `revision`); `command-center/serve.mjs` records `assign-worker`, `release-worker` (`assignment`, `by`, `stopped`), `worker-session`, `activity` and `blocked`, never `handoff`; `command-center/coordinator.mjs` only reads handoffs; `e2e/rig.mjs` line 158-160 (`detail` plus caller fields); `e2e/scripted.mjs` `send` (line 44-50) adds `assignment` to every write while a worker is assigned (a handoff is sent after release, so none); `e2e/scenarios/*` send `detail` and `command`; `mission-console/lifecycle-model.mjs` `eventInputs` line 99 (`detail`, `command`). No code writer sends an unknown handoff field; the unknown fields in the live database come from model-driven workers and Jarvis chats. For an every-type scope, each code writer must be rechecked per type (for example `release-worker`'s `stopped`, and `scripted.mjs` adding `assignment` to every type).
- Tests: `mission-console/store.test.mjs` (handoff and HTTP 403 cases), `mission-console/lifecycle-model.test.mjs` (slow; runs `eventInputs`), `command-center/serve.test.mjs`, `command-center/console-service.test.mjs`.

### Rules that apply

- `AGENTS.md`: a change to `store.mjs` is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`; can run past 20 minutes, foreground). Keep the store harness-neutral. No comments in source (`comment-ratchet.json`); a reason the code cannot show goes in an ADR (next free number at publish time; latest is 0045). No package dependencies. `private-details.test.mjs`: no names or real details in tracked files.
- `AGENTS.md`: "A bug found in a live story gets a scenario there that fails without the fix" (`e2e/README.md` says how). This bug was found in LPR-1, so the fix needs an e2e scenario where a scripted worker's handoff with `commands`/`result` is refused naming the field and the resend with results in `detail` is accepted (`scripted.mjs` has a `refused` step with `match`).
- `AGENTS.md`: a change to the HTTP route a decision or worker start arrives on, or to a check that guards it, adds an e2e scenario with one refused and one accepted request. A handoff refusal is a store check, not a route check; the planner should decide whether the rule applies (it does if the refusal is reachable through the Command Center route workers use).
- `AGENTS.md`: a change to how a phase ends is traced through every file that restates it. This fix changes what a handoff accepts, not how a phase ends, but the README restatement at line 152 must change.
- Profile: gates `node affected-tests.mjs --e2e` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with Stryker on `{ranges}` of `store.mjs`; spec at `docs/specs/story/hfld-1-store-keeps-unknown-handoff-fields.md` (earlier specs drop the `story/` prefix, e.g. `diag-2-pr-needs-planned-diagram.md`); required pipeline "Tests"; no review bot; cross-model review off (two Claude seats); before-and-after and diagram: ask, recommend none (not visible in the Command Center).
- Team rule: reply to every pull request comment before resolving it.
- Merge by squash or rebase only; take origin/main by rebase before publishing.

### Commands

- Reproduction: `node ~/.ai-sdlc/stories/HFLD-1/repro.mjs <scratch dir>` (throwaway `openStore` on a temp database under the given folder; output in `reproduction.txt`). Live field survey: `live-request-fields.mjs <db>` (read-only). Expected after the fix: the gates `handoff` with `commands`/`result` is refused with a message naming `commands` (and `result`), the story stays in `gates`, revision unchanged.
- Focused: `node --test mission-console/store.test.mjs`
- Model: `node --test mission-console/lifecycle-model.test.mjs` (foreground; slow).
- Full gate: `node affected-tests.mjs --e2e` (foreground or wait for exit).

### Similar earlier changes

- `9700aae` (#146, LPR-1 retro): added "put each result in `detail`: the store drops fields it does not know" to the README and ai-sdlc. This story removes the need for that warning.
- `250be05` GCON-1, `f35db96` DIAG-2: recent store-case changes with README rows and lifecycle-model coverage; same test layout to follow.
- `reviewOf` in `store.mjs` (line 118) is the existing pattern for whitelisting an object's fields; `requireThat(..., message)` gives the refusal.

### Risks

- A broad refusal (every event type) would refuse writes live workers send today (`actor`, `phase`, `storyId`, `expectedRevision`, `pipeline`, ...). Each refusal costs one retry, but a refused `release-worker` or `turn-ended` from the Command Center itself would stall a story. Code writers must be checked field by field: the Command Center's `turn-started`/`turn-ended`/`assign-worker`, the watcher's `pr-observed`, and `jarvis-*` events.
- Refusing `assignment` on handoff would break the 96-per-history pattern where workers follow the kickoff and include it. Must stay accepted.
- Idempotent replay: `record()` returns a receipt for a known `key` before any validation. A refused write stores nothing, so a resend with the same key and corrected body is a new request; no conflict.
- Parallel stories: RBMG-1 (publishing) and CAPT-1 change other cases of `store.mjs`, and RBMG-1 also touches the Jarvis skill files. Keep the change in the handoff case (or one shared helper called from `apply`) and the README row; whichever publishes second rebases.
- The lifecycle model's `eventInputs` sends only documented fields, so it should pass unchanged; if a guard is added that the model reads, `guarded` in `lifecycle-model.mjs` must list it.
