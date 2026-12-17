# FIRSTRUN-1: A first run reaches the setup questions, the GitHub Copilot app picks up the install, and the two problems the checks found are fixed

Work item: #161. Branch `story/firstrun-1-first-run-reaches-setup`, base `eca4d3d`. Spec: `docs/specs/story/firstrun-1-first-run-reaches-setup.md`.

## Problem

#29 shipped the installer without two hand checks: a first run reaching the setup questions, and the GitHub Copilot app picking up the install. The first run was checked by hand with saved evidence; the Copilot app rests on the owner's word, with no saved evidence. The first-run check also found two problems:

- **The installer copies untracked files.** `install.mjs` copies `command-center`, `mission-console`, `readiness-sync` and each skill folder whole (`extensionParts`, line 15; `wanted()` and `files()`, lines 19-29; `copy()`, 41-44). Anything untracked or ignored in the checkout goes into `~\.copilot`. The installed extension holds `mission-console/--help` today, a 28 KB SQLite database left untracked in the main checkout. A story database or test leftovers would travel the same way. It affects anyone who installs from a working checkout, including the maintainer.
- **First-run setup can say a pushed branch is missing.** `preflight.mjs detect` reads the default branch only from `refs/remotes/origin/HEAD` (line 332), which only a clone sets. In a repository whose `origin` was added and `main` pushed, `defaultBranch` is `null`, and the first-run Jarvis told the owner "`origin` needs a pushed `main` before the first story can start". That was false. It affects a first-time user who created their repository locally.

## Settled decisions

1. A worker runs the first-run check in a temporary AI SDLC home; Jarvis checks the GitHub Copilot app with computer use (owner, story brief: "A worker, then me"). Decision 4 replaces the Jarvis half.
2. Finding A is fixed in this story by copying only tracked files (`finding-a-install-copies`: "Fix here: copy only tracked files").
3. Finding B is fixed in this story with a local fallback in preflight and a rule in the setup skill (`finding-b-default-branch`: "Fix here: local fallback in preflight plus the skill rule").
4. AC2 rests on the owner's word, with no saved evidence (no command output or screenshots). The owner's answer to `copilot-recheck-no-evidence`: "I checked the app myself: publish, and say AC2 rests on my word with no saved evidence". It replaces the earlier choice (`copilot-app-check-evidence`) to have a chat Jarvis check the app and save evidence before the PR.
5. A folder git tracks nothing in, such as a checkout that is not a git repository or a new skill not yet committed, is still copied whole, so installing from a downloaded archive keeps working (planner).
6. The preflight fallback reads only local refs, never the network, so an offline machine or a credential prompt cannot stall detection (planner).
7. Before and after: none. Architecture diagram: none (story brief). Cross-model review stays off (owner).
8. No finding moves to a new issue, so nothing is filed.

## Design

### install.mjs

`wanted()` asks git which files it tracks under each source folder: `git -C <folder> ls-files -z`, run with the folder as the working directory so the names come back relative to it. It reads the index, so a staged file counts as tracked. Of the files git lists, only those that exist on disk as files are kept. When that leaves none, because git lists nothing there, git fails or is not installed, or every listed file is gone, every file is kept, as today. `copy()` then copies the files `wanted()` returns, one by one, instead of the whole folder, so the copy and `matches()` read the same list and `--check` never disagrees with a write run. A single-file part (`extension.mjs`, `adapters/harnesses.mjs`) is copied as today. Nothing the copies need at run time is untracked or ignored today: `git ls-files --others`, with and without `--ignored`, over the copied folders lists nothing in the worktree and only `mission-console/--help` in the main checkout. An existing install that holds an untracked file reads as `outdated` once; the next write run moves it into the backup folder, as any changed copy is, and replaces it.

### skills/ai-sdlc-setup/scripts/preflight.mjs

When `refs/remotes/origin/HEAD` is missing, `defaultBranch` is `main` when only `refs/remotes/origin/main` exists, `master` when only `refs/remotes/origin/master` exists, and `null` otherwise. With only `origin/master` this is a best guess: a host whose default is `main` while the owner pushed only `master` is read as `master`; reading the host would need the network, which decision 6 rules out.

### skills/ai-sdlc-setup/SKILL.md

After the `repo.remote` paragraph (line 30), new paragraph: "When `repo.defaultBranch` is `null` but `repo.remote` is not, run `git branch -r`. If it lists no `origin/` branch, nothing has been pushed: tell the owner to push the default branch before the first story. Otherwise detection could not tell which branch is the default: ask the owner which `origin` branch stories start from, then offer to run `git remote set-head origin <branch>`, which records it in their clone so detection finds it next time. Do not tell them to push a branch `git branch -r` already lists."

### docs/adr/0008-install-links-skills-and-copies-only-when-needed.md

The copies bullet (line 11): "equals the source byte for byte" becomes "equals the files git tracks in the source byte for byte (every file, when git tracks none there or cannot be run)". New bullet: a copy holds only the files git tracks (staged included), so a local database or test leftover never reaches the harness; a new file must be staged with `git add` before it is installed.

### README.md

`README.md:95`, the GitHub Copilot app row: after "go under `~\.copilot`", add "Untracked files, such as a local story database, are not copied (ADR 0008)." The rule and its reason stay in ADR 0008.

### AGENTS.md

New bullet under "Changing the factory": "`install.mjs` copies only the files git tracks (ADR 0008). Stage a new file under `command-center`, `mission-console`, `readiness-sync` or a skill with `git add` before running the tests, or `adapters/copilot/extension.test.mjs`, which installs this checkout, cannot load it."

### GitHub Copilot app check

No code. The owner says they checked the app (decision 4). No evidence is saved.

## Acceptance criteria

1. A first run starts the setup questions. Done: a headless Claude Code run in an empty `AI_SDLC_HOME`, from a repository with an `origin` remote, reached "Machine setup, round 1"; nothing was answered and the home stayed empty (evidence in the story folder `first-run/`).
2. The GitHub Copilot app picks up the install. Rests on the owner's word that they checked the app; no saved evidence (no command output or screenshots).
3. Installing for the GitHub Copilot app from a git checkout whose files are tracked (committed or staged), with one untracked file under `mission-console` and one in a skill folder, leaves both untracked files out of the copies and copies every tracked one; a following `--check` reports both copies `current`.
4. A copy made the old way, holding the source's untracked file, reports `outdated` under `--check` while that file is still in the source; a write run then reports it `updated`, the file is gone from the copy and is in the backup folder.
5. Installing from a folder that is not a git repository copies every file, as today (the existing `install.test.mjs` tests keep passing unchanged).
6. `detect` on a repository with an `origin` remote and no `origin/HEAD` reports `defaultBranch: "main"` when only `origin/main` exists, `"master"` when only `origin/master` exists, and `null` with both or neither; with `origin/HEAD` set, its branch, as today.
7. `skills/ai-sdlc-setup/SKILL.md` holds the new paragraph in Design word for word.
8. ADR 0008, `README.md:95` and `AGENTS.md` hold the new wording in Design.
9. No problem found is left without a fix; the PR says AC1 was checked by hand with saved evidence, AC2 rests on the owner's word with no saved evidence, both findings are fixed here, and no criteria moved to a new issue.

## Test level

Unit, red first:

- `install.test.mjs`: a fixture whose `repoDir` and skills folder are a temporary git repository with committed files and one untracked file in each (criterion 3). For criterion 4, the old copy is written with a whole-folder `cpSync` of the source while the untracked file stays in the source, so the base commit reports `current` and goes red. Commits pass `-c user.name=Factory Test -c user.email=factory-test@example.invalid`, as `command-center/serve.test.mjs` does, since CI has no git identity.
- `skills/ai-sdlc-setup/scripts/preflight.test.mjs`: the existing `workspace` repository with `origin`, a commit made with the same `-c` identity, refs set with `git update-ref refs/remotes/origin/main HEAD` (and `master`), no `origin/HEAD`, no network (criterion 6).
- A text test that `skills/ai-sdlc-setup/SKILL.md`, ADR 0008, `README.md` and `AGENTS.md` hold the new wording (criteria 7 and 8).

Focused: `node --test install.test.mjs skills/ai-sdlc-setup/scripts/preflight.test.mjs`. Full: `node affected-tests.mjs --e2e`. Stryker on the changed lines of `install.mjs` and `preflight.mjs`. No e2e scenario: neither change touches the Command Center's routes, worker starts or decision delivery.

By hand: AC1, evidenced in the story folder `first-run/`. AC2 has no saved evidence (decision 4).

## Run decisions

Before and after: none (`comparison: false`). Architecture diagram: none.

## Out of scope

- Automated tests for the Copilot extension (#25).
- Skills linked for Claude Code, Codex and Cursor: a link shows the owner's own checkout, untracked files and all, by design.
- The main checkout's CRLF working files, which make `--check` from an LF worktree read `outdated`; a fresh clone is LF.
- A stale `origin/HEAD` (a host default renamed after cloning) still wins, as today.
- Refreshing the installed Copilot app copy after merge; the owner runs `node install.mjs copilot` as the README says.
- `skills/jarvis/RUNBOOK.md` and the `README.md` sections that PROVEN-1 (#21) and ADO-1 (#28) change; this story changes only the GitHub Copilot app row of the install table.

## Plan critique

Two Claude seats reviewed the plan and requirements separately, split by focus (install and tests; preflight, skill text and criteria); no second provider reviewed the plan, since cross-model review is off. Changes made:

1. Tracked-only copying would make `adapters/copilot/extension.test.mjs` fail on a new, unstaged module, because it installs this checkout. Kept tracked-only (the owner's choice), noted that staged files count, and added the `AGENTS.md` bullet.
2. The first skill paragraph was false for a remote with nothing pushed, which the fallback now leaves `null` too, and the owner's answer had nowhere to go. The paragraph now tells the two apart with `git branch -r` and offers `git remote set-head`.
3. Criterion 4 could pass on the base commit if the test planted the extra file in the copy; Test level now says how it goes red.
4. New git fixtures commit with an explicit identity for CI.
5. The fallback also copies everything when every listed file is gone, so a copy can never be left empty.
6. Criterion 6 now covers both `main` and `master` present; the `master` guess and a stale `origin/HEAD` are named.
7. README states only what the owner sees; the rule stays in ADR 0008.

Not changed: copying untracked but unignored files (`ls-files --others --exclude-standard`) would still copy `mission-console/--help`, the file that started this.

## Context pack

### Files and entry points

- `install.mjs`: `install()` (56-140), `matches()` (31-39, byte comparison), `extensionParts` (15), `--check` path (`write: false`), closing message at 226 ("The first run asks the setup questions once.").
- `adapters/harnesses.mjs`: harness rows; `home()` at 151 reads `AI_SDLC_HOME`.
- `adapters/copilot/extension.mjs`: the Copilot app's Command Center extension, installed to `~\.copilot\extensions\ai-sdlc-console`.
- `skills/jarvis/SKILL.md` steps 1-2: preflight on "Be Jarvis"; on problems, follow `ai-sdlc-setup`.
- `skills/ai-sdlc/SKILL.md` phase 0: preflight `check <repository> <harness>`.
- `skills/ai-sdlc-setup/SKILL.md` section 1 and `scripts/preflight.mjs` (`detect`, `check`; `defaultBranch` at 332).
- Docs that state the first-run behaviour, all consistent with what the check showed: `README.md:97`, `AGENTS.md:16`, `install.mjs:226`. Copilot install: `README.md:95`, `skills/jarvis/RUNBOOK.md:65-67`.

### Rules that apply

- `AGENTS.md`: no personal or real work details in tracked files; source files carry no comments (comment ratchet); harness-specific code under `adapters/`; a bug found in a live story gets an e2e scenario only when the Command Center path is involved; `node affected-tests.mjs --e2e` is the test gate.
- Profile: gates `node affected-tests.mjs --e2e`, `gitleaks git --no-banner --log-opts=origin/main..HEAD`, Stryker on changed ranges; spec at `docs/specs/story/<branch>.md` as the first commit; pipeline "Tests"; merge by squash or rebase only; reply to every PR comment before resolving.
- Story brief: no before-and-after, no diagram; AC2 (Copilot app) was Jarvis's in the brief, and decision 4 replaced that; criteria that move go to a proposed new issue with title and body in the plan.
- PROVEN-1 and ADO-1 run in parallel and edit `skills/jarvis/RUNBOOK.md` and maybe `README.md`; stay out of their sections.

### Commands

- Focused: `node --test install.test.mjs`, `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs`.
- Full: `node affected-tests.mjs --e2e`.
- Reproduce AC1: `first-run/run.sh` in the story folder (it expects the throwaway repository and empty home it names under the scratchpad).

### Similar earlier changes

- INST-2 (#29, `docs/specs/story/inst-2-fresh-machine-install.md`): built the installer and traced, but did not run, the first-run path (its scout note 4); waived AC2 and the Copilot check into #161.
- CPX-1 (`docs/specs/story/cpx-1-copilot-extension-tested.md`): tests the Copilot extension with a stubbed SDK.

### Risks

- A live check must never point `AI_SDLC_HOME` at the real home or touch the live database or port 4174. The headless run stopped at the first question and wrote nothing.
- Changing what `install.mjs` copies changes what the Copilot app runs; `install.test.mjs` covers the copy and `matches()` logic.
- If the plan decides "no code change", the PR still needs a committed spec; mutation would then be not applicable.
