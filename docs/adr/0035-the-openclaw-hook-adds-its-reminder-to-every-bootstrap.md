# 0035. The OpenClaw hook adds its reminder to every bootstrap

Status: Accepted
Date: 2026-11-29

## Context
`handler.ts` returned early when the session key contained `:subagent:`; `handler.js` did not. Whichever file OpenClaw loaded decided whether a sub-agent bootstrap received the self-improvement reminder. The skip looks like a workaround for an old upstream crash on `sessions_spawn` with a record that had no `name`; upstream fixed that by adding `name`.

## Decision
Both handlers add `SELF_IMPROVEMENT_REMINDER.md` to every `agent:bootstrap` event and leave sub-agent filtering to OpenClaw. On OpenClaw 767c517, per its source (read, not run), `filterBootstrapFilesForSession` keeps only the files in `SUBAGENT_BOOTSTRAP_ALLOWLIST` (`AGENTS.md`) for a sub-agent session, so the reminder never reaches a sub-agent and nothing breaks when the handler adds it.

The two handlers must behave the same; `skills/self-improvement/hooks/openclaw.test.mjs` fails if they differ, if either skips a session, or if either record lacks `name`.

## Consequences
- Older OpenClaw builds are not checked.
- The record carries `name: 'SELF_IMPROVEMENT_REMINDER.md'`, as OpenClaw documents (#122).

## Where
- `skills/self-improvement/hooks/openclaw/handler.ts`
- `skills/self-improvement/hooks/openclaw/handler.js`
- `skills/self-improvement/hooks/openclaw.test.mjs`
