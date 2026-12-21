# 0059. Claude Code workers start with the tools a story uses

Status: Accepted
Date: 2026-12-21

## Context
A worker inherits every tool and MCP server of the owner's machine. Their definitions are part of each call's context. On one machine the first call of a headless worker was 49.8K tokens with the defaults and 34.4K with the tools below; dropping MCP servers alone saved only 0.2K, because their tools are loaded on demand.

## Decision
The Claude Code row passes `--strict-mcp-config` and `--tools` with the tools that worker records of ten stories called, plus web reading. The `comparison` phase passes neither, because capturing a screen may need a browser or desktop MCP server.

## Consequences
- A phase that comes to need another tool or an MCP server adds it to the list or is exempted in `trim`.
- Skills, hooks and the owner's permission choice are unchanged.

## Where
- `adapters/harnesses.mjs` — `claudeWorkerTools`, `trim`, `commandFor`
