# AGATE-1: AGENTS.md and ADR 0041 name the quick gate as `node affected-tests.mjs`, and the end-to-end run as a final check in publishing

Work item: original issue 311. Branch `story/agate-1-agents-md-quick-gate`, base `bd23db4`. Spec: `docs/specs/story/agate-1-agents-md-quick-gate.md`.

## Problem

GSTAGE-1 (#300) split the gates: the profile's quick `test` gate, `node affected-tests.mjs`, runs after every build, and the final check "End-to-end", `node e2e/run.mjs`, runs in publishing, after review. AGENTS.md, which every worker reads first, still says a story's `test` gate here is `node affected-tests.mjs --e2e`, and ADR 0041 repeats it. MUTINC-1 followed AGENTS.md and ran the end-to-end run on every quick-gate pass, adding its time to each gate rerun. Expected: AGENTS.md and ADR 0041 agree with the profile.

## Reproduction

`git grep -n -- "affected-tests.mjs --e2e" -- ':!docs/specs/story'` on `bd23db4` prints, besides lines that only describe the flag (ADR 0040:18, `affected-tests.mjs`, `affected-tests.test.mjs`):

- `AGENTS.md:25`: "a story's `test` gate here is `node affected-tests.mjs --e2e`, never `node --test`."
- `docs/adr/0041-heavy-runs-share-two-slots-on-a-machine.md:16`: "A story's `test` gate for this repository is `node affected-tests.mjs --e2e`."

## Root cause

GSTAGE-1 changed the skills (`skills/ai-sdlc/SKILL.md:127-129`, `skills/pull-request/SKILL.md` Publishing step 4) and the profile, but not these two lines, which ADR 0041 added on 2026-12-01.

## Settled decisions

1. (Planner, not asked) AGENTS.md does not mention `--quick`. The issue does not ask for it, the profile's quick gate does not use it, and naming it beside the gate invites a worker to run it as the gate, which leaves out the lifecycle and delivery models that AGENTS.md requires for store and delivery changes. The usage text at `affected-tests.mjs:202` already documents it.
2. (Planner, not asked) ADR 0041 names the new commands and cites GSTAGE-1 (#300), the way ADRs 0020 and 0026 cite it ("Since GSTAGE-1 ..."). GSTAGE-1 wrote no ADR to point to, and an accepted ADR here is edited in place. No new ADR. The ADR restates the commands rather than pointing to AGENTS.md because it is the dated record of the decision, superseded in place with the story that changed it, while AGENTS.md is the working instruction a worker follows; criteria 2 and 3 quote both so they cannot drift unseen.
3. (Planner, not asked) AGENTS.md keeps its description of `--e2e` ("`--e2e` adds `node e2e/run.mjs` on the same rule"), as the issue asks; only the gate clause changes.

## Fix

### AGENTS.md:25

Replace the clause "and a story's `test` gate here is `node affected-tests.mjs --e2e`, never `node --test`." with:

"and a story's quick `test` gate here is `node affected-tests.mjs`, never `node --test`; `node e2e/run.mjs` is a final check that runs in publishing, after review."

The rest of the bullet is unchanged.

### docs/adr/0041-heavy-runs-share-two-slots-on-a-machine.md:16

Replace the Decision bullet's first sentence "A story's `test` gate for this repository is `node affected-tests.mjs --e2e`." with:

"Since GSTAGE-1 (#300), a story's quick `test` gate for this repository is `node affected-tests.mjs`, and `node e2e/run.mjs` is a final check that runs in publishing, after review."

The second sentence (CI still runs ...) is unchanged.

### skills/ai-sdlc-setup/gate-stages-docs.test.mjs

Append one test, "AGATE-1: AGENTS.md and ADR 0041 name the quick gate without --e2e", described under Test level.

## Acceptance criteria

1. Neither AGENTS.md nor ADR 0041 states a story's `test` gate as `node affected-tests.mjs --e2e`: neither matches `` /`test` gate[^.]*`node affected-tests\.mjs --e2e`/ `` once its whitespace is collapsed (on `bd23db4` both match). No other tracked file outside `docs/specs/story/` makes it the gate: `git grep -n -- "affected-tests.mjs --e2e" -- ':!docs/specs/story'` prints only lines that describe the flag (ADR 0040:18, `affected-tests.mjs`, `affected-tests.test.mjs`).
2. AGENTS.md, whitespace collapsed, contains "a story's quick `test` gate here is `node affected-tests.mjs`, never `node --test`; `node e2e/run.mjs` is a final check that runs in publishing, after review."
3. ADR 0041, whitespace collapsed, contains "Since GSTAGE-1 (#300), a story's quick `test` gate for this repository is `node affected-tests.mjs`, and `node e2e/run.mjs` is a final check that runs in publishing, after review." and still contains "CI still runs the whole of `node --test` and `node e2e/run.mjs` on every pull request (ADR 0040)."
4. AGENTS.md still contains "`--e2e` adds `node e2e/run.mjs` on the same rule".
5. The story changes only AGENTS.md, ADR 0041, `skills/ai-sdlc-setup/gate-stages-docs.test.mjs` and its own spec: past specs under `docs/specs/story/`, `affected-tests.mjs`, `affected-tests.test.mjs`, ADR 0040 and every file MUTINC-1 changes stay as they are.

## Test level

Docs test, the lowest level that can see prose. The test author appends one test to `skills/ai-sdlc-setup/gate-stages-docs.test.mjs` (the GSTAGE-1 gate-docs tests) that, using that file's `raw` helper with whitespace collapsed:

- asserts neither AGENTS.md nor ADR 0041 matches criterion 1's regex;
- asserts AGENTS.md contains criterion 2's and criterion 4's text, and ADR 0041 contains criterion 3's two sentences.

The test writes the old command only as the escaped regex (`affected-tests\.mjs --e2e`), never as the literal `affected-tests.mjs --e2e`, so criterion 1's `git grep` does not find the test itself. It reads only those two files and starts no `git`: under ADR 0040 a test that starts `git` in the repository counts as reading every file and would rerun in every story's quick gate. Criterion 1's repository-wide part is the `git grep` above, run by the implementer and again in review.

Red: on `bd23db4` the test fails, on criterion 1's regex for both files and on the missing text of criteria 2 and 3. Green: after the two-line fix it passes. Criterion 5 is checked in review with `git diff --stat origin/main...HEAD`.

Focused: `node --test skills/ai-sdlc-setup/gate-stages-docs.test.mjs install.test.mjs private-details.test.mjs skills/pull-request/pull-request-docs.test.mjs` (the last three read AGENTS.md; none pins line 25).

Quick gate: `node affected-tests.mjs` (no `--e2e`), foreground. Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: none; the change has no production code, only prose and a test, so Stryker is not run, and the handoff says so. Final check in publishing: `node e2e/run.mjs` (the profile's full command; the change touches no scenario, so it is expected to pass unchanged). Required pipeline: "Tests"; if a billing block refuses Actions, the publisher says so and reports the local runs.

## Run decisions

Before and after: none (`comparison: false`); the change is prose with no screen. Architecture diagram: none.

## Out of scope

- Documenting `--quick` in AGENTS.md (decision 1).
- Past specs under `docs/specs/story/`, which are history.
- `affected-tests.mjs` and its tests, and MUTINC-1 (#299), which runs in its own worktree; its branch changes neither AGENTS.md, ADR 0041 nor `gate-stages-docs.test.mjs`. Recheck with `git grep` after the pre-publish rebase.
- The profile itself, which is already right.

## Plan critique

Two Claude seats, given the same packet separately; cross-model review is off for this owner, so no second provider reviewed the plan.

1. Seat 1, confirmed: a `git ls-files` scan in `gate-stages-docs.test.mjs` would make the whole file rerun on every change (ADR 0040:14). Changed: the test reads only the two files; the repository-wide check is a `git grep` in criterion 1. This also settles seat 2's findings on a missing `notGit` skip and path resolution, since the test no longer runs git.
2. Seat 2, confirmed: "runs once, in publishing" is wrong after a return to build, since Publishing step 4 runs the final checks on every publishing pass. Changed: both new sentences and criteria 2 and 3 say "runs in publishing, after review", the wording of `skills/ai-sdlc/SKILL.md:184`. The looser "they run once" at `skills/ai-sdlc/SKILL.md:127` is GSTAGE-1's and out of scope here.
3. Both seats confirmed: criterion 1's regex matches both files on `bd23db4` and not the new text; no test pins the old sentences; `raw` handles CRLF; no copy of the rule is missed.

## Context pack

### Files and entry points

Every copy of the rule outside past specs (`git grep -n -- "affected-tests.mjs --e2e" -- ':!docs/specs/story'`):

- `AGENTS.md:25`, "Changing the factory": "...It waits while two other runs are going on the machine (ADR 0041; `RUN_SLOTS` sets the limit), and a story's `test` gate here is `node affected-tests.mjs --e2e`, never `node --test`." The same bullet already says "`--e2e` adds `node e2e/run.mjs` on the same rule", which satisfies the issue's "still says `--e2e` exists and what it adds".
- `docs/adr/0041-heavy-runs-share-two-slots-on-a-machine.md:16`, Decision: "A story's `test` gate for this repository is `node affected-tests.mjs --e2e`. CI still runs the whole of `node --test` and `node e2e/run.mjs` on every pull request (ADR 0040)." ADR 0041's Where section lists `AGENTS.md`.

Other `--e2e` mentions, each describing the flag, not making it the gate: `docs/adr/0040-tests-run-only-when-a-file-they-read-changed.md:18`, `affected-tests.mjs` (usage at :196-203), `affected-tests.test.mjs`. They stay.

Past specs under `docs/specs/story/` (for example `gstage-1-setup-quick-and-final-gates.md:105,161,166`) are history and stay.

Where the split is stated today:
- `skills/ai-sdlc/SKILL.md:127-129` (phase 4, "This is the quick gate... Run the quick checks, never the final checks, here: they run once, in publishing, after review.").
- `skills/pull-request/SKILL.md` Publishing step 4 (quick gate, then the local final checks).
- `.github/workflows/test.yml:27,33`: `node --test`, then `node e2e/run.mjs` on every pull request.

`affected-tests.mjs` also has `--quick` (usage :202, "leave out the two model tests; not with --e2e or --all"), added by GSTAGE-1. AGENTS.md does not mention it, and the profile's quick gate does not use it.

### Rules that apply

- AGENTS.md "Changing the factory": keep the repository free of personal and real work details; source files carry no comments (docs are not source files under the ratchet); a phase-ending change updates the listed restating files together (not the case here: no phase ends differently).
- ai-sdlc "Write and approve the spec": when the change alters behaviour the docs describe, name every file that states it in an acceptance criterion with its new wording; keep one statement of each rule and point other copies to it.
- ADRs: an accepted ADR is changed in place in this repository (ADRs 0020 and 0026 were edited by GSTAGE-1 to cite it). A new ADR only if the fix needs a reason the code cannot show; the next free number is 0051 today (take it at publish time).
- Team rule: reply to every pull request comment before resolving it.
- Profile gates for this story: quick `node affected-tests.mjs`, secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`, mutation Stryker on `{ranges}` (none: docs only). Final: `node e2e/run.mjs`, pipeline "Tests". Lint, typecheck, build, dependencies, static analysis declined.
- Merge by squash or rebase; rebase onto origin/main before publishing.

### Commands

- Find remaining copies: `git grep -n -- "affected-tests.mjs --e2e" -- ':!docs/specs/story'` must print no line that makes it a story's per-build gate.
- Tests that read AGENTS.md (none pins line 25): `install.test.mjs` (:490-500 table widths and `bak-<time>`, :836, :843, :1140, :1576), `skills/pull-request/pull-request-docs.test.mjs:190`, `private-details.test.mjs`. Focused: `node --test install.test.mjs private-details.test.mjs skills/pull-request/pull-request-docs.test.mjs`.
- Quick gate: `node affected-tests.mjs` (foreground). Final: `node e2e/run.mjs`.

### Similar earlier changes

- GSTAGE-1 (#300, 1948241): added the quick/final split and `--quick`; updated ADR 0020 and 0026 in place to cite "GSTAGE-1"; did not touch AGENTS.md:25 or ADR 0041.
- Retro 9d1171b (#302): added the phase-table backtick rule to AGENTS.md.
- ADR 0041 (Dec 1): introduced the `--e2e` gate sentence in both places.

### Risks

- Doc tests: none found pinning "test` gate", "affected-tests.mjs --e2e" or the RUN_SLOTS clause (`git grep` over `*.mjs`). Low risk, but the quick gate runs the AGENTS.md readers anyway.
- Two statements of one rule: if AGENTS.md names both commands and the profile names them too, they can drift again. Option: AGENTS.md names the quick gate and says the end-to-end run is the final gate's check, and ADR 0041 points to GSTAGE-1 (#300) instead of naming a command. The plan names the commands in both and cites GSTAGE-1 in the ADR (settled decision 2).
- `--quick` is undocumented in AGENTS.md. Out of the issue's scope; the planner decides whether to mention it.
- The issue says ADR 0041 "agrees, or points to the decision that changed it". GSTAGE-1 has no ADR, so a pointer cites the story and PR (#300), as ADRs 0020 and 0026 do.
- MUTINC-1 (#299) runs in its own worktree and may touch `affected-tests.mjs`; this story leaves that file alone. Checked: the local branch `story/mutinc-1-incremental-mutation-after-return` changes neither AGENTS.md nor ADR 0041 against origin/main (`git diff --stat origin/main...<branch>`, empty). Recheck with `git grep` after the pre-publish rebase.
