# 0048. A question can be withdrawn without an answer

Status: Accepted
Date: 2026-12-10

## Context
A planner re-asked its five planning questions under new IDs. The store had no way to retire the old ones: only `merged` withdrew a question, a question ID cannot be recorded twice, and `plan` is refused while any question is open. Jarvis recorded an `answer` on each old question to unblock the plan, so the console showed five decisions the owner never made.

## Decision
- `withdraw-question` takes `question` and `detail`, the reason. It marks an open question withdrawn with that reason, the way `merged` does with "The PR merged."
- It is refused for an answered or already withdrawn question and on a closed story. Like `question`, it needs no assignment, so the planner or Jarvis can record it.
- An `answer` to a withdrawn question is refused with the recorded reason.
- It does not wake Jarvis. The writer is the planner, which goes on to ask the replacement, the PR review worker, for a question the owner settled on the PR, or Jarvis itself.
- The lifecycle model keeps an answered and a withdrawn question as one settled question. Every guard in the store reads the two alike (`openQuestion`, the refusals in `answerQuestion` and `withdrawQuestion`), and the model sat 147 states under its limit, so a third question state in every phase would not fit.

## Consequences
- The readers that already treat `withdrawn` as settled (dashboard, console, coordinator, supervisor, in-app watch) need no change.
- The model no longer tells an answered question from a withdrawn one; `store.test.mjs` covers the two refusal texts.
- A skill that tells a worker to re-ask a question tells it to withdraw the old one.
- PR review withdraws a question whose threads the owner answered on the PR, its `detail` naming those threads, instead of recording an answer the owner gave only on GitHub.

## Where
- `mission-console/store.mjs` — `withdrawQuestion`, `eventFields`
- `mission-console/lifecycle-model.mjs` — `abstract`, `eventInputs`
- `mission-console/README.md` — the event table
- `skills/jarvis/RUNBOOK.md` — the worker's question rule
- `skills/pull-request/SKILL.md` — PR review steps 2 and 6
