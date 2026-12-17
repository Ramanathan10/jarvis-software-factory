# OWNANS-1: PR review skips threads the owner already answered and settles their questions

Work item: GitHub issue 250. Branch `story/ownans-1-pr-review-skips-owner-answered-threads`, base `4fc294e`. Spec: `docs/specs/story/ownans-1-pr-review-skips-owner-answered-threads.md`.

## Problem

The owner replied to every thread on a pull request and pushed the fixes themself. The PR review worker had already asked one console question per thread, so those cards stayed open until Jarvis marked each one settled by hand. PR review treats every comment by the owner's login as new feedback, nothing settles a question the owner answered on the PR instead of in the console, and an owner reply during `pr-review` or on a lesson PR with an `lpr-` question open starts no worker.

## Settled decisions

1. (ownans-1-q1) The owner's comment is one by the account the worker's CLI is signed in as, whose id is not in the posted list step 2 skips: GitHub `gh api user --jq .login` against the author's login; Azure DevOps `az account show --query user.name` against the author's `uniqueName`. It works on lesson PRs, whose list is the lesson PR's `posted`.
2. (ownans-1-q2, narrowed by ownans-1-q12) A thread counts as answered by the owner when someone other than the owner opened it, the owner's comment is its newest, and the factory did not send it back to build. A thread the owner opened, a GitHub conversation comment and a review body stay feedback.
3. (ownans-1-q10, replacing ownans-1-q3) The worker resolves every thread the owner answered, human or bot. This overrides the issue's "a reviewer's own thread stays open": an open thread refuses `pr-ready`, and Jarvis answers that refusal with another PR review pass, which would loop.
4. (ownans-1-q4) A question settled on the PR is withdrawn with `withdraw-question`, `detail` "Settled by the owner on the PR:" and each covered thread's link. An answered question keeps its answer. The README's `withdraw-question` row names this use.
5. (ownans-1-q5) Skill text plus Jarvis rules, no code. A real wake on the owner's reply during `pr-review` is a follow-up issue.
6. (ownans-1-q6) No before and after capture (`comparison` false), no architecture diagram.
7. (ownans-1-q7) A grouped question stays open until the owner has answered every thread it covers; once answered in the console, step 6 replies only in the threads the owner did not answer.
8. (ownans-1-q8) ADR 0020 and ADR 0048 are amended in place.
9. (ownans-1-q9) The implementer files the follow-up wake issue during build; the PR description links it.
10. (ownans-1-q11) The lesson ack rule in the RUNBOOK and `skills/jarvis/BACKGROUND.md` gains an exception: the owner's reply in a thread an open `lpr-` question covers restarts the retro worker.
11. (planner, from 5 and the critique) A restarted worker settles the earlier pass in step 2: it withdraws an open question whose threads the owner has all answered, carries out from step 5 an answered question whose threads have no reply of its own yet, never asks again about a thread an open question covers, and ends the turn instead of handing off while one of its own `pr-` questions stays open (lesson PRs keep their `lpr-` wording). A question Jarvis or the daemon asked (`action-`, `action-jarvis-`, the pipeline question) is not the worker's to wait on.
12. (planner, from the critique) On Azure DevOps the posted list keeps `<threadId>/<commentId>`, so the owner check compares that form; `uniqueName` is matched ignoring case; when the signed-in account cannot be read, no comment is taken as the owner's.
13. (planner) The phase still ends by the same `handoff`, `return-to-build` and release, so the AGENTS.md phase-end file list does not apply; the files below are every file that restates the changed rules.

## Design

### skills/pull-request/SKILL.md, "PR review" step 2

After "Skip the comment ids in the story's `prPosted`, and an item you already answered on an earlier pass." add:

"Skip a thread the owner already answered too: one that someone other than the owner opened, whose newest comment is the owner's, and that you did not send back to build. The owner's comment is one by the account the CLI is signed in as, whose id is not in the list you skip: on GitHub the login `gh api user --jq .login` prints, matched with the author's login; on Azure DevOps the `user.name` that `az account show` prints, matched with the author's `uniqueName` ignoring case, with the id written `<threadId>/<commentId>` as the list keeps it. When the signed-in account cannot be read, take no comment as the owner's. A thread the owner opened, a conversation comment on GitHub and a review body are still feedback. Record `activity` naming each thread the owner answered, ask no question about it, and resolve it as in step 6. Do not ask again about a thread an open question from an earlier pass covers. Withdraw an open question whose threads the owner has all answered, as in step 6, and carry out from step 5 an answered question whose threads have no reply of yours yet."

Change "When nothing is left to ask about, record `activity` saying so and go to step 9." to "When nothing is left to ask about, record `activity` saying so, then go to step 9, or end the turn while one of your `pr-` questions stays open. A question Jarvis or the daemon asked (`action-`, `action-jarvis-`, the pipeline question) is not yours to wait on."

Step 2's withdraw sentence reads "Read every thread an open question from an earlier pass covers by its link, resolved or not, and withdraw the question when the owner has answered them all, as in step 6". Steps 8 and 9 say "While one of your `pr-` questions stays open, end the turn instead of releasing." followed by the same Jarvis and daemon sentence.

### skills/pull-request/SKILL.md, "PR review" step 6

Insert at the start of step 6:

"First read the threads each question covers again. Withdraw an open question whose threads the owner has all answered since you asked it: record `withdraw-question` with the `detail` `Settled by the owner on the PR:` and the link of each thread it covers. A question the owner answered in the console keeps that answer, and one with only some of its threads answered by the owner stays open. Post no reply in a thread the owner answered; resolve it as below."

The existing text follows ("Reply in each thread a question covers ..."), and its resolve instructions apply to an owner-answered thread too. The lesson PR paragraph is unchanged: it reuses steps 1 to 7 and already says step 2 skips the lesson PR's `posted` list, which the new step 2 calls "the list you skip".

### skills/jarvis/SKILL.md, phase table row "8. PR review"

After "the worker records `question` per distinct finding," add the plain words "withdraws a question whose threads the owner answered on the PR," with no backticks, so `jarvisTable` reads no new event and the lifecycle model needs no change.

### skills/jarvis/RUNBOOK.md, review wake paragraph (line 163)

After the sentence that starts the Hawkeye worker with the PR review kickoff, add:

"A reply the owner posts on the PR during `pr-review` never wakes you, so the worker's questions can wait on threads the owner already answered. When the owner says they answered on the PR, release the PR review worker once its turn has ended and start a new one with the same kickoff, recording no `pr-review-start`, since the story is already in `pr-review`; its step 2 withdraws each question whose threads the owner has all answered and carries out the answered ones."

### skills/jarvis/RUNBOOK.md (line 167) and skills/jarvis/BACKGROUND.md (line 11), lesson PR ack rule

After "While a lesson worker is assigned, ack a lesson PR comment, failed check or conflict, starting no one, only when ... otherwise leave the event unacked until its turn ends." add in both files:

"The exception is the owner's reply, by the account `gh` is signed in as, in a thread an open `lpr-` question covers while that worker's turn has ended. The observation names the thread's opener, not who wrote last, so read that thread's newest comment with `gh api graphql` to tell. Then release the lesson worker and staff a new retro worker for that lesson PR, whose step 2 withdraws each `lpr-` question whose threads the owner has all answered. It is the one release with an `lpr-` question open."

The existing sentences that `command-center/lesson-pr-questions-docs.test.mjs` pins stay word for word.

### mission-console/README.md

- `withdraw-question` row (line 141): "Use it for a question that was re-asked under another ID" becomes "Use it for a question that was re-asked under another ID, or a PR review question whose threads the owner answered on the PR".
- `pr-review-start` row (line 155): "summarizes each distinct finding as a question for the owner, applies the chosen fixes" becomes "summarizes each distinct finding as a question for the owner, skips and settles threads the owner already answered on the PR, applies the chosen fixes".

### docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md (line 14)

"The owner's own GitHub comments still count, though the factory replies with the same login." becomes "The owner's own comments still count as feedback, though the factory replies with the same login, except the owner's newest comment in a thread someone else opened: PR review takes that as the owner's answer, asks no question about it, resolves the thread, and withdraws a question whose threads the owner has all answered. Hawkeye still keys that comment as new, so in `ci` or `merge` it wakes Jarvis and the pass finds nothing to ask; during `pr-review` it does not wake, so Jarvis restarts the worker when the owner says they answered."

### docs/adr/0048-a-question-can-be-withdrawn-without-an-answer.md

- Decision: "The writer is the planner, which goes on to ask the replacement, or Jarvis itself." becomes "The writer is the planner, which goes on to ask the replacement, the PR review worker, for a question the owner settled on the PR, or Jarvis itself."
- Consequences gains: "- PR review withdraws a question whose threads the owner answered on the PR, its `detail` naming those threads, instead of recording an answer the owner gave only on GitHub."
- Where gains: "- `skills/pull-request/SKILL.md` — PR review steps 2 and 6".

### Follow-up issue

During build the implementer files a GitHub issue here: "Wake Jarvis when the owner replies on the PR during PR review", citing issue 250 and this story, naming the RUNBOOK rule as the stopgap. The PR description links it.

Tracked in original issue 252

### skills/pull-request/pr-review-owner-answered-docs.test.mjs (new)

The red docs test, in the `says`/`omits` style of `pr-review-grouping-docs.test.mjs`.

## Acceptance criteria

1. `skills/pull-request/SKILL.md` says "Skip a thread the owner already answered too: one that someone other than the owner opened, whose newest comment is the owner's, and that you did not send back to build", "`gh api user --jq .login`", "matched with the author's `uniqueName` ignoring case, with the id written `<threadId>/<commentId>` as the list keeps it", "When the signed-in account cannot be read, take no comment as the owner's", "A thread the owner opened, a conversation comment on GitHub and a review body are still feedback", and "Record `activity` naming each thread the owner answered, ask no question about it, and resolve it as in step 6".
2. Step 2 says "Do not ask again about a thread an open question from an earlier pass covers", "carry out from step 5 an answered question whose threads have no reply of yours yet", and "then go to step 9, or end the turn while one of your `pr-` questions stays open", the Jarvis and daemon sentence, and "Read every thread an open question from an earlier pass covers by its link, resolved or not, and withdraw the question when the owner has answered them all, as in step 6", and omits "When nothing is left to ask about, record `activity` saying so and go to step 9."
3. Step 6 says "First read the threads each question covers again", "record `withdraw-question` with the `detail` `Settled by the owner on the PR:`", "one with only some of its threads answered by the owner stays open", and "Post no reply in a thread the owner answered".
4. The PR review section omits "record the answer as settled" and "stays open until the reviewer resolves it"; the test pairs these `omits` with a `says` from criterion 1 so it fails on base.
5. `skills/jarvis/SKILL.md` row 8 says "withdraws a question whose threads the owner answered on the PR" and contains no backticked `withdraw-question`.
6. `skills/jarvis/RUNBOOK.md` says "A reply the owner posts on the PR during `pr-review` never wakes you" and "When the owner says they answered on the PR, release the PR review worker once its turn has ended and start a new one with the same kickoff, recording no `pr-review-start`".
7. `skills/jarvis/RUNBOOK.md` and `skills/jarvis/BACKGROUND.md` both say "The exception is the owner's reply, by the account `gh` is signed in as, in a thread an open `lpr-` question covers while that worker's turn has ended", "read that thread's newest comment with `gh api graphql` to tell", and "It is the one release with an `lpr-` question open."
8. `mission-console/README.md` says "or a PR review question whose threads the owner answered on the PR" and "skips and settles threads the owner already answered on the PR".
9. ADR 0020 says "except the owner's newest comment in a thread someone else opened" and omits "The owner's own GitHub comments still count, though the factory replies with the same login."
10. ADR 0048 says "the PR review worker, for a question the owner settled on the PR" and "PR review withdraws a question whose threads the owner answered on the PR".
11. The existing docs tests (`pr-review-grouping-docs.test.mjs`, `pull-request-docs.test.mjs`, `command-center/lesson-pr-questions-docs.test.mjs`, `command-center/lesson-pr-docs.test.mjs`) pass unchanged.
12. The follow-up GitHub issue exists and the PR description links it.

## Test level

Docs test, the lowest level for a text-only change. A test-first subagent writes `skills/pull-request/pr-review-owner-answered-docs.test.mjs`, one test per criterion 1 to 10, each with at least one `says` that fails on base `4fc294e`. Stage it with `git add` before the gate.

- Focused: `node --test skills/pull-request/pr-review-owner-answered-docs.test.mjs skills/pull-request/pr-review-grouping-docs.test.mjs skills/pull-request/pull-request-docs.test.mjs command-center/lesson-pr-questions-docs.test.mjs command-center/lesson-pr-docs.test.mjs`
- Row 8: a one-line `jarvisTable` call from `mission-console/lifecycle-model.mjs` shows the row reads the same events as on base.
- Gate: `node affected-tests.mjs --e2e`, run detached and waited on.
- Mutation: no code changes, so no mutation run.

## Run decisions

No before and after capture (`comparison` false): skill and doc text only. No architecture diagram.

## Out of scope

- A wake on the owner's reply during `pr-review` (watcher, e2e, delivery model): the follow-up issue.
- Hawkeye's keys, `summarizeReview` and the store stay as they are.
- RETRO3-1 (#248) edits Publishing in the same skill, HWAKE-1 (#241) may touch the RUNBOOK review-wake paragraph or ADR 0020, REVBUL-1 (#249) edits review skills. Merge origin/main before publishing and grep the changed phrases again.

## Plan critique

Two Claude seats reviewed the plan separately; cross-model sharing is not authorized, so no second provider reviewed it. Findings and changes:

1. Both: a human thread left open loops `ci` and `pr-review` (`store.mjs:609`, Jarvis row 77). Owner chose to resolve every answered thread (decision 3).
2. Both: lesson PRs dead-end under the lesson ack rule. Owner chose the restart exception (decision 10).
3. Both: the answered-thread rule misfired after the factory's own reply and on sent-back threads. Owner narrowed it (decision 2).
4. A restarted worker re-asked threads under an open question or handed off with it open, and lost console answers the released worker had not carried out. Fixed in step 2 (decision 11).
5. Azure DevOps posted-id form, case, and a failed `az account show`. Fixed in step 2 (decision 12).
6. ADR 0048's Decision named only the planner and Jarvis as writers. Fixed.

Re-check of the revised plan: every quoted anchor exists word for word in its file; no test pins the sentences this plan splits (grep of every `.mjs` and `.md` outside `docs/specs`); no other file restates the review wake. Against `mission-console/watcher.mjs:83`, a lesson PR observation names the thread's opener, so the lesson exception tells Jarvis to read the newest comment. The `pr-review` restart records no `pr-review-start`, which the store accepts only from `ci` or merge-ready.

## Context pack

Story OWNANS-1, GitHub issue 250. Branch `story/ownans-1-pr-review-skips-owner-answered-threads`, base `4fc294e` (origin/main). The change is skill text only.

### Files and entry points

- `skills/pull-request/SKILL.md:36-50`, section "PR review". Step 2 (line 41) reads threads and skips `prPosted` ids and items answered on an earlier pass. Step 6 (line 46) replies in each covered thread, records `posted`, and resolves. The lesson PR paragraph (line 50) reuses steps 1 to 7, so the new step 2 and step 6 rules also reach lesson PRs, where the `posted` list is the lesson PR's, not `prPosted`.
- Restatements to check and change together (AGENTS.md: a change to how a phase ends is traced through every file that restates it):
  - `skills/jarvis/SKILL.md:78`, phase table row "8. PR review" (records `question` per distinct finding, `answer`, `activity` with posted ids, `handoff`). Backticked words in that table are read as store events (memory: jarvis-phase-table-backticks).
  - `mission-console/README.md:155`, `pr-review-start` row ("summarizes each distinct finding as a question for the owner, applies the chosen fixes …").
  - `mission-console/README.md:141`, `withdraw-question` row: "Use it for a question that was re-asked under another ID; never record an `answer` the owner did not give."
  - `docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md:14`: "The owner's own GitHub comments still count, though the factory replies with the same login."
  - `skills/jarvis/RUNBOOK.md:163`, review wake description.
- Docs tests that pin this text: `skills/pull-request/pr-review-grouping-docs.test.mjs` (step 4, 6, 8 phrases, ADR 0020, Jarvis table, README), `skills/pull-request/pull-request-docs.test.mjs`, `command-center/lesson-pr-questions-docs.test.mjs` (lesson PR paragraph, "not `prPosted`").
- Code that defines what the worker sees (read only, likely unchanged): `mission-console/watcher.mjs` `summarizeReview` (thread key = thread id + last comment id; skips a thread whose last comment is in `prPosted`), `mission-console/store.mjs` `withdraw-question` (line 55: needs `question` and `detail`) and `answer` (line 54).
- e2e: `e2e/scenarios/merge-in-pr-review-withdraws-question.mjs` is the nearest scenario (a pr-review question withdrawn). A model-choice fix gets no scenario per AGENTS.md ("A bug that only a model's choices show is fixed in the skill that misled it").

### Rules that apply

- AGENTS.md: never name a person in a skill ("the owner"); no comments in source files (comment ratchet); a new or changed rule is traced through every restating file; test gate is `node affected-tests.mjs --e2e`, never `node --test`.
- `skills/ai-sdlc/references/plan-template.md`: "A story that changes only text, such as skills or docs, still gets a red test on the text it adds." So the test-first subagent writes a docs test (pattern: `says`/`omits` in `pr-review-grouping-docs.test.mjs`).
- Owner CLAUDE.md: plain, active, specific wording; no AI-slop phrases.
- Worker brief: never record an answer the owner did not give; a question no longer needed is withdrawn with `withdraw-question`.
- Review feedback is the owner's to decide: never push a fix, reply, or resolve a thread before the owner answered the console question.

### Commands

- Focused: `node --test skills/pull-request/pr-review-grouping-docs.test.mjs skills/pull-request/pull-request-docs.test.mjs command-center/lesson-pr-questions-docs.test.mjs` (focused only; the gate is below).
- Full gate: `node affected-tests.mjs --e2e` (run detached and wait; memory: e2e-gate-exceeds-command-limit).

### Similar earlier changes

- LPRQ-1 (#239, `docs/specs/story/lprq-1-lesson-pr-comments-ask-owner.md`): added the lesson PR paragraph and its docs test; same section, same test style.
- CQL-1 (`docs/specs/story/cql-1-codeql-alert-asked-once.md`) and the grouping test: changed step 4's question rules and every restatement together.
- PRR-1 (`docs/specs/story/prr-1-pr-review-phase.md`) and ADR 0020 introduced PR review, `prPosted`, and the "owner's comments still count" rule.

### Risks

1. Who is "the owner" on the PR. The profile stores only `ownerName`, no GitHub login. ADR 0020 says the factory replies with the owner's login, so the owner's comments and the factory's replies share an author; only `prPosted` (or the lesson PR's `posted`) tells them apart. A workable rule: the owner's login is the one `gh` is signed in as (`gh api user --jq .login`; on Azure DevOps `az account show` user name), and an owner comment is one by that login whose id is not in the posted list. The plan must say how the worker identifies the owner, on both GitHub and Azure DevOps.
2. A thread the owner opened. Read literally, "newest comment is from the owner" also matches a fresh review comment the owner left as a reviewer, which is new feedback, not an answer. The issue's closing line ("A reviewer's own thread stays open until the reviewer resolves it") suggests the skip applies to a reply the owner made in someone else's thread. The planner should settle: skip only when the owner's newest comment follows a comment by someone else (or the thread was not opened by the owner).
3. Resolving. The issue does not say whether the worker resolves an owner-answered thread. "A reviewer's own thread stays open until the reviewer resolves it" reads as: the worker does not resolve it; the reviewer (or the owner) does. Unresolved threads block `pr-ready` (ADR 0020), so a thread left open after the owner answered keeps the story in `ci` until someone resolves it. The planner should ask the owner whether that is intended.
4. "Records the answer as settled by the owner." The worker brief and README line 141 forbid recording an `answer` the owner did not give. `withdraw-question` with a detail such as "settled by the owner on the PR: <thread links>" fits the store and the rule; README line 141 currently limits it to a re-asked question and would need widening. An `answer` event would break the rule.
5. Step 6 only runs when console answers arrive. In the incident, the worker had ended its turn waiting on console answers; ADR 0020 says review observations during `pr-review` never wake Jarvis, so an owner reply on GitHub does not start step 6 by itself. The step 6 re-read helps when some answers arrive or Jarvis settles one; the skill text alone does not remove the need for Jarvis to prompt. The issue scopes the fix to the skill; the planner should state this limit or ask whether a wake is in scope.
6. Partial coverage. A grouped question can cover several threads; the issue says "a question whose threads the owner has answered". The plan should say what happens when the owner answered some but not all of a question's threads (likely: keep the question open).
7. Outside `pr-review`: an owner reply in `ci`/`merge` is a new key and wakes Jarvis (ADR 0020), so a pass may start only to find step 2 skips everything; step 2 then records `activity` and hands off at step 9, which is the existing "nothing left to ask" path.
8. Parallel stories started together (issues 241 to 250). RETRO3-1 (#248, PR descriptions fit Azure DevOps) may edit `skills/pull-request/SKILL.md` Publishing; HWAKE-1 (#241, Hawkeye's wake text) may touch `watcher.mjs`, ADR 0020 or the RUNBOOK review-wake paragraph; REVBUL-1 (#249) edits review skills. Merge origin/main before publishing and grep the changed phrases again.
