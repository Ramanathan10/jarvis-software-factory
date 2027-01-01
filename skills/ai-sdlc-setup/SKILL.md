---
name: ai-sdlc-setup
description: Interview the owner once per machine and once per repository, then save the AI SDLC profile that tells the lifecycle who the owner is, how they work, and which checks must pass before a pull request opens. Also confirms the software the lifecycle needs, such as Stryker, gitleaks, and the video tools, is installed, and offers to install what is missing. Use when AI SDLC preflight reports a missing or invalid profile or a missing component, when the owner says "set up AI SDLC", "change AI SDLC setup" or "redo AI SDLC setup", or when a story starts in a repository that has no profile yet.
---

# AI SDLC Setup

Detect what the machine and repository already answer, interview the owner only for decisions, and save one profile that `ai-sdlc` reads on every run. "The owner" is the person running this session.

The profile is a single file: `profile.json` in the AI SDLC home (`AI_SDLC_HOME`, default `~/.ai-sdlc`). It is never committed and never written into a repository.

| Part of the file | Holds |
|---|---|
| Top level | Who the owner is and how the owner works |
| `repos["<repo.slug>"]` | The checks, branch naming, shared resources and verification environment the owner uses in that repository |
| `adapters["<name>"]` | Answers only one agent harness needs; that adapter's setup document asks for them |

The schema is [profile.schema.json](assets/profile.schema.json) and a filled-in example is [profile.example.json](assets/profile.example.json). Every setting is a name, a command, or one of a fixed set of choices, so the same profile gives the same run. The profile is the owner's own: people working in the same repository may each keep different checks. It works the same from any agent harness. To keep work and personal setups apart on one machine, point `AI_SDLC_HOME` at a different folder for each.

## 1. Detect

From the target repository, run this skill's script with Node 24 or newer:

```
node <this skill>/scripts/preflight.mjs detect <repository>
```

It reports installed tools, where the Command Center is, whether a profile exists, the repository's name and default branch, package scripts, manifests, lockfiles, scanner and Stryker configuration, and CI files. Read the CI files it lists, and the repository's contribution guide and agent instruction files, for the commands the project already uses. Do not ask the owner for anything these answer.

When `repo.remote` is `null`, the repository has no `origin` remote. Stop and tell the owner before interviewing: every story's worktree is cut from the remote default branch and ends in a pull request, so the check refuses a repository that has not been pushed to its host. Adding the remote is the owner's step; do not create a remote repository or push for them unasked.

When `repo.defaultBranch` is `null` but `repo.remote` is not, run `git branch -r`. If it lists no `origin/` branch, nothing has been pushed: tell the owner to push the default branch before the first story. Otherwise detection could not tell which branch is the default: ask the owner which `origin` branch stories start from, then offer to run `git remote set-head origin <branch>`, which records it in their clone so detection finds it next time. Do not tell them to push a branch `git branch -r` already lists.

Its `components` list is the software the lifecycle runs beyond the agent: `git` and the pull request CLI, Stryker and gitleaks behind the gates, and `ffmpeg` and `hyperframes` for video. Each entry says what it is needed for, whether it was found, and a suggested install command.

The script cannot see what the agent host can do. Check your own tool list for the three abilities the evidence phases use, and note which are present:

- A browser tool that can open a local or private page and take a screenshot, for `before-and-after`.
- Computer use or a desktop screenshot tool, for a desktop app or a window the browser cannot reach.
- Screen recording, for a before-and-after recording of a transition. `ffmpeg` provides this when the host has no recorder of its own, so count it as present when detection found `ffmpeg`.

When a profile exists, also run `node <this skill>/scripts/preflight.mjs check <repository> <harness>`, with the harness this session runs in, and ask only the questions it has no answer for: its `unanswered` list names each one with its number below, machine or repository, and a warning that the harness has no model choice recorded is the Models question for that harness. Ask every one of them, one at a time, and skip only the questions the profile already answers, unless the owner asked to redo setup, in which case ask every question.

When the profile has no section for this repository, `check` reports no repository section: run the repository interview first, as for a first answer, and do not show the change table until the asked answers are saved in 3. Save. When `check` reports a legacy profile section that matches instead, follow the legacy step in 3. Save before anything else. Then, when nothing is unanswered, or after the asked questions are saved, run `node <this skill>/scripts/preflight.mjs answers <repository>`; if it prints problems, such as an invalid profile, fix them with the owner first. Show its rows as a numbered table by section, machine first, then this repository, each row with its question number, name and current answer. Ask which to change: one or more question numbers, a whole section, or "all". An answer of nothing ends setup with the report in 5. Hand off. Ask only the questions named, as in "Change an answer" below.

## 2. Interview

Ask in rounds, each question with a recommended answer worded so "yes" accepts it. Use the host's question tool when it has one. Ask each numbered item below as its own question, with its own choices: never fold one item into another's question or carry its answer in another's option descriptions, because the owner then accepts a setting they were never shown as a choice. When the profile already holds an answer, as in a change or a redo, recommend that current answer instead of the stock one, and when the two differ, name the stock recommendation in the question. Every answer is the owner's own; do not copy another person's profile or infer preferences from their history.

### Machine, once per machine

1. **Name.** What to call the owner (`ownerName`).
2. **Cross-model sharing.** Whether plans and code may go to additional model providers for critique and review (`crossModelReviewAuthorized`). Recommend no on a work machine until the owner confirms their employer's policy.
3. **Implementation level.** How `ponytail` implements (`implementationLevel`): `lite` builds what was asked and names the smaller option, `full` builds the smallest complete change, `ultra` first pushes back on any part the need does not justify. Recommend `full`.
4. **Review round limit.** How many times review may send a story back to build before the owner is asked how to proceed (`reviewRoundLimit`, 1 to 5). Recommend 3.
5. **Before and after.** Whether a story captures a before-and-after comparison (`beforeAndAfter`: `always`, `never`, or `auto`, where the planner decides for each story by the rule in `ai-sdlc`). Recommend `auto`.
6. **Architecture diagram.** Whether a pull request description gets an architecture diagram (`architectureDiagram`: `always`, `never`, or `auto`, where the planner decides for each story by the rule in `ai-sdlc`). Recommend `auto`.
7. **Models.** Which model each agent harness runs for each tier of work (`models`, keyed by the harness's install id, such as `claude-code` or `codex`). Ask only for the harness this session runs in, on a redo too, and leave the saved models of other harnesses as they are. When that harness has no model option, save `models` as it is, or `{}` when there is none. Otherwise first run `node <harnesses> models <harness> [repository]` (`<harnesses>` is `adapters/harnesses.mjs` in the Command Center folder detect reports) and show the owner the default it found and where that comes from; a worker the Command Center starts inherits the daemon's environment, so a default set by an environment variable applies there only when the Command Center was started with it. Then ask one question for `deep` (planning and review) and one for `standard` (scouting, tests, implementation, gates, evidence, the pull request, the retro, and the background Jarvis, `coordinator`): recommend "Keep <harness>'s default (today <default>)", and offer other names only from that output. When it found no names, ask the owner to read them from the harness's own model picker; never suggest a name from memory, since model names change. Save every answer, "keep the default" as `null`, so a tier left out means the question was never asked. Ask about `phaseTiers`, which moves a single phase to another tier, only when the owner wants one moved.
8. **Missing components.** Show the owner one table of every component and host ability from detection: what it is for, and whether it is available. For each missing component, ask whether to install it now, using the suggested command, or to go without. Install only what the owner approves, one command at a time, then run detection again to confirm it is found. `hyperframes` is a separate engine this repository has not vetted; say so when offering it, and install it in the video project, not globally. Save a declined optional component in `declinedComponents` so the check stops raising it. A missing host ability cannot be installed from here: tell the owner which evidence it rules out (screenshots, desktop capture, or recordings) and that enabling it is a setting of their agent host.
9. **Replacement skills.** The owner's own skill for a phase, used instead of the default on this machine (`replacementSkills`, keyed by phase, as `Replacement skills` in `ai-sdlc` says). Ask only when the owner asks to change it, not in a first interview or on a redo. Offer the installed skills that are not the factory's.

### Repository, once per repository

1. **Quick gate.** The checks that run after every build or return to build: the gates and any checks the owner names (`checks`, each `{ name, command, stage }` with stage `quick`). Before asking, read the repository's scripts, project files, test projects, pipeline files and contribution guide, and list each check found with its command or pipeline, where found, and a suggested stage with a reason. Suggest checks only from what you find: setup never invents a command, and says so when a stage has none. Propose a command for each gate from what detection found, and ask the owner to confirm or correct the set: `test`, `lint`, `typecheck`, `build`, `secrets`, `dependencies`, `staticAnalysis`, `mutation`. A gate with a command is required before every pull request. A gate the owner declines is saved as `null`, which records the decision so it is not asked again. Setup suggests gitleaks for `secrets` and no tool for `dependencies` or `staticAnalysis`; propose those two only when the repository or its CI already uses a scanner, and otherwise save them as `null`. Suggest gitleaks on the story's own commits, `gitleaks git --no-banner --log-opts={base}..HEAD`: `{base}` is replaced with the remote default branch at run time. A scan of the whole history fails every story once the default branch holds a single finding, whatever the story changes. Setup saves `checks` once both questions are answered, quick entries from this one and final entries from question 4; `[]` records that there are none.
2. **Missing tools.** For a gate or check the owner wants whose tool is not installed, ask whether to install it now with the suggested command from detection, use an alternative that is installed, or leave the gate out or drop the check from `checks`. Do not install anything yourself without approval. A tool added to the repository, such as Stryker as a development dependency, changes its manifest and lockfile; say so before installing, and leave that change uncommitted for the owner to put through the repository's normal review. Prefer scanner commands that use a configuration committed to the repository and do not send code or metrics to an outside service.
3. **Mutation testing.** Recommend Stryker on what the story changed where it supports the language (`npx stryker run --reporters "clear-text,progress,json" --mutate "{ranges}"` for JavaScript and TypeScript, `dotnet stryker --mutate {files}` for C#). `{files}` is replaced with the changed production files at run time, and `{ranges}` with the lines changed in them, as `path:start-end` items separated by commas; use `{ranges}`, in quotes, only with a tool that takes line ranges.
4. **Final gate.** What runs once, in publishing, after review: the local end-to-end and functional checks the owner names (`checks` entries with stage `final`, found and suggested as in question 1, never invented), and the CI pipelines that must succeed before a pull request is reported ready, with whether each only triggers on the default branch (`requiredPipelines`). A repository with required pipelines gets a draft pull request, marked ready after they pass. Answering question 1 on an old profile asks this question's final checks too.
5. **Review bot.** Whether Greptile reviews pull requests in this repository (`reviewBot`: `greptile` or `none`).
6. **Spec location.** Where the approved spec is committed (`specDir`, default `docs/specs`), or `null` to keep specs out of the repository; section 2 of `ai-sdlc` says where the spec goes then.
7. **Sharing limit.** Whether this repository forbids cross-model sharing even when the machine allows it (`crossModelReviewAuthorized: false`). Omit the field otherwise.
8. **Branch naming.** How story branches are named (`branchPattern`), with `{id}` for the work item id and `{slug}` for a short form of its title. Propose the pattern the repository's recent branches follow; otherwise recommend `story/{id}-{slug}`.
9. **Worktree folder.** Where this repository's story worktrees are created (`worktreeRoot`); each story gets `<worktreeRoot>/<branch>`. Recommend a folder named `<repository>-worktrees` beside the repository. Ask where, not whether: every story runs in its own worktree.
10. **Team rules.** How this repository's team works, for the agent to follow (`teamRules`): a list where each entry is a web address, a file path, or an instruction written out, such as how pull request comments are answered. Save the owner's entries as given; an empty list records that there are none.
11. **Work tracker.** Where this repository's stories are tracked (`readiness.tracker`: `none`, `azure-devops`, `github`, or `linear`). Recommend the one detection suggests: `github` when the remote is on GitHub and its issues are used, otherwise `none`. For `none`, save only that and ask nothing more. Otherwise ask which checks apply (`checklist`: `testsPass`, `tasksClosed`, `prMergedToTarget`, `prLinked`, `effortSet`, `userConfirm`) and the branch pull requests merge into (`targetBranch`). For `azure-devops` also ask the `organization` and `project`, and offer the effort field, the value that means unestimated, the task states that count as closed, and the handoff task's title and assignee if the team uses one. GitHub issues carry no effort, so leave `effortSet` out there. For `azure-devops` or `linear`, tell the owner the check is unproven on that tracker; the factory runbook's Readiness check says why and what Azure DevOps needs from them.
12. **Shared resources.** Local services, databases, ports, or hosts that parallel stories in this repository must not fight over (`sharedResources`). Offer the ones detection found, and the old machine-wide answer when the check's warning quotes one. A port or database that two repositories use is listed in both, because a story sees only its own repository's list.
13. **Verification environment.** Where before-and-after and live tests run by default in this repository (`defaultVerificationEnvironment`). Offer the old machine-wide answer when the check's warning quotes one.
14. **Replacement skills.** This repository's replacements (`replacementSkills`, as `Replacement skills` in `ai-sdlc` says). Ask only when the owner asks to change it, not in a first interview or on a redo. Offer the installed skills that are not the factory's; `null` returns a phase to the default.

## Change an answer

Ask each answer the owner chose to change with its question's own wording and choices from 2. Interview, recommending the current answer, and verify it as 4. Verify does for what changed.

- Before writing, keep a copy of the current `profile.json`. When the check then reports a new problem, or a changed gate fails on the unchanged remote default branch, show the output and ask whether to correct the new answer, keep the old one by restoring the copy, or, for a gate, save it as `null`, or, for a check, drop it from `checks`. The old answer stays in force until the new one passes.
- Re-ask only the dependents the change makes stale, each recommending its current answer:

| Changed | Dependents |
|---|---|
| Quick gate | Missing tools for that gate's tool and each new check's tool, and its run on the default branch; each new check's run on the default branch |
| Final gate | Missing tools for each new check's tool; each new check's run on the default branch; `triggersOnlyOnDefaultBranch` for each new pipeline |
| Mutation testing | The Stryker install question |
| Work tracker to `none` | Nothing is asked; every sub-answer is removed |
| Work tracker to `github` or `linear` | Checklist and target branch are re-asked |
| Work tracker to `azure-devops` | Checklist, target branch, organization and project are asked; the effort field, unestimated value, closed task states and handoff task are offered, as on a first answer |
| Cross-model sharing off | Each repository's Sharing limit is moot and left as saved |
| Cross-model sharing on | This repository's Sharing limit is asked |
| Models | `phaseTiers`, only if the owner wants a phase moved |
| Missing components | `declinedComponents` |

- Whatever the new tracker is, remove the sub-answers it does not use, as the check's warnings name them (a checklist warning names one entry; remove only that entry), and tell the owner what was removed.
- Write only the changed fields and their dependents; every other answer stays as saved.

## 3. Save

Write `profile.json` to the AI SDLC home, creating the folder if needed, with the repository's answers under the exact `repo.slug` key reported by detect in `repos`. When a profile exists, every saved field setup did not ask about stays as it is, including `workerPermissions` and other harnesses' models: change that file, do not build a new one from the interview. Azure DevOps uses organization/project/repository. The key keeps the remote's URL encoding, such as `%20` for a space: it matches the remote, profiles saved since then need no second move, and it has no spaces to quote on a command line. A self-hosted Azure DevOps Server remote gets no key: check reports that it cannot identify the repository, and no story runs there. If check reports a legacy profile section that matches, show the owner the old key, the new key and the gates and required pipelines in check's `legacy`, and say the old key may also have served another repository of that name; on their yes run the `migrate` command check names. It keeps a copy of `profile.json` beside it and moves the section unchanged. If check reports an ambiguous legacy profile, confirm the mapping with the owner before saving the section under the new key by hand. Before starting a story, verify the gates and required pipelines returned by check against the confirmed repository. Save every answer, including one that matches the default, so the file shows the owner's whole way of working. Save `commandCenterPath` as detect reported it, without asking; if detect reported `null`, tell the owner to run `node install.mjs` from the software-factory checkout and detect again. Write nothing into the repository: no profile file, and no part of the AI SDLC home.

The profile holds names, commands, and settings. Never write a password, token, key, or connection string into one; name the resource and let the tool's own sign-in supply the credential.

## 4. Verify

```
node <this skill>/scripts/preflight.mjs check <repository> <harness>
```

`<harness>` is the harness this session runs in, so the check also reports a missing model choice for it. It validates the profile against the schema, confirms the tool of each gate and of each check in `checks` exists, and reports each component as found or missing. `problems` stop a story; `warnings` do not. A repository with no `origin` remote, a missing tool that a required gate or a check names, or missing `git`, is a problem. A missing pull request CLI or optional component is a warning. Fix every reported problem with the owner. A warning that names a question, such as "The profile has no answer for ..." or "<harness> has no model choice recorded", is answered by asking that one question and saving the answer, not by the missing-components question. A warning that says a field "is not used when the tracker is ..." names no question to re-ask: answer it by removing that named field, or for a checklist warning only the named checklist entry, from the profile with the owner's agreement, and ask the Work tracker question only if the owner says the tracker is wrong. A warning that the harness "cannot hold a worker" to `restricted` is told to the owner once; it names no question, and nothing is installed for it. Return to the missing-components question for each other warning.

The check confirms the tool of each gate and check exists, not that it passes. After a repository interview, run each required gate and each check in `checks` once on the unchanged remote default branch, in a temporary worktree or a clean checkout of it, so the result does not depend on local edits. Skip `mutation`, which needs changed files. A gate that fails there would fail every story before the story changes anything. Show the owner the output and ask whether to correct the command, fix the repository first, or save a failing gate as `null`; for a failing check, correct its command or drop the entry from `checks`, since a check cannot be `null`. Do not save a gate or check that fails on the default branch without their decision.

A `secrets` gate limited to `{base}..HEAD` has no commits to scan on the default branch. Run the scanner once over the whole history instead, for example `gitleaks git --no-banner`, and report what it finds as information, not as a failed gate. For findings that are test fixtures or other false positives, suggest an allowlist in the scanner's configuration committed to the repository. For a real credential, tell the owner it needs rotating; an allowlist does not make it safe.

## 5. Hand off

End setup with a short report, not just "done":

1. The saved profile and the gates that will run before a pull request.
2. What is ready and what is not: each component and host ability, and for each one that is missing, the evidence or gate the lifecycle will go without.
3. The check's `nextSteps`, in the owner's words: name a feature or bug to start a story, or say "Be Jarvis" to coordinate several from the Command Center.
4. What workers may do: workers started from the command line have full control unless the profile saves `"workerPermissions": "restricted"`, which limits them to their worktree and the programs the gates use. In the GitHub Copilot app a worker has the Jarvis chat's permissions instead.

When setup changed answers, name each answer changed and each sub-answer removed, and say in one sentence that open stories pick up the change at their next worker turn or check.

Tell the owner to run setup again ("change AI SDLC setup") to change any answer, or say "redo AI SDLC setup" for the whole interview.

Then give the owner a home for the factory. When the host can list and rename its chats, and no chat is already named "Jarvis", rename this chat to "Jarvis" and say so. When a Jarvis chat exists, point the owner to it and leave this chat's name alone. When the host cannot rename, ask the owner to rename it.

## Later changes

When `ai-sdlc` needs an answer the profile lacks, such as a new repository or a new pipeline, or the check warns that a question has no answer or a harness has no model choice recorded, ask that one question and update the profile; do not rerun the whole interview. When the check reports a tool or component that has gone missing, return to the missing-tools or missing-components question for it. When it reports that `commandCenterPath` no longer holds the Command Center, which happens after the checkout is moved, tell the owner and save the folder the message names. A warning that a tracker sub-answer "is not used when the tracker is ..." is answered by offering to remove the field it names (for a checklist warning, only the entry it names, never the whole checklist), or to change the Work tracker answer.
