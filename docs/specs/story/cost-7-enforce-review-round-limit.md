# COST-7: Review cannot send a story back past the round limit without the owner's answer

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/7. Branch `story/cost-7-enforce-review-round-limit`, base `b78218a`. Spec: `docs/specs/story/cost-7-enforce-review-round-limit.md`.

## Problem

Review is about 25% of a story's cost, and each return adds a round. The profile limits returns (`reviewRoundLimit`, default 3), but only skill text applies the limit: the store accepts any number. Nine of 123 stories went past 3 returns, and two of those returns had no answer from the owner about the limit.

PR #11 made later rounds review only the fix. A returned story also merges main when main has moved, so the range it reviews still includes other stories' merged commits.

## Settled decisions

1. At the limit, only the owner's answer to a question marked `reviewLimit: true` allows another return from review. The mark works in any phase, and the answer must come after the last return from review. The store does not read which option was chosen (`cost7-limit-unlock`).
2. One answer allows one more return (`cost7-unlock-length`).
3. The count runs for the whole story, through a replan and a return from PR review (`cost7-count-reset`).
4. The console command and the Command Center service read the limit from the profile and pass it to the store. The store never opens the profile (`cost7-limit-source`).
5. A profile that cannot be read, or whose limit is not a whole number from 1 to 5, refuses a return from review and names the problem. Other events still record. No profile, or no limit in it, means 3 (`cost7-broken-profile`).
6. The reviewer of a fix leaves out commits that came from main. A test pins that rule and PR #11's (`cost7-fix-only-merges`).
7. The profile's test command stays. `CONTRIBUTING.md:24` is left as it is (`cost7-gate-mismatch`).
8. No before and after (`cost7-before-after`) and no architecture diagram (`cost7-diagram`).
9. Settled by the planner without asking: an answer counts only for the findings it was asked about. A review `handoff` uses up an unused answer, and an accepted return or `handoff` from review takes the mark off any marked question still open. Otherwise an old answer, or a late one, would silently allow a return over findings the owner never saw.
10. Settled by the planner without asking: a replan keeps an unused answer, because the count also carries on.

## Design

### `mission-console/profile.mjs`

Add `reviewRoundLimit(env)`, built on `readProfile`. It returns 3 with no profile or no `reviewRoundLimit` field, the value when it is a whole number from 1 to 5, and otherwise throws an error naming the profile's path and the field.

### `mission-console/store.mjs`

- `openStore(path, { reviewRoundLimit } = {})` takes a function that returns the limit. A store opened without it enforces no limit, as tests, the demo and the lifecycle model do.
- `question` takes `reviewLimit`, which can only be `true`, and keeps it on the question.
- `answer` to a marked question sets `story.reviewLimitAnswer` to the question's ID.
- `return-to-build` from `review` calls the function. When it throws, the event is refused (409) with the reason. When `reviewRounds` is at or past the limit and `reviewLimitAnswer` is not set, it is refused (409): "Returns from review: 3. The review round limit is 3. While still assigned, ask the owner a question with reviewLimit: true that lists the findings. One answer allows one more return."
- An accepted `return-to-build` from `review`, and a `handoff` from `review`, clear `reviewLimitAnswer` and take the mark off marked questions still open. Those questions stay open and can be answered, but no longer allow a return. Nothing else clears either.

The limit is checked before the assigned-worker check, so a reviewer who tries at the limit is told while it can still ask and receive the answer.

### `mission-console/jarvis.mjs` and `command-center/console-service.mjs`

Both pass the function to `openStore`; the service uses its own `home`. The profile is read at each return from review, so a changed limit applies to the next one. `serve` in `jarvis.mjs` opens the store the same way.

### `mission-console/lifecycle-model.mjs`

List `reviewLimitAnswer` in `unguarded`, beside `reviewRounds`. The model opens the store without a limit, so it gains no states and does not cover this refusal; the store tests do. `verify-story-lifecycle/SKILL.md:51` allows a field there only when no check reads it, so it gains the exception in criterion 15. ADR 0061 records why.

### Skills and docs

Wording is in criteria 10 to 15. The other places that state the limit (`skills/ai-sdlc-setup/SKILL.md:57`, `profile.schema.json:16`, `README.md:122`) stay true and do not change. `BACKGROUND.md` and `skills/pull-request/SKILL.md` do not state it. After every rebase, grep again for "round limit" and "review cap", because COST-8 may move these sections.

### Who acts at the limit

- **Reviewer, still assigned:** asks the marked question and ends the turn. The answer resumes the same session, which releases, then returns the story or hands off as the owner chose.
- **Reviewer, already released:** asks the same question. The answer wakes Jarvis, which staffs a reviewer to act on it.
- **Jarvis, in chat or background:** gets the same refusal, and asks the same question.
- **A story already past the limit when this ships:** needs one marked answer before its next return from review.

## Acceptance criteria

1. With limit 3, three returns from review are accepted and count 1 to 3. The fourth is refused with the text above, and the story, its events and its revision do not change.
2. After the owner answers a marked question, the fourth return is accepted and counts 4. The fifth is refused until another marked question is answered.
3. These do not allow the return: an answer to an unmarked question, an open marked question, a withdrawn marked question, a marked answer given before the last return from review, and a marked question asked before that return but answered after it.
4. A marked question answered in `building`, `testing`, `gates` or `mutation` after the last return allows the next return from review. So does one answered before a `replan`.
5. A `handoff` from `review` uses up an unused marked answer: when the story comes back to review at the limit, the next return is refused. The same holds when a marked question was still open at that `handoff` and is answered later.
6. The count carries on after `replan` and after a return from `pr-review`. Returns from `gates`, `comparison`, `publishing`, `ci`, `merge` and `pr-review` are accepted at the limit and use up no answer.
7. A return refused only because a worker is still assigned does not use up the answer.
8. `reviewLimit` with any value other than `true` is refused, and a question without it is recorded as before.
9. Through both the console command and the service: no profile, and a profile without the field, mean 3. A limit of 1 refuses the second return. A changed limit applies to the next return. Broken JSON, and a limit of `null`, `"3"`, `0`, `6` or `2.5`, refuse a return from review with a message naming the profile's path, while a `handoff` from review and an `activity` still record.
10. `skills/ai-sdlc/SKILL.md`, section 5, replaces "so compare it with the limit before recording a verdict with findings" with: "so compare it with the limit before recording a verdict with findings. At the limit, ask before you release, with `reviewLimit: true` on the `question`: the store refuses another return from review until the owner answers it, and one answer allows one more return."
11. The same section adds, after the sentence on what a later round reviews: "Leave out commits a merge brought in from the default branch, but review how its conflicts were resolved: `git log --first-parent --remerge-diff -p <last reviewed head>..HEAD` shows both."
12. `skills/jarvis/SKILL.md`, row 5, says: "a `question` marked as the round-limit question when the review reaches the profile's review round limit, or a plain one when it otherwise escalates to the owner". It adds no other backticked word.
13. `skills/jarvis/RUNBOOK.md`, the worker's release rule, allows the return "while `story.reviewRounds` is below the profile's review round limit, or at it once the owner has answered a `question` with `reviewLimit: true` since the last return (until then the reviewer asks that question instead, before releasing)", and `return-to-testing-docs.test.mjs` pins the new text.
14. `mission-console/README.md` describes `reviewLimit: true` in the `question` row. The `return-to-build` row says: "the limit is the profile's `reviewRoundLimit`, and at it the store refuses another review return until the owner answers a `question` with `reviewLimit: true`; one answer allows one more return". Line 185's "A review cap escalation is a normal `question` event with the round counter in `detail`." becomes "A review round limit escalation is a `question` with `reviewLimit: true`."
15. `.agents/skills/verify-story-lifecycle/SKILL.md:51` adds: "The exception is a field read only by a check that needs a store option the model does not pass, such as the review round limit: it stays in `unguarded`, and store tests cover the check." ADR 0061 records the decision, with its row in `docs/adr/README.md`. `e2e/README.md` lists the new scenario.
16. The new scenario passes on Claude Code and Codex: with the limit at 1 and one return counted, a reviewer's `return-to-build` is refused, its marked question is answered in the console, the same session resumes and returns the story, and the count is 2.

## Test level

Store and command tests hold the rule; one end-to-end scenario shows the refusal, the owner's answer and the resumed reviewer working across processes. No page changes, so no layout test.

Write first, by a separate test author:

- `mission-console/store.test.mjs`: criteria 1 to 8, and `reviewLimit` in `ownFields`.
- `mission-console/profile.test.mjs`: `reviewRoundLimit`. Reach the new export through a namespace import, so the existing tests still load on the base.
- `mission-console/jarvis.test.mjs` and `command-center/console-service.test.mjs`: criterion 9.
- `skills/ai-sdlc/review-round-limit-docs.test.mjs`: criteria 10 to 12, 14 and 15, that the old line 185 sentence is gone, and PR #11's sentence on what a later round reviews.
- `skills/ai-sdlc/return-to-testing-docs.test.mjs`: update line 41 for criterion 13.
- `e2e/scenarios/review-past-limit-needs-owner.mjs`: criterion 16. On the base it fails at the refused step.

These pass on the base because it enforces no limit, so list them as regression tests and show each failing by breaking the finished code or text by hand: criterion 6, criterion 8's question without the field, criterion 9's events that still record, and PR #11's sentence.

Commands:

- Focused: `node --test mission-console/store.test.mjs mission-console/stage-data.test.mjs mission-console/jarvis.test.mjs mission-console/profile.test.mjs command-center/console-service.test.mjs skills/ai-sdlc/return-to-testing-docs.test.mjs skills/ai-sdlc/review-round-limit-docs.test.mjs`
- Gates: the profile's `test` (`node affected-tests.mjs`, which runs the lifecycle model for this change), `secrets` and `mutation`.
- Final check in publishing, narrowed because the Tests pipeline runs the whole suite: `node e2e/run.mjs review-past-limit-needs-owner story-to-pull-request`

## Run decisions

Before and after: none. Architecture diagram: none.

## Out of scope

- Proving who recorded an answer. The store accepts an `answer` from any writer, as it does today.
- Holding the last reviewed head in a field. It stays in each verdict's text.
- Showing the limit in the dashboard, and any new report. Rounds and review cost per story come from data that already exists. Most past returns over the limit were the owner's choice, so expect most of the saving from PR #11, not from this refusal.
- Splitting the skills by phase, which COST-8 owns.
- `CONTRIBUTING.md:24`.

## Plan critique

One reviewer from the authorized provider read the plan against the code. No second provider reviewed it, because the profile does not authorize one. `skills/ai-sdlc/SKILL.md:79` still asks for two seats in that case, while its Plan critique section, changed by PR #11, asks for one; this plan followed PR #11.

Five findings, each checked against the code and accepted:

- The new runbook wording still forbade a return after the owner's answer. Criterion 13 now allows it.
- `mission-console/README.md:185` also states the rule, as a "review cap". Criterion 14 now covers it.
- `verify-story-lifecycle/SKILL.md:51` forbade the new field's place in the model. Criterion 15 adds the exception.
- A marked question left open could allow a return about later findings. Decision 9 and criteria 3 and 5 close that.
- Some tests pass on the base. The Test level now lists them.

## Context pack

### Files and entry points

**The split Jarvis described is right.**

- Done by PR #11 (`76af3f4`), text only: `skills/ai-sdlc/SKILL.md:157` says the first round reviews the story against its base; a later round reviews the commits since the head the last round reviewed and checks each listed finding; a rebased branch or an unknown head means the base again. No test pins those sentences: `owner-answer-recheck-docs.test.mjs:8` pins only the text beside them.
- Not done: nothing in code reads the limit. `mission-console/store.mjs:651-663` (`return-to-build`) adds 1 to `story.reviewRounds` when the phase is `review` and accepts any count.

Probe, throwaway store on the base commit:

| Step | Result |
|---|---|
| Six returns from review in a row | All accepted, `reviewRounds` 1 to 6 |
| A return from review with a question still open | Accepted, `reviewRounds` 7 |
| `replan` afterwards | `reviewRounds` stays 7. No event resets it |

**Where the limit lives**

- `skills/ai-sdlc-setup/assets/profile.schema.json:16`: machine-wide `reviewRoundLimit`, 1 to 5, "How many times review may return a story to build before the owner is asked how to proceed. Default: 3."
- `skills/ai-sdlc-setup/scripts/preflight.mjs:354`: the only place that applies the default (`?? 3`). There is no per-repository value.
- `mission-console/profile.mjs`: `readProfile(env)`, the shared reader. It returns `undefined` with no profile and throws a plain `Error`, not `InputError`, on an unreadable or invalid one. Used by `adapters/harnesses.mjs` and `readiness-sync/check-story.mjs`; no file under `mission-console` calls it yet.

**Code a guard would touch**

- `mission-console/store.mjs`: `apply` (386), `return-to-build` (651), `addQuestion` (130), `answerQuestion` (150), `withdrawQuestion` (165), `eventFields` (49), `openStore(path)` (789). `apply` receives only the story, the event and the time, so it has no limit today. Questions store no time or round, so "answered since the last return" cannot be read from story state; it needs a new field or a read of the events table.
- `mission-console/jarvis.mjs:149,173-176`: `record`. On the harnesses driven from the command line, every worker's and Jarvis's write goes through this process, started fresh each time.
- `command-center/console-service.mjs:77`: the service's `openStore`, for owner decisions and the supervisor's own events. In the GitHub Copilot app, `record_event` (`adapters/copilot/extension.mjs:103`) also records through this store, so a review return can arrive here and the limit must reach it too.
- `mission-console/lifecycle-model.mjs:15-16`: `reviewRounds` is listed in `unguarded`.
- Display only: `mission-console/console.mjs:237`, `command-center/ui/app.js:1509,1614`. They show the round, never the limit.
- `e2e/scripted.mjs`: scripted workers record through the real CLI, with the rig's `AI_SDLC_HOME`. `e2e/scenarios/story-to-pull-request.mjs:63` exports `writeProfile`, which sets the limit to 2.

**Every statement of the round-limit rule** (all must agree after the change)

- `skills/ai-sdlc/SKILL.md:157` (the rule), also 41 and 75 (named as a profile setting)
- `skills/jarvis/SKILL.md:76` (phase table, row 5)
- `skills/jarvis/RUNBOOK.md:149` (worker kickoff rules), pinned word for word by `skills/ai-sdlc/return-to-testing-docs.test.mjs:41`
- `mission-console/README.md:152` ("each review return counts a round ... the limit is the profile's `reviewRoundLimit`")
- `skills/ai-sdlc-setup/SKILL.md:57`, `profile.schema.json:16`, `README.md:122`
- `mission-console/README.md:185` ("A review cap escalation is a normal `question` event with the round counter in `detail`"): the same rule under the word "cap", so grep for both words
- `skills/jarvis/BACKGROUND.md:11` says what a review handoff needs; it does not mention the limit.
- `skills/adversarial-code-review/SKILL.md:141` is a different rule: revision rounds among reviewers inside one review.

**What the history shows** (read-only query of the local story database, 123 stories)

Nine stories passed 3 returns: five reached 4, two reached 5 (GSTAGE-1, WAKEFR-1) and two reached 6 (LPR-1, BLAUNCH-1). Between them they made 15 returns past the limit:

- 13 followed an owner's answer about those findings or another round.
- 2 had no question about the limit first: round 4 of GSTAGE-1 and round 4 of WAKEFR-1. Those are the breaches a guard should have stopped. WAKEFR-1 did have an owner answer between returns 3 and 4, on a design point (`wakefr-card-wake`), so a guard that accepts any answer would have let it through.
- The question was often asked after the return that reached the limit, in `building` or `gates`, not in `review` (RETRO-1, TIME-1, LPRQ-1, MUTINC-1, WAKEFR-1). A guard that accepts only an answer given in `review` would refuse that pattern.
- Some answers said "fix, no further review" (TIME-1, LPRQ-1, MUTINC-1, WAKEFR-1).

So the guard closes a real hole but will save little by itself; most rounds past 3 were the owner's choice. PR #11 carries most of the expected saving.

**Decisions the planner had to settle** (all settled; the answers are in the spec's Settled decisions)

1. What lifts the refusal at the limit: any owner answer since the last review return, or an answer to a marked question (the way `comparison: true` marks one). A marked question needs a new field and is precise; "any answer" lets an unrelated answer through.
2. Whether one answer allows one more return or lifts the limit for the story.
3. Whether the count carries on after `replan` and after a return from `pr-review`, as today, or starts again.
4. Where the limit enters: read in `jarvis.mjs record` and `console-service.mjs` and passed to the store, or read by the store itself. Reading it in the store makes every store test depend on the machine's own profile unless each sets `AI_SDLC_HOME`; `store.test.mjs` and `stage-data.test.mjs` do not.
5. What happens with no profile (3 is the documented default) and with a broken one (refuse, or fall back to 3).

### Rules that apply

- `AGENTS.md` is the only agent instruction file; there is no `CLAUDE.md`, `.cursor/rules` or `.github/copilot-instructions.md`. `CONTRIBUTING.md` points to it.
- Team rule from the profile: reply to every pull request comment before resolving it.
- Gate mismatch: `CONTRIBUTING.md:24` gives `node --test` as the initial test after cloning; the profile's `test` gate is `node affected-tests.mjs`. `CONTRIBUTING.md:27` and `AGENTS.md:25` name `node affected-tests.mjs` for the pre-commit run, which agrees with the profile. No other mismatch found.
- `AGENTS.md:25`: `node affected-tests.mjs`, never `node --test`, as the quick gate; run it in the background when it can outlast the harness's command limit. `node e2e/run.mjs` runs in publishing.
- `AGENTS.md`: a change to `store.mjs` is checked by the lifecycle model, which `affected-tests.mjs` already runs. Do not run it again on its own.
- `AGENTS.md`: when the store starts refusing an event it accepted, grep every writer of that event after every rebase, not only at the start.
- `AGENTS.md`: a change to how a phase ends is traced through the story worker, chat Jarvis and background Jarvis on each harness, and these change together where they restate it: `skills/ai-sdlc/SKILL.md`, `skills/pull-request/SKILL.md`, `skills/jarvis/SKILL.md`, `RUNBOOK.md`, `BACKGROUND.md`, `mission-console/README.md`, `e2e/README.md`, `.agents/skills/verify-story-lifecycle/SKILL.md`.
- `AGENTS.md`: a bug found in a live story gets an e2e scenario that fails without the fix, listed in `e2e/README.md`.
- `AGENTS.md`: an event's `phase` is the phase after the event, so a counted return carries `building`. Tests that check a write "changes nothing else" ignore `events`, `revision` and `updatedAt`.
- The store stays harness-neutral. Source files carry no comments (`comment-ratchet.json`); reasons go in an ADR. The next free ADR number is 0061 (main took 0060 after the scout), and `docs/adr/README.md` needs its row (`adr-index.test.mjs`).
- A new event field goes in `eventFields`, in the README event table, and in `ownFields` in `store.test.mjs` (near line 3578) (ADR 0046).
- No owner, organization or people names in tracked files (`private-details.test.mjs`).
- Skills say "the owner".

### Commands

- Focused: `node --test mission-console/store.test.mjs mission-console/stage-data.test.mjs mission-console/jarvis.test.mjs mission-console/profile.test.mjs skills/ai-sdlc/return-to-testing-docs.test.mjs`. On the base: 314 passed, 0 failed, 17 s.
- `test` gate: `node affected-tests.mjs`. A change to `store.mjs` makes it run the lifecycle model, half an hour or more.
- `secrets` gate: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation` gate: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Declined gates: lint, typecheck, build, dependencies, static analysis. No quick checks.
- Final check: `node e2e/run.mjs`. Required pipeline: Tests (`node --test` with `SF_MODEL_CHECK=1`, then `node e2e/run.mjs`, on Windows, macOS and Ubuntu).
- Preflight passes with no warnings. Cross-model review is not authorized. Implementation level full; review round limit 3; before-and-after and diagram are both `ask`.

### Similar earlier changes

- `pr-opened` refused while a planned diagram is undrawn: `store.mjs:712`, scenario `e2e/scenarios/pr-opened-needs-planned-diagram.mjs`. The closest pattern: a skill rule became a store refusal whose message names the next event.
- Comparison acceptance: a `question` with `comparison: true`, `story.comparisonDecision`, and a handoff refused until the owner answers (`store.mjs:139-145,161,574-578`). The closest pattern for a marked question.
- ADR 0046 (unknown fields refused), ADR 0048 (withdrawn questions, and the model's state budget), ADR 0054 (review rounds are numbered by the `return-to-build` events).
- `docs/specs/story/gcon-1-contract-change-tests-not-stall-gates.md` added `return-to-testing`, with the test "return-to-testing keeps the review round count and counts none of its own" (`store.test.mjs:3361`).

### Risks

- **Overlap with COST-8** (splitting the lifecycle skills by phase, running now). Both are likely to change `skills/ai-sdlc/SKILL.md` (section 5), `skills/jarvis/SKILL.md`, `skills/jarvis/RUNBOOK.md` and `skills/ai-sdlc/return-to-testing-docs.test.mjs`; possibly `skills/jarvis/BACKGROUND.md`, `skills/pull-request/SKILL.md`, `AGENTS.md` and `e2e/README.md`. COST-8 may also change `command-center/serve.mjs` (the test author's kickoff names skill sections); COST-7 need not. `mission-console/*` code is COST-7's alone as far as the briefs show. Keep COST-7's skill edits to a few sentences. Whichever lands second greps for the moved text after rebasing.
- **Lifecycle model size.** `explore` stops at 600,000 states and the test file says the model explores "about 600,000". ADR 0048 records it once sat 147 states under its limit. If the model covered a guard that reads `reviewRounds`, the field would move to `guarded` and even one boolean carried through later phases could overflow the limit. The plan passes the limit to the store as an option the model leaves out: it adds no states, the model does not cover the guard, and store tests must. `.agents/skills/verify-story-lifecycle/SKILL.md:51` allows `unguarded` only for a field no check reads, so it needs the exception the spec adds. Unverified: the current exact count (source: `lifecycle-model.test.mjs` and ADR 0048; measuring takes about half an hour).
- **"Fix only" can still grow to more than the fix.** Phase 3 has a story returned from review take the default branch when it moved. The repository allows merge commits (checked with the GitHub API), so the branch merges and "the commits since the last reviewed head" then include main's commits; the skill does not say to leave them out. On a repository without merge commits it rebases, and the reviewer reads the whole story again. This is a gap in the PR #11 half; the owner chose to close it here. Probed with git 2.55 in a throwaway repository: after a conflicting merge of main and a later fix, `git log --first-parent --remerge-diff -p <head>..HEAD` showed the fix and the conflict resolution and left out main's other file, while `git diff <head>..HEAD` included it.
- **The last reviewed head is only prose.** The rule relies on each verdict naming its head in `detail`; no field holds it and the store does not check. A verdict without it falls back to a full review.
- **The refusal must leave a way out.** `return-to-build` needs `release-worker` first, so a reviewer refused at the limit may have already released, and a `question` then has no worker for the answer to reach; Jarvis would have to staff review again. The message and the skill must fix the order: check the count and ask while still assigned.
- **Stories already past the limit** when this ships must be able to continue after an owner answer.
- **The guard does not check who answers.** `jarvis.mjs record` accepts an `answer` from any caller. It stops an oversight, not a worker that answers for the owner.
- **When it takes effect.** Command-line workers run the CLI from the Command Center checkout, so the guard applies once that checkout is updated; the running daemon keeps its old code until it restarts, and the GitHub Copilot app until its extension is reinstalled.
- **Measuring.** The baseline is 62M tokens and $27.50 per story, review about 25% of spend. PR #11 and this story land close together, so rounds and review cost per story cannot separate the two.
