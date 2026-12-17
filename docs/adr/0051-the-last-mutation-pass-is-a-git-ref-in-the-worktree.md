# 0051. The last mutation pass is a git ref in the worktree

Status: Accepted
Date: 2026-12-14

## Context
Every mutation run covered every line the story changed since its base, however little changed since the last passing run (MUTINC-1, #299). A passing run left its head only as free text in a handoff `detail`, written as 7 to 12 character SHAs in several forms, and a worker sees only the last 10 events in `handover`. Reading it back would need a fixed phrase, a history command in `jarvis.mjs`, or a store field.

## Decision
- A passing quick gate records `refs/worktree/ai-sdlc/mutation-pass/<branch>` at HEAD with `git update-ref`, through `skills/ai-sdlc/scripts/mutation-ranges.mjs record`. The ref name lives only in that script.
- The store, the events and every `event.detail` reader stay unchanged, and a run outside the Command Center works the same way.
- The ref is per worktree. It is invisible from other worktrees, keeps its commit through `git gc`, and goes away with `git worktree remove`. A worker given a new worktree, as the GitHub Copilot app does for each session, finds no last pass and runs in full with the reason `no last pass`. That is safe and saves nothing there; the owner accepted it.
- The ref moves only when the worker records, and `record` stores HEAD at that moment; the worker records only while HEAD is still the head the run covered.
- A last pass that is not an ancestor of HEAD gives a full run. A rebase rewrites the pass out of the branch's history, so nothing is left to diff against; a merge of main keeps the pass in history and stays incremental, with main's lines left out of the ranges (`git blame` against the pass and the base) and any story edit to a file main also touched still on `changed:`.
- An incremental run lists the union of two placements of the story's lines since the pass: `git blame` against the pass and the base, and the diff since the pass kept where blame against the base only names the story. Either can place a new copy of a repeated line on another line than the other, and the union never drops one; lines main brought in are in neither. The cost is that a line the story changed and then reverted to the base text can appear on `ranges:` where a full run would not: it errs toward more mutation, never fewer (the owner accepted this in MUTINC-1).

## Consequences
- A failed run never moves the ref, so a survivor loop before a story's first pass stays full.
- A ref shared across worktrees (`refs/ai-sdlc/...`) would reach every worker but needs cleanup in `command-center/clear.mjs`; it was not chosen.
