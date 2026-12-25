# 0061. The store holds the review round limit

Status: Accepted
Date: 2026-12-24

## Context
The profile's `reviewRoundLimit` was applied only by skill text. The store accepted any number of returns from review, and some stories went past the limit without asking the owner.

## Decision
At the limit, `return-to-build` from review is refused until the owner answers a question marked `reviewLimit: true`, asked in any phase and answered after the last return from review. One answer allows one more return. The store does not read the chosen option. A review `handoff` or an accepted return uses up the answer and takes the mark off open questions, so an answer lasts only until the next review `handoff` or accepted return from review, and a late answer to a question asked before one allows nothing. Until then it allows one return, whatever the next review finds. The count runs for the whole story.

The console command and the Command Center service pass the store a function that reads the limit from the profile at each return. The store never opens the profile. No profile or no field means 3; an unreadable profile or an invalid limit refuses the return.

A store opened without the function enforces no limit. The lifecycle model opens it that way, so `reviewLimitAnswer` is listed in `unguarded`: modeling the check would add states to a model near its limit. Store tests cover the check.

## Consequences
- A story already past the limit needs one marked answer before its next return from review.
- The store does not check who records an answer.

## Where
- `mission-console/store.mjs` — `requireRoundLeft`, `endReviewLimit`
- `mission-console/profile.mjs` — `reviewRoundLimit`
