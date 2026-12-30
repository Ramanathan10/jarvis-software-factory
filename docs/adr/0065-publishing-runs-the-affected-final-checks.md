# 0065. Publishing runs the affected final checks

Status: Accepted
Date: 2026-12-30

## Context
The end-to-end suite ran twice before a pull request was ready: locally in publishing, then in the required `Tests` pipeline. The rule to narrow the local run gave no way to choose, so workers often ran all of it.

Tracing the files each scenario reads, as ADR 0040 does for test files, was probed on two scenarios. Both read the same core of `command-center`, `mission-console` and harness files, and one ran git in the repository, which counts as reading every file. Traced selection would run every scenario for any core change.

## Decision
With required pipelines, the publisher picks the affected parts of each local final check from the story's diff, by the rule in `ai-sdlc` Gates, Affected final checks. The pipelines still run everything.

## Consequences
- The choice is the publisher's judgment, so it can miss a break. That break shows up only in the pipeline, after another pass through build.
- The `pr-opened` detail records what ran, so a miss can be traced to the choice.
