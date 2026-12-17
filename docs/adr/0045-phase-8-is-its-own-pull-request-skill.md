# 0045. Phase 8 is its own `pull-request` skill

Status: Accepted
Date: 2026-12-03

## Context
Hawkeye's workers followed phase 8 of `ai-sdlc` and had no skill of their own. `install.mjs` links one folder per skill (ADR 0008), so a machine that installed before a skill was added does not have it.

## Decision
- Phase 8 lives in `skills/pull-request/SKILL.md`. `ai-sdlc` keeps the phase heading, so phase numbers hold, and points to it.
- The skill runs inside `ai-sdlc` and requires its preflight, handover rule and Gates.
- Every pointer names the skill and its file under the factory checkout at the preflight check's `commandCenter.path`, so a worker on a harness that links skills reaches it before the installer is run again.
- On the GitHub Copilot app `commandCenter.path` is the extension folder, which holds no skills, so the pointer names the installed skill. Copilot installs copy the skills, so the install that brings the pointer also brings the skill.

## Consequences
- A change to how Hawkeye publishes, watches CI or reviews goes in the new skill.
- `node install.mjs` has to be run again for a harness to list the skill.

## Where
- `skills/pull-request/SKILL.md`
- `skills/ai-sdlc/SKILL.md` — phase 8
