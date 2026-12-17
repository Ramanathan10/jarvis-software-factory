# RBMG-1: The PR watcher sees when Rebase and merge would conflict and names the safe merge method

Work item: #167. Branch `story/rbmg-1-watcher-sees-rebase-conflict`, base `250be05`. Spec: `docs/specs/story/rbmg-1-watcher-sees-rebase-conflict.md`.

## Problem

Hawkeye reads only GitHub's `mergeable` and `mergeStateStatus`, which answer for an ordinary merge commit. This repository allows only Squash and Rebase merges. A branch that took main in a merge commit is clean for a merge and a squash but conflicts under Rebase and merge, because a rebase drops the merge commit. The owner saw conflicts the card did not show and reported them twice. Each report sent the story back through build, gates, review and publishing, although Squash and merge was clean.

## Reproduction

`sh ~/.ai-sdlc/stories/RBMG-1/repro.sh`, run on main `ac07f5d`; `watcher.mjs` is unchanged on `250be05`. In a throwaway repository, main and the story both add ADR 0002 to `README.md`, and the story resolves the clash in a merge commit:

1. `git merge-tree --write-tree main story` (what `mergeable` answers): clean.
2. `git merge --squash story` onto main: clean.
3. `git rebase main` from story: CONFLICT in `README.md`.
4. `summarizePr({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ... })` returns `merge: "clean"` and nothing about rebase.

## Root cause

`mission-console/watcher.mjs:43-45` derives `merge` only from `mergeable` and `mergeStateStatus`. `gh pr view --json` has no rebase field, and the review query (`watcher.mjs:100-111`) reads neither `canBeRebased` nor the repository's allowed merge methods. `mission-console/store.mjs` `observePr` (145-191) builds the stored observation from known fields only (line 180), so a new field would be dropped.

## Settled decisions

1. (rbmg-1-wake) When Rebase and merge would conflict but another allowed method is clean, only label it: the card and the `pr-observed` detail say "Rebase and merge would conflict: use Squash and merge" ("use a merge commit" when squash is off and merge commits are on). Nothing wakes Jarvis and `pr-ready` is allowed. When Rebase and merge is the only allowed method, it is a merge conflict: `merge: 'conflicting'`, with today's wake and `pr-ready` refusal.
2. (rbmg-1-store) A separate field: `merge` stays GitHub's merge answer, and the observation gains `rebase` (`conflicting` or `clean`) with `safe: 'squash'` or `safe: 'merge'` beside `conflicting`, the method to name. The planner added the explicit `clean` after the plan critique, so a same-head read can clear a stored conflict.
3. (rbmg-1-e2e) The e2e gh stand-in answers `gh api graphql` for the watcher's review query from `pulls.json`, and the new scenario reads the PR through `readGitHubPr`.
4. (rbmg-1-docs) Jarvis's guidance describes the new card text and keeps the by-hand merge-method check as a fallback.
5. (rbmg-1-scope) Conflict resolution (Publishing step 3, the "merge origin/main and resolve the conflict" return) stays as it is.
6. Settled without asking: `canBeRebased` is read only on an open PR whose `merge` is `clean` or `behind`. GitHub reports `canBeRebased: false` on every merged PR (#144-#190) and while `mergeable` is `UNKNOWN`, so it is ignored there. The plan assumes GitHub has finished computing `canBeRebased` once `mergeable` is known; nobody has verified this on a fresh push. If it lags, a rebase-only repository could see a false conflict for one sweep.
7. Settled without asking: the new fields go into the one GraphQL query the watcher already sends. `canBeRebased` and the `*MergeAllowed` fields are generally available on github.com. An old GitHub Enterprise Server that rejects them would fail the whole review read for that PR, as any unknown field would today. No such host is in use.

## Fix

### mission-console/watcher.mjs

- The review query also reads `repository { mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed }` and `pullRequest { canBeRebased }`, in the one `gh api graphql` call it already makes.
- `reviewQuery` is exported so the stand-in's test can send the exact argument list.
- A new exported `rebaseOf(checks, repository, canBeRebased)` returns the fields to add. It answers only when the PR is open, `merge` is `clean` or `behind`, and the three flags and `canBeRebased` are booleans; otherwise it returns `{}` (no answer). With an answer: rebase not allowed or `canBeRebased` true gives `{ rebase: 'clean' }`; `canBeRebased` false with squash allowed gives `{ rebase: 'conflicting', safe: 'squash' }`; else with merge commits allowed `{ rebase: 'conflicting', safe: 'merge' }`; else `{ merge: 'conflicting' }` (rebase is the only method).
- `readGitHubPr` spreads that answer over its result. `summarizePr` and the Azure DevOps path are unchanged.

### mission-console/store.mjs

`observePr`: accepts `rebase` (absent, `conflicting` or `clean`) and `safe` (`squash` or `merge`, present exactly when `rebase` is `conflicting`). It keeps the previous `rebase` and `safe` only on a same-head read that carries neither `merge` nor `rebase`; a read that carries `merge` but no `rebase` (for example a merge conflict) drops them, so "use Squash and merge" never sits beside "Merge conflict with main". It drops them on a new head that does not report them and on a merged or closed PR, compares them in the unchanged check, stores them, and adds " · Rebase and merge would conflict: use Squash and merge" (or "use a merge commit") to the detail when `rebase` is `conflicting` and `merge` is not. `rebase` sets no `conflict`, no wake and no `pr-ready` refusal. Routes out: `return-to-build` from ci or merge deletes the observation (line 454), so `rebase` goes with it; from pr-review and on `replan` the observation is deleted only when `merge` is `conflicting` (457, 473), so a rebase-only observation is kept until the next head's read replaces it. Lesson PR observations go through the same code and keep the field; `lessonState` is unchanged.

### mission-console/console.mjs and command-center/ui/app.js

`console.mjs:92` and `app.js` `reviewState` (line 360) add "Rebase and merge would conflict: use Squash and merge" (or "use a merge commit") beside "Behind main", styled like it (no alert, class `earlier`).

### e2e/gh-stand-in.mjs and e2e/scenarios/rebase-conflict-on-ready-pr.mjs

- The stand-in answers `gh api graphql` when its `query=` argument contains both `pullRequest(number: $number)` and `reviewThreads(`, so it needs no import from the watcher and still answers the watcher on `250be05`. It reads the `key=value` pairs after `-f` and `-F` from the raw arguments, because the shared `parse` reads `-f` as `--fill` and `-F` as `--body-file`. It answers from the PR in `pulls.json` matched by `number=`: `createdAt`, empty reviews, threads and comments, `canBeRebased` (default true), and the repository's three flags from optional `pulls.json` fields (defaults: merge commits off, squash and rebase on). Any other `gh api` call is refused as today.
- The scenario, modelled on `conflict-on-ready-pr`, reads through `readGitHubPr` with the stand-in as its runner. A PR that is clean but not rebaseable in a squash-and-rebase repository shows the label, wakes nobody, and its `pr-ready` is accepted. Turning `canBeRebased` true on the same head clears the label. The same PR in a rebase-only repository wakes Jarvis with `conflict: true`; the scenario checks the wake only and does not claim a return to build fixes it.

### Docs

- `skills/jarvis/RUNBOOK.md:137` and `skills/jarvis/BACKGROUND.md:12`, after "staff the implementer": "A `pr-observed` that says Rebase and merge would conflict is not a merge conflict and does not wake you: when the owner asks, tell them to use the method it names." The by-hand rule that follows stays, reworded to begin "When the owner reports conflicts that Hawkeye did not observe and the PR's `mergeable` is clean, which happens while GitHub is still computing ...".
- `mission-console/README.md:38`: "It reads mergeability from GitHub's `mergeable` and `mergeStateStatus`, and whether Rebase and merge would conflict from `canBeRebased` and the repository's allowed merge methods, ...".
- `mission-console/README.md:162` (`pr-observed`): "On an open GitHub PR that merges cleanly, the observation may also carry `rebase`: `clean`, or `conflicting` with `safe` (`squash` or `merge`); the card says \"Rebase and merge would conflict: use Squash and merge\", with no wake and no block. A repository that allows only Rebase and merge reports it as `merge: conflicting`."
- `skills/jarvis/SKILL.md:77` (phase 8 row), after "staff the implementer", in plain words with no backticks, since backticked words in that table are read as store events: "a Hawkeye observation that says Rebase and merge would conflict is not a merge conflict: tell the owner to use the method it names".
- `e2e/README.md`: a `rebase-conflict-on-ready-pr` row after `conflict-on-ready-pr`, and line 53's last sentence becomes "The stand-in takes per-PR checks, `mergeable`, `mergeStateStatus` and `canBeRebased`, and the repository's allowed merge methods, defaulting to clean, and answers the watcher's review query."

## Acceptance criteria

1. The reproduction's input (open, `MERGEABLE`, `CLEAN`, `canBeRebased: false`, squash and rebase allowed, merge commits off) read through `readGitHubPr` yields `merge: 'clean'`, `rebase: 'conflicting'`, `safe: 'squash'`; on `250be05` it yields only `merge: 'clean'`.
2. With only Rebase and merge allowed, the same input yields `merge: 'conflicting'` and no `rebase`.
3. With squash off and merge commits on, it yields `safe: 'merge'`.
4. `canBeRebased: false` adds nothing on a merged or closed PR, with `mergeable: UNKNOWN`, with `merge: 'conflicting'`, or with a missing flag; `canBeRebased: true`, or rebase not allowed, yields `rebase: 'clean'`.
5. Store, same head: a read with neither `merge` nor `rebase` keeps the stored `rebase` and `safe`; a read with `rebase: 'clean'` clears the label; a read with `merge: 'conflicting'` and no `rebase` drops them, and its detail has no "use Squash and merge". A read identical to the stored one records nothing; a read that changes only `rebase` or `safe` is stored and wakes nobody. New head without them, or a merged PR: dropped. An invalid `rebase`, or `safe` without `rebase: 'conflicting'`, is refused.
6. In `ci` and `merge`, a `rebase: 'conflicting'` observation wakes nobody, sets no `conflict`, and leaves `pr-ready` accepted; the `pr-observed` detail, the console status label and the card badge say "Rebase and merge would conflict: use Squash and merge".
7. The stand-in answers the exact argument list `readGitHubPr` sends for PR 1 with that PR's `canBeRebased` and flags, and still refuses other `gh api` calls.
8. The e2e scenario passes on the branch. With the branch's stand-in and scenario but `watcher.mjs`, `store.mjs`, `console.mjs` and `app.js` from `250be05`, it fails on the missing label, not on a refused `gh api` call.
9. RUNBOOK.md:137, BACKGROUND.md:12, SKILL.md:77, mission-console/README.md:38 and :162, and e2e/README.md carry the wording in Docs.

## Test level

Unit and contract first, written by the test author: `mission-console/watcher.test.mjs` (`rebaseOf`), `mission-console/watcher-hosts.test.mjs` (`readGitHubPr` with an injected runner: query contains the new fields, result carries them), `mission-console/store.test.mjs` (keep, drop, refuse, no wake, `pr-ready` accepted), `mission-console/console-status.test.mjs` and `command-center/card.test.mjs` (labels), `e2e/gh-stand-in.test.mjs`, the e2e scenario, and a text test on the RUNBOOK.md, BACKGROUND.md, SKILL.md, mission-console/README.md and e2e/README.md sentences. Focused: `node --test mission-console/watcher.test.mjs mission-console/watcher-hosts.test.mjs mission-console/store.test.mjs mission-console/console-status.test.mjs command-center/card.test.mjs e2e/gh-stand-in.test.mjs` and `node e2e/run.mjs rebase-conflict-on-ready-pr`. Full gate: `node affected-tests.mjs --e2e`. The store change gets the lifecycle model check from `.agents/skills/verify-story-lifecycle/SKILL.md`; no phase or transition changes.

## Run decisions

- Before and after (rbmg-1-before-after): text capture. A node script feeds the reproduction's input through `readGitHubPr` with a stand-in runner and `observePr` in a throwaway store, then prints the `pr-observed` detail and the console status label. Before is captured on `250be05` right after approval; after on the branch. Files `rebase-label-before.txt` and `rebase-label-after.txt` in the story folder. No GitHub API call.
- Architecture diagram (rbmg-1-diagram): none.

## Out of scope

- Azure DevOps, which has no Rebase and merge equivalent here.
- How conflicts are resolved: Publishing step 3 and the "merge origin/main and resolve the conflict" return (rbmg-1-scope). Known consequence: in a repository that allows only Rebase and merge, a pushed branch returned to build merges main again, so `canBeRebased` stays false and the next head wakes Jarvis again. This repository allows Squash and merge, so it is not affected; a follow-up issue can take it.
- Lesson PR state text (`lessonState`) and the lifecycle model's states.
- No parallel story is running: GCON-1, QAPR-1, STLW-1, SLOT-1 and SUPT-1 merged into `250be05`.

## Plan critique

Two Claude seats (Opus 5.5), given the requirement, constraints and draft separately. Cross-model sharing is not authorized, so no second provider reviewed the plan. Findings and changes:

1. Both seats (high): a kept `rebase` could never clear on the same head, because "no answer" and "rebase is fine" were both `{}`, and a later merge conflict would show "use Squash and merge" beside it. Fixed: `rebaseOf` answers `rebase: 'clean'`, and the store keeps `rebase` only on a read with neither `merge` nor `rebase`. Criterion 5 tests both cases.
2. Both seats (high): the stand-in's shared `parse` reads `-f` as `--fill` and `-F` as `--body-file`, so it could not match the query or number. Fixed: the graphql branch reads raw `key=value` pairs, `reviewQuery` is exported, and criterion 7 uses the exact argument list.
3. Both seats (medium): `e2e/README.md` was not named. Added. Seat 1: `skills/jarvis/SKILL.md:77` was not named. Added in plain words.
4. Both seats (medium): criterion 8 would fail on main for the wrong reason (the stand-in refusing `gh api`). Fixed: red runs the branch's stand-in against main's watcher, store and display code.
5. Seat 1 (medium): a rebase-only repository loops between build and ci, because resolution merges main again. Recorded under Out of scope; the scenario checks only the wake.
6. Seat 1 (low): `canBeRebased` might lag behind `mergeable`. Recorded as an assumption in decision 6.
7. Seat 2 (low): new GraphQL fields could fail the whole review read on an old Enterprise host. Recorded in decision 7.
8. Seat 1 (low): criterion 5's "unchanged" wording was ambiguous. Rewritten.

## Context pack

### Files and entry points

- `mission-console/watcher.mjs`: `summarizePr` (lines 18-47) sets `merge`; `reviewQuery` (100-111) is the one GraphQL read; `readGitHubPr` (129-140) joins `gh pr view` with the GraphQL answer; `summarizeAzureChecks` (162-184) is the Azure DevOps path (Azure has no rebase-and-merge equivalent here, out of scope).
- `mission-console/watcher.test.mjs`: `mergeOf` and the merge tests at lines 157-195.
- `mission-console/store.mjs` `observePr` (145-191): validates `observation.merge` as `conflicting|behind|clean` (line 160), keeps it across same-head reads (165), compares it for "unchanged" (170), sets `conflict` wake (177), card detail text (178), and builds the stored observation from known fields only (180). Any new field (for example `rebase`) or new `merge` value is dropped or refused here. `pr-ready` refusal on `conflicting`: line 533. Observation cleared on return to build: 457, 473.
- Display: `mission-console/console.mjs:91-95` (status label "Merge conflict with main", "Behind main"); `command-center/ui/app.js:245-247, 359-360, 371` (card badges, phase label, lesson-PR state).
- e2e: `e2e/gh-stand-in.mjs:54-58` returns `mergeable` and `mergeStateStatus` from `pulls.json` and supports no `gh api graphql`; `e2e/scenarios/conflict-on-ready-pr.mjs` feeds `summarizePr` straight from the stand-in's `pr view` (line 39), bypassing `readGitHubPr`.
- Lifecycle model: `mission-console/lifecycle-model.mjs:38, 70-71, 126` models `merge: 'conflicting'`.

**Docs that state how merge conflicts are observed or handled (each copy)**

- `mission-console/README.md:38`: "It reads mergeability from GitHub's `mergeable` and `mergeStateStatus` ...".
- `mission-console/README.md:159-160`: `pr-ready` refusal and the `pr-observed` `merge` values `conflicting`, `behind`, `clean`.
- `skills/jarvis/BACKGROUND.md:12`: already holds the issue's "until then" rule: "When the owner's answer reports conflicts that Hawkeye did not observe and the PR's `mergeable` is clean, check which merge methods the repository allows ... tell the owner to use Squash and merge." (added by the SRVT-1 retro, #169).
- `skills/jarvis/RUNBOOK.md`: has no copy of that rule (grep for conflict/squash/rebase finds only lines 137 and 141, which concern review wakes and lesson PRs). The issue asks for it in the runbook.
- `skills/jarvis/SKILL.md:77, 81`: phase 8 row and lessons paragraph mention conflict wakes.
- `skills/pull-request/SKILL.md:30` (Publishing step 3): rebase an unpushed branch when merge commits are off, "because a merge commit makes Rebase and merge conflict"; merge otherwise.
- `skills/ai-sdlc/SKILL.md:107`: the merge-conflict rebuild takes main the way Publishing step 3 chose.

### Rules that apply

- `AGENTS.md`: no comments in source (`comment-ratchet.mjs`); `node affected-tests.mjs` before committing; a change to how a phase ends traces every restating file; a bug found in a live story gets an e2e scenario that fails without the fix (`e2e/README.md`); keep the store harness-neutral; a change to `mission-console/store.mjs` is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); Stryker cannot mutate `command-center/ui` files, mutate them by hand.
- Kickoff: never call GitHub write APIs on a real PR while testing; use `e2e/gh-stand-in.mjs`. ADR number taken at publish time (next free is 0046 today) and only if a reason the code cannot show is needed.
- Profile gates: test `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with Stryker on changed ranges. Lint, typecheck, build, dependencies, static analysis declined. Team rule: reply to every PR comment before resolving it.
- Merge methods: the repository merges by squash or rebase only.

### Commands

- Focused: `node --test mission-console/watcher.test.mjs`; with store changes also `node --test mission-console/store.test.mjs mission-console/pull-request-store.test.mjs`; display `node --test command-center/card.test.mjs mission-console/console-status.test.mjs`.
- e2e: `node e2e/run.mjs` (scenario `conflict-on-ready-pr` is the template).
- Full gate: `node affected-tests.mjs --e2e`. The lifecycle model test runs past 10 minutes.

### Similar earlier changes

- `conflict-on-ready-pr` / `azure-conflict-on-ready-pr` scenarios and the `merge` observation (merge value, `conflict: true` wake, `pr-ready` refusal).
- #169 SRVT-1 retro: "Squash and merge for owner-only conflicts" (added the BACKGROUND.md by-hand rule).
- #174 ADRN-1 retro: "Rebase an unpushed branch when merge commits are off" (Publishing step 3).
- #185 WIN-1 retro: take main the way publishing chose after a conflict.

### Risks

- Storing the rebase answer needs a `mission-console/store.mjs` change (`observePr` validation, keep-on-same-head, unchanged check, stored shape, card text), plus `console.mjs` and `app.js` for the card. GCON-1 (#116) is changing `store.mjs`, `mission-console/README.md`, `skills/jarvis/RUNBOOK.md`, `skills/jarvis/BACKGROUND.md`, `skills/jarvis/SKILL.md` and `skills/pull-request/SKILL.md`: every doc and the store file this story would touch overlaps GCON-1. The planner should say so in the draft plan and keep the store change small.
- `canBeRebased` is false on merged PRs and may be false or stale while GitHub is still computing mergeability (`mergeable: UNKNOWN`). Reading it as a conflict there would raise false alarms.
- `canBeRebased` false may also mean causes other than conflict (GitHub documents it only as "rebaseable"). Wording should say "Rebase and merge is unavailable/would conflict", not assert a file conflict.
- Whether a rebase-only conflict should wake Jarvis, block `pr-ready`, or only label the card is a decision: when Squash is allowed and clean, returning to build is wasted work (the incident sent the story back twice). When Rebase is the only allowed method, it is a real conflict.
- The e2e stand-in has no `gh api graphql`; a scenario that exercises the real `readGitHubPr` path would need stand-in support for the one review query, or the scenario keeps calling `summarizePr` directly with the rebase fields.
- Azure DevOps observations are unaffected.

What GitHub offers (checked on gh 2.96.0 and the live GraphQL schema):

- `gh pr view --json` has no rebase field (its JSON fields list has `mergeable` and `mergeStateStatus` only).
- GraphQL `PullRequest.canBeRebased` ("Whether or not the pull request is rebaseable") exists, and `Repository.mergeCommitAllowed`, `squashMergeAllowed`, `rebaseMergeAllowed` give the allowed methods. Both fit in the review query the watcher already sends (`reviewQuery`, `watcher.mjs:100-111`), so no extra `gh` call is needed.
- Every merged PR (#144 to #190) reads `canBeRebased: false` with `mergeable: UNKNOWN`, so `canBeRebased` is only meaningful on an open PR, and probably not while `mergeable` is `UNKNOWN`. The incident PR cannot be re-read now.
