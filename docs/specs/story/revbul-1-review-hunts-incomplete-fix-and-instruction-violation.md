# REVBUL-1: Adversarial review hunts for incomplete fixes and agent-instruction violations

Work item: GitHub issue 249. Branch `story/revbul-1-review-hunts-incomplete-fix-and-instruction-violation`, base `4fc294e`. Spec: `docs/specs/story/revbul-1-review-hunts-incomplete-fix-and-instruction-violation.md`.

## Problem

A cross-model review came back clean on a pull request. A human reviewer then found two defects: a fallback path of the fix returned the data the change was meant to stop returning, and new code used a construct the repository's agent instructions forbid. Step 5 "Hunt For Mismatches" of `skills/adversarial-code-review/SKILL.md` names neither class, so reviewers do not hunt for them.

## Settled decisions

1. Text-only change to `skills/adversarial-code-review/SKILL.md` plus a docs test under `skills/ai-sdlc/`. Settled by the planner from the issue and the plan critique.
2. The Review Contract stays as it is. The new bullet scopes itself to "a new or changed line", which the contract's "introduced or materially worsened by the reviewed change" clause already admits; a rule the repository's instructions state is a documented contract (contract item 4), not a style preference. Settled by the planner.
3. The bullets use the issue's text word for word (owner, q1-wording).
4. ADR 0001's sentence that the excluded skills "are kept identical to their vetted upstream revisions" stays; GitHub issue 251 corrects it separately (owner, q2-adr0001).
5. No before-and-after capture (owner, q3-comparison).
6. No architecture diagram (owner, q4-diagram).

## Design

### skills/adversarial-code-review/SKILL.md

Add two bullets to the Step 5 list, after "- Test gap with risk: ..." and before "## Step 6: Verify Before Reporting", with the issue's text:

- Incomplete fix: a fallback, retry, or error path of a fix that brings back the defect the change fixes.
- Instruction violation: a new or changed line that breaks a rule in the repository's agent instructions (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `REVIEW.md`, and similar), even where the code around it breaks the same rule.

The intro line "Prioritize these bug classes:" and the eight existing bullets stay unchanged. `LICENSE` and `agents/openai.yaml` stay unchanged.

### skills/ai-sdlc/adversarial-review-hunts-docs.test.mjs (new)

The test lives under `skills/ai-sdlc/`, not in the review skill's folder: `comment-ratchet.json` excludes `skills/adversarial-code-review/`, so a test there would escape the no-comments check, and no excluded third-party skill carries a test file. Phase 5 of `skills/ai-sdlc/SKILL.md` sends review to this skill, and `skills/ai-sdlc/planned-diagram-docs.test.mjs` already reads another skill's text from the repository root the same way (`new URL('../../', import.meta.url)`).

It reads `skills/adversarial-code-review/SKILL.md`, collapses whitespace, cuts the Step 5 section from "## Step 5: Hunt For Mismatches" up to "## Step 6: Verify Before Reporting", and asserts the section equals the expected text: the heading, "Prioritize these bug classes:", the eight existing bullets with their leading `- ` as they stand on base, then the two new bullets in order. One equality check catches a missing, reordered, reworded or interleaved bullet and any change to the existing eight.

No comments. Staged with `git add` before the gate, so `install.mjs`-based tests see it.

## Acceptance criteria

1. Step 5 of `skills/adversarial-code-review/SKILL.md` lists, in this order directly after "- Test gap with risk: behavior changed in a high-value path but no focused test would fail if the bug exists.", the bullet "- Incomplete fix: a fallback, retry, or error path of a fix that brings back the defect the change fixes." and the bullet "- Instruction violation: a new or changed line that breaks a rule in the repository's agent instructions (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `REVIEW.md`, and similar), even where the code around it breaks the same rule."
2. Both bullets come before "## Step 6: Verify Before Reporting"; the eight existing bullets and the rest of the skill are unchanged.
3. `skills/ai-sdlc/adversarial-review-hunts-docs.test.mjs` fails on base `4fc294e` (the Step 5 section lacks the two bullets) and passes after the change.
4. No other tracked file restates the Step 5 list, checked with `git grep -n -e "Test gap with risk" -e "Hunt For Mismatches"` at planning and again after every rebase onto `origin/main`, so no other doc changes. `SKILL.md` is the only file that changes under `skills/adversarial-code-review/`; ADR 0001 and `comment-ratchet.json` are unchanged.
5. `node affected-tests.mjs --e2e` passes.

## Test level

Docs test over the skill text, written first by the test subagent and red on base. Focused: `node --test skills/ai-sdlc/adversarial-review-hunts-docs.test.mjs`. Full: `node affected-tests.mjs --e2e`. Mutation: no source code changes, so there are no mutants; the gate step records that.

## Run decisions

- Before and after: none (`comparison` false), per q3-comparison. The red-then-green docs test shows the change.
- Architecture diagram: none (no `diagram` on the plan), per q4-diagram.

## Out of scope

- The Review Contract, Steps 1-4 and 6-8, `LICENSE` and `agents/openai.yaml`.
- ADR 0001 and `comment-ratchet.json`; issue 251 owns the ADR sentence.
- Sibling retro stories for issues 241-250; none touches this skill. Rebase onto `origin/main` before publishing; criterion 4's grep runs after every rebase.

## Plan critique

Cross-model sharing is not authorized in the profile, so two Claude seats (Opus and Sonnet) reviewed the same neutral packet separately; no second provider reviewed the plan.

- Both seats: the test was planned inside `skills/adversarial-code-review/`, which `comment-ratchet.json` excludes, so its no-comments rule would go unchecked and an excluded third-party skill would gain a test file. Verified against `comment-ratchet.mjs` (`repoFiles` drops excluded prefixes). Changed: the test moves to `skills/ai-sdlc/adversarial-review-hunts-docs.test.mjs`, following `planned-diagram-docs.test.mjs`.
- Opus seat: checking "after" and bare sentences would pass an interleaved bullet or sentences outside the list, and nothing checked the eight existing bullets. Changed: the test asserts the whole collapsed Step 5 section equals the expected text.
- Opus seat: the restatement grep ran only before publishing. Changed: criterion 4 runs it after every rebase, as `AGENTS.md` asks.
- Sonnet seat confirmed every quoted line against `SKILL.md` and found no file restating the list.

Every criterion was re-checked against the revised plan: criterion 3's red run depends only on the absent bullets, not on code the story adds.

## Context pack

### Files and entry points

- `skills/adversarial-code-review/SKILL.md:107-118`: "## Step 5: Hunt For Mismatches" lists eight bug classes; the last is "Test gap with risk" at line 118. The two new bullets go after it, before "## Step 6: Verify Before Reporting" (line 120).
- No other tracked file restates the bug-class list (git grep for "Test gap with risk", "Hunt For Mismatches", "Intent mismatch" finds only this file). `skills/ai-sdlc/SKILL.md:135` sends phase 5 to this skill by name; `skills/jarvis/SKILL.md:107` names it for Doctor Strange; neither restates step 5.
- The skill has no test file today. The convention for a retro lesson in skill text is a `*-docs.test.mjs` under `skills/ai-sdlc/` that asserts the exact sentence after collapsing whitespace, e.g. `skills/ai-sdlc/critique-recheck-docs.test.mjs`.

### Rules that apply

- AGENTS.md: keep the repository free of real work details; say "the owner", never a person's name; no comments in source files (the new test file needs none); run `node affected-tests.mjs --e2e` as the test gate, never `node --test`; stage a new file with `git add` before running tests.
- AGENTS.md: "Keep imported third-party skills self-contained. Vet an exact upstream revision before importing or updating one, and preserve its source and license." `skills/adversarial-code-review/LICENSE` says the skill's techniques are adapted from alirezarezvani/claude-skills at aa8d778, so the SKILL.md is the factory's own adaptation, not a verbatim copy; editing it does not update an upstream import. Keep LICENSE untouched.
- `comment-ratchet.json` excludes `skills/adversarial-code-review/` and ADR 0001 calls the excluded skills "kept identical to their vetted upstream revisions". That sentence is already inaccurate for this adapted skill; the change leaves it, and GitHub issue 251 corrects it (decision 4).
- The skill's own Review Contract (lines 18-27) says a finding must be "introduced or materially worsened by the reviewed change" and excludes "pure style preferences" and "pre-existing issues". The instruction-violation bullet fits: it targets new or changed lines only, and "even where the code around it breaks the same rule" stops a reviewer excusing a new violation as matching surrounding code. Wording should not read as permission to report the pre-existing violations around it.
- The owner's writing rules (global CLAUDE.md): plain, active, no slop words, sparing em dashes. The issue's bullet text is already in the list's "Name: description." form.

### Commands

- Focused: `node --test skills/ai-sdlc/adversarial-review-hunts-docs.test.mjs`.
- Gate: `node affected-tests.mjs --e2e`.

### Similar earlier changes

- 1cbbc07 ADO-1 retro: one-line edit to `skills/ai-sdlc/SKILL.md` plus asserts in `skills/ai-sdlc/critique-recheck-docs.test.mjs`.
- 1046a20 FIRSTRUN-1 retro: one-line RUNBOOK edit, no test.
- 4fc294e: README line plus a docs test in `command-center/`.

### Risks

- Low. Text-only change to one skill; no code, store, phase or delivery path changes, so no lifecycle or delivery model check and no e2e scenario.
- Nine sibling stories (issues 241-250) run at once; none is expected to touch this file, but rebase onto origin/main before publishing.
- Installed skills link to the primary checkout, so the new bullets reach reviewers only after merge and a pull of C:/repos/software-factory.
- Comparison: no UI or rendered output changes; a before-and-after capture adds nothing (comparison false).
