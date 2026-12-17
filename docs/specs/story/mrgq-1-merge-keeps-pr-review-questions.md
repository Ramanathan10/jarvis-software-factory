# MRGQ-1: A merge withdraws the questions it made moot, and no closed story waits on the owner

Work item: GitHub issue #85. Branch `story/mrgq-1-merge-keeps-pr-review-questions`, base `064960f`. Spec: `docs/specs/story/mrgq-1-merge-keeps-pr-review-questions.md`.

## Problem

When a PR merges while the story is outside the retro (ci, merge, pr-review, or a worker stopped mid-phase), a question still unanswered there, typically Hawkeye's `pr-<pass>-<n>`, stays on the story. If the retro already ran, `merged` closes the story at once; otherwise the story is held in retro and the retro handoff closes it. The closed story keeps an unanswered question, `answer` is refused with 409 "The story is closed.", and the Command Center shows a "Waiting on you" card the owner cannot clear. In between, Jarvis and the retro worker wait on a question the merge already made moot.

## Reproduction

`repro.mjs` in the story folder, on a throwaway store at 064960f:
- A: retro done, `pr-review-start`, question `pr-1-1`, `merged`: phase closed, `pr-1-1` unanswered, answer refused 409.
- B: `pr-review-start`, question `pr-1-1`, `merged` (held in retro), retro `handoff`: closed, `pr-1-1` unanswered, answer refused 409.
- C: B with a lesson PR: the story goes to `lessons` holding the moot `pr-1-1`, and the lessons close refuses while it is open.

## Root cause

- `mission-console/store.mjs` `merged` (539-541) closes the story when `retro.completedAt` is set, and the merged-retro `handoff` (390-396) closes it; neither looks at open questions.
- `addQuestion` (73) and `answerQuestion` (85) refuse a closed story, and nothing can mark a question withdrawn.
- `command-center/ui/app.js` `renderDecisions` (699) builds a card for every story with an unanswered question, closed ones included, while `renderStats` leaves closed stories out.

## Settled decisions

1. plan-1: a `merged` recorded in any phase other than `retro` withdraws every question still unanswered, `action-jarvis-*` notices included. Each gets `withdrawn: { at, reason: 'The PR merged.' }`. The merge is a fact on GitHub, so it is never refused for an open question.
2. plan-2: the closing handoff of a merged retro is refused while a question is open ("The story has open questions."), as the `lessons` close already is. A question asked in the retro after the merge is never withdrawn.
3. plan-3: before and after is captured as a screenshot pair (see Run decisions).
4. plan-4: no architecture diagram.
5. Planner: a question is open when it has neither `answer` nor `withdrawn`. Every reader that treats "unanswered" as open uses that rule.
6. Planner: `merged` during the retro withdraws only open Hawkeye questions (id `pr-<pass>-<n>`, the id ai-sdlc phase 8 fixes), which can reach an unmerged retro when pr-review hands back to ci with one open. RETRO-1's retro questions stay answerable.
7. Planner: the Command Center's "Waiting on you" tray skips closed stories outright, which also clears stories the live database stranded before this fix.
8. Planner: once the merge is recorded (`retro.mergedAt`), a new question with a `pr-<pass>-<n>` id is refused 409 "The PR merged; a PR review question is moot." This stops a released Hawkeye turn that is still running from stranding a question in the held retro.

## Fix

### mission-console/store.mjs
- New `openQuestion = question => !question.answer && !question.withdrawn`.
- `merged` outside `retro`: before the phase changes, mark each open question withdrawn and return the merge detail with " Withdrawn because the PR merged: <ids>." appended when any were. That detail is the event's history line. `merged` in `retro` does the same for open `pr-<pass>-<n>` questions only.
- `addQuestion` refuses a `pr-<pass>-<n>` id once `retro.mergedAt` is set.
- `answerQuestion`: a withdrawn question is refused 409 with "Question <id> was withdrawn: the PR merged." This check runs before the closed check, so the message names the withdrawal on a closed story too.
- `plan` (222) and the `lessons` close (381) use `openQuestion`. The merged-retro branch of the retro `handoff` (390) refuses with "The story has open questions." while any is open. The unmerged retro handoff back to ci or merge is unchanged.

### mission-console/lifecycle-model.mjs
Project `withdrawn: true` beside `answer` in `abstract` (28) and back in `concrete` (53). In `lifecycle-model.test.mjs`: the retro test (85-104) answers any open question before the closing handoff and asserts that handoff is refused while one is open; the lessons test (357) and every other "open question" filter use the open rule; a new invariant says a closed story has no open question. Questions gain a third state, so expect to raise the 570,000-state limit and record the new one in verify-story-lifecycle.

### command-center/ui/app.js
`openQuestions` leaves out withdrawn questions, so `waitingOnYou`, `ownerOf` and the tab count follow. `renderDecisions` skips closed stories. The tray is the only place app.js renders questions; the owner sees what was withdrawn in the detail window's event timeline, through the merge event's detail. No new question view is added.

### mission-console/console.mjs
`renderQuestions` and the planning status check (82) treat a withdrawn question as settled and show it muted with its note, never an answer form.

### command-center/coordinator.mjs and supervisor.mjs
`waitsOnSomebody` (supervisor 16), the `action-jarvis-*` notice checks (coordinator 60, 66), the `unstaffed` staffing rule (102) and the merged-retro staffing check (104) treat withdrawn questions as settled. The store refuses an answer to a withdrawn question, so no `answer` event exists for the daemon to deliver; this is checked with `.agents/skills/verify-decision-delivery/SKILL.md`.

### e2e/scripted.mjs
The scripted Jarvis's staffing check (93) uses the open rule, so a held retro with a withdrawn question gets its retro worker.

### Docs that restate merge and close
- `skills/jarvis/SKILL.md` rows 8 (77) and 9 (79) and `skills/jarvis/RUNBOOK.md` 139: after the sentence on `merged` closing a finished retro, add "A `merged` outside the retro withdraws every question still open, and one during the retro withdraws open PR review (`pr-<pass>-<n>`) questions, with a note in the merge event; the owner need not answer them." In row 9 and RUNBOOK 139, "no retro question is open" becomes "no question is open (withdrawn ones are settled)", and after "records the closing `handoff`" add "(the store refuses it while a question is open)".
- `skills/jarvis/RUNBOOK.md` 48: "every question answered" becomes "every question answered or withdrawn".
- `skills/jarvis/BACKGROUND.md` 10: "no retro question open" becomes "no question open (withdrawn questions are settled)".
- `skills/ai-sdlc/SKILL.md` 189: "every question is answered" becomes "every question is answered or withdrawn".
- `mission-console/README.md` row `pr-ready`, `pr-recheck`, `merged` (159): add "Outside the retro, `merged` withdraws every unanswered question with a note in its detail; an `answer` to a withdrawn question is refused." Row `answer` (140): add "Refused for a withdrawn question." Row `plan` (144): "All questions must be answered." becomes "All questions must be answered or withdrawn." Row `retro-start` (152): the merged retro's closing `handoff` "is refused while a question is open". Row `question`: "A `pr-<pass>-<n>` question is refused once the merge is recorded."
- `.agents/skills/verify-story-lifecycle/SKILL.md` table row 15: add "and withdraws every open question outside the retro; a closed story has no open question". 
- `e2e/README.md`: a row for the new scenario `merge-in-pr-review-withdraws-question`.

## Acceptance criteria

1. Paths A, B and C no longer strand `pr-1-1`: after `merged` it carries `withdrawn` with the note, the merge event's detail names it, and the story closes (A), closes at the retro handoff (B) or waits in `lessons` only on its lesson PR (C).
2. `answer` on a withdrawn question is refused 409 with "Question pr-1-1 was withdrawn: the PR merged.", on an open and a closed story.
3. A `merged` recorded while the story is in `retro` keeps a retro question answerable (RETRO-1 test unchanged) and withdraws an open `pr-1-1` left from a pr-review that handed back to ci before `retro-start`; after it, `question pr-1-2` is refused 409 and a retro question is accepted.
4. A question asked in the retro after the merge and still open: the closing handoff is refused 409 "The story has open questions."; after the answer it closes.
5. `plan` is accepted with a withdrawn question present; an `action-jarvis-*` notice open at the merge is withdrawn and no longer counts as waiting.
6. The Command Center tray shows no card for a closed story or a withdrawn question (UI unit test on path A's story), and the detail window's timeline shows the merge event naming the withdrawn ids. The Mission Console shows a withdrawn question muted with its note and no answer form.
7. `waitsOnSomebody` is false, and `unstaffed` and the scripted Jarvis staff the held retro, for a story whose only unanswered questions are withdrawn.
8. store.test.mjs:797 is replaced by tests of AC 1 to 5; `node --test mission-console/lifecycle-model.test.mjs` passes with the amended retro test and new invariant, per verify-story-lifecycle; decision delivery passes per verify-decision-delivery.
9. `e2e/scenarios/merge-in-pr-review-withdraws-question.mjs` fails on 064960f and passes with the fix: a pr-review question is open when the PR merges, Jarvis records `merged`, the question is withdrawn, the scripted Jarvis staffs the retro, and the retro closes with no open question. The scenario asserts store state; the tray is covered by AC 6's UI test.
10. Each doc above carries the wording given in Fix.

## Test level

Unit in `mission-console/store.test.mjs`, a coordinator unit test for `unstaffed`, a UI unit test in the `command-center/card.test.mjs` pattern for the tray and the withdrawn note, a supervisor unit test, the lifecycle model, and one e2e scenario copied from `merge-during-retro-keeps-question.mjs`. Focused: `node --test mission-console/store.test.mjs command-center/card.test.mjs command-center/supervisor.test.mjs`; lifecycle `node --test mission-console/lifecycle-model.test.mjs` in the foreground (about 21 minutes); `node e2e/run.mjs merge-in-pr-review-withdraws-question`; full `node affected-tests.mjs --e2e`.

## Run decisions

- Before and after: screenshot pair of the Command Center "Waiting on you" tray and the story's detail window, on a throwaway Command Center seeded with path A. Before is captured from 064960f right after approval, before any change; after from the fixed branch with the same seed. Captured with the DevTools-protocol script on this machine.
- Architecture diagram: none.

## Out of scope

The held-retro behaviour of #78 and #63 stays. MEDIA-1 may change `command-center/ui/app.js` and CIRB-1 may change `skills/jarvis/RUNBOOK.md`: merge origin/main before publishing and resolve any overlap. #116 waits on this story.

## Plan critique

Two Claude seats, each given the issue, context pack and draft separately; no second provider is authorized, so no other model reviewed the plan. Both found: the lifecycle model's retro test (85-104) would fail under plan-2, and `e2e/scripted.mjs:93` would never staff a retro holding a withdrawn question; both added to Fix. One seat each found: a pr question carried into an unmerged retro, and a released Hawkeye turn posting after the merge (decisions 6 and 8); missing docs RUNBOOK 48, SKILL.md row 8, README rows 144 and 152; the detail window shows no questions, so AC 6 now names the tray and timeline; the tray-count claim was false for stories with two cards and was dropped; e2e cannot read app.js, so AC 9 asserts store state; coordinator 102 is the staffing rule, not approve; `guarded` needs no change. An action-jarvis notice open at a merge blocks daemon wakes (coordinator 66), so AC 5 stays a store test.

## Context pack

### Files and entry points

- `mission-console/store.mjs`: `addQuestion` (72), `answerQuestion` (84), `handoff` retro and lessons branches (379-397), `merged` (529-548), `lesson-pr` (402). Questions live on `story.questions[]` as `{ id, prompt, options, recommended, answer? }`.
- `mission-console/store.test.mjs`: the test at 797 ("a closed story refuses questions and answers, and a merge from ci, merge or pr-review still closes it") asserts the stranded question; the issue says to replace that assertion. Helpers `toRetro` (682), `toCi` (887), `writer` (39), `storyOf` (696). Test at 813 covers the held-retro path.
- `mission-console/lifecycle-model.mjs`: projects `questions` as `{ id, answer? }` (line 28); a new question field the store guards would need adding there. `guarded` list at line 14.
- `command-center/ui/app.js`: `openQuestions` (232), `waitingOnYou` (233), `ownerOf` (226), `renderDecisions` (699), `announce` (308), the detail window (around 930) which shows the event history. Archive lists `shipped()` = closed stories (267).
- `mission-console/console.mjs`: the older Mission Console page; `renderQuestions` (203) renders an answer form for every unanswered question on the open story, with no phase check. `status` (75) labels a closed story "Merged".
- `command-center/archive.test.mjs`, `card.test.mjs`, `lessons-card.test.mjs`: load `app.js` in a stub DOM; the pattern for a UI unit test.
- `e2e/scenarios/merge-during-retro-keeps-question.mjs` and `merged-retro-waits-on-lesson-pr.mjs`: closest scenarios to copy for the new one; `e2e/README.md` "A bug becomes a scenario" and the scenario table (a new row is needed).
- Docs that restate merge and close behaviour: `skills/jarvis/SKILL.md` (phase table rows 8 and 9, line 77-81, 94), `skills/jarvis/RUNBOOK.md` (121, 137-141), `skills/jarvis/BACKGROUND.md` (10-11, 18), `skills/ai-sdlc/SKILL.md` (phase 9 retro, "every question is answered"), `mission-console/README.md` (event table and "Clear shipped stories"), `e2e/README.md`, `.agents/skills/verify-story-lifecycle/SKILL.md`.

### Rules that apply

- AGENTS.md: a change to `store.mjs` is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); last run needed a 570,000-state limit and about 21 minutes, run in the foreground.
- AGENTS.md: a change to how a phase ends is traced through the story worker, chat Jarvis and background Jarvis, and every file that restates it changes together (list above).
- AGENTS.md: a bug found in a live story gets an e2e scenario that fails without the fix.
- AGENTS.md: source files carry no comments (`comment-ratchet.mjs`); no package dependencies; no personal names or real work details; ADR only for a reason the code cannot show, number taken at publish.
- Run `node affected-tests.mjs` before committing.
- Profile: gates `node --test` and gitleaks; mutation via Stryker on `{ranges}`; pipeline "Tests" (also runs `node e2e/run.mjs`); cross-model review off, Claude seats only; team rule: reply to every PR comment before resolving it.

### Commands

- Focused: `node --test mission-console/store.test.mjs`, `node --test command-center/archive.test.mjs command-center/card.test.mjs`.
- Lifecycle: `node --test mission-console/lifecycle-model.test.mjs` (see verify-story-lifecycle for the state limit).
- E2E: `node e2e/run.mjs <new-scenario>`, full `node e2e/run.mjs`.
- Full: `node affected-tests.mjs` locally; CI runs `node --test`.

### Similar earlier changes

- `358abb6` RETRO-1 (#86): hold a retro open when its PR merges so the owner can answer its questions.
- `cb0ffc5` RETRO-2 (#87): watch every open phase for a merged PR and hold a merged story in retro.
- `423b5c6` LPR-1 (#144): lesson PRs and the `lessons` phase; its closing handoff refuses open questions.

### Risks

- Lifecycle model run is long (about 21 minutes) and may need its state limit raised if the projection grows.
- `MEDIA-1` (planning) may change `command-center/ui/app.js`; merge origin/main before publishing. CIRB-1 and SRVT-1 (scout) touch runbook and `serve.mjs` areas; `skills/jarvis/RUNBOOK.md` may overlap with CIRB-1.
- The test at store.test.mjs:797 encodes the current wrong contract and must be replaced, not deleted silently.
- An `answer` to a withdrawn question must still be refused, with a message naming the withdrawal; the delivery path (daemon resuming a worker on `answer`) must not fire for it.
