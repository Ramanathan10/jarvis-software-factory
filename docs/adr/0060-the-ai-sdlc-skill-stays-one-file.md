# 0060. The `ai-sdlc` skill stays one file, and each kickoff names the sections to read

Status: Accepted
Date: 2026-12-24

## Context
Workers read parts of `skills/ai-sdlc/SKILL.md` that belong to other roles. Over ten recent Claude Code stories (520M tokens), 2,152 KB of it was read, about 863 KB (40%) outside what the reader's role needs. A scout read about 46 KB and needs about 10 KB.

Splitting the file into a shared part and one file per phase was estimated to save 0.4% of all tokens, and to raise reading for gates workers, publishers, reviewers and implementers. Naming each role's sections in the kickoff is estimated to save 1.0% if workers stay inside them, and 0.3% if they read every listed section whole.

## Decision
The file stays whole. The runbook's kickoff template gives each role the sections it reads, as a limit with four exceptions, in the table under "Sections each role reads".

## Consequences
- A renamed section, a new worker phase or a role whose sections pass its size limit fails a test.
- Nothing stops a worker from reading past the limit. A measurement of the next ten stories, posted on issue #8, shows whether workers keep to it.
- A proposal to split the file needs new measurements.

## Where
- `skills/jarvis/RUNBOOK.md`, "Story worker kickoff template"
- `skills/jarvis/kickoff-sections-docs.test.mjs`
