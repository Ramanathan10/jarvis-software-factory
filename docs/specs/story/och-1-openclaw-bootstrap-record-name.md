# OCH-1: The OpenClaw hook's bootstrap record carries a name, as OpenClaw documents

Work item: #122. Branch `story/och-1-openclaw-bootstrap-record-name`, base `093f67e`. Spec: `docs/specs/story/och-1-openclaw-bootstrap-record-name.md`.

## Problem

The self-improvement hook for OpenClaw adds `SELF_IMPROVEMENT_REMINDER.md` to each session's bootstrap files as a record with `path`, `content` and `virtual`, but no `name`. OpenClaw documents a bootstrap record as `name`, `path`, `missing` and optional `content`. The upstream skill this hook was adapted from saw sub-agent starts crash on a record without `name` (`Cannot read properties of undefined (reading 'trim')`) and fixed it by adding `name`. `handler.js` never skipped sub-agent sessions, and HOOK-1 removed the skip from `handler.ts`, so whichever handler OpenClaw loads now gives a sub-agent bootstrap the record. Current OpenClaw (767c517) reads `name` with optional chaining (read, not run); older builds were not checked. Anyone running the hook on an OpenClaw build that calls `name.trim()` is affected.

## Reproduction

`node ~/.ai-sdlc/stories/OCH-1/repro.mjs <worktree>` loads both handlers from this repository, fires an `agent:bootstrap` event with a sub-agent session key, and reads the pushed record:

```
handler.js keys: path,content,virtual | name: undefined
handler.js name.trim() throws: Cannot read properties of undefined (reading 'trim')
handler.ts keys: path,content,virtual | name: undefined
handler.ts name.trim() throws: Cannot read properties of undefined (reading 'trim')
```

## Root cause

`skills/self-improvement/hooks/openclaw/handler.js:35-39` and `skills/self-improvement/hooks/openclaw/handler.ts:35-39` build the record with `path`, `content` and `virtual` only.

## Settled decisions

1. Add `name: 'SELF_IMPROVEMENT_REMINDER.md'` only; do not add `missing: false`. Settled by the planner from the work item, whose acceptance criteria ask for `name` alone; `missing` is not reported to crash anything.
2. Keep `path` and `virtual: true` as they are. Settled by the planner: the work item says `name` goes "alongside `path`".
3. Local fix, nothing upstream. Settled by the planner: `self-improvement` is the owner's portable edition of the pskoett skill (`SKILL.md:49`), with no license file of its own, so it is not a vendored copy under AGENTS.md's import rule; upstream already fixed the same bug by adding `name`.
4. Update ADR 0035's stale Consequences line rather than write a new ADR. Settled by the planner: the fix needs no reason the code cannot show.
5. Before and after: capture `repro.mjs` output before and after the fix as a comparison card (`och1-before-after`).
6. Architecture diagram: a small diagram of the hook pushing its record into OpenClaw's bootstrap files, in the pull request description (`och1-diagram`).

## Fix

### skills/self-improvement/hooks/openclaw/handler.js and handler.ts

Add `name: 'SELF_IMPROVEMENT_REMINDER.md',` as the first property of the pushed record in both files, so the record reads `{ name, path, content, virtual }`. No other change; both files stay comment-free.

### skills/self-improvement/hooks/openclaw.test.mjs

In `both handlers add the reminder for ${name}`, assert `reminders[0].name` equals `REMINDER_PATH` for each handler, with the same `handler.js`/`handler.ts` label message the count assertion uses, so a failure names the file. The existing `deepEqual` between handlers keeps covering that both files push the same record.

### docs/adr/0035-the-openclaw-hook-adds-its-reminder-to-every-bootstrap.md

In Decision, extend "fails if they differ or if either skips a session" to "fails if they differ, if either skips a session, or if either record lacks `name`". Replace the Consequences bullet "The missing `name` field on the record is tracked separately in #122." with "The record carries `name: 'SELF_IMPROVEMENT_REMINDER.md'`, as OpenClaw documents (#122)."

## Acceptance criteria

1. The reproduction no longer fails: for both handlers `repro.mjs` prints `keys: name,path,content,virtual | name: "SELF_IMPROVEMENT_REMINDER.md"` and `name.trim() ok`.
2. Both handlers push a record with `name: 'SELF_IMPROVEMENT_REMINDER.md'` alongside `path`, `content` and `virtual: true`, for sub-agent, main and no-session-key events.
3. `skills/self-improvement/hooks/openclaw.test.mjs` asserts the record carries that `name` in both files, and fails if either handler omits it.
4. ADR 0035's Decision says the test fails "if either record lacks `name`", and its Consequences reads "The record carries `name: 'SELF_IMPROVEMENT_REMINDER.md'`, as OpenClaw documents (#122)." and no longer says `name` is missing.
5. `node affected-tests.mjs --e2e` passes; the comment ratchet does not go up.
6. The story carries a comparison card whose before is the `repro.mjs` output on base `093f67e` (`name: undefined` and the `trim` error for both handlers) and whose after is its output on the fixed branch (`name: "SELF_IMPROVEMENT_REMINDER.md"` and `name.trim() ok` for both).
7. The pull request description holds the diagram described under Run decisions, showing the record with `name`.

## Test level

Unit. A separate subagent adds the `name` assertion to `openclaw.test.mjs` first; it fails red on the unchanged handlers with `undefined !== 'SELF_IMPROVEMENT_REMINDER.md'` for each session case. ADR 0035 is prose with no test of its own; its edit is checked in review.

- Focused: `node --test skills/self-improvement/hooks/openclaw.test.mjs`
- Full: `node affected-tests.mjs --e2e`
- Mutation: Stryker on the changed lines of both handlers with `{tests}` = `skills/self-improvement/hooks/openclaw.test.mjs`. They are not browser UI files, so the mutants should activate. The test loads `handler.ts` through Node's type stripping; if Stryker's rewritten `handler.ts` errors instead of reporting killed mutants, mutate its changed line by hand (drop `name`, empty the string) and record that the test fails for each.

## Run decisions

### Before and after

- Method: command output. `node ~/.ai-sdlc/stories/OCH-1/repro.mjs <worktree>`, which loads both handlers from the worktree, fires a sub-agent `agent:bootstrap` event, and prints the record's keys, its `name`, and whether `name.trim()` throws.
- Screen: none; the output is the evidence.
- Environment: the story worktree on this machine, Node as installed. Not the installed hook in `C:/repos/agent-skills`, and no OpenClaw build.
- Before reference: run the script on the unchanged handlers right after approval, before any edit, and save it to `~/.ai-sdlc/stories/OCH-1/before.txt`, registered on the story as evidence. The scout's `repro-output.txt` at `093f67e` shows what it should print.
- After: run it again on the fixed branch, save it to `after.txt` beside it, and register the pair as the comparison card.

### Architecture diagram

Scope: one small Mermaid flowchart in the pull request body, made with `diagram-design`. OpenClaw fires `agent:bootstrap` with `context.bootstrapFiles`; `handler.js` or `handler.ts` pushes `{ name, path, content, virtual }`; OpenClaw filters the files for the session (a sub-agent keeps only `AGENTS.md` on 767c517, per ADR 0035) and reads each record's `name`. It marks `name` as the field this story adds. No other components.

## Out of scope

- `missing: false` and any other field OpenClaw documents.
- The installed copy in `C:/repos/agent-skills`, a separate checkout every harness on this machine links to.
- Running the hook under a real OpenClaw build.
- Parallel stories: DLVF-1, DIAG-2, TVRD-1 and CLR-1 change `command-center/` and `mission-console/` files and the phase docs; ADRN-1 changes `docs/adr/README.md`. None touches the files above, and ADR 0035 is not in the README edit's scope.

## Plan critique

Two Claude seats (general-purpose subagents on this session's model), each given the requirements, constraints and this draft separately. No second provider reviewed the plan: cross-model sharing is not authorized.

Findings and changes:

1. Both seats: acceptance criterion 1 expected an unquoted name, but `repro.mjs` prints it through `JSON.stringify`. Criterion 1 now quotes it and names the keys line.
2. Seat 1: the new assertion carried no handler label. It now uses the same label as the count assertion.
3. Seat 2: Problem said HOOK-1 made sub-agents receive the record; only `handler.ts` had the skip. Reworded.
4. Seat 2: ADR 0035's Decision lists what the test checks. It now names the `name` check (criterion 4).
5. Seat 2: the before capture had no destination. It now goes to `before.txt` in the story folder.
6. Seat 2: diagram format unspecified. Now a Mermaid flowchart in the PR body.
7. Seat 1: Stryker may not run `handler.ts` mutants through type stripping. Added a hand-mutation fallback.

Rejected: seat 1 said the provenance line is `SKILL.md:48`; it is line 49, as seat 2 confirmed and the file shows. Both seats found no other file that restates the record's fields; the HOOK-1 spec is a closed story's record and stays as it is.

## Context pack

### Files and entry points

- `skills/self-improvement/hooks/openclaw/handler.js:34-40`: CommonJS handler; the record push.
- `skills/self-improvement/hooks/openclaw/handler.ts:34-40`: TypeScript handler; same push. Node 24 loads it directly (type stripping), as the existing test does.
- `skills/self-improvement/hooks/openclaw.test.mjs`: HOOK-1's test. Loads both handlers, asserts they leave identical bootstrap files and each adds one reminder, for sub-agent, main and no-session-key events.
- `skills/self-improvement/hooks/openclaw/HOOK.md`: does not describe the record shape. No change.
- `docs/adr/0035-the-openclaw-hook-adds-its-reminder-to-every-bootstrap.md`: Consequences says `name` is tracked separately in #122.
- A search for `SELF_IMPROVEMENT_REMINDER`, `virtual: true` and `bootstrapFiles` found the record shape only in the two handlers and the test.

### Rules that apply

- AGENTS.md: keep imported third-party skills self-contained and vet an exact upstream revision before updating one. `self-improvement` is a portable edition (`SKILL.md:49`) with no license file of its own, so this is a local fix.
- No code comments (comment ratchet).
- Run `node affected-tests.mjs` before committing. No package dependencies.
- Profile gates: test, secrets (gitleaks), mutation (Stryker on changed ranges).

### Commands

- Focused: `node --test skills/self-improvement/hooks/openclaw.test.mjs`
- Full: `node affected-tests.mjs --e2e`
- Reproduction: `node ~/.ai-sdlc/stories/OCH-1/repro.mjs <worktree>`

### Similar earlier changes

- HOOK-1 (#130, 3859974): removed the sub-agent skip from `handler.ts`, added `openclaw.test.mjs` and ADR 0035. Spec at `docs/specs/story/hook-1-openclaw-subagent-skip-js.md`.

### Risks

- Low. Adding a field to a pushed object cannot break the existing assertions.
- The installed copy in `C:/repos/agent-skills` also lacks `name`; it is a separate checkout and out of scope.
- No parallel story touches these files. ADRN-1 touches `docs/adr/README.md`, not ADR 0035.
