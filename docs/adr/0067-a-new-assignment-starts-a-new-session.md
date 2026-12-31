# 0067. A new worker assignment starts a new session

Status: Accepted
Date: 2026-12-31

## Context
On Claude Code and Codex, each new assignment starts a new session. A decision to an assigned worker already resumes its session. Issue #9 proposed resuming a session across assignments of one role, and asked for a measurement before adopting it.

## Decision
A new assignment starts a new session. The Command Center does this on Claude Code and Codex; the Copilot app runbook's resume wording is unchanged. Resume across assignments is not built. The owner decided this from the measurement below.

## Measurement
Main sessions only: the main session of every worker of COST-13, COST-7, COST-8, PROFQ-1 and E2ENAR-1 on Claude Code, read from existing session records. Subagents and background Jarvis are excluded. Each session is priced at the model it ran on. Main worker sessions cost $7.45 to $16.27 per story (mean $13.57).

Prices per million tokens ([source](https://platform.claude.com/docs/en/about-claude/pricing)):

| Model | Input | 1h cache write | Cache read | Output |
|---|---|---|---|---|
| Sonnet 5.6 | $2 | $4 | $0.10 | $10 |
| Opus 5.6 (some scouts, planners and reviewers) | $4 | $8 | $0.20 | $20 |

First call of a turn, in tokens:

| Start | Cache write | Cache read |
|---|---|---|
| Fresh session | about 19K to 24K (34K to 40K when nothing was read) | about 14K (0 for some) |
| Same session resumed within 1 hour (gaps up to 48 min) | 0.6K to 1.1K | the whole prior context, 75K to 182K |
| Same session resumed after 1 hour or more (178 and 636 min) | the whole prior context, 74K and 127K | 0 |

The effect of resuming where a same-role session preceded a fresh one is modelled, not trialled. A resume carries the prior context through every call of the next turn. It saves the fresh kickoff write and whatever need not be read again. Two bounds cover the second: "overlap" counts tool results for a command or files the earlier session had already seen, and "best" counts every tool result of the later turn. Calls and output are the same in both. Warm resumes compound: a later one carries the context of the earlier ones.

| Same-role pairs | Pairs | Fresh cost | Change, overlap | Change, best |
|---|---|---|---|---|
| Building to gates, within 1 hour | 12 | $6.79 | +$0.84 | -$1.24 |
| All other within 1 hour | 23 | $13.15 | -$0.15 | -$3.16 |
| After 1 hour or more | 9 | $6.25 | +$7.64 | +$5.54 |

The model, in Sonnet input-token prices (write 2, read 0.05, output 5; doubled for Opus):

```
change = 0.05 x calls x (prior context - 14K - (fresh first-call write - 1K) - avoided)
         - 2 x (fresh first-call write - 1K + avoided)
         + 2 x prior context, when cold
```

Tool-result tokens are estimated as characters / 3.5.

## Why
- Resuming from build to gates saves about nothing: per story, the mean lies between $0.17 dearer and $0.25 cheaper. Issue #31 estimated the same for eight passes on four of these five stories.
- The other returns within an hour save a mean of $0.03 to $0.63 per story (0.2% to 5% of main worker-session cost).
- A return after an hour or more costs more on both bounds in total.
- Building it adds session reuse across assignments to the start path and the delivery model.

These figures supersede the $0.11 to $0.51 quoted when the owner was asked. That came from an earlier version of the model, and the correction leaves the answer standing.

## Limits
- The figures are modelled from recorded token counts; no step was run both ways.
- Claude Code only. Codex and the GitHub Copilot app are unmeasured.

## Revisit when
A trial, or a change in cache price or cache lifetime, changes the estimate.
