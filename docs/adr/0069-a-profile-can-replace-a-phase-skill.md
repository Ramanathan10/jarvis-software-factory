# 0069. A profile can replace a phase skill

Status: Accepted
Date: 2027-01-01

## Context
Each `ai-sdlc` phase named its skill, so an owner with their own way of doing a phase had to edit the factory.

## Decision
The owner declares a replacement in their profile, by name, and the preflight check reports the full path of its `SKILL.md`. The `Replacement skills` section of `ai-sdlc` states the rule.

- The profile, because a file committed in a target repository would run repository-supplied instructions with the worker's permissions.
- By name, looked up only in the harness's own skills folder, because one profile then holds on machines whose folders differ. Factory skill names are refused, so a replacement cannot pose as a default. The preflight script lists those names itself: in a copy install the skills folder also holds the owner's skills.
- Read by path, because a skill found by name could be one a repository supplies.

A declaration that cannot be used warns and leaves the default, so a story still runs on a machine that lacks the skill.

A restricted worker may read each declared skill's folder and its link target. Only a value that is a plain folder name becomes a read rule, so a value such as `*` cannot widen it.

## Consequences
Skills from plugins cannot be used. The name rule is written in both the preflight script and `adapters/harnesses.mjs`, because neither can import the other in every install.
