# 0070. The Command Center handles routine handoffs

Status: Accepted
Date: 2027-01-01

## Context

Background Jarvis took a model turn for every handoff: about 23 turns and $3.09 per story over ten closed stories, and about half of all its turns only started the next role.

## Decision

For command-line stories, `command-center/router.mjs` decides from stored facts, before Jarvis is woken, whether the news needs a judgement. Code starts the next role after a `handoff`, `return-to-build`, `return-to-testing`, `diagram-start` or `plan-feedback` that Jarvis did not record, acknowledges a submitted plan and an opened pull request, and records a merge and starts the retro. A submitted plan or an opened pull request is acknowledged only while nothing pending was recorded after it, so a later release or resume still wakes Jarvis. An opened pull request or a merge is routine only when the repository's tracker is `none`. `command-center/kickoff.mjs` writes the worker's kickoff from the story. PR ready, retro close and PR review stay with Jarvis. A release hold (ADR 0037) ends at the first event after the release that is not Jarvis's own, but a red or mutation story with no worker keeps waiting after that event, unless something else needs Jarvis, until the released turn ends, its process dies, or 12 quiet periods pass since the release, so Jarvis is not woken between a worker's two handoffs.

The store's checks replace Jarvis's reading of evidence, so the test author records the `red` handoff and the gates worker records the `mutation` handoff.

News is acknowledged only after the worker is assigned. A start that fails is recorded on the story, is not retried, and wakes Jarvis. A phase entry that has an assignment or a failure is never started again, so a restart cannot loop.

There is no setting to turn this off. The GitHub Copilot app keeps its wakes, because the daemon cannot start its sessions.

## Consequences

A red or mutation handoff no longer gets an independent reading before the next phase. A kickoff written by code carries no judgement Jarvis would add, such as a decision shared from another story. A restart between a recorded merge and the retro start leaves Jarvis to staff the retro. The delivery and lifecycle models do not cover which handoffs code staffs; `router.test.mjs`, `routine-handoffs.test.mjs` and the e2e scenarios check that. The change takes effect when the Command Center restarts on it.
