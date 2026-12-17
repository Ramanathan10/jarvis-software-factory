# RETRO3-1: Scouts probe the behaviour a decision rests on, plans list every not-set value, evidence is read for its values, and Azure DevOps PR descriptions stay under 4000 characters

Work item: GitHub issue 248. Branch `story/retro3-1-scout-probe-not-set-values-ado-limit`, base `4fc294e`. Spec: `docs/specs/story/retro3-1-scout-probe-not-set-values-ado-limit.md`.

## Problem

A retro approved three skill changes that never reached the factory source. A scout stated how a logging library renders a missing property without checking; the claim was wrong, set a plan decision, and cost a rework. A plan criterion covered only a null value, while most lines in the accepted before-and-after evidence carried a default (an all-zero GUID); neither the worker nor the in-house review noticed, and a PR reviewer's catch cost a rework. The PR worker hit Azure DevOps's 4000-character limit on pull request descriptions, which the pull-request skill does not mention. Every later story repeats these mistakes until the skills say otherwise.

## Settled decisions

1. Probe results go beside the claim they settle; claims left unchecked go under Risks marked Unverified. The Context pack shape in `plan-template.md` does not change (`probe-placement`).
2. The probe rule covers libraries, frameworks, tools, and external services or APIs. The probe is a throwaway script outside the repository, so the scout stays read-only; what cannot be reached is marked Unverified with its source (`probe-reach`).
3. The not-set rule names a missing field as well as null, empty, and a default such as an all-zero GUID or 0 (`not-set-forms`).
4. "Read the values, not only the counts" goes in the before-and-after Report section, covering text, log and image evidence (`evidence-values-place`).
5. The Azure DevOps length rule is stated once, in Publishing step 6; the evidence paragraph's Azure DevOps sentence points to it (`ado-evidence-text`).
6. Step 6 says "under 4000 characters" with no margin, and handles an uncommitted spec with a summary plus a pointer to the Command Center (`ado-length-check`).
7. No before and after (`run-comparison`); no architecture diagram (`run-diagram`).
8. Settled without asking, listed to the owner in round 1 and not overruled: one `says()` doc test per lesson, written red first by a separate subagent; gate `node affected-tests.mjs --e2e` plus gitleaks; the strings `mission-console/pull-request-hosts-docs.test.mjs` pins in step 6 stay word for word; no owner checks.

## Design

Each new rule is one sentence or two, inserted at a sentence boundary so no pinned sentence splits and so merges with parallel stories stay small.

### skills/ai-sdlc/SKILL.md, Scout paragraph

Insert after the sentence ending "list each copy, with its line, in the context pack.":

"When a plan decision rests on how a library, framework, tool, or external service or API behaves, check it with a small probe, a throwaway script outside the repository, and give the result in the context pack beside the claim it settles. List a claim left unchecked, including one about something the scout cannot reach, under Risks, marked Unverified, with its source."

### skills/ai-sdlc/SKILL.md, "Write and approve the spec" paragraph

Insert after the sentence ending "fixtures that always pair them pass a fix that reads the wrong field.":

"When a criterion depends on a value being absent, list every form it takes when not set, such as a missing field, null, empty, or a default such as an all-zero GUID or 0, and give each an expected result."

### skills/before-and-after/SKILL.md, Report

Insert a paragraph between the Report bullet list and "A pair of images is the evidence.":

"Read the values in the evidence, not only the counts. A value most lines or rows share, or a default such as an all-zero GUID or 0, is explained in the report before the owner is asked to accept it."

### skills/pull-request/SKILL.md, evidence paragraph and Publishing step 6

In the evidence paragraph, after the pinned "On Azure DevOps, give the comparison in words and list each file in the Evidence section; do not upload.", add:

"Text evidence follows the length rule in Publishing step 6."

In step 6, insert after the sentence ending "with `--work-items <id>` when the work item is an Azure DevOps work item.":

"On Azure DevOps, keep the description under 4000 characters: link the committed spec instead of pasting it, give text evidence as a short summary with the local path of any file that holds it, and count the description file's characters before `az repos pr create` and before `az repos pr update`. When the spec is not committed, give a short summary of it and say the full spec is in the Command Center."

The 4000 figure is reported, not documented: the retro's worker hit it first-hand and one third-party post states it; Microsoft's documentation does not, and no Azure DevOps access exists here to probe it. The skill states the number without citing a source.

Decision 6's accepted wording said "link the committed spec and any evidence file". Both critique seats found that on Azure DevOps evidence files are never committed or uploaded, so a link has no target; the sentence now says what replaces pasted text evidence. The spec link and the uncommitted-spec summary are as decided.

### skills/ai-sdlc/SKILL.md, section 2 first paragraph

This paragraph is the one statement of where a `null`-location spec goes, and it ends "and publishing puts it in the pull request description." That would send a long spec into an Azure DevOps description. Change the ending to:

"and publishing puts it in the pull request description, or on Azure DevOps a summary of it, as Publishing step 6 of the `pull-request` skill says."

`skills/ai-sdlc/spec-location-docs.test.mjs` pins this paragraph whole with `assert.equal`; the test author updates that expected string in the same commit as the new tests.

### Tests

Each new `says()` phrase pins the new sentence together with the sentence before it, so text in the wrong place fails.

- `skills/ai-sdlc/layout-test-docs.test.mjs`: two tests: the Scout sentence that ends "in the context pack." followed by the two probe sentences; the paired-field sentence followed by the not-set sentence.
- `skills/ai-sdlc/spec-location-docs.test.mjs`: the first test's expected paragraph takes the new ending.
- `skills/before-and-after/evidence-values-docs.test.mjs` (new, same `flat`/`says` helper as `animation-capture-docs.test.mjs`): the last Report bullet followed by the two values sentences and "A pair of images is the evidence."
- `skills/pull-request/ado-description-docs.test.mjs` (new, same helper): the `--work-items` sentence followed by the two length sentences; the pinned Azure DevOps evidence sentence followed by the pointer.

## Acceptance criteria

1. `skills/ai-sdlc/SKILL.md`'s Scout paragraph contains, word for word, the two Scout sentences in Design.
2. `skills/ai-sdlc/SKILL.md`'s "Write and approve the spec" paragraph contains, word for word, the not-set sentence in Design, directly after the paired-field sentence.
3. `skills/before-and-after/SKILL.md`'s Report section contains, word for word, the two values sentences in Design, after the bullet list and before "A pair of images is the evidence."
4. `skills/pull-request/SKILL.md` Publishing step 6 contains, word for word, the two Azure DevOps length sentences in Design; the evidence paragraph contains "Text evidence follows the length rule in Publishing step 6." directly after the pinned Azure DevOps sentence.
5. Every phrase that `mission-console/pull-request-hosts-docs.test.mjs`, `skills/pull-request/pull-request-docs.test.mjs`, `skills/ai-sdlc/layout-test-docs.test.mjs` and the root `plan-template.test.mjs` pin still passes unchanged.
9. `skills/ai-sdlc/SKILL.md` section 2's first paragraph ends, word for word, with the new ending in Design, and `spec-location-docs.test.mjs` asserts the whole paragraph, including that ending; its other tests pass unchanged.
6. No other file states these rules: under `skills/`, `git grep -n "not only the counts"`, `git grep -n "all-zero GUID"`, `git grep -n "throwaway script outside the repository"` and `git grep -n "Azure DevOps, keep the description"` find only the lines above and their tests. `git grep -n "4000 characters" skills/` adds only the existing PR review step 4 line about the console's question prompt cap, which stays as it is. `skills/jarvis/SKILL.md` and `mission-console/README.md` point to the Scout and spec paragraphs without restating them, so they do not change.
7. The new text names no person, organization or repository; `private-details.test.mjs` passes.
8. `plan-template.md` and `plan-template.test.mjs` do not change.

## Test level

Doc tests at the text level: the change is skill text only, and a `says()` test fails on the base commit because none of the new sentences exist there. A separate subagent writes the five tests first and shows them red on `4fc294e`; the skill text follows.

- Focused: `node --test skills/ai-sdlc/layout-test-docs.test.mjs skills/ai-sdlc/spec-location-docs.test.mjs plan-template.test.mjs skills/before-and-after/evidence-values-docs.test.mjs skills/before-and-after/animation-capture-docs.test.mjs skills/pull-request/ado-description-docs.test.mjs skills/pull-request/pull-request-docs.test.mjs mission-console/pull-request-hosts-docs.test.mjs`
- Full gate: `node affected-tests.mjs --e2e`, after `git add` of the two new test files; secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: none; no source code changes, and the doc tests check the text.

## Run decisions

- Before and after: none (`comparison` false). The doc tests are the evidence.
- Architecture diagram: none.
- Owner checks: none.

## Out of scope

- The Context pack shape in `plan-template.md` (decision 1).
- Any Azure DevOps API probe or tooling to count characters; the skill names the check, not a script.
- The console's own 4000-character question prompt cap in PR review step 4, which is the store's limit, not the host's.
- Issues 245 (Azure DevOps required pipelines in `ci`), 249 (adversarial review lessons) and 250 (PR review skips answered threads) edit the same skill files in parallel. This story touches only the paragraphs above and merges origin/main before publishing.

## Plan critique

Two Claude seats, each given the requirements, constraints and the draft separately. No second provider reviewed the plan; cross-model review is off until the owner lifts it.

1. Both seats: ai-sdlc section 2 still sends a `null`-location spec whole into the description. Fixed: that paragraph points to step 6 for Azure DevOps (Design, criterion 9).
2. Both seats: "link any evidence file" has no target on Azure DevOps, where evidence is neither committed nor uploaded. Fixed: text evidence becomes a short summary with its local path.
3. Seat A: the focused command named `skills/ai-sdlc/plan-template.test.mjs`; the file is at the root. Fixed.
4. Seat B: `says()` tests did not check placement. Fixed: each phrase includes the sentence before it.
5. Seat A: step 6's opening "a body from the spec" could read as pasting it. Not changed: the new sentence follows in the same step and says how on Azure DevOps.
6. Seat B: the values rule leans on an owner acceptance the before-and-after skill does not itself hold. Not changed: the sentence already requires the explanation in the report, which every run writes.

Every criterion was re-checked against the revised plan; the new tests fail on `4fc294e` and none depends on code only the story adds.


## Context pack

RETRO3-1 (GitHub issue 248): apply three approved retro lessons to four skill paragraphs. Text-only change to skills; no code, store or phase change. Base commit 4fc294e (origin/main).

### Files and entry points

1. `skills/ai-sdlc/SKILL.md:57`, phase 1 Scout paragraph. Add: when a plan decision rests on how a library or framework behaves, check it with a small probe and give the result in the context pack; mark anything unchecked as unverified.
2. `skills/ai-sdlc/SKILL.md:79`, "Write and approve the spec" paragraph. This paragraph already holds the planner's conditional test rules ("When the change adds an element to a page...", "When a criterion says a rule reads one field..."). The not-set-values rule fits as one more "When a criterion depends on a value being absent..." sentence here: list every form the value takes when not set (null, empty, a default such as an all-zero GUID or 0) and give each an expected result.
3. `skills/before-and-after/SKILL.md:42`, Capture step 4 ("Read both images before writing the comparison...") and `:71-81` Report. Add: read the values in the evidence, not only the counts; a value shared by most lines, or a default, needs an explanation before the owner is asked to accept. Behavioral checks (`:31`, step 1: tests, CLI output, logs) are where line-oriented evidence comes from, so the rule must cover text evidence, not only images.
4. `skills/pull-request/SKILL.md:33`, Publishing step 6. Add the Azure DevOps rule: keep the description under 4000 characters, link the spec and evidence instead of pasting them, and check the length before `az repos pr create` and before `az repos pr update --description`. Step 6 is the only place either command is described; `:12` (Evidence goes into the description as text) and `:10` (description "links or contains the spec") are the paragraphs that currently push content into the body and may need an Azure DevOps exception or pointer to step 6.
5. `skills/ai-sdlc/references/plan-template.md:111-150`, the Context pack shape. Its `###` subsections are fixed (Files and entry points, Rules that apply, Commands, Similar earlier changes, Risks) and `plan-template.test.mjs` checks the template. The scout's probe results have no named subsection; the planner decides whether probes go under an existing subsection (for example Risks, with "unverified" marks) or whether the template gains one. Adding a subsection changes a pinned template and its test.

No other file restates these four rules. Grep checks: "Publishing step 6"/"step 6" appears only inside `skills/pull-request/SKILL.md:41` (a PR review cross-reference to its own step 6, unrelated); `az repos pr create` appears only in `skills/pull-request/SKILL.md` and `mission-console/pull-request-hosts-docs.test.mjs:51,53`; the Scout and spec paragraphs are pointed at, not restated, by `skills/jarvis/SKILL.md:70,103` and `mission-console/README.md:185`.

### Rules that apply

- AGENTS.md: skills say "the owner"; never name a person; keep real work details (organization, people, repository names) out. The retro's source story (logging library, GUID field, PR) is from another repository: the new text must stay generic. The issue's examples (all-zero GUID, 0, null, empty) are generic and fine.
- AGENTS.md: a change to how a phase ends traces through several files. This story changes no phase ending, so that rule does not apply.
- AGENTS.md: a change that moves or renames a skill section greps the old name after every rebase. Not expected here; no section moves.
- ai-sdlc phase 1: "Keep one statement of each rule" and "find every file that states it and name each in an acceptance criterion with its new wording". Each new rule lands in one file; the plan should quote the new wording of each.
- Doc tests in this repository pin skill text word for word with a `says(path, phrase)` helper that flattens whitespace (for example `skills/ai-sdlc/layout-test-docs.test.mjs`, `skills/before-and-after/animation-capture-docs.test.mjs`). Each previous retro lesson added one such test next to its skill. Test-first: a separate subagent writes the failing doc test before the skill text changes.
- `mission-console/pull-request-hosts-docs.test.mjs:44-60` pins existing step 6 phrases, including `` `az repos pr create --source-branch <branch> --target-branch <default branch> --title <title> --description @<file>` `` and `` `--work-items <id>` ``. The edit must keep those exact strings.
- `skills/pull-request/pull-request-docs.test.mjs` pins other parts of the pull-request skill (frontmatter, pointers, rerun rule boundaries between "Rerun only a run on the current head" and "When the profile names Greptile").
- `skills/ai-sdlc/layout-test-docs.test.mjs` and `plan-template.test.mjs` pin sentences in the spec paragraph; inserting a sentence must not split them.
- No comments in source files (`comment-ratchet.mjs`); new tests follow suit.
- No new skill, so no `agents/openai.yaml` change.

### Commands

- Focused: `node --test skills/ai-sdlc/*.test.mjs skills/before-and-after/*.test.mjs skills/pull-request/*.test.mjs mission-console/pull-request-hosts-docs.test.mjs plan-template.test.mjs`
- Gate: `node affected-tests.mjs --e2e` (never bare `node --test`). New test files must be `git add`ed before the run.
- Mutation: none useful on Markdown; the doc tests are the check. Changed source is skill text only.

### Similar earlier changes

- 4d175ef "ACTQ-1 retro: tests separate a keyed field from its paired field" (#238): one sentence added to the spec paragraph at `skills/ai-sdlc/SKILL.md:79` plus a `says` test in `skills/ai-sdlc/layout-test-docs.test.mjs`. Closest model for lesson 2.
- 1cbbc07 "ADO-1 retro: check pinned claims about the code against the code" (#228), 01103e0 "NULLSPEC-1 retro: keep one statement of each rule" (#219), eca4d3d "CODEXQ-1 retro" (#223): same shape, one sentence and one doc test each.
- `skills/before-and-after/animation-capture-docs.test.mjs`: the pattern for a before-and-after lesson test.
- `skills/pull-request/SKILL.md:43` already states a 4000-character limit for console question prompts (the store's cap). The Azure DevOps rule is a different limit (the host's) and should not be merged with it.

### Risks

1. Parallel stories touch the same files. Open issues 249 (adversarial review lessons, likely `skills/ai-sdlc/SKILL.md` phase 5), 250 (PR review skips answered threads, `skills/pull-request/SKILL.md` PR review step 2) and 245 (ADOPIPE-1, Azure DevOps required pipelines in `ci`, likely `skills/pull-request/SKILL.md` ci paragraphs) started together. Expect to merge origin/main before publishing; line-level conflicts in long single-line paragraphs are likely, so keep each insertion as its own sentence at a paragraph end or a stable boundary.
2. Unverified: the 4000-character Azure DevOps PR description limit. It was not checked against Microsoft documentation or a live Azure DevOps API in this scout (no Azure DevOps access here). Evidence: the retro reports the PR worker hit it first-hand, and a third-party forum post states the same 4000 limit. The plan should treat 4000 as the reported limit; the skill can say "under 4000 characters" without claiming a documented source. Also unverified: whether `az repos pr update --description` enforces the same limit as create (assumed yes, same field).
3. How to "check the length": a body with CRLF, multibyte characters or Markdown may count differently in the API than in `wc -c`. Recommend the skill name a simple check (character count of the file, with margin) rather than an exact algorithm; the planner should settle whether to state a margin.
4. Lesson 1 wording must not turn the scout into an implementer: a probe is a throwaway script outside the repository (scratchpad), read-only to the target repository, consistent with "investigate the repository read-only".
5. Lesson 3 must apply to text and log evidence too (the retro's case was log lines with an all-zero GUID), not only images; Capture step 4 currently speaks only of images.
6. Before-and-after for this story: no user-visible product change; a doc test is the evidence. Recommend `comparison: false`. No architecture diagram needed.
