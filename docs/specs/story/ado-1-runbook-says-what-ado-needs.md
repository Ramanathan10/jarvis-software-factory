# ADO-1: The runbook says what an Azure DevOps team needs for the readiness check, and which trackers are unproven

Work item: #28. Branch `story/ado-1-runbook-says-what-ado-needs`, base `eca4d3d`. Spec: `docs/specs/story/ado-1-runbook-says-what-ado-needs.md`.

## What changed since you approved

One sentence, in the Design's first Azure DevOps bullet and in acceptance criterion 2. Nothing else changed.

- Before: "The preflight check never reads the tracker setting: it reports a missing `az` only when `origin` is on Azure DevOps, for opening pull requests, and never checks the extension or the sign-in."
- After: "The preflight check's `az` check ignores the tracker setting: it reports a missing `az` only when `origin` is on Azure DevOps, for opening pull requests, and never checks the extension or the sign-in."

Why: review round 1 found the old sentence false, and I confirmed it in the code. The preflight check does read the tracker setting: `staleTrackerWarnings` in `skills/ai-sdlc-setup/scripts/preflight.mjs` reads `readiness.tracker` to warn about unused fields, and the check prints `repo.readiness`, which this same runbook section tells Jarvis to read before running the readiness check. What is true is narrower: the `az` entry in `components()` depends only on `origin` being on `dev.azure.com` or `visualstudio.com`, never on the tracker, and never checks the extension or the sign-in. The new sentence says only that.

## Problem

The readiness check supports three trackers, but only the GitHub reader has read a real story. The Azure DevOps reader has run only against a stand-in for `az` in `readiness-sync/trackers.test.mjs`, and Linear has never been read from a real story. Nothing in the docs says so, and nothing says what an Azure DevOps team must install, sign in to and be allowed to read before the check can work. A team that picks Azure DevOps today finds out by failure, and the failure prints `az`'s command without `az`'s reason, because the reader discards its error output.

Scout summary (context pack on `eca4d3d`): the Azure DevOps reader (`readiness-sync/trackers.mjs`) runs `az account show --query user.name`, then `az boards work-item show --id <n> --expand relations --org https://dev.azure.com/<org>`, then `az boards work-item show` per child task and `az repos pr show` per linked pull request. Checked against the az documentation: `--expand` values, `--org`, no `--project` on `show`, and `System.AssignedTo` as an identity object with `uniqueName` all match, so no field or format the stand-in gets wrong was found. The runbook says nothing today about what the tracker needs: the CLI and its `azure-devops` extension installed beforehand, an `az login` sign-in that matches the story's Assigned To, the organization setting, read access, and the effort field per process. The preflight check reports a missing `az` only when `origin` is on Azure DevOps, and never checks the extension or sign-in.

## Settled decisions

1. No Azure DevOps access (owner, Jarvis chat): there is no Azure DevOps organization and no `az` CLI here. #28's two real-tracker criteria close as not possible here; they do not move to a new issue.
2. Linear is dropped (owner, Jarvis chat: "I don't really care about Linear"). Its status is stated as unproven where the docs list trackers; the Linear reader is not changed.
3. Say plainly that Azure DevOps has run only against a stand-in (owner, Jarvis chat).
4. Change no reader code unless it disagrees with the az documentation (owner, Jarvis chat). The scout found no disagreement, so this story changes no code (planner, from the context pack).
5. The one statement of which trackers are proven and what Azure DevOps needs lives in the runbook's Readiness check; `README.md` and `ai-sdlc-setup` point to it instead of restating it (planner, AGENTS.md "keep one statement of each rule").
6. The runbook does not say the readiness check needs `unrestricted` workers: Jarvis runs `node <readiness>`, and `node` starts `az` itself, so a harness allow list on the command never sees `az`. The existing sentence on Azure DevOps repositories needing `unrestricted` workers is about workers that run `az` directly to open a pull request, and stays as it is (planner).
7. Before and after: none. Architecture diagram: none (owner, Jarvis chat).

## Design

### `skills/jarvis/RUNBOOK.md`, section "Readiness check" only

After the paragraph that begins "The trackers are the rows of `readiness-sync/trackers.mjs`", add:

```markdown
Only the GitHub reader has read a real story. The Azure DevOps reader has run only against a stand-in for `az` in its tests, and no real Linear story has been read, so both are unproven: the first team on either may meet a field, format or permission the check misreads.

Before the first check on Azure DevOps, the owner needs:

- The Azure CLI with its Azure DevOps extension, added beforehand with `az extension add --name azure-devops`. The check starts `az` with no input, so `az` cannot stop to offer the extension. The preflight check's `az` check ignores the tracker setting: it reports a missing `az` only when `origin` is on Azure DevOps, for opening pull requests, and never checks the extension or the sign-in.
- A sign-in with `az login`, adding `--allow-no-subscriptions` for an account with no Azure subscription. A personal access token alone is not enough: the check asks `az account show` who is signed in.
- That sign-in to be the person the story is assigned to. The check compares its user name with the work item's Assigned To unique name, ignoring case, and skips a story assigned to anyone else. If every story comes back `skipped`, compare `az account show --query user.name` with the work item's Assigned To.
- `readiness.organization` and `readiness.project`, set through `ai-sdlc-setup`. Only the organization reaches `az`.
- Basic access or higher, with permission to read the story, its child tasks, and the Git repositories of the pull requests linked to it.
- When the checklist includes `effortSet`, the effort field of the project's process: the default `Microsoft.VSTS.Scheduling.StoryPoints` is Agile's; Scrum and Basic use `Microsoft.VSTS.Scheduling.Effort`, and CMMI uses `Microsoft.VSTS.Scheduling.Size`.

When `az` fails, the check prints `The story could not be read:` with the `az` command but not `az`'s own message. Run that command in a terminal to see why, usually a missing sign-in, extension or permission. On macOS and Linux, an `az` that is not installed prints `spawnSync az ENOENT` instead.
```

Nothing else in the runbook changes. PROVEN-1 edits other sections of this file.

### `README.md`, the `readiness-sync/` row

Append to the row, after "it never writes to any of them.": "The [factory runbook](skills/jarvis/RUNBOOK.md)'s Readiness check says which trackers have read a real story and what Azure DevOps needs from the owner."

### `skills/ai-sdlc-setup/SKILL.md`, question 11 (Work tracker)

Append to the question: "For `azure-devops` or `linear`, tell the owner the check is unproven on that tracker; the factory runbook's Readiness check says why and what Azure DevOps needs from them."

### `readiness-sync/tracker-docs.test.mjs` (new)

Pins the added sentences in the three files, in the style of `command-center/closed-notice-docs.test.mjs`. No other code or test changes.

## Acceptance criteria

1. `skills/jarvis/RUNBOOK.md`'s Readiness check contains, word for word, "Only the GitHub reader has read a real story. The Azure DevOps reader has run only against a stand-in for `az` in its tests, and no real Linear story has been read, so both are unproven: the first team on either may meet a field, format or permission the check misreads."
2. The same section lists what Azure DevOps needs from the owner, containing each of these word for word: "`az extension add --name azure-devops`", "The preflight check's `az` check ignores the tracker setting: it reports a missing `az` only when `origin` is on Azure DevOps, for opening pull requests, and never checks the extension or the sign-in.", "A personal access token alone is not enough: the check asks `az account show` who is signed in.", "The check compares its user name with the work item's Assigned To unique name, ignoring case, and skips a story assigned to anyone else.", "If every story comes back `skipped`, compare `az account show --query user.name` with the work item's Assigned To.", "Only the organization reaches `az`.", "Basic access or higher, with permission to read the story, its child tasks, and the Git repositories of the pull requests linked to it.", and "Scrum and Basic use `Microsoft.VSTS.Scheduling.Effort`, and CMMI uses `Microsoft.VSTS.Scheduling.Size`."
3. The same section contains "When `az` fails, the check prints `The story could not be read:` with the `az` command but not `az`'s own message." and "On macOS and Linux, an `az` that is not installed prints `spawnSync az ENOENT` instead."
4. Each sentence in criteria 1 to 3 appears after the "## Readiness check" heading and before the next "## " heading, so the edit stays in that section.
5. `README.md` contains "The [factory runbook](skills/jarvis/RUNBOOK.md)'s Readiness check says which trackers have read a real story and what Azure DevOps needs from the owner." and does not contain "only against a stand-in", which stays in the runbook alone.
6. `skills/ai-sdlc-setup/SKILL.md` contains "For `azure-devops` or `linear`, tell the owner the check is unproven on that tracker; the factory runbook's Readiness check says why and what Azure DevOps needs from them."
7. `readiness-sync/trackers.mjs`, `readiness-sync/trackers.test.mjs` and the Linear row are unchanged: `git diff origin/main...HEAD --stat` lists only the three docs, the new test file and the spec.
8. The pull request says #28's two real-tracker criteria (a real Azure DevOps read, a real Linear read) are closed as not possible here, the stand-in-difference criterion has nothing to fix because the reader matches the az documentation, and the runbook criterion is met for Azure DevOps only, with Linear dropped by the owner.

## Test level

Text test, the lowest useful level for a docs-only story. A separate test-author subagent writes `readiness-sync/tracker-docs.test.mjs` first: one test per file for criteria 1, 2, 3, 5 and 6, each asserting the exact sentences with `includes`, plus one that slices the runbook between "## Readiness check" and the next "\n## " and asserts criteria 1 to 3 inside that slice (criterion 4). All fail on `eca4d3d` because none of the text exists. No existing test pins the README `readiness-sync/` row, setup question 11 or the end of the Readiness check, so the additions break none (`git grep` over `*.test.mjs`). Criterion 7 is checked by the reviewer from the diff; criterion 8 by the publisher.

For the revised sentence in criterion 2: this phase changes neither the runbook nor the test. Once you approve, the test author changes the pinned sentence in `readiness-sync/tracker-docs.test.mjs` to the new one, and the spec follows this plan. That test then fails on `fb6b1da`, whose runbook still carries the old sentence, and the implementer changes that one sentence in `skills/jarvis/RUNBOOK.md` to make it pass.

Focused: `node --test readiness-sync/tracker-docs.test.mjs`. Full gate: `node affected-tests.mjs --e2e`. Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation testing does not apply with no production code; the test is checked instead by removing each pinned sentence in a scratch copy and seeing its test fail.

## Run decisions

Before and after: none (`comparison` false on the `plan` event). Architecture diagram: none.

## Out of scope

- Reading a real Azure DevOps work item or a real Linear story (settled decision 1).
- Any change to the Azure DevOps or Linear reader, the engine, the stand-in tests, the preflight check or the profile schema, including the unused `project` setting and the discarded `az` error output; those are behaviour changes for a story with a real organization to prove them.
- What GitHub or Linear need from the owner.
- Trackers beyond the three, and writing back to a tracker.
- The runbook's other sections, which PROVEN-1 (#21) edits; whichever story publishes second rebases onto the first. PROVEN-1 states what is unproven about harnesses and platforms; if it adds a general list of what is proven, the second to publish makes one statement point to the other, so the repository keeps one statement of tracker proof.
- ADR 0013 and the profile schema, which name the trackers but are records and structure, not prose to correct.

## Plan critique

Two Claude seats, each given the same packet separately. Cross-model review is off for every story by the owner's rule, so no second provider reviewed this plan. Both seats found no disagreement between the reader and the current az documentation (one fetched the `az boards work-item` and `az repos pr` pages), and confirmed decision 6 and the effort fields.

1. Both: the preflight sentence was half wrong. `detect()` lists `az` for every repository; only the `components` entry depends on an Azure DevOps `origin`, and it is for opening pull requests, never the extension or sign-in. Reworded, and criterion 2 pins the new sentence.
2. Both: "run that command in a terminal" fails when `az` is missing off Windows, where the error is `spawnSync az ENOENT` with no command. Added a sentence and pinned it in criterion 3.
3. Seat 1: criterion 7's two-dot diff would list other stories' files once main moves. Now three dots.
4. Seat 1: criterion 5's "does not restate" named no text. It now names the phrase that must not appear.
5. Seat 2, unconfirmed: a guest or Microsoft-account sign-in may give `az account show` a user name that differs from Assigned To, so every story is skipped silently. Added a sentence telling the owner what to compare; the runbook does not claim the cause.
6. Seat 1: an owner who changes tracker later might miss the setup notice. Rejected: "Change an answer" asks each changed answer with its question's own wording, which includes the notice.

## Context pack

Scouted on `eca4d3d` (origin/main), read-only. Issue #28 asks for four things: a real Azure DevOps read, a real Linear read, fixes for any stand-in differences, and runbook text on what each tracker needs. After the owner's choices only the last survives, for Azure DevOps only; the two real-tracker criteria close as not possible here (no Azure DevOps organization, no `az` on this machine), and Linear is dropped except for stating it is unproven.

### Files and entry points

- `readiness-sync/trackers.mjs` (105 lines): the one table of trackers. The `azure-devops` row `needs: ['organization', 'project']`, validates the organization name (letters, digits, hyphens; ADR 0025), and `read()` runs, through `readOnly` (only `show`/`list` verbs):
  1. `az account show --query user.name -o json` for the signed-in user;
  2. `az boards work-item show --id <story> --expand relations --org https://dev.azure.com/<org> -o json`;
  3. per child relation (`rel` `System.LinkTypes.Hierarchy-Forward`, id taken from the URL's last digits): `az boards work-item show --id <task> ...`, reading `System.Title`, `System.State`, `System.AssignedTo` (`uniqueName`, else `displayName`);
  4. per relation whose URL holds `/Git/PullRequestId/`: `az repos pr show --id <pr> ...`, reading `pullRequestId`, `status`, `targetRefName`;
  5. effort from `settings.effortField` (default `Microsoft.VSTS.Scheduling.StoryPoints`).
  The `project` setting is required by `needs` but never passed to any `az` command.
  On Windows `az` runs through a shell with every argument checked against `[A-Za-z0-9._:/-]` (`runJson`).
  The `linear` row is `reads: 'in-app'`: the agent supplies the snapshot.
- `readiness-sync/check-story.mjs`: the `<readiness>` CLI; returns `skipped`, `problem`, `inApp` or a checklist.
- `readiness-sync/engine.mjs`: pure rules. Skips a story not assigned to the signed-in user (case-insensitive compare of `story.assignee` with `user`). Defaults: `closedTaskStates` `['Closed', 'Done']`, checklist `prMergedToTarget, prLinked, userConfirm`, phases `ci, merge, closed`.
- `readiness-sync/trackers.test.mjs`: the az stand-in. A `recorder` returns hand-written JSON (`account show` → `'owner@example.test'`; story with `System.AssignedTo.uniqueName` and StoryPoints; PR `{ pullRequestId, status: 'completed', targetRefName: 'refs/heads/main' }`); Windows-only tests put a stand-in `az.cmd` on PATH. No test has run a real `az`.
- `skills/jarvis/RUNBOOK.md` lines 173-191, "Readiness check": how Jarvis runs the check and what each output means. It says nothing about what a tracker needs from the owner and nothing about which trackers have been proven. Line 53 already says an Azure DevOps repository needs `unrestricted` workers because a restricted Claude Code worker cannot run `az`.
- Places that list the trackers (each needs Linear's and Azure DevOps's proof status, or a pointer to the one statement):
  - `README.md:42`: "`trackers.mjs` is the one table of trackers (Azure DevOps, GitHub, Linear)".
  - `skills/ai-sdlc-setup/SKILL.md:74`: the Work tracker question (`none`, `azure-devops`, `github`, `linear`).
  - `skills/jarvis/RUNBOOK.md:186`: the `inApp` row names Linear.
  - `docs/adr/0013-readiness-checks-only-read.md:7`: names the three trackers (ADRs are records; leave them).
  - `skills/ai-sdlc-setup/assets/profile.schema.json:93-96`: tracker enum and Azure DevOps field descriptions (schema, no prose to change).
- `skills/ai-sdlc-setup/scripts/preflight.mjs:125-133`: checks `az` is installed only when the repository's `origin` is on Azure DevOps. A GitHub-hosted repository with an `azure-devops` tracker gets no `az` check, and nothing checks the `azure-devops` extension or sign-in.
- `skills/pull-request/SKILL.md:33` already names `az extension add --name azure-devops` and `az login` for opening a PR on Azure DevOps.

### Rules that apply

- AGENTS.md: no personal or real work details (no real organization, project or people names; use placeholders like `your-org`, as the tests do); keep one statement of each rule; source files carry no comments; run `node affected-tests.mjs --e2e` before committing; `private-details.test.mjs` checks tracked files.
- ai-sdlc: a story that changes only docs still gets a red test on the text it adds (the repository's pattern is a `*-docs.test.mjs` asserting exact sentences, as `command-center/closed-notice-docs.test.mjs` does). Mutation is not applicable with no production code; a test guarding wording is checked by reverting each guarded passage in a scratch copy.
- Owner's choices (do not re-ask): no Azure DevOps access; real-tracker criteria close as not possible here; Linear dropped, stated as unproven; change no reader code unless the reader disagrees with the az documentation.
- Parallel stories: PROVEN-1 (#21) also edits `skills/jarvis/RUNBOOK.md` and perhaps `README.md`; keep this change inside the "Readiness check" section and the tracker lines; the second to publish rebases.
- Team rule: reply to every PR comment before resolving it. Merge by squash or rebase only.

### Commands

- Focused: `node --test readiness-sync/trackers.test.mjs` and the new docs test file.
- Full gate: `node affected-tests.mjs --e2e` (foreground, or detached and waited on).
- Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`.

### Similar earlier changes

- ADR 0025 (the Azure reader validates arguments instead of escaping them) and issue #15: the last change to the Azure reader.
- ADR 0013: readiness checks only read and decide from a snapshot.
- `command-center/*-docs.test.mjs` (CLOSEDQ-1, lesson PR, CI failure): docs-only stories guarded by exact-sentence tests.

### Risks

- The reader against the az documentation (learn.microsoft.com, checked this turn): `az boards work-item show` takes `--id`, `--expand` (`all, fields, links, none, relations`) and `--org`, and has no `--project`, so leaving `project` out is correct; `System.AssignedTo` is an identity object with `displayName` and `uniqueName` in API 7.1, as the stand-in returns; `az repos pr show` takes `--id` and `--org`. The docs give no sample relation list, PR output or PR status values for `show`, so the `Hierarchy-Forward` rel, the `vstfs:///Git/PullRequestId/<project>%2F<repo>%2F<id>` URL, and `pullRequestId`/`status`/`targetRefName` rest on the REST API's known shape, not a page read here. No field or format the stand-in gets wrong was found, so no code change is proposed.
- Sign-in gap the runbook must state: the reader asks `az account show` for the signed-in user, which reads the `az login` account. The az docs say the extension's commands can run on a personal access token alone (`az devops login` or `AZURE_DEVOPS_EXT_PAT`), but a token alone does not give `az account show` an account, so the reader needs `az login` (with `--allow-no-subscriptions` for an account without an Azure subscription). This comes from how `az account show` works, not from a run here.
- The signed-in `user.name` must equal the story's `System.AssignedTo.uniqueName` (case-insensitive) or the check skips the story as someone else's. For a service principal or an account whose sign-in name differs from its Azure DevOps unique name, every story would be skipped. Unproven.
- Effort field differs by process: Agile `Microsoft.VSTS.Scheduling.StoryPoints` (the default), Scrum `Microsoft.VSTS.Scheduling.Effort`, CMMI `Microsoft.VSTS.Scheduling.Size`. Closed task states: Agile and CMMI `Closed`, Scrum and Basic `Done`, both in the default list.
- Permissions: the az docs name at least Basic access and membership of Project Collection Valid Users for the CLI, and the OAuth scope `vso.work` to read work items. Reading linked PRs needs read access to the Git repositories they live in. Exact permission names ("View work items in this node", repository Read) are from Azure DevOps's security model, not a page read here.
- Without the extension, the first `az boards` command tries to install it; the reader starts `az` with stdin closed, so the runbook should tell the owner to run `az extension add --name azure-devops` first.
- A wording test pins sentences; PROVEN-1 rewording nearby lines on rebase could conflict.
