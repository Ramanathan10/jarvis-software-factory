# REPLY-33: Pull request replies answer the comment, and a missing reply blocks readiness

Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/33. Branch `story/reply-33-plain-pr-replies`, base `4753862`. Spec: `docs/specs/story/reply-33-plain-pr-replies.md`.

Mode: Standard (owner, `plan-mode`). Touches risky code: yes, it adds saved story state and changes the `pr-ready` gate.

## Problem

PR replies describe the factory's process, are posted before anything is fixed, and the reply saying what changed can be missed: a sent-back thread the fix makes outdated no longer blocks `pr-ready`.

## Settled decisions

1. Standard mode (`plan-mode`).
2. Each `to-build` entry in `threads` carries `thread`, the thread's id. A `return-to-build` from PR review must send `threads`. The store keeps the ids and refuses `pr-ready` until each has our reply (`plan-thread-id`). Issue criterion 7 becomes: records keep working, plus this one field.
3. Planner: "a reply posted after the push" is checked as a reply of ours newer than the newest PR activity Hawkeye had seen at send-back (`review.lastActivityAt`, the host's clock). With none observed, any reply of ours in the thread counts, so the local clock is never used. The store cannot see the push time; the rule that nothing is posted between answer and push covers the gap.
4. Planner: the publisher posts the replies right after `git push`, before `pr-opened`. A CI worker posts any it finds missing.
5. Planner: GrepLoop fixes under the owner's standing instruction, which counts as their answer. Its replies follow the same rule, and how a fix was verified goes in its report, not the reply.

## Design

### skills/pull-request/SKILL.md

New `### Replies` section, the one statement of the rule:

- A reply answers the comment and nothing else: whether we agree, and what changed or why nothing did.
- It never mentions factory stages, skill step numbers, story IDs, console event numbers, handoffs, worker names or the Command Center. A file, function or section the comment is about is fine.
- Nothing is posted in a thread before the owner answers, or between their answer and the push of the fix.
- Right after the push, each thread sent back for a fix gets one reply saying what changed, with the commit link, and is then resolved. CI need not finish. A GitHub conversation comment gets the reply only.
- With no change, the reply says why and is posted after the answer.
- A thread the owner answered on the PR gets no reply.
- Example: "Agreed. If the failure doesn't name a scenario, the publisher now reruns the whole failed command on unchanged `origin/main`. Scenarios added by this pull request are left out. Changed in dbee0fc."

Other places point to it:

- Publishing step 5: after the push, read each thread in `story.prOwed`. Skip one the owner has answered. Post no second reply where ours is already there since `since`. In the rest, reply as Replies says, record each id in `posted`, resolve. Then reply to each sent-back `to-build` entry with no `thread`, which `prOwed` does not hold: read the `return-to-build` events that carry `threads` from the console database, read-only, and skip entries already answered. A sent-back thread that already has our reply since its send-back, is still unresolved and has no later comment is resolved without replying again, also when it has left `prOwed`.
- PR review step 2: a sent-back thread still without a reply after its push gets one as Replies says. One that has it, is still unresolved and has no later comment is resolved without replying again.
- Step 6: replies follow Replies. It keeps the API calls.
- Step 8: post nothing; leave the threads unresolved; send `threads` with the `to-build` entries first, so the cap of 50 cannot drop one, each review thread carrying `thread` (GitHub's thread node id, `PRRT_...`; Azure DevOps's numeric thread id). A finding with no review thread (GitHub conversation comment, review body, rejecting vote) is a `to-build` entry with `author` and `comment` and no `path` or `thread`. On Azure DevOps every comment is a thread, so its `to-build` entry carries `thread` even with no `path`.
- The required-pipeline paragraph: when `pr-ready` is refused for a missing reply, post it unless a reply of ours since its `since` is already there, record `posted`, resolve (resolving without replying again where our reply is there, the thread is unresolved and no later comment follows, also for a `pr-ready` refused for an unresolved thread), release for Jarvis when another thread is unresolved, otherwise stay in the turn until `story.prOwed` is empty and no thread is counted unresolved, record `release-worker` and send `pr-ready` again. The wait is at most ten minutes; after that, or when a reply cannot be posted, record a `question` naming each thread still owed and why.
- Lesson PR paragraph: an answer asking for more than a small fix still becomes a follow-up story internally. The reply says it will be handled separately, linking the tracking issue when one exists.

### skills/greploop/SKILL.md, skills/jarvis/SKILL.md, RUNBOOK.md

GrepLoop step 5 and the PR review row point to Replies. The Jarvis skill's Pull request row and BACKGROUND.md say a `pr-ready` refused for a missing reply staffs a CI worker. The row drops "a reply in every thread the answer covers that it is going back to build". RUNBOOK line 155 keeps "fix nothing before the answer" and points to Replies for replies. Line 206 says a `pr-ready` refused for a missing reply staffs a CI worker to post it.

### mission-console/store.mjs

- `threads`: optional `thread`, only on `to-build`, required there when the entry has a `path`. It must have the host's thread id shape (`PRRT_...` on GitHub, digits on Azure DevOps), so a comment id, key or URL is refused rather than read as a deleted thread. A bad or missing `thread` has its own refusal; the `threads` shape refusal keeps its words, so a recorded one still refuses.
- `return-to-build` from `pr-review`: refused without `threads`. Adds each `thread` to `story.prOwed` with author, path, line and `since` (the observed `lastActivityAt`, read before a conflicting observation is dropped). Records nothing for a PR host Hawkeye does not read. Sending a thread back again replaces its entry.
- `pr-observed`: removes the ids listed in `review.answered`. Such an observation is always recorded, even if identical to the last.
- `pr-ready`: refused while `prOwed` is not empty, naming every thread by `path:line`, author and id, whether or not it is outdated.
- `prOwed` is kept across rebuilds, returns to testing, `replan` and PR review handoffs. Only `review.answered` removes entries.

### mission-console/watcher.mjs

The reader gets the owed list beside `posted` and reports `review.answered`: an owed thread with, after `since`, a comment in `posted`, or the owner's comment in a thread someone else opened. A thread deleted from the PR, once every page was read, also counts. Times, here and for `lastActivityAt`, are compared as parsed instants; with a known `since`, a missing or invalid date does not count. GitHub's query adds `viewerDidAuthor`. Azure DevOps reads `az account show` only when something is owed; if that fails, no comment counts as the owner's.

### evals/replay.mjs

A recorded PR review return without `threads` or `thread`, accepted when captured, still replays. Recorded refusals still refuse.

### Docs

- `docs/adr/0071-a-sent-back-thread-owes-a-reply.md`: new.
- `docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md`: line 16 replaces the going-back reply with the reply after the push; line 19 adds that an owed reply blocks, outdated or not.
- `mission-console/README.md`: the `return-to-build`, `pr-review-start` and `pr-ready` rows say the same.

## Acceptance criteria

1. The `pull-request` skill has one `### Replies` section stating that a reply says whether we agree and what changed or why nothing did.
2. It forbids factory stages, step numbers, story IDs, event numbers, handoffs, worker names and the Command Center in a reply. A docs test checks the list, and that no skill tells a worker to reply "going back to build".
3. No skill posts a reply before the owner answers, or between their answer and the push.
4. Publishing step 5 replies and resolves right after the push, without waiting for CI.
5. A lesson PR reply for separate work links the tracking issue or says it will be handled separately.
6. Steps 2, 6 and 8, the lesson PR paragraph, Publishing step 5, `greploop` and the Jarvis row point to Replies without restating it.
7. `return-to-build`, `threads`, `posted` and `seen` work as before apart from decision 2, and Hawkeye still skips the factory's replies.
8. Tests pinning the old wording are updated.
9. `pr-ready` is refused, naming the thread, while a sent-back thread has no reply, outdated or not, resolved or not. An owner answer on the PR after send-back clears it.
10. Tests cover an outdated thread, one not outdated, and several threads where only some have replies: the refusal names each of the rest. A wrong-shaped id is refused, and an unwatched host owes nothing.
11. A thread sent back a second time owes a new reply; the earlier one does not count.
12. An old recording replays.

## Test level

Unit tests on the store, watcher (GitHub and Azure DevOps) and replay; docs tests on the skills; one e2e scenario, `e2e/scenarios/owed-reply-blocks-ready.mjs`: an outdated sent-back thread refuses `pr-ready` until the reply is observed. Red first: `mission-console/store.test.mjs`, `watcher.test.mjs`, `stage-data.test.mjs`, `evals/replay.test.mjs`, `skills/pull-request/pr-review-replies-docs.test.mjs`. Update the pinned docs tests, `command-center/lesson-pr-questions-docs.test.mjs`, existing e2e scenarios, and `lifecycle-model.mjs` so it sends `threads`, guards `prOwed` and can observe `answered`.

- Focused: `node affected-tests.mjs <test files>`
- Full quick gate: `node affected-tests.mjs`
- Final, in publishing: `node e2e/run.mjs`

## Run decisions

Before and after: none, nothing on a screen changes. Architecture diagram: none, no component is added or rewired.

## Out of scope

- Editing replies already posted.
- Stories already past send-back when this ships: nothing is recorded for them.
- More than 50 threads sent back at once (the existing `threads` cap).
- A mistyped id of the right shape, which reads as a deleted thread.
- Lesson PRs have no readiness gate, so their replies are not enforced.

## Plan critique

One reviewer of the same provider (Claude Sonnet); cross-model sharing is not authorized, so no second provider reviewed the plan. Seven findings, all accepted:

1. A wrong thread id cleared itself: the id's shape is now checked.
2. An unwatched PR host could never become ready: nothing is recorded for it.
3. The local-time fallback could block under clock skew: removed.
4. No wake follows the observation that clears the last reply while a CI worker is assigned (`coordinator.mjs:75-79`): the worker waits in its turn.
5. Background Jarvis had no instruction: BACKGROUND.md and the Pull request row added.
6. The publisher could reply twice or over an owner's answer: it reads each thread first.
7. The 50-entry cap could drop sent-back threads: they are listed first.

## Context pack

Base: `origin/main` 4753862. Work item: https://github.com/Ramanathan10/jarvis-software-factory/issues/33

### Files and entry points

Skill text that states how a thread is answered:

- `skills/pull-request/SKILL.md:20` GrepLoop replies and `posted`.
- `skills/pull-request/SKILL.md:33` Publishing step 5 is `git push`, the story PR's only push. Nothing replies there today.
- `skills/pull-request/SKILL.md:41` PR review step 2: on a later pass, reply to a sent-back thread with what the rebuild changed.
- `skills/pull-request/SKILL.md:44-47` steps 5 to 8. Step 6 holds the reply and resolve calls (GitHub and Azure DevOps). Step 8 posts "going back to build".
- `skills/pull-request/SKILL.md:50` lesson PR: "becomes a follow-up story" (twice).
- `skills/greploop/SKILL.md:18` its own reply wording and timing.
- `skills/jarvis/SKILL.md:82` PR review row restates the reply rule.
- `skills/jarvis/RUNBOOK.md:155` no reply before the owner answers. `:206` what a CI worker does when `pr-ready` is refused.
- `skills/jarvis/BACKGROUND.md:14` review wakes.
- `mission-console/README.md:154,158,164` event fields, PR review summary, `pr-ready`.
- `docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md:16,19` going-back reply; outdated threads do not block.

Code:

- `mission-console/watcher.mjs:66-109` `summarizeReview`: drops resolved and outdated threads from `items`, and any thread whose newest comment is in `posted`. `unresolved` counts only threads not outdated (`:99`).
- `mission-console/watcher.mjs:111-132` GraphQL query: threads carry `id isResolved isOutdated path line comments(last: 100)`. No `viewerDidAuthor` yet.
- `mission-console/watcher.mjs:247-278` `summarizeAzureReview`: no outdated flag; no owner identity.
- `mission-console/watcher.mjs:334-366` `watchOnce` passes `posted` to the reader.
- `mission-console/store.mjs:217-232` `reviewOf` copies named review fields only; a new field must be added here.
- `mission-console/store.mjs:280-338` `observePr` records only a changed observation.
- `mission-console/store.mjs:390-398` `threadsOf`: fields `author, path, line, comment, outcome, commit`. No thread id. `threads` is optional.
- `mission-console/store.mjs:694-710` `return-to-build`: marks `seen`, records no per-thread state.
- `mission-console/store.mjs:788-812` `pr-ready` gate: refuses on `review.unresolved`, so an outdated sent-back thread passes.
- `mission-console/store.mjs:969` `watchTargets`.
- `mission-console/store.mjs:701` drops a conflicting observation on return from PR review.
- `mission-console/store.mjs:778-788` accepts PR hosts Hawkeye does not read (`watcher.mjs:344`).
- `command-center/coordinator.mjs:75-79`: a `pr-observed` on a story with an assigned worker wakes Jarvis only for feedback, conflict, failure, merge or close.
- `skills/jarvis/BACKGROUND.md:15-19` and the `skills/jarvis/SKILL.md:81` row list the `pr-ready` refusals Jarvis handles.
- `evals/replay.mjs:37-80` replays each request through `store.record`, so a new refusal breaks old recordings.

### Rules that apply

- `AGENTS.md`: no source comments; `node affected-tests.mjs` before committing; store changes are checked by the lifecycle model; replayed recordings must still load (`evals/replay.mjs`); a phase-ending change is traced through every file that restates it; a changed HTTP-guard adds an e2e scenario (none here).
- `AGENTS.md`: the event's kept text is read elsewhere (`git grep -n "event.detail"`).
- Team rule (profile): "Reply to every pull request comment before resolving it."
- No gate or check mismatch found between `AGENTS.md` and the profile.

### Commands

- `test`: `node affected-tests.mjs`; named files: `node affected-tests.mjs <test file ...>`.
- `secrets`: `gitleaks git --no-banner --log-opts=origin/main..HEAD`
- `mutation`: `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`
- Final check "End-to-end": `node e2e/run.mjs`. Required pipeline: Tests.

### Similar earlier changes

- OWNANS-1 (`docs/specs/story/ownans-1-pr-review-skips-owner-answered-threads.md`): owner-answered threads.
- PRR-1, GSTAGE-1: PR review phase and return to build.
- MRGQ-1: questions kept across merge.

Tests that pin current wording:

- `skills/pull-request/final-gate-docs.test.mjs:83-84,181` step 6.
- `skills/pull-request/pr-review-grouping-docs.test.mjs:35-57` steps 6 and 8, Jarvis row.
- `skills/pull-request/pr-review-owner-answered-docs.test.mjs:35,41,58` steps 2 and 6.
- `command-center/lesson-pr-questions-docs.test.mjs:46-50` "becomes a follow-up story".
- `mission-console/stage-data.test.mjs:181-230` `threads` shape and its refusal message.

### Risks

- The store cannot tell today which threads were sent back: `threads` has no thread id, and `seen` omits threads already outdated when read.
- A story already past its send-back when this ships has nothing recorded, so the new refusal does not apply to it.
- `threads` is capped at 50 entries.
- GitHub GraphQL `PullRequestReviewComment.viewerDidAuthor` and `createdAt` exist (checked by schema introspection).
- Unverified: `az account show` `user.name` matches a thread comment's `author.uniqueName` (source: `skills/pull-request/SKILL.md:41`).
