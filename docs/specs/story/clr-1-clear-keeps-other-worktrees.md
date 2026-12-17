# CLR-1: Clear removes each recorded lesson PR's worktree and branch, under the story's safety checks

Work item: #128. Branch `story/clr-1-clear-keeps-other-worktrees`, base `093f67e`. Spec: `docs/specs/story/clr-1-clear-keeps-other-worktrees.md`.

## Problem

A retro whose story PR has already merged can open lesson PRs. The first one in the story's own repository reuses the story's worktree and branch, so Clear removes it. Any other lesson PR (a skill lesson from another repository's story, a second lesson PR, or a host that keeps merged branches) gets its own worktree and branch, and Clear leaves both behind: `clearClosed` and `preview` in `command-center/clear.mjs` act only on `story.worktree` and `story.branch`. The owner removes them by hand, and neither the Clear dialog nor the Archive row shows they exist. The scout reproduced this on `093f67e` in a throwaway repository. Today BADGE-1 records such a worktree (`lesson/badge-1-known-issue`), which this change would clear.

## Settled decisions

1. Reused, `lpr-branch` (LPR-1): the first same-repository lesson PR uses the story branch; any other uses its own worktree and branch; their cleanup is #128, this story.
2. Reused, ADR 0021 and 0038: Clear's checks on the story's own worktree stay as they are.
3. `clr-scope-2`: Clear acts only on lesson PRs recorded in `story.retro.lessonPrs`. Pre-LPR-1 leftovers (`retro/orig-1-lessons` and others) stay a by-hand removal.
4. `clr-unsafe`: a lesson worktree with uncommitted or untracked files, or with commits on no remote branch and in no merged PR head, blocks the whole clear and nothing is removed.
5. `clr-not-ours`: a lesson entry Clear cannot confirm as this story's own lesson worktree (gone, not a git worktree, a main checkout, on another branch or detached, or whose worktree or branch belongs to another story or another story's lesson entry) is left untouched and named under Left with the reason; the rest clears.
6. `clr-order`: Clear checks every worktree before removing any.
7. `clr-preview`: the Clear dialog lists each lesson worktree and branch.
8. `clr-archive-lessons`: the Archive row shows a "Lesson #<number>" link per recorded lesson PR beside the "PR" link.
9. `clr-before-after` and `clr-ba-setup`: screenshots, taken as set out under Run decisions.
10. `clr-diagram`: no diagram.

## Design

### command-center/clear.mjs

- Lesson entries are grouped by worktree (`samePath`); entries with the same worktree and branch count once. The story's own worktree is one group, holding the story branch.
- Ownership (decision 5): an entry is not ours when its worktree matches (`samePath`) another story's `worktree` or any of another story's lesson worktrees, or its branch name equals another story's `branch` or lesson branch. Branch names are compared in any repository: `story.repo` is optional free text and a PR URL's owner/repo is not comparable to it, so a name clash leaves the branch rather than risk deleting another story's.
- The story's own `twin` check also looks at other stories' lesson worktrees and branches, and blocks as it does today. It still lets the story's own lesson entries through. Another story's lesson entry on that story's own worktree and branch adds no claim: its own worktree and branch already claim them, and the branch name blocks only in the same repository.
- A local branch checked out in a worktree Clear does not remove, the story branch included, is kept and named under Left.
- Each lesson worktree group runs its checks with that worktree as `cwd`. `locate` must give a linked worktree, and its checked-out branch must be one of the group's branches; otherwise the group is not ours. `git status --porcelain --untracked-files=all` must be empty. `rev-list --count HEAD refs/heads/<branch>… --not --remotes <merged heads>` must be zero over every branch in the group whose ref exists. `mergedHead` also runs in that worktree. Run in the story's repository, it would drop a merged head from another repository without error and block a safe clear.
- A lesson entry on the story's own worktree with a branch other than the story's is a branch-only entry. Its ref, if it exists, gets the same unpushed check in the story worktree and is deleted with it.
- Order (decision 6): locate and check the story worktree and every lesson worktree first. A failed safety check (decision 4) records `cleanup-blocked` naming that worktree and removes nothing. Then remove each worktree and delete each of its group's branches whose ref exists, in the repository `locate` found for it (`where.repo`), the story's first. A git failure part way records `cleanup-blocked`, with what was already deleted in the result, as today. A retry finds the remaining lesson worktrees by their own paths.
- An entry that is not ours (decision 5) gets one `result.left` line with its path, branch and reason; the `complete-cleanup` detail already prints Left.
- `preview` gains `lessons: [{ path, exists, ignored, branches, remove, reason }]`, one per lesson worktree group beyond the story's own, with `ignored` from `ignoredIn` as for the story worktree, and `remove: false` and the reason for a group that will be left, whose ignored files are not listed. Each of `branches` is `{ name, remove, reason }`. Branch-only entries on the story's worktree add their branch to the story's preview lines. A branch Clear would delete is omitted when its ref is gone, and says why it stays when it is checked out in a worktree Clear does not remove, as does the story branch.

### command-center/ui/app.js

- `confirmClear` lists, per `preview.lessons` entry, "Lesson worktree <path>", its ignored files line as for the story worktree, and "Local branch <name>" per branch, or "stays: <reason>", after the story's own lines. A worktree that will be left ends its line with "stays: <reason>" and has no ignored files line.
- `renderArchive` adds one link per `story.retro.lessonPrs` entry, labelled "Lesson #<number>" (the number from the URL, as `lessonList` takes it), beside the "PR" link; a click opens the PR and does not open the detail window.
- Browser file: Stryker cannot mutate it; its changed lines are mutated by hand.

### mission-console/README.md

The "Clear shipped stories" paragraph only (line 103); wording in acceptance criterion 10. DIAG-2 also edits this README, in the phase-ending text, not this paragraph.

## Acceptance criteria

1. The reproduction passes: after Clear on a closed story with a merged lesson PR in its own worktree and branch, that worktree folder, its `git worktree list` entry and its local branch are gone, and the result is `cleared`.
2. A lesson PR from a worktree of a second throwaway repository is cleared: its merged head is found in that repository, its worktree is removed and its branch deleted there.
3. A lesson worktree with an untracked file, or with a commit on no remote branch and in no merged PR head, makes Clear answer `blocked`, records `cleanup-blocked` naming that worktree, and the story worktree, the lesson worktree and both branches still exist.
4. A lesson entry whose worktree or branch belongs to another story or to another story's lesson entry, or whose worktree is gone, not a git worktree, a main checkout, or on another branch, is left as it is and named under Left in the result and the `complete-cleanup` detail; the rest of the story clears, and the other story's worktree and branch still exist.
5. A lesson entry on the story's own worktree and branch is removed once, with no duplicate line or error; the existing LPR-1 tests stay green. A lesson entry on the story's own worktree with another branch has that branch deleted, or blocks under criterion 3 when it holds unpushed, unmerged commits. A local branch checked out in a worktree Clear does not remove, the story branch included, is kept and named under Left.
6. `/api/clear/preview` returns a `lessons` entry per lesson worktree beyond the story's own, with its ignored files, and the Clear dialog shows "Lesson worktree <path>", its ignored files line and its branch lines. A lesson worktree or branch Clear will keep says "stays: <reason>", and a kept lesson worktree lists no ignored files.
7. Two lesson entries sharing one lesson worktree, the worktree on the second entry's branch: the worktree and both branches are removed.
8. Another story whose lesson entry names this story's worktree or branch makes Clear block, as the `twin` check does today, and nothing is removed.
9. The Archive row of a story with recorded lesson PRs shows a "Lesson #<number>" link per lesson PR, linking to its URL, beside the "PR" link.
10. `mission-console/README.md`, Clear paragraph. Before: "it refuses unless the worktree is clean, on the story branch, and every commit is on a remote branch or in the merged PR head". After: "it refuses unless the story's worktree and each recorded lesson PR worktree is clean, on its branch, and every commit is on a remote branch or in a merged PR head". Before: "A clear removes the worktree, the local branch,". After: "A clear removes those worktrees and their local branches,". Added after the removal sentence: "A lesson PR worktree that is gone, not a git worktree, a main checkout, on another branch or used by another story is left as it is and named in the result. The Archive row links each lesson PR. A local branch checked out in a worktree Clear does not remove is kept and named in the result."

## Test level

Integration, in `command-center/clear.test.mjs`, with the existing `fixture(t)` (bare origin, throwaway checkout, Command Center on port 0, its own database), plus a second throwaway repository for criterion 2; never `C:/repos/software-factory-worktrees`. Tests first, one or more per criterion 1-8; criteria 6 (dialog lines) and 9 get stub-DOM tests in `command-center/archive.test.mjs`, which already renders the Archive row and the Clear dialog; criterion 10 a text test on the README paragraph. Focused: `node --test command-center/clear.test.mjs`. Full: `node affected-tests.mjs --e2e`. No e2e scenario: Clear is not a worker-start or decision route.

## Run decisions

- Before and after: screenshots. Screen: the Clear dialog for one archived story whose lesson PR has its own worktree, and that story's Archive row. Environment: a throwaway Command Center on a free port with its own database, seeded with that story in a throwaway repository under the temp folder; never the live Command Center. Before: the same setup on `093f67e`, captured right after approval, before any code changes. The dialog is not confirmed, so nothing is cleared in either capture.
- Architecture diagram: none.
- Owner checks: none; no criterion needs the owner's hands.

## Out of scope

- Pre-LPR-1 leftovers with no `lessonPrs` record (`retro/orig-1-lessons` and the `retro/*-lessons` worktrees of CQL-1, FAIL-1, PROF-1, REL-1 and TURN-1).
- Remote branches and PRs: Clear never deletes them.
- ADR 0038 stays as written; it is a record.
- Parallel stories' files: DIAG-2 owns the phase-ending text in `mission-console/README.md` and `store.mjs`; DLVF-1 owns `console-service.mjs`, which needs no change here.

## Plan critique

Two Claude seats, given the same packet separately. The profile does not authorize cross-model sharing, so no second provider reviewed the plan. Both seats agreed on most findings; each was checked against the code.

1. Both: lesson worktrees' ignored files would be deleted with no warning in the dialog. Fixed: `ignored` per lesson preview entry and a dialog line (criterion 6).
2. Both: branch ownership compared free-text `story.repo` with a PR URL's owner/repo, so a missing or differently written `repo` hid a clash. Fixed: a branch name equal to any other story's branch or lesson branch is left, in any repository.
3. Both: the `twin` check ignored other stories' lesson entries. Fixed: it covers them (criterion 8).
4. Both: an entry on the story's worktree with another branch was dropped without a trace. Fixed: branch-only entry, checked and deleted with the story (criterion 5).
5. Both: keeping the first entry per worktree checked the wrong branch when a later lesson PR switched it. Fixed: group by worktree, accept any of the group's branches as the checkout, delete them all (criterion 7).
6. One seat: a removal failing part way. Answered: the result already lists what was deleted, and a retry finds the remaining lesson worktrees by their own paths; the story's gone-worktree message is unchanged.

## Context pack

Work item: issue #128, "Clear removes lesson PR worktrees that are not the story's own". Base: origin/main 093f67e. The kickoff calls it a P3 enhancement; it is filed as a gap LPR-1 left open (ADR 0038 line 18), and the reproduction below shows the current behaviour.

### Reproduction (unchanged code at 093f67e)

Script: `<AI SDLC home>\stories\CLR-1\clear-repro.test.mjs` (a copy of `command-center/clear.test.mjs` with absolute imports plus one `REPRO #128` test). Output: `<AI SDLC home>\stories\CLR-1\reproduction.txt`.

Command: `node --test --test-name-pattern="REPRO" clear-repro.test.mjs`

Steps, all in a throwaway repository under the temp folder: a closed story S-1 on `story/s-1` in its own worktree; after `merged` in the retro, a lesson PR is opened from a second worktree `wt/S-1-lessons` on `retro/s-1-lessons`, pushed, recorded with `lesson-pr` (`worktree`, `branch` given), observed `merged`, the host deletes its remote branch, and the story closes.

Result:
- `/api/clear/preview` names only the story worktree and `story/s-1`; the lesson worktree is not listed.
- Clear answers `cleared` and deletes the story worktree and `story/s-1`.
- Afterwards the lesson worktree still exists, git still lists it, and `retro/s-1-lessons` still exists. The test fails with "BUG: lesson PR worktree left behind".

Root cause: `clearClosed` in `command-center/clear.mjs` (lines 140-200) acts only on `story.worktree` and `story.branch`. `story.retro.lessonPrs[]` is read only by `mergedHead` (line 56-67), which adds merged lesson PR heads to the unpushed-commit exclusion, so a reused story branch clears (LPR-1). Nothing iterates `lessonPrs[].worktree` / `.branch`. `preview` (lines 99-114) has the same gap.

ORIG-1, the issue's example, has no `retro.lessonPrs` recorded in the live database (it predates LPR-1), so this fix will not clear its `retro/orig-1-lessons` leftover; that one stays a by-hand removal.

### Files and entry points

- `command-center/clear.mjs`: `createClearer` → `preview(id)`, `clear(ids)` → `clearOne` → `clearClosed(story, result)`. Helpers: `locate(path)` (finds the worktree's repo via `git worktree list`; returns `gone`, `stray`, `main`, or `{repo, path, branch, detached}`), `mergedHead(cwd, story)` (story merged head plus merged lesson PR heads), `ignoredIn(path)`, `samePath`.
- `command-center/clear.test.mjs`: `fixture(t)` builds a bare origin, a main checkout, a Command Center on port 0 with its own DB; `f.worktree(id)`, `f.story(id, …)`, `f.clear(ids)`, `f.preview(id)`; `lessonStory(f, id, { path, branch, status })` (line 670) drives a story through a merged retro with one lesson PR on the story branch. Existing lesson tests: lines 705 and 715.
- `mission-console/store.mjs:414-428`: `lesson-pr` appends `{ url, worktree, branch, at }` to `story.retro.lessonPrs`; `worktree` and `branch` default to the story's own. The watcher adds `observation` (`head`, `status`).
- `command-center/ui/app.js:521-547`: the Clear confirmation lists each preview's worktree, ignored files, branch, folders and logs. If the preview gains lesson worktrees, this renders them. Browser file: Stryker cannot mutate it (AGENTS.md); mutate its changed lines by hand.
- `command-center/console-service.mjs`: wires `/api/clear` and `/api/clear/preview` to the clearer (no change expected).

### Rules that apply

- AGENTS.md: no source comments (comment ratchet); no package dependencies; keep the store harness-neutral; never commit a profile or DB; no personal names.
- Kickoff: clearing must never delete a worktree or branch that belongs to another story; test only against throwaway repositories, never `C:/repos/software-factory-worktrees`.
- Docs that restate what a clear removes (update in the same change): `mission-console/README.md:103` ("A clear removes the worktree, the local branch, …" and "it refuses unless the worktree is clean, on the story branch, and every commit is on a remote branch or in the merged PR head"). `docs/adr/0038-…md:18` says other lesson PR worktrees "are tracked in issue #128"; ADRs are records, so leave it, or note the follow-through only if an ADR is added. ADR 0021 describes clearing; no wording there needs to change.
- Profile gates: test `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with Stryker on changed ranges, tests `command-center/clear.test.mjs`. Spec at `docs/specs/story/clr-1-clear-keeps-other-worktrees.md` (as earlier specs, e.g. `lpr-1-track-retro-lesson-prs.md`).
- Merge: squash or rebase only; rebase on origin/main before publishing.

### Commands

- Focused: `node --test command-center/clear.test.mjs` (about 30 tests, each with a real git repo and a Command Center on port 0).
- Full: `node affected-tests.mjs --e2e` (see memory: run detached and wait in chunks if it exceeds the command limit).

### Similar earlier changes

- ARC-1 (#44, ddcdcec): created clear.mjs and its safety checks (ADR 0021).
- LPR-1 (#144, 423b5c6): added `retro.lessonPrs` and the merged lesson head to `mergedHead`; put other lesson worktrees out of scope as #128 (ADR 0038).

### Risks and open decisions for the planner

1. Ownership: a lesson entry whose worktree or branch equals the story's own is already handled; skip it (dedupe by `samePath` and branch). A lesson entry whose worktree or branch matches another live story's worktree/branch, or another story's lesson entry, must block, like the existing `twin` check. Branch comparison across repositories: lesson entries record no `repo`; the lesson URL's owner/repo (`pullRequestUrl`) can stand in.
2. All-or-nothing: today the story worktree is removed before anything else. With several worktrees, a lesson worktree that fails its checks after the story worktree is gone leaves a half-cleared story. Recommend checking every worktree first, then removing.
3. A lesson worktree that is gone: report its branch under `left`, as the story's own gone worktree does, or block? Recommend `left`, matching current behaviour.
4. A lesson worktree that is the main checkout or a stray folder: block, as for the story.
5. A lesson PR closed unmerged whose branch is still on the remote: passes the "on a remote" check and clears, same rule as the story branch.
6. Preview shape change: the UI reads `preview.worktree` and `preview.branch`; adding a `lessons` list (path, exists, branch, remove) needs `app.js` to render it. Recommend a list so the confirmation names every worktree it deletes.
7. Parallel stories: DIAG-2 edits `mission-console/README.md` (phase-ending docs); this story would change only line 103's Clear paragraph, which DIAG-2 is unlikely to touch. No other running story touches `clear.mjs`, `clear.test.mjs` or `ui/app.js`.
8. Run decisions to settle: before-and-after (recommend none; the change is visible only in the Clear dialog, and test output proves it), architecture diagram (recommend none).
