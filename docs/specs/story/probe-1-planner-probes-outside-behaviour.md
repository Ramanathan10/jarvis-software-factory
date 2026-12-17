# PROBE-1: a claim about outside behaviour that the planner adds after the scout is probed, or marked Unverified in the context pack

Work item: #253. Branch `story/probe-1-planner-probes-outside-behaviour`, base `9d1171b`. Spec: `docs/specs/story/probe-1-planner-probes-outside-behaviour.md`.

## Problem

The Scout paragraph of `skills/ai-sdlc/SKILL.md` (line 57) is the only place that says to probe how a library, framework, tool, or external service or API behaves, and to list an unchecked claim under Risks, marked Unverified, with its source. The scout writes its context pack before any plan decision exists, and under the Command Center its turn ends before the planner starts. A claim about outside behaviour that the planner brings in later, in a Grill Me round, in the Bug lane's root cause, or in answer to a critique finding, is never told to be probed or marked. A wrong claim then sets a plan decision and costs a rework, the failure RETRO3-1 fixed for the scout. Planners on every harness are affected.

## Settled decisions

1. One sentence in "Write and approve the spec", right after "Check each claim about the code that a criterion pins word for word against the code itself, including wording revised to answer a critique finding." and before "Before recording the plan, correct every context pack line ...". A claim about outside behaviour is the sibling of a claim about the code. Settled by the planner; the owner approves it with the plan.
2. The sentence points to the Scout section for which claims count and how to probe them. It does not restate the Scout list (library, framework, tool, or external service or API) or the probe method (a throwaway script outside the repository): those stay in Scout, the one statement of the rule, so widening that list later reaches planners too. It names only the two outcomes the issue asks for. Settled by the planner after critique.
3. The sentence names the registered context pack as where both outcomes go: a probe result, or the claim under Risks marked Unverified. The plan template has a Risks section only in the Context pack shape, and the existing "correct every context pack line the revised plan contradicts" sentence does not cover a new claim, because a new claim contradicts no line. "Registered" names the file the test author appends to the spec, not the draft plan's copy. Settled by the planner after critique.
4. `skills/grill-me/SKILL.md` and `skills/ai-sdlc/references/plan-template.md` do not restate the Scout rule (no "probe" or "Unverified" in either), so neither changes. `git grep -n "Unverified"` hits only SKILL.md, its doc test and two committed specs (historical, left alone). Settled by the planner.
5. Before and after: none. Owner's answer to `probe1-comparison`: "No comparison: the doc test, red on the base commit and green after, is the evidence."
6. Architecture diagram: none. Owner's answer to `probe1-diagram`: "No diagram: nothing in the architecture changes."

## Design

### skills/ai-sdlc/SKILL.md, "Write and approve the spec"

Insert this sentence between the two named in decision 1:

"Probe each claim of the kind the Scout section names that the plan takes on after the scout, such as in a Grill Me round or in answer to a critique finding, and write the result, or the claim under Risks marked Unverified, into the registered context pack, as that section says."

"Such as" keeps the Bug lane covered: a Bug lane planner who brings in a library's behaviour as the root cause is also taking on a claim after the scout. "Of the kind the Scout section names" refers to the Scout list instead of copying it. Nothing else in the paragraph or file changes.

### skills/ai-sdlc/critique-recheck-docs.test.mjs

One new test, written first and red on the base commit, that checks the flattened SKILL.md includes, as one string, "including wording revised to answer a critique finding. " followed by the new sentence. This pins the sentence beside the one before it, as the issue asks. This file already owns the tail of the paragraph, so the new test sits with its neighbours.

## Acceptance criteria

1. `skills/ai-sdlc/SKILL.md`, "Write and approve the spec", contains, right after "Check each claim about the code that a criterion pins word for word against the code itself, including wording revised to answer a critique finding.", the sentence: "Probe each claim of the kind the Scout section names that the plan takes on after the scout, such as in a Grill Me round or in answer to a critique finding, and write the result, or the claim under Risks marked Unverified, into the registered context pack, as that section says."
2. The sentence after it is still "Before recording the plan, correct every context pack line the revised plan contradicts, whether a critique finding or an owner's answer changed it: the test author appends the registered context pack to the spec as it stands." (the existing test at `critique-recheck-docs.test.mjs:16` keeps passing).
3. The Scout paragraph (`SKILL.md:57`) is unchanged, and the new sentence does not contain "library, framework, tool", "throwaway script" or "beside the claim it settles": the list and the method are stated once, in Scout. `git grep -c "library, framework, tool, or external service or API" skills/ai-sdlc/SKILL.md` still prints 1.
4. A new test in `skills/ai-sdlc/critique-recheck-docs.test.mjs` pins criterion 1 as one string with the sentence before it. It fails on base `9d1171b` and passes after the change.
5. The existing tests in `critique-recheck-docs.test.mjs` and `layout-test-docs.test.mjs` pass unchanged.
6. `skills/grill-me/SKILL.md` and `skills/ai-sdlc/references/plan-template.md` are unchanged.

## Test level

Doc test (text level): the change is skill text only, so the lowest useful level is a test on the text it adds.

- Test first: the new test in `critique-recheck-docs.test.mjs`, red on the base commit.
- Focused: `node --test skills/ai-sdlc/critique-recheck-docs.test.mjs skills/ai-sdlc/layout-test-docs.test.mjs`
- Quick gate: `node affected-tests.mjs` and `gitleaks git --no-banner --log-opts=origin/main..HEAD`.
- Mutation: no source file changes (one Markdown file and one test file), so it makes no mutants; report it as not applicable, naming the lines, as phase 4 says.
- Final local check in publishing: `node e2e/run.mjs` (the profile lists the Tests workflow as a required pipeline). The change touches no e2e scenario, so it runs whole.

## Run decisions

Before and after: none (decision 5); the plan is sent with `comparison: false`. Architecture diagram: none (decision 6); the plan carries no `diagram`.

## Out of scope

- The Scout paragraph's wording and its test in `layout-test-docs.test.mjs`.
- The plan template's shape: no Risks section is added to the Feature or Bug plan.
- Committed specs that quote the Scout rule (`docs/specs/story/retro3-1-...`, `gstage-1-...`): historical records.
- Parallel stories: MUTINC-1 owns phase 4 of this SKILL.md, PREFX-1 the pull-request skill and preflight, PRWAKE-1, SUMM-1 and HOOKS-1 their own files. This story edits only "Write and approve the spec" and rebases onto main before publishing.
- How a phase ends, the store, `roles.mjs` and the Jarvis phase table: unchanged, so the lifecycle model and AGENTS.md's phase-ending file list are not in play.

## Plan critique

Two Claude seats (cross-model sharing is not authorized), each given the same packet separately. No second provider reviewed the plan. Both confirmed the insertion breaks no existing test, the new test is red on the base commit, and neither grill-me nor the plan template restates the rule.

1. Seat 1 (medium): the first wording repeated the Scout list and outcome, a second copy that would drift. Accepted: the sentence now says "of the kind the Scout section names" (decision 2, criterion 3).
2. Both seats (medium-low): the first wording said where an unchecked claim goes but not a probe result. Accepted: the sentence names one place for both (decision 3).
3. Seat 2 (low): "the context pack" could mean the draft plan's copy rather than the registered file the test author appends. Accepted: it says "the registered context pack".
4. Seat 2 (low): the sentence sits after the critique instructions, so a Grill Me claim could reach the critique unprobed. Rejected: the paragraph is a list of rules, not a sequence, and its neighbour on claims about the code sits in the same place; the sentence names Grill Me rounds explicitly.

## Context pack

Story: issue #253, "Planners probe outside behaviour they add after the scout, or mark it Unverified". Base: origin/main 9d1171b.

### Summary

Today only the Scout paragraph (`skills/ai-sdlc/SKILL.md:57`) tells anyone to probe outside behaviour or mark a claim Unverified. "Write and approve the spec" (`skills/ai-sdlc/SKILL.md:79`) checks claims about the code against the code ("Check each claim about the code that a criterion pins word for word against the code itself, including wording revised to answer a critique finding."), but says nothing about a claim on how a library, framework, tool, or external service or API behaves that the planner brings in during the Grill Me rounds or in answer to a critique finding. Under the Command Center the scout's turn ends before planning starts, so such a claim reaches the approved plan unprobed and unmarked. `skills/grill-me/SKILL.md` and `skills/ai-sdlc/references/plan-template.md` do not restate the Scout rule, so neither needs to change. The fix is one sentence in "Write and approve the spec" that points to the Scout rule, and one doc test that pins it beside the sentence before it.

### Files and entry points

- `skills/ai-sdlc/SKILL.md:57`, Scout: the rule today. "When a plan decision rests on how a library, framework, tool, or external service or API behaves, check it with a small probe, a throwaway script outside the repository, and give the result in the context pack beside the claim it settles. List a claim left unchecked, including one about something the scout cannot reach, under Risks, marked Unverified, with its source." Also: the context pack "Correct it when a later phase finds it wrong."
- `skills/ai-sdlc/SKILL.md:79`, Write and approve the spec: one long paragraph. Its last three sentences, in order: "Model agreement alone does not settle a decision. Check each claim about the code that a criterion pins word for word against the code itself, including wording revised to answer a critique finding. Before recording the plan, correct every context pack line the revised plan contradicts, whether a critique finding or an owner's answer changed it: the test author appends the registered context pack to the spec as it stands." The natural place for the new sentence is right after "Check each claim about the code ..." (a claim about outside behaviour is the sibling of a claim about the code), and before "Before recording the plan, correct every context pack line ...". That sentence corrects lines the plan contradicts; it does not cover adding a new claim, which contradicts no line, so the new sentence names the registered context pack itself (corrected in planning).
- `skills/ai-sdlc/references/plan-template.md`: the Feature and Bug plans have no Risks section; only the Context pack shape has `### Risks` ("Known risks."). So "under Risks" in a planner's hands means the context pack's Risks. No restatement of the probe rule here.
- `skills/grill-me/SKILL.md`: no mention of probes, Unverified or Risks. No restatement.
- `skills/ai-sdlc/layout-test-docs.test.mjs:16-18`: pins the Scout rule with the sentence before it ("When the story corrects a stated fact or rule ..."), using `says()` on whitespace-flattened text.
- `skills/ai-sdlc/critique-recheck-docs.test.mjs:8-16`: pins "Model agreement alone ... Check each claim about the code ..." adjacency and the "Before recording the plan, correct every context pack line ..." sentence on its own. Inserting the new sentence between "Check each claim ..." and "Before recording the plan ..." breaks neither test (line 12 ends at "critique finding."; line 16 checks its sentence alone). The new doc test should pin the new sentence together with "Check each claim about the code ... critique finding." before it, as the issue asks.

### Rules that apply

- AGENTS.md: keep one statement of each rule; skills name "the owner", never a person; no source comments (comment ratchet); run `node affected-tests.mjs` before committing; a new file under a skill is `git add`ed before tests. This change does not change how a phase ends, the store, `roles.mjs` or the Jarvis phase table, so the lifecycle model and the "how a phase ends" file list are not in play.
- `skills/ai-sdlc/SKILL.md:79` itself: "Keep one statement of each rule: a file, prompt or code text that restates a rule another file states points to that statement instead". The issue says the same: point to the Scout rule, do not restate it.
- Memory: skill docs tests pin adjacency, so do not insert the new sentence between two sentences that a regex spans. Checked above: the slot after "Check each claim ..." is not spanned.
- Parallel stories: MUTINC-1 edits `skills/ai-sdlc/SKILL.md` phase 4; PREFX-1 edits the pull-request skill. Keep edits to "Write and approve the spec" and expect a rebase before publishing.
- Profile: quick gate `node affected-tests.mjs` plus gitleaks; mutation with Stryker on changed ranges (a doc-only change has no mutable source; phase 4 says what to do then); final gate `node e2e/run.mjs` then the Tests workflow.

### Commands

- Focused: `node --test skills/ai-sdlc/layout-test-docs.test.mjs skills/ai-sdlc/critique-recheck-docs.test.mjs` (or the new test file).
- Full: `node affected-tests.mjs` (quick gate); `node affected-tests.mjs --e2e` / `node e2e/run.mjs` for the final gate.

### Similar earlier changes

- RETRO3-1 (#254, commits 332068d spec, 8a9750c red tests, 058ccbb skill text): added the Scout probe rule and its doc test in `layout-test-docs.test.mjs`. Spec: `docs/specs/story/retro3-1-scout-probe-not-set-values-ado-limit.md`. This story is its follow-up from that story's code review.
- The critique re-check sentences and `critique-recheck-docs.test.mjs`: the pattern for a sentence in "Write and approve the spec" pinned with its neighbour.

### Risks

1. Wording must point to the Scout rule, not restate the probe method or the Unverified format; a restatement would create a second copy that could drift. Settled in planning: the sentence refers to claims "of the kind the Scout section names" and names both moments (Grill Me rounds, critique answers).
2. Which "Risks": the plan template has none outside the context pack. Settled in planning: the sentence names "the registered context pack" for both a probe result and an Unverified entry, since "correct every context pack line ..." does not cover adding a new claim.
3. Bug lane: a planner in the Bug lane can also bring in outside behaviour after the scout (for example a root cause in a library). "Write and approve the spec" covers both lanes, so the sentence there covers it too.
4. Parallel edits to the same file (MUTINC-1 in phase 4): textual conflict unlikely since sections differ; rebase before publishing.
5. No claim in this story rests on outside behaviour, so no probe was run.
