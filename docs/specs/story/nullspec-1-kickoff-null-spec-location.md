# NULLSPEC-1: The test-author kickoff tells the worker to commit the spec when the profile keeps specs out of the repository, fixed with one source of truth for where the spec lives

Work item: #98. Branch `story/nullspec-1-kickoff-null-spec-location`, base `328ce0e`. Spec: `docs/specs/story/nullspec-1-kickoff-null-spec-location.md`.

## Problem

When the owner approves a plan, the Command Center starts the test author (Bruce Banner) with a kickoff from `testingKickoff`. On base the kickoff says to read the spec "at its saved location" and, if missing, to "commit the approved spec ... at the saved spec location". A profile may set a repository's spec location to `null`, which keeps specs out of the repository. For such a repository the kickoff tells the worker to commit what the owner chose to keep out.

The rule for where the spec lives is stated three times: `skills/ai-sdlc/SKILL.md:83` (section 1), `:93` (section 2) and the kickoff. They disagree: line 93 sends a null-location test author to "working notes" a separate session cannot reach, and 5da7f1a added a fourth wording in the kickoff (review F1, F2). The owner wants one place that states the rule and nothing that overrides or restates it (question review-f1-f2).

## Reproduction

The scout's `repro.mjs` starts a throwaway Command Center on port 0 with a temporary `AI_SDLC_HOME`, approves a plan, and captures the test-author prompt for a profile with `specDir: null` and one with `specDir: "docs/specs"`. On base: "identical: true", "mentions working notes or commit nothing: false".

## Root cause

`testingKickoff` (`command-center/serve.mjs:156-174`) restates the spec rule on lines 161 and 166 with no null branch. `skills/ai-sdlc/SKILL.md:93` states the null branch with "working notes", a place no later session can find, and `:83` states the same rule again in section 1, which the test author does not read (`testAuthorSections` in `serve.mjs:18` is section 2 and Gates).

## Settled decisions

1. One owner of the rule: the first paragraph of `skills/ai-sdlc/SKILL.md` section 2, "Test-first handoff" (owner, question review-f1-f2: "one place where things are kosher"; the place is the planner's decision). Reasons: ai-sdlc runs without the Command Center too, where no kickoff exists, so a rule owned by `serve.mjs` would be invisible there; the test author, who makes the first commit under the Command Center, reads only section 2 and Gates, so section 1 cannot own it without widening `testAuthorSections`, which would undo CTX-1's lean context. Section 1 line 83 and the kickoff point to section 2 and state no branch of the rule.
2. The kickoff carries no spec-location text of its own: no "null", "docs/specs", "working notes", "document artifact" or "saved location". It names section 2 as where the spec is (planner's decision). This replaces the old decision 3 and the 5da7f1a wording.
3. Static kickoff text, no profile read (planner's decision, kept from the old plan). With the rule in the skill there is no branch left to compute; a profile read would also need a new option on `start()`, which WRAN-1 is changing.
4. Keep the phrases `command-center/serve.test.mjs:341-347` asserts: "the spec contains the context pack", "If missing, record and commit the approved spec", and the label "Approved plan (use only if the spec file is missing):" (planner's decision; CODEXQ-1 owns that file). "record and commit" survives only because that test pins it; the pointer to section 2 that follows it qualifies it, and section 2 says a null location commits nothing.
5. Section 2 says "the preflight's spec location", not the `docs/specs` default: `preflight.mjs:288` already resolves an unset location to `docs/specs`, and ADR 0014 records that default, so the skill does not copy it (planner's decision).
6. Every other statement of the null branch becomes a pointer to section 2 (setup `SKILL.md:69`, `profile.schema.json:121`, and `skills/pull-request/SKILL.md:10`, which the publisher reads instead of section 2). Files that give only the setting's default, the spec's shape or the PR body's parts stay; AC 6 lists them (planner's decision).
7. Before and after: none; the red-then-green test output is the evidence. Architecture diagram: none (owner, question run-decisions).

## Fix

### skills/ai-sdlc/SKILL.md section 2, first paragraph (the rule)

Line 93 becomes:

"The spec lives where the preflight's spec location says. When the profile gives a spec location and the spec is not committed yet, commit the approved plan with the story's registered context pack appended as `## Context pack`, as `references/plan-template.md` says, at `<spec location>/<branch-name>.md` as the branch's first commit. When the spec location is `null`, nothing is committed: the spec is the approved plan with the context pack appended, kept outside the repository with the story (under the Command Center, the approved `plan` and the `document` artifact holding the context pack, both in the story's handover), and publishing puts it in the pull request description."

This keeps "spec location and the spec is not committed yet" and "## Context pack", which `plan-template.test.mjs:150` and `:152` assert. "the `document` artifact holding the context pack" names the pack by its content, since Jarvis registers both the pack and the spec as `document` artifacts (`skills/jarvis/SKILL.md:70`) and nothing marks who wrote which (F2).

### skills/ai-sdlc/SKILL.md section 1, "Write and approve the spec", last paragraph

Line 83 becomes:

"After approval, create the story worktree and branch. The spec is the approved plan, in its template's shape, with the context pack appended as its last section, as `references/plan-template.md` says; the first paragraph of phase 2 says where it lives and when it is committed. Later phases read the spec as the source of truth. When a later phase returns to phase 1, update the spec before continuing."

It keeps "context pack appended as its last section" (`plan-template.test.mjs:151`) and drops the two sentences on a given and a `null` location.

### command-center/serve.mjs (`testingKickoff` only)

Line 161 becomes:

"Read the repository instructions, current preflight, saved profile and the approved spec before acting; the spec contains the context pack. Section 2 of the skill says where the spec is."

Line 166 becomes:

"Record progress immediately. Preserve existing story work. If missing, record and commit the approved spec only where section 2 of the skill says."

The label "Approved plan (use only if the spec file is missing):" stays (decision 4). No other line, function or call site changes.

### skills/ai-sdlc-setup/SKILL.md:69 and skills/ai-sdlc-setup/assets/profile.schema.json:121

Both define the setting for the owner and also say a `null` location puts the spec "in the pull request description", a second statement of the null branch. They keep the setting's meaning and point to the rule:

- `SKILL.md:69`: "6. **Spec location.** Where the approved spec is committed (`specDir`, default `docs/specs`), or `null` to keep specs out of the repository; section 2 of `ai-sdlc` says where the spec goes then."
- `profile.schema.json:121` description: "Where the approved spec is committed. null keeps the spec out of the repository; section 2 of the ai-sdlc skill says where it goes then."

### skills/pull-request/SKILL.md:10

The publisher reads the pull-request skill, the profile, the handover rule and Gates, not section 2, so with a `null` location nothing it reads says where the spec is. The sentence becomes: "The description links or contains the spec, which lives where the first paragraph of `ai-sdlc` section 2 says, and includes the gate results from phase 4, the review verdict, the before-and-after comparison when captured, and the architecture diagram when drawn."

### docs/specs/story/nullspec-1-kickoff-null-spec-location.md

The committed spec is replaced by this approved plan with the context pack appended, as the first new commit after approval (the kickoff's "if missing" does not cover a stale spec, so this plan says it).

## Acceptance criteria

1. The reproduction still prints "identical: true" and, for the kickoff alone, "mentions working notes or commit nothing: false", by design: the kickoff carries no branch. The bug is fixed because the kickoff no longer says to commit at a saved location and names section 2, and section 2 states the null branch (AC 2, 3).
2. `skills/ai-sdlc/SKILL.md` section 2's first paragraph reads exactly as in Fix: it names `<spec location>/<branch-name>.md` as the branch's first commit for a given location, and for `null` says nothing is committed, the spec is the approved plan with the context pack appended, kept outside the repository with the story (under the Command Center, the approved `plan` and the `document` artifact holding the context pack in the handover), and publishing puts it in the pull request description.
3. The kickoff contains "Section 2 of the skill says where the spec is" and "If missing, record and commit the approved spec only where section 2 of the skill says", and does not contain "at its saved location", "at the saved spec location", "spec location is null", "null means", "`null`", "working notes", "docs/specs", "document artifact" or "<spec location>". (A bare "null" is not checked: the kickoff carries absolute paths, and this worktree's path contains "nullspec".)
4. The kickoff still contains "the spec contains the context pack", "If missing, record and commit the approved spec", and "Approved plan (use only if the spec file is missing):" followed by the plan, and not "registered context pack"; every existing test in `command-center/serve.test.mjs` and `plan-template.test.mjs` passes unchanged.
5. `skills/ai-sdlc/SKILL.md` line 83 reads as in Fix; the file no longer contains "working notes", and the only sentence in it that says what happens when the spec location is `null` is in section 2's first paragraph.
6. `skills/ai-sdlc-setup/SKILL.md:69`, `profile.schema.json:121` and `skills/pull-request/SKILL.md:10` read as in Fix. No tracked file outside `docs/specs/` and `docs/adr/` other than section 2 says where a spec goes or whether it is committed for a `null` location: `git grep -n "pull request description" -- skills` matches no other statement of the null branch. ADR 0014:14, `preflight.mjs:288`, `references/plan-template.md`, `skills/pull-request/SKILL.md:28` and `:33`, and the Scout section's "appended to the committed spec" (`SKILL.md:57`, pinned by `plan-template.test.mjs:148`) stay: they give the setting's default, the spec's shape or the PR body's parts, not where a spec goes. `git grep "saved location"` still matches `docs/specs/story/ctx-1-lean-test-author-context.md:15`, an earlier story's record, which stays.
7. Only `testingKickoff` changes in `command-center/serve.mjs`; `serve.test.mjs` is not edited.

## Test level

Integration for the kickoff and a document test for the skill.

- `command-center/testing-kickoff.test.mjs` (this story's file from 537b205) is rewritten. Its fixture stays: a temporary folder and database, `createStory` with placeholder repo `owner/repo`, a `handoff` and a `plan`, `start({ port: 0, dbPath, launch })` with a fake `launch`, an `approve` POST to `api/decision` with the `Origin` header, and `requestDelivery`; the center and service close in one `t.after` before the folder is removed. Assertions on the prompt are AC 3 and AC 4. Red on base: base contains "at its saved location".
- New `skills/ai-sdlc/spec-location-docs.test.mjs`, in the shape of `skills/ai-sdlc/planned-diagram-docs.test.mjs`: reads `skills/ai-sdlc/SKILL.md`, slices section 2 and the "Write and approve the spec" section by heading, and asserts AC 2 (one pattern per branch: the `<spec location>/<branch-name>.md` first commit, and the `null` sentence with "nothing is committed", "the `document` artifact holding the context pack" and "pull request description") and AC 5 (no "working notes" in the file; section 1 contains "the first paragraph of phase 2 says where it lives" and no "`null`" sentence on the spec), and AC 6 on the three pointer files: setup `SKILL.md` and the schema no longer contain "pull request description" on the spec-location line, and `skills/pull-request/SKILL.md` names "`ai-sdlc` section 2". Red on base: section 2 says "working notes".

Each fails on base by assertion, not by import. Focused: `node --test command-center/testing-kickoff.test.mjs skills/ai-sdlc/spec-location-docs.test.mjs`. Full: `node affected-tests.mjs --e2e`. Mutation: Stryker on the changed lines of `command-center/serve.mjs`; the string-literal mutants on lines 161 and 166 are killed by the kickoff assertions. The skill text has no mutants.

## Run decisions

Before and after: none; the red-then-green test output is the evidence. Architecture diagram: none. Owner checks: none. Gates from the profile: `node affected-tests.mjs --e2e`, gitleaks, Stryker on the changed lines of `command-center/serve.mjs`.

## Out of scope

- Reading the profile in the kickoff (decision 3).
- `skills/jarvis/SKILL.md:70`, which tells Jarvis to register the context pack and the spec as `document` artifacts; it says what Jarvis records for the dashboard, not where the spec lives or whether it is committed, and STEPS-1 edits that row.
- The publisher's diagram check reading "the committed spec" (`skills/pull-request/SKILL.md:28`): pinned by `planned-diagram-docs.test.mjs`, and with a `null` location the story's `diagramRequested` and the profile still decide it.
- `workerRan`, `start()`'s signature and `adapters/harnesses.mjs` (WRAN-1); `command-center/serve.test.mjs` and `command-center/supervisor.mjs` (CODEXQ-1).
- Lane overlap: this story edits `serve.mjs` lines 161 and 166 (WRAN-1 edits `workerRan` in the same file) and `skills/ai-sdlc/SKILL.md` lines 83 and 93, `skills/ai-sdlc-setup/SKILL.md:69`, `profile.schema.json:121` and `skills/pull-request/SKILL.md:10`. STEPS-1 edits the same skill file in section 1's Before and after bullet, a different paragraph. The brief names NOTEST-1 as changing section 2, but the store has no NOTEST-1 story yet; when it starts, it rebases onto this paragraph or this story rebases onto its change. Whichever publishes second rebases.

## Plan critique

Two Claude seats, given the requirements, constraints and draft separately. Cross-model review is off by the owner's profile, so no second provider reviewed this plan. Findings and changes:

- Both seats (high): setup `SKILL.md:69` and `profile.schema.json:121` also state the null branch ("in the pull request description"), so AC 6 was false. Changed: both become pointers to section 2 (Fix, decision 6).
- Both seats (high/low): the kickoff's absolute paths contain "nullspec" in this worktree, so a bare "null" absence check fails here and passes in CI. Changed: AC 3 checks the null phrases only.
- One seat (medium-high): "the context pack the scout registered" names the wrong actor; Jarvis registers both documents. Changed: "the `document` artifact holding the context pack".
- One seat (medium-high): the publisher never reads section 2. Changed: `skills/pull-request/SKILL.md:10` points to it.
- One seat (medium): "record and commit the approved spec as section 2 says" is still an imperative to commit. Changed: "only where section 2 of the skill says".
- One seat (medium-low): a standalone null run had no named place for the spec. Changed: "kept outside the repository with the story".
- One seat (medium): `jarvis/SKILL.md:70` registers a spec document. Kept out of scope: it is what Jarvis records, not a rule on where the spec lives.
- One seat (medium): the Scout section's "appended to the committed spec" implies a commit. Kept: it describes the pack's place in the spec, and `plan-template.test.mjs:148` pins it; AC 6 names it.

## Context pack

Scout summary (Black Widow), NULLSPEC-1, issue #98, base origin/main 328ce0e.

Reproduced. `testingKickoff` in `command-center/serve.mjs:156-174` never reads the profile, so its text is identical for a profile with `specDir: null` and one with `specDir: "docs/specs"`. Both say to read the spec "at its saved location" (line 161) and, if it is missing, to "commit the approved spec with its context pack as the first story commit at the saved spec location" (line 166). Neither says what to do when the location is `null`. Script and output: `~/.ai-sdlc/stories/NULLSPEC-1/repro.mjs` and `repro-output.txt` (it starts a throwaway Command Center on port 0 with a temp `AI_SDLC_HOME`, approves a plan, captures the launched test-author prompt for both profiles: "identical: true", "mentions working notes or commit nothing: false").

### Files and entry points

- `command-center/serve.mjs:156` `testingKickoff(story, seqs, dbPath)`: builds the test author's (Bruce Banner's) first prompt. Not exported. Lines 161 and 166 hold the two spec-location sentences; line 172 inlines `story.plan` as "Approved plan (use only if the spec file is missing)".
- `command-center/serve.mjs:290`: its only caller, inside `beginWorker`'s `prepare` hook when a story starts a worker in `testing` (daemon start after approval, and Jarvis's explicit `serve.mjs start`, which appends its own text).
- `mission-console/profile.mjs` `readProfile(env)`: reads `<AI_SDLC_HOME or ~/.ai-sdlc>/profile.json`; returns `undefined` when absent, throws on unreadable or invalid JSON. Already used by `adapters/harnesses.mjs` `workerSettings`, which `serve.mjs` calls through `models()` inside a try/catch (`serve.mjs:381-388`).
- Profile shape: `repos["<owner>/<repo>"].specDir`. `story.repo` holds the same `owner/repo` key (store `create` field, `store.mjs:778`). ADR 0014: an absent `specDir` means `docs/specs`; an explicit `null` keeps specs out of the repository. Preflight resolves it the same way (`skills/ai-sdlc-setup/scripts/preflight.mjs:288`).
- `command-center/serve.test.mjs:285-375`: `approvedFixture` and the existing kickoff tests ("approving a plan ... starts a Codex test worker", "the test author reads only the test-first and Gates sections ..."). They capture `launched[0].prompt` through a fake `launch`. They do not set `AI_SDLC_HOME`, so a kickoff that reads the profile would read the machine's real profile there unless the profile is passed in.

### Rules that apply

- `skills/ai-sdlc/SKILL.md:83` and `:93` (the null branch the kickoff must match): with a spec location, commit the spec as `<branch-name>.md` there as the branch's first commit; with `null`, keep the spec (with the context pack appended) in the story's working notes outside the repository and put it in the PR description. No other file restates the kickoff's sentences (`git grep "saved spec location"` finds only `serve.mjs:166`; `git grep "saved location"` only `serve.mjs:161`).
- Other statements of the spec location (unchanged by this story, listed for the record): `skills/ai-sdlc-setup/SKILL.md:69`, `skills/ai-sdlc-setup/assets/profile.schema.json:121`, `docs/adr/0014-what-preflight-treats-as-a-problem.md:14`, `skills/ai-sdlc/SKILL.md:41,75,83,93`, `skills/ai-sdlc/references/plan-template.md:22,66`.
- AGENTS.md: no comments in source (comment ratchet); no new package dependencies; harness-neutral Command Center; a change to how worker turns start is checked by the delivery model and `node e2e/run.mjs` (this change alters only the kickoff text, not how turns start or decisions arrive; the e2e gate still runs). Tests signal only processes they spawned. Keep the repository free of personal or real-work names in test fixtures (`private-details.test.mjs`).
- Gates (profile): test `node affected-tests.mjs --e2e`; secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation via Stryker on changed ranges of `command-center/serve.mjs` (not a `command-center/ui` file, so mutants activate). Lint, typecheck, build, dependencies and static analysis declined.
- Spec location for this repository: `docs/specs/story/<branch-name>.md`, first commit after approval.

### Commands

- Focused: `node --test command-center/serve.test.mjs` (or a new test file, see Risks).
- Reproduction: `node ~/.ai-sdlc/stories/NULLSPEC-1/repro.mjs <worktree>`.
- Full: `node affected-tests.mjs --e2e` (run in the foreground or wait for exit; detached with WaitForExit if the command limit bites).

### Similar earlier changes

- CTX-1 (#39, eb2b50a): reshaped `testingKickoff` to read two skill sections and the spec; its spec `docs/specs/story/ctx-1-lean-test-author-context.md` kept the "create-and-commit-spec-if-missing" line unchanged.
- PLAN-1 (`docs/specs/story/plan-1-plan-template.md:130`): its review found this issue; not introduced there.
- #30 (90f4446): introduced the independent test-author start after approval.

### Risks

- Lane overlap: WRAN-1 edits `serve.mjs` `workerRan` (lines ~315+), CODEXQ-1 edits `serve.test.mjs`. Keep the source change inside `testingKickoff` and its call site. Putting the new tests in their own file (for example `command-center/testing-kickoff.test.mjs`, unit-testing an exported `testingKickoff`) avoids a `serve.test.mjs` conflict with CODEXQ-1; extending `serve.test.mjs` near line 329 risks one.
- Reading the profile in the kickoff adds a failure path: `readProfile` throws on a bad profile. The kickoff must not fail a test start for that; it needs a defined fallback (for example both branches stated conditionally).
- Determinism: existing kickoff tests do not isolate `AI_SDLC_HOME`; reading the real profile would make their prompts machine-dependent. Pass the profile (or the spec location) into the kickoff so tests set it.
- `story.repo` can be absent (fixtures create stories without it); the lookup then finds no repo entry and needs the same fallback.
- Spec file path: the branch holds a slash (`story/<slug>`), so `<specDir>/<branch>.md` is `docs/specs/story/<slug>.md`, matching this repository's committed specs.
