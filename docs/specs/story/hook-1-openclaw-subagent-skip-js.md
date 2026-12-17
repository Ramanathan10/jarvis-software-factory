# HOOK-1: Both OpenClaw hook handlers add the reminder to the same sessions

Work item: #13. Branch `story/hook-1-openclaw-subagent-skip-js`, base `acf0446`. Spec: `docs/specs/story/hook-1-openclaw-subagent-skip-js.md`.

## Problem

`handler.ts` skips sub-agent sessions and `handler.js` does not, so whichever file OpenClaw loads decides whether a sub-agent bootstrap gets the self-improvement reminder. Expected: both files behave the same. The reason for the skip is recorded nowhere, since its comment was removed in #17.

## Reproduction

Call each handler with `{type:'agent', action:'bootstrap', sessionKey:'agent:main:subagent:abc', context:{bootstrapFiles:[]}}`. On `acf0446`, `handler.js` leaves `["SELF_IMPROVEMENT_REMINDER.md"]` and `handler.ts` leaves `[]`. For `agent:main:main` both leave identical records. Script: `~/.ai-sdlc/stories/HOOK-1/repro.mjs`.

## Root cause

`skills/self-improvement/hooks/openclaw/handler.ts:34-37` returns early when `event.sessionKey` contains `:subagent:`. `handler.js` has no such check. The skip reads as a local workaround for an upstream `sessions_spawn` crash that upstream fixed by giving the record a `name`.

## Settled decisions

1. `skip`: remove the sub-agent skip from `handler.ts`. OpenClaw 767c517 drops every bootstrap file but `AGENTS.md` for a sub-agent session itself (`filterBootstrapFilesForSession`, `SUBAGENT_BOOTSTRAP_ALLOWLIST`). This was read from source, not run; older builds are not checked.
2. `record-name`: the missing `name` field on the record stays out of this story; filed as #122.
3. `provenance`: the OpenClaw hook is first-party; this story changes it directly.
4. `before-after` and `before-after-scope`: capture test output as a text comparison. Before: the new test and `repro.mjs` run against the unchanged `acf0446` handlers, right after the test author's red run and before any fix. After: the same two commands on the fixed branch. Environment: this machine's worktree on Node 24.
5. `diagram` and `diagram-scope`: the PR gets a before-and-after architecture diagram of OpenClaw's `agent:bootstrap` flow: OpenClaw loads one handler, the handler pushes the reminder, and `filterBootstrapFilesForSession` keeps it for a main session and drops it for a sub-agent. Before shows `handler.ts` skipping sub-agents and `handler.js` not.
6. Settled without asking: an ADR under `docs/adr/` records the decision and its reason, because the issue's acceptance criteria require it and the reason is not visible in the handlers. Its number is the next free one at publish (0033 is the latest today).
7. Settled without asking: the test lives at `skills/self-improvement/hooks/openclaw.test.mjs`, outside `hooks/openclaw/`, because `references/openclaw-integration.md:48` copies that whole folder into `~/.openclaw/hooks/`. Tests inside skills already exist (`skills/ai-sdlc-setup/scripts/*.test.mjs`).
8. Settled without asking: `HOOK.md` and `references/openclaw-integration.md` say nothing about sub-agents, and "injects a reminder during agent bootstrap" stays true, so neither changes.

## Fix

### skills/self-improvement/hooks/openclaw/handler.ts

Delete the `sessionKey` lines (34-37). The handler then behaves as `handler.js` does.

### skills/self-improvement/hooks/openclaw.test.mjs

New test, described under Test level.

### docs/adr/0035-the-openclaw-hook-adds-its-reminder-to-every-bootstrap.md

Records that the hook adds the reminder to every bootstrap and leaves sub-agent filtering to OpenClaw; that on OpenClaw 767c517, per its source (not run), `filterBootstrapFilesForSession` keeps only `AGENTS.md` for a sub-agent session; that the skip was a workaround for an upstream crash which upstream fixed with `name` (#122); and that the two handlers must behave the same.

## Acceptance criteria

1. The reproduction no longer differs: both handlers leave `["SELF_IMPROVEMENT_REMINDER.md"]` for `agent:main:subagent:abc`.
2. For a sub-agent key, a main key and an event with no key, `handler.ts` and `handler.js` leave identical `bootstrapFiles` (path, content, virtual).
3. `handler.ts` has no `sessionKey` check.
4. An ADR under `docs/adr/` states that nothing breaks when a sub-agent receives the reminder on OpenClaw 767c517, per its source (not run), naming `filterBootstrapFilesForSession` and `SUBAGENT_BOOTSTRAP_ALLOWLIST`, and says why the skip existed.
5. `node --test` passes, comment ratchet included; no package dependency is added; `node e2e/run.mjs` passes.
6. The before and after test output and the diagram are registered as story evidence and shown in the PR.

## Test level

Unit. `skills/self-improvement/hooks/openclaw.test.mjs` loads `handler.js` with `createRequire` and `handler.ts` with dynamic `import()`; Node 24 strips its type-only import, with no flag and no dependency. For each of a sub-agent key, a main key and an event with no key, it calls both handlers with fresh copies of the same event and asserts deep-equal `bootstrapFiles`. For the sub-agent key it also asserts each result holds a record with path `SELF_IMPROVEMENT_REMINDER.md`, so a skip added to both files still fails. Both checks fail on unchanged code for the sub-agent key.

- Focused: `node --test skills/self-improvement/hooks/openclaw.test.mjs`
- Full: `node --test`, then `node e2e/run.mjs`

## Run decisions

- Before and after: test output, as text. Before: `node --test skills/self-improvement/hooks/openclaw.test.mjs` and `node ~/.ai-sdlc/stories/HOOK-1/repro.mjs skills/self-improvement/hooks/openclaw` against unchanged handlers, right after the red run. After: the same commands on the fixed branch. Environment: the story worktree on Node 24.
- Architecture diagram: before-and-after of OpenClaw's `agent:bootstrap` flow through the hook and `filterBootstrapFilesForSession`, as decision 5 says.

## Out of scope

- Adding `name` to the bootstrap record: #122.
- The Claude Code and other harness hooks of the self-improvement skill.
- STALL-1, TURN-1, AZMRG-1 and MUT-1 areas: this story touches only `handler.ts`, one new test file and one ADR.

## Plan critique

No cross-model panel ran: the profile does not authorize cross-model sharing. One same-provider review of the draft found that the `skip` and `record-name` questions depended on each other (both prompts now say so), that the ADR claimed more than was checked (criterion 4 now names the OpenClaw revision and that it was read, not run), and that matching outputs alone would pass a skip added to both files (the test now also asserts the reminder is present for a sub-agent).

## Context pack

### Files and entry points

- `skills/self-improvement/hooks/openclaw/handler.ts`: ESM, `export default handler`, type-only import from `openclaw/hooks`. Skip at lines 34-37.
- `skills/self-improvement/hooks/openclaw/handler.js`: CommonJS, `module.exports = handler` and `.default`. No skip.
- `skills/self-improvement/hooks/openclaw/HOOK.md`: says it fires on `agent:bootstrap` and adds a reminder; says nothing about sub-agents.
- `skills/self-improvement/references/openclaw-integration.md`, `references/hooks-setup.md`: setup guides; neither mentions sub-agents or the skip.
- No test covers either handler today.

### Rules that apply

- AGENTS.md: run `node --test` before committing; no package dependencies; source files carry no comments (comment ratchet, `comment-ratchet.json`); a reason the code cannot show goes in an ADR under `docs/adr/` (next free number taken at publish; 0033 is the latest today). The issue's acceptance criteria require an ADR, and the reason (OpenClaw filters sub-agent bootstrap files itself) is not visible in the handlers, so plan one; keep the repo free of personal or real work details; imported third-party skills stay self-contained (this one is not in the import list).
- Profile gates: test `node --test`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Others declined. Pipeline "Tests" runs `node --test` and `node e2e/run.mjs` on Node from `.nvmrc` (24).
- Spec at `docs/specs/story/hook-1-openclaw-subagent-skip-js.md` (existing specs drop the `story/` branch prefix) as the branch's first commit after approval.
- Team rule: reply to every PR comment before resolving it.
- Stay out of STALL-1, TURN-1, AZMRG-1, MUT-1 areas; this story touches only the hook folder, one new test file, and possibly one ADR.

### Commands

- Focused: `node --test skills/self-improvement/hooks/openclaw/` once a test file sits there (for example `handler.test.mjs`), or `node --test <that file>`.
- Full: `node --test`, then `node e2e/run.mjs` (not affected, but CI runs it).
- Reproduction: `node ~/.ai-sdlc/stories/HOOK-1/repro.mjs skills/self-improvement/hooks/openclaw` loads `handler.js` with `createRequire` and `handler.ts` with dynamic `import()`. Node 24 strips the type-only import natively, so a test can import the `.ts` file with no flag and no dependency.

### Similar earlier changes

- b614a82 (#17) removed the comment from `handler.ts` and filed this issue as an "excuse comment".
- PROF-1 (#118) and ORIG-1 (#119): recent small bug stories with a focused test and an ADR where the reason was not visible in code.

### Risks

- A test that imports `.ts` depends on Node's type stripping (default since 22.18 / 23.6); CI uses Node 24, and `install.mjs` warns below 24.
- The test must not depend on OpenClaw; it calls both handlers directly with the same events and compares `bootstrapFiles`.
- Whether the `.ts` and `.js` are both loaded by OpenClaw is not documented here; the fix keeps them equivalent so it does not matter.
- Adding `name` changes the record OpenClaw receives; it is outside the issue and is a planning decision.
