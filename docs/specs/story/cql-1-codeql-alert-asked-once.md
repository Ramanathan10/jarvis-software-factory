# CQL-1: PR review asks the owner one question per distinct finding, not one per thread

Work item: #117. Branch `story/cql-1-codeql-alert-asked-once`, base `ab3c668`. Spec: `docs/specs/story/cql-1-codeql-alert-asked-once.md`.

## Problem

When one code-scanning rule fires several times on one line, the PR-review worker asks the owner the same question once per thread. The owner answers identical questions, and the answer is the same each time. The same happens when two people ask for the same change on the same line.

## Reproduction

Scout summary: skill-text bug, no code change needed. Reproduced on unchanged code against PR #115 (LAUNCH-1), evidence in the story folder (`reproduction.md`, registered).

- PR #115 has three resolved threads, PRRT_kwDOV4TYHs69JRIo, PRRT_kwDOV4TYHs69JRIx and PRRT_kwDOV4TYHs69JRI7, from `github-advanced-security` (Bot).
- They map to code-scanning alerts 8, 9 and 10: rule `js/useless-regexp-character-escape`, `adapters/harnesses.test.mjs:545`, columns 134, 143 and 148, all category `/language:javascript-typescript`.
- LAUNCH-1 recorded questions pr-1-1, pr-1-2 and pr-1-3, one per thread, each answered with the same fix.

The issue says one thread per CodeQL Analyze job. The evidence says otherwise: one job produced three alerts, one per `\.` escape on the line. The fix groups by rule and line, not by "the same alert", or PR #115 would still get three questions. The first comment bodies differ only in their alert link, so body equality is no key either.

## Root cause

`skills/ai-sdlc/SKILL.md` phase 8, PR review, step 4: "Record one `question` per thread or comment". The same rule is restated in ADR 0020 line 23, the prr-1 spec lines 18 and 83, the Jarvis phase table (`skills/jarvis/SKILL.md:78`, "`question` per comment") and `mission-console/README.md:151` ("summarizes each comment as a question"). RUNBOOK.md, BACKGROUND.md and e2e/README.md do not restate it.

## Settled decisions

1. No code change: the store takes any question id and does not tie a question to a thread, and `posted` takes a list. Settled by the scout from the code.
2. No ADR: the reason fits in the ADR 0020 consequence it amends. Settled by the scout.
3. Grouping key for bot threads: same bot, same rule, same file and line; column and alert number ignored. Owner, `group-key`.
4. Human threads are grouped too: human review threads that ask for the same change at the same file and line share one question. Owner, `group-humans`.
5. Derived from 3 and 4, open to the owner's change at approval:
   - The rule is the one the bot names in the thread: CodeQL's `## CodeQL / <rule>` heading or the code-scanning alert's rule. A bot thread that names no rule, such as a Greptile or Copilot comment, is never grouped.
   - The line is the thread's current line on the head. An outdated thread, which has none, is never grouped.
   - A bot thread and a human thread never share a question, and a conversation comment (no file or line) is never grouped.
   - A thread already sent back to build on an earlier pass is not grouped with new threads; it needs no question.
   - Each thread in a group still gets its own reply and is resolved on its own.
6. No before-and-after. Owner, `before-after`.
7. No architecture diagram. Owner, `diagram`.

## Fix

### skills/ai-sdlc/SKILL.md, PR review only

- Step 3: "It maps each question id to every item it covers."
- Step 4, the decision unit, final wording: "Record one `question` per distinct finding. Threads from one bot that name the same rule at the same file and current line are one finding, such as several instances of one rule that CodeQL reports as separate alerts; so are human review threads that ask for the same change at the same file and current line. A bot thread that names no rule, an outdated thread, and a conversation comment are each their own finding, and a bot thread and a human thread never share one. A grouped question's prompt lists the author, id and link of every thread it covers and quotes one of them, so it stays under 4000 characters." Ids keep `pr-<pass>-<n>`, one `n` per question; the rest of step 4 is unchanged.
- Step 6: "Reply in each thread a question covers" with what changed or why nothing did, confirm each reply, record every reply's node id with `posted`, and resolve each thread. A human thread's reply answers what that person wrote.
- Step 7: the new question covers the same threads as the one it follows, and the summary maps it to them.
- Step 8: when a grouped question goes back to build, "every thread it covers" gets the going-back-to-build reply and stays unresolved, and `return-to-build` names every thread's link, so the next pass resolves all of them.

### docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md

Consequence line 23: "Review feedback reaches the owner as one question per distinct finding": bot threads naming the same rule at the same file and line share one, and so do human threads asking for the same change there.

### docs/specs/story/prr-1-pr-review-phase.md

Decision unit (line 18) and step 4 (line 83) say "one question per distinct finding", pointing to CQL-1.

### skills/jarvis/SKILL.md and mission-console/README.md

Outside the brief's area list, but the issue requires every restatement to change: the phase-table row says "`question` per distinct finding"; the `pr-review-start` row says Hawkeye's worker "summarizes each distinct finding as a question". Wording only: the row's backticked events are unchanged, so the lifecycle model's phase-table parse is unaffected.

## Acceptance criteria

1. Walking PR #115's three threads through the new step 4 yields one question listing all three thread ids; steps 6 and 8 reply to and resolve (or reply on, when sent back) each of the three.
2. Walking a sent-back PR #115 group through the next pass replies on and resolves all three threads, because `return-to-build` names all three links.
3. Walking a made-up pair of human threads on one line asking for the same rename yields one question; a human thread and a CodeQL thread on that line yield two; a conversation comment yields its own; two Greptile threads on one line asking for different fixes yield two; an outdated and a current CodeQL thread of one rule, both showing line 545, yield two.
4. The quoted phrases under "Fix" appear in steps 3, 4, 6, 7 and 8, ADR 0020, the prr-1 spec (lines 18 and 83), the Jarvis phase-table row and the README `pr-review-start` row.
5. None of these old phrases remains: "one `question` per thread or comment" (SKILL.md), "one question per thread or comment" (ADR 0020, prr-1 spec), "Post one question per item" (prr-1 spec), "`question` per comment" (Jarvis SKILL.md), "summarizes each comment as a question" (README).
6. `node --test` passes, including the comment ratchet, private-details and lifecycle-model tests.

## Test level

A docs test, `skills/ai-sdlc/pr-review-grouping-docs.test.mjs`, written first by a separate test-author subagent, in the `says()` pattern of `mutation-gate-docs.test.mjs`. It asserts the quoted phrases under "Fix": in SKILL.md "one `question` per distinct finding", "name the same rule at the same file and current line", "ask for the same change at the same file and current line", "a bot thread and a human thread never share one", "maps each question id to every item it covers", "Reply in each thread a question covers" and "every thread it covers"; "one question per distinct finding" in ADR 0020 and the prr-1 spec; "`question` per distinct finding" in the Jarvis row; "summarizes each distinct finding as a question" in the README; and the absence of each old phrase in criterion 5. Red on unchanged text. The implementer keeps these phrases verbatim.

No e2e scenario: AGENTS.md says a bug only a model's choices show gets none. Criteria 1 to 3 are checked by reading, recorded in the verification notes. Focused: `node --test skills/ai-sdlc/pr-review-grouping-docs.test.mjs`. Full: `node --test`. Mutation: not applicable, no production code file changes. Delivery model: not applicable, the question route is unchanged.

## Run decisions

- Before and after: none (owner).
- Architecture diagram: none (owner).

## Out of scope

- mission-console/watcher.mjs and store.mjs (AZMRG-1, LPR-1 work there); no automatic grouping in code.
- The retro section of skills/ai-sdlc/SKILL.md (LPR-1). Merge origin/main before publishing.
- Grouping one rule across different lines or files, and grouping bot threads that name no rule.
- TURN-1, REL-1, FAIL-1, HOOK-1 areas.

## Plan critique

Cross-model review is off by the owner's choice, so no cross-model panel ran. One same-provider reviewer critiqued a neutral packet (requirements, owner answers, constraints, draft plan). Every finding was checked against the code and accepted:

1. Step 8 recorded only "the item's link", so a sent-back group's other threads would be skipped next pass and `pr-ready` refused on them (store.mjs:462). Fixed: `return-to-build` names every thread; criterion 2.
2. The draft's absence grep would match its own new wording and ADR 0020 line 14. Fixed: criterion 5 lists the exact old phrases.
3. "Same rule" had no source, and rule-less bots (Greptile, Copilot, Azure DevOps bots) were undefined. Fixed: decision 5 and step 4.
4. Outdated threads have no `line` (watcher.mjs:75), so a null or stale line could merge unrelated threads. Fixed: key on the current line; outdated threads are never grouped.
5. Step 7's follow-up question could lose the group. Fixed: step 7.
6. Grouped prompts could pass the 4000-character limit (store.mjs:57). Fixed: list ids and links, quote one thread.
7. Test-first and exact phrases were unstated. Fixed: the test level names the separate author and the exact phrases.

## Context pack

### Files and entry points
- skills/ai-sdlc/SKILL.md, phase 8 "PR review" (steps 2-9; step 3 summary maps question id to item, step 4 decision unit, step 6 reply/record posted/resolve per thread, step 8 sent-back item). Only this section changes; LPR-1 edits the retro section in parallel.
- docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md:23 (Consequences: "one question per thread or comment").
- docs/specs/story/prr-1-pr-review-phase.md:18 (decision unit) and :83 (post one question per item).
- skills/jarvis/SKILL.md:78, Jarvis phase table row "8. PR review": "records `question` per comment".
- mission-console/README.md:151, `pr-review-start` row: "summarizes each comment as a question".
- Not changed: mission-console/watcher.mjs, store.mjs (questions are free-form; `posted` takes a list).

### Rules that apply
- AGENTS.md: run `node --test` (spec summary output, foreground); no comments in source files (comment ratchet); no private names; keep store harness-neutral.
- AGENTS.md: a bug only a model's choices show is fixed in the skill that misled it and gets no e2e scenario.
- AGENTS.md: a Jarvis phase table change is checked by the lifecycle model (`.agents/skills/verify-story-lifecycle/SKILL.md`); wording-only here, and `mission-console/lifecycle-model.test.mjs` runs under `node --test`.
- Decision delivery (question route, worker start) is unchanged, so the delivery model check does not apply.
- Profile team rule: reply to every pull request comment before resolving it.
- Spec at docs/specs/story/cql-1-codeql-alert-asked-once.md, first commit after approval. ADR only if needed; none expected.

### Commands
- Focused: `node --test skills/ai-sdlc/pr-review-grouping-docs.test.mjs` (new docs test, `says()` pattern as in skills/ai-sdlc/mutation-gate-docs.test.mjs).
- Full: `node --test`; `node e2e/run.mjs` runs in the Tests workflow.
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

### Similar earlier changes
- MUT-1 (#129): skill-text fix with skills/ai-sdlc/mutation-gate-docs.test.mjs asserting exact phrases.
- PRURL-1 spec, pull-request-hosts-docs.test.mjs: docs tests over several files restating one rule.

### Risks
- LPR-1 has uncommitted edits to skills/ai-sdlc/SKILL.md: merge origin/main before publishing; touch only the PR review section.
- Over-grouping: threads from humans, or the same rule on different lines, may need different answers; group narrowly.
- Mutation gate: not applicable, no production code file changes.
