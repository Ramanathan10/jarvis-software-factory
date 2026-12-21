# 0059. Claude Code workers start with the tools a story uses

Status: Accepted
Date: 2026-12-21

## Context
A worker inherits every tool and MCP server of the owner's machine. Their definitions are part of each call's context. On one machine the first call of a headless worker was 49.8K tokens with the defaults and 34.4K with the tools below; dropping MCP servers alone saved only 0.2K, because their tools are loaded on demand.

## Decision
The Claude Code row passes `--strict-mcp-config` and `--tools` with the tools that worker records of ten stories called, plus web reading. The `comparison` phase passes neither, because capturing a screen may need a browser or desktop MCP server.

The row also sets `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1` for every turn. Workers inherited the owner's `advisorModel`: 42 advisor calls in those ten stories cost about $26 at list price, on top of the factory's own reviewers.

## Consequences
- A phase that comes to need another tool or an MCP server adds it to the list or is exempted in `trim`.
- A worker gets no second opinion beyond the lifecycle's critics and reviewers.
- Skills, hooks and the owner's permission choice are unchanged.

## Where
- `adapters/harnesses.mjs` — `claudeWorkerTools`, `trim`, `commandFor`
