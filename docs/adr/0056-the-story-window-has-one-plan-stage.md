# 0056. The story window has one Plan stage

Status: Accepted
Date: 2026-12-16

## Context
Planning and Plan approval were two stages that listed the same plan versions, so neither said plainly which plan was approved. After a replan the window kept showing the old plan and hid the new draft, because `replan` leaves the old plan on the story. Captures taken outside the capture stage, 41 of 163 on record, showed only as links. A capture whose file was overwritten read the same as a missing one.

## Decision
- The rail has one stage, "Plan", for the `planning` and `approval` phases. The store keeps both, so the pane's time still separates the owner's wait from the agents' work.
- The pane leads with what matters in that state: the decision while it waits for approval, the owner's feedback and the draft while a plan is being reworked, and the approved plan afterwards.
- Every other version goes into one collapsed "How the plan evolved", with the feedback that sent it back or the reason it was reopened. It is hidden when there is none.
- During a replan the old plan is history, never "the plan". The page works this out from the `replan` event and the store does not change.
- An image, recording or sided text capture renders in the stage that registered it. The Pull request stage links to Before and after.
- A changed capture says so and offers the current file, labelled as not the one registered. `/api/media` serves it only when asked with `current=1`, and only from the registered path. The default still refuses, because the owner accepted what was registered.

## Rejected
- Copying each capture into a folder the store owns. 9 of 179 files on record had changed, which does not justify a second copy of every recording.

## Where
- `command-center/ui/stages.js`, `command-center/ui/app.js`: `planSections`, `producedSection`, `unavailable`
- `mission-console/media.mjs`: `sendMedia`
