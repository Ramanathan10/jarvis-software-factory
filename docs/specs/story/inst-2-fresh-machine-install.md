# INST-2: A first-time user can install the factory on a fresh machine and reach their first story

Work item: #29. Branch `story/inst-2-fresh-machine-install`, base `064960f`. Spec: `docs/specs/story/inst-2-fresh-machine-install.md`.

## Problem

The one-command install has only run on machines that already had the factory. A fresh-install reproduction in throwaway homes (context pack) shows the install itself works, but a first-time user still hits these problems:

- The closing `Dashboard: node <path>` line is unquoted, so pasting it fails when the checkout path has a space. This was reproduced.
- The installer and four docs say "Node 22 needs --experimental-sqlite", which has been wrong since 22.13. Nothing stops a Node too old to run the Command Center.
- README Install never says to clone the repository, which tools are needed, or that the checkout must stay where it is.
- Cursor installs without saying that stories cannot run there yet (#20).
- A harness that is installed but has never been opened has no home folder, so it is skipped.
- `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are ignored, so a relocated Claude Code gets its skills in a folder it does not read.

## Settled decisions

1. q-scope: this story fixes all five findings. No split-off issue is filed.
2. q-node: the installer refuses, exit 1, a Node too old for unflagged `node:sqlite`. The docs give the floor and recommend 24. The floor comes from reading the code and Node's history; no Node 22 test run backs it.
   - q-node-23: `node:sqlite` lost its flag in 23.4.0 and was backported to 22.13.0, so 23.0 to 23.3 still need the flag. So the check also refuses 23.0 to 23.3, and the docs say "Node 22.13 or later (on Node 23, 23.4 or later); 24 recommended".
3. q-cursor: the installer prints a line saying stories cannot run there yet for each harness whose `workers` is `none` (today only Cursor). The line is keyed on that value, not a harness name.
4. q-owner-checks: after review and before the pull request opens, the worker posts two `action-` questions:
   - **AC3:** run `node install.mjs copilot` from the owner's main checkout, restart the GitHub Copilot app, and check that the skills are listed and the Command Center opens.
   - **AC2:** start a harness with `AI_SDLC_HOME` set to an empty folder, in a repository with an `origin` remote, say "Be Jarvis. Run AI SDLC.", and check that the setup questions start.

   The answers go into the pull request as evidence.
5. q-before-after: no capture.
6. q-diagram: no diagram.
7. q-detect: a harness also counts as found when the program its row names in `command` is on PATH (`claude`, `codex`). Cursor and the GitHub Copilot app keep folder-only detection.
8. q-config-dirs:
   - **Claude Code:** when `CLAUDE_CONFIG_DIR` is set, detection uses it and skills go into `<CLAUDE_CONFIG_DIR>/skills`, with `ai-sdlc-backups` beside them.
   - **Codex:** `CODEX_HOME` changes detection only. Skills stay in `~/.agents/skills`.
   - q-claude-skills: skills move with `CLAUDE_CONFIG_DIR` on program evidence, though the docs do not confirm it. Claude Code's docs say only that `CLAUDE_CONFIG_DIR` overrides `~/.claude` and holds "all settings, session history, and plugins". The installed Claude Code program builds the personal skills folder as `<config dir>/skills`.
9. q-config-relative: a `CLAUDE_CONFIG_DIR` or `CODEX_HOME` value that is not an absolute path (for example `.claude-alt`, or `~/x` left by `setx`) is not used. That harness's line says the value was ignored because it is not an absolute path, and detection falls back to the home folder. An empty value counts as unset. Resolving a relative value against the checkout would install where the harness never looks.

## Design

### install.mjs

- The `Dashboard:` line prints `node "<path>"`; double quotes work in PowerShell, cmd and POSIX shells.
- An exported pure helper `nodeProblem(version)` returns a message, or nothing, under decision 2.
- `main` is exported as `main(args, { env = process.env, home = homedir(), version = process.versions.node } = {})` and passes `home` and `env` to `install()` and `env` to `launchProblem`, so a test of `main` never touches the real home. It calls `nodeProblem` first and returns 1 before anything else runs or is written. `isMain` keeps the command-line behaviour.
- The installer's imports (`adapters/harnesses.mjs`, `roles.mjs`, `profile.mjs`, `is-main.mjs`) use no `node:sqlite` and no syntax newer than Node 20, so the check runs on an old Node.
- `install()` takes `env`, which **defaults to `{}`**. Only `main()` passes `process.env`, so a test or another caller that omits `env` never sees a real `PATH`, `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
- A harness is found when:
  - its marker folder exists; or
  - its `command` is on `env`'s PATH, using the PATH lookup that `launchProblem` uses. On Windows the lookup reads whichever key is `PATH` in any case. A `.cmd`/`.bat`-only program counts as found, because the skills still load; the existing "Story sessions will not start" line still explains it.
- Folders are built with `resolve`, never `join(home, <absolute>)`.
- After a harness's result line, a harness whose `workers` is `none` gets `  Stories cannot run in <name> yet; it has the skills, and stories run in a harness that can start workers.`

### adapters/harnesses.mjs

- `marker` and `skills` stay strings relative to the home folder, so `maintainer-skills.test.mjs`, `adapters/harnesses.test.mjs` and every other reader keep working.
- A row may add `markerEnv`, the name of the environment variable that replaces the marker folder. Claude Code gets `CLAUDE_CONFIG_DIR` and Codex gets `CODEX_HOME`.
- A row whose `skills` sits inside its marker (Claude Code) moves its skills with it. Codex's `skills` (`.agents/skills`) is outside its marker, so it does not move.
- One exported function resolves a row's marker and skills folders from `(home, env)`. It takes `home` as a parameter and never calls `homedir()`, so a test's fixture home is respected.
- The PATH search inside `launchProblem` is exported once and reused by `install.mjs`.
- SRVT-1 also changes this file, so merge origin/main before publishing.

### docs/adr/0005-each-agent-harness-is-one-row.md

The `marker` entry becomes: the folder in the home directory, or the one `markerEnv` names when set, whose presence shows the harness is installed. A row with a `command` also counts as installed when that program is on PATH.

### docs/adr/0004 (the line about `.cmd` shims)

Add that `install.mjs` counts a `.cmd`-only program as found, installs the skills, and reports that workers cannot start.

### README.md

- "Run and test": "Node 22.13 or later (on Node 23, 23.4 or later); 24 recommended. No package installation."
- "Install" opens with the prerequisites: that Node, git, and the GitHub CLI `gh` signed in for pull requests.
- It gives `git clone https://github.com/Ramanathan10/jarvis-software-factory.git`, `cd jarvis-software-factory`, then `node install.mjs`.
- It says the linked harnesses read the skills from this checkout, so it must stay where it is. After moving it, or after changing `CLAUDE_CONFIG_DIR`, run the installer again. The installer refuses an older Node.
- It says a harness is found by its folder in the home folder, by its program on PATH (Claude Code, Codex), or by name. `CLAUDE_CONFIG_DIR` moves Claude Code's skills and backups, and `CODEX_HOME` is honoured for detection.
- The install table's backup location reads `ai-sdlc-backups/<time>/skills/<name>` in the harness folder (`~/.claude` or `CLAUDE_CONFIG_DIR`, `~/.cursor`, or `~/.agents` for Codex).
- It says Cursor gets the skills, but stories cannot run there yet.

### CONTRIBUTING.md, mission-console/README.md, skills/jarvis/RUNBOOK.md

- `CONTRIBUTING.md:13`: "You need Node 22.13 or later (on Node 23, 23.4 or later; 24 recommended) and Git."
- `mission-console/README.md:7`: "Use Node.js 22.13 or later (on Node 23, 23.4 or later); 24 recommended."
- `skills/jarvis/RUNBOOK.md:119` drops ", with `--experimental-sqlite` on Node 22". `RUNBOOK.md:61` adds that `node install.mjs` sets the skills up even then. CIRB-1 also edits RUNBOOK, so merge origin/main before publishing.

### AGENTS.md

- Step 1: "It needs Node 22.13 or newer (on Node 23, 23.4 or newer) and installs no packages."
- Step 2's list of results that need the person gains two:
  - "is too old" (Node): tell them to install Node 24, then run it again.
  - "Stories cannot run in": tell them that harness gets the skills only, and name the harnesses that run stories.
- Its count of results changes to match.

## Acceptance criteria

1. With the checkout at a path containing a space, the printed `Dashboard:` line wraps the `serve.mjs` path in double quotes. Pasting it starts the Command Center (checked by the builder in a throwaway home on a test port).
2. `nodeProblem` returns a message naming the floor for 20.18.0, 22.12.0, 23.0.0 and 23.3.0, and nothing for 22.13.0, 23.4.0, 24.0.0 and 25.1.0. `main(['--check'], { version: '22.12.0', env, home })` and `main([], { version: '23.3.0', env, home })` return 1, print the message, and create nothing under the fixture home.
3. With a fixture home that has no harness folders and an `env` whose PATH holds only a fixture folder with a `claude` program (`claude.exe` on Windows), `install()` sets up Claude Code under `<home>/.claude/skills` and sets up no other harness. With `--check` the same setup reports Claude Code's skills as `missing` and exits 1.
4. With `env.CLAUDE_CONFIG_DIR` set to an absolute fixture folder, skills are linked into `<CLAUDE_CONFIG_DIR>/skills`, `<home>/.claude` is not created, and `--replace` backups go to `<CLAUDE_CONFIG_DIR>/ai-sdlc-backups`.
5. With `env.CODEX_HOME` set to an existing absolute fixture folder and no `<home>/.codex`, Codex is found, and its skills go into `<home>/.agents/skills`.
6. With `CLAUDE_CONFIG_DIR` set to `.claude-alt` or `~/x`, nothing is written outside the fixture home. The Claude Code line says the value was ignored, and detection uses `<home>/.claude`.
7. A Cursor install prints the "Stories cannot run in Cursor yet" line. Claude Code, Codex and the Copilot app do not.
8. `install()` called without `env` behaves as before for every existing test in `install.test.mjs` and `maintainer-skills.test.mjs`, which pass unchanged. The `cli()` helper gives the child process one PATH key with no folder that holds `claude` or `codex` (the `e2e/rig.mjs` approach), and no `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
9. No tracked file outside `docs/specs`, `docs/adr` and the test that checks this mentions `--experimental-sqlite`. README, CONTRIBUTING, `mission-console/README.md`, RUNBOOK and AGENTS.md carry the wording in Design.
10. README Install contains the prerequisites, the `git clone` step, the stay-in-place and rerun note, and the updated backup location. A text test checks each.
11. AGENTS.md step 1 gives the floor, and step 2 names the Node refusal and the no-workers line. ADR 0005 and ADR 0004 carry the new `marker` and `.cmd` wording.
12. The owner answers `Done` to the two `action-` questions (issue AC2 and AC3) before the pull request opens.

## Test level

The test author writes these first.

**Unit and CLI tests in `install.test.mjs`:**
- `nodeProblem` and the exported `main` with a version (AC2);
- `install()` with an explicit fixture `home` and `env` (AC3 to AC6, AC8);
- CLI runs through `cli()` with the isolated env (AC1 output, AC7).

**Isolation rules for every new test:**
- `env` is built from scratch or filtered as in `e2e/rig.mjs`, never spread with an added PATH;
- no folder that holds Node's own `bin` with `claude` or `codex` is on PATH;
- fixture programs are empty files named `claude`/`claude.exe`.

**Text tests** cover AC9 to AC11. The `--experimental-sqlite` check builds the string from parts or excludes its own file.

**Manual and owner checks:** the paste part of AC1 is the builder's, and AC12 is the owner's.

**Commands:**
- Focused: `node --test install.test.mjs maintainer-skills.test.mjs adapters/harnesses.test.mjs`.
- Before commit: `node affected-tests.mjs`.
- Full: `node --test` and `node e2e/run.mjs`.
- Mutation: Stryker on the changed ranges, per the profile.

## Run decisions

- Before and after: none (q-before-after).
- Architecture diagram: none (q-diagram).
- Owner checks: two `action-` questions after review and before the pull request opens (q-owner-checks).

## Out of scope

- Copilot extension tests (#25).
- npm installs of Claude Code or Codex on Windows (#22). A `.cmd` program only counts as found here.
- Running stories in Cursor (#20).
- Detecting Cursor or the Copilot app by program.
- The separate PATH helper in `skills/ai-sdlc-setup/scripts/preflight.mjs` (`onPath`). It stays as it is.
- Node statements in `skills/ai-sdlc-setup/SKILL.md:22` (the preflight script needs no sqlite) and `skills/explainer/references/video.md`.
- Parallel stories' files, except the overlaps named above: SRVT-1 (`adapters/harnesses.mjs`) and CIRB-1 (`skills/jarvis/RUNBOOK.md`). Merge origin/main before publishing.

## Plan critique

Two Claude seats reviewed the same neutral packet separately: the issue, the constraints in AGENTS.md, and the draft plan. Cross-model sharing is not authorized in the profile, so **no second provider reviewed this plan**. Findings, each checked against the code and fixed above:

- **Both seats:**
  - With `env` defaulting to `process.env`, existing tests would see this machine's `claude`/`codex` and a developer's `CLAUDE_CONFIG_DIR`, and could write to real folders. `install()` now defaults `env` to `{}`.
  - A PATH that includes Node's folder, or a spread env carrying both `Path` and `PATH`, leaks real programs into tests. The isolation rules now follow `e2e/rig.mjs`.
  - Changing `marker`/`skills` into functions or absolute paths breaks `maintainer-skills.test.mjs:26` and `adapters/harnesses.test.mjs:43`, and `join(home, absolute)` gives a wrong path. The fields stay strings, `markerEnv` is added, and folders are built with `resolve`.
  - The README backup location went stale under `CLAUDE_CONFIG_DIR`. It is now updated.
- **Raised as owner questions:** Node 23.0 to 23.3 (q-node-23), relative or `~` config values (q-config-relative), and the undocumented skills folder (q-claude-skills).
- **Seat B only:**
  - The AC9 text test would match itself. It now excludes itself.
  - The claim "imports only Node built-ins" was wrong. It is reworded.
  - A user who changes `CLAUDE_CONFIG_DIR` later is not told to rerun. The README now says so.
- **Seat A only:**
  - `main` was not testable with another version. It is now exported with a `version` option.
  - ADR 0005's definition of `marker`, and the `.cmd` lines in ADR 0004 and RUNBOOK:61, are now updated.
  - `--check` on a never-opened Claude Code now reports `missing`; AC3 states this.
  - The second PATH helper in preflight is noted as out of scope.

## Context pack

Scout summary for INST-2 (issue #29), base `064960f`. The issue gives no failing reproduction, so the reproduction was a fresh clone at `064960f` installed into throwaway homes (`USERPROFILE`, `HOME` and `AI_SDLC_HOME` pointed at empty folders; the real home, harness folders and profile were not touched). Raw output is in the story folder (`repro/output.txt`, `output2.txt`, `output3.txt`, `output4.txt`, scripts `run.sh`, `run2.sh`). Step F in `output.txt` is invalid (the shortened PATH lost `node`); `output4.txt` replaces it.

### Reproduction results

What works on a fresh machine (observed):

1. Empty home: `node install.mjs` prints "No supported harness was found. Name one to set it up anyway: copilot, cursor, claude-code, codex." and exits 1. `node install.mjs claude-code` then creates `~/.claude/skills` with 12 links and exits 0.
2. Home with only `.claude`, `.copilot`, or all four markers: every harness installs (12 links each for Claude Code, Codex, Cursor; 13 copies for the Copilot app, 12 skills plus the extension). A rerun reports `linked` / `current`, and `--check` exits 0.
3. Preflight `detect` run from the installed skill finds the Command Center: the clone for a linked harness, `~/.copilot/extensions/ai-sdlc-console` for the Copilot copy.
4. Preflight `check` with no profile fails with "No profile at <AI_SDLC_HOME>/profile.json. Run the ai-sdlc-setup skill." Jarvis step 2 (`skills/jarvis/SKILL.md`) follows `ai-sdlc-setup` on that, and setup saves the `commandCenterPath` that detect reports, so "Be Jarvis" leads into the setup questions rather than a dead end (traced, not run live).
5. `command-center/serve.mjs` from the clone and from the Copilot extension copy both start on a fresh `AI_SDLC_HOME`, create `console/jarvis-missions.sqlite`, and serve `/` with HTTP 200 (test ports 4391 and 4392).
6. With `claude` missing from PATH the installer prints "Story sessions will not start: Claude Code's program "claude" was not found on PATH..."; with git missing it warns "git was not found on PATH". Both still exit 0 and print the "Restart ... Be Jarvis" closing line.

What fails or needs knowledge a first-time user lacks:

1. **Reproduced: the printed dashboard command breaks on a path with a space.** With the checkout at `<throwaway>/John Smith/software factory`, the installer prints `Dashboard: node <throwaway>\John Smith\software factory\command-center\serve.mjs`. Pasting it runs `node` on `...\John` and fails with `Error: Cannot find module '...\John'` (`output3.txt`). Windows user folders with a space are common. Cause: `install.mjs:210` joins the path into the message without quotes.
2. **Found by reading: the Node version advice is wrong and inconsistent.** `install.mjs:157` warns below 24 that "Node 22 needs --experimental-sqlite". Node's own `sqlite` history says "v23.4.0, v22.13.0: SQLite is no longer behind `--experimental-sqlite`". `AGENTS.md:9` says the installer "needs Node 22 or newer"; `README.md:65`, `CONTRIBUTING.md:13`, `mission-console/README.md:7` and `skills/jarvis/RUNBOOK.md:119` repeat the flag advice; `.nvmrc` and CI use 24. Nothing stops a Node too old to work: `node:sqlite` does not exist before 22.5, and `readdirSync(..., { recursive, withFileTypes })` with `parentPath` needs 20.12 or later (reasoned from the code, not observed; no Node 22 on this machine).
3. **Found by reading: the README install section assumes the reader already has the checkout.** It never says to clone the repository, that Node, git and (for pull requests) a signed-in `gh` are needed, or that the linked harnesses read the skills from the checkout, so moving or deleting it breaks them. Node appears only under "Run and test".
4. **Observed: Cursor installs with no warning that it cannot run stories.** `Cursor: 12 created`, exit 0, nothing more. Issue #20 says stories cannot run in Cursor yet; a Cursor-only user learns that after installing. `install.mjs:177` checks only `command-line` harnesses.
5. **Candidate, not verified: harness detection by home-folder marker.** A harness installed but never opened may have no `~/.claude`, `~/.codex`, `~/.cursor` or `~/.copilot` yet, so the user gets "No supported harness was found". The message names the fix. Separately, `install.mjs` ignores `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, which `adapters/harnesses.mjs` honours for models and session records.
6. **Not reachable by a worker:** issue AC2 live ("Be Jarvis. Run AI SDLC." in a restarted harness on a machine with no profile) needs a signed-in harness on a fresh account; AC3 (the real GitHub Copilot app loads the skills and opens the Command Center) needs the owner. Both are owner steps.

Issue AC4 ("every problem found is fixed or has its own story") needs the owner to decide which of the findings above this story fixes; a worker cannot file issues.

### Files and entry points

- `install.mjs`: `install()` (lines 49-151) decides per harness by `harness.marker` under the home folder, links or copies skills, moves differing copies aside; `main()` (153-209) checks Node and git, prints per-harness results, the `--replace` hint, and the closing "Restart ... Dashboard:" lines.
- `adapters/harnesses.mjs`: the harness table (`marker`, `skills`, `install`, `workers`), `launchProblem()` at 217.
- `README.md` "Install" (75-90) and "Run and test" (63-73).
- `AGENTS.md` "Setting the factory up for someone": restates the install steps and the three outputs a person needs to hear about.
- `skills/ai-sdlc-setup/scripts/preflight.mjs`: `findCommandCenter()` (97), `detect`, `check`; the first-run path after install.
- `skills/jarvis/SKILL.md` section 1: the first "Be Jarvis" turn.
- Tests: `install.test.mjs` (572 lines; unit tests on `install()` plus CLI runs through `execFileSync(process.execPath, [installScript, ...args])`).

### Rules that apply

- `AGENTS.md`: no package dependencies; no comments in source (`comment-ratchet.mjs`); no personal names or real work details in tracked files (`private-details.test.mjs`); every harness is one row in `adapters/harnesses.mjs`; run `node affected-tests.mjs` before committing.
- An install-flow change that `AGENTS.md` restates changes there in the same commit.
- Profile gates: `node --test`, gitleaks on `origin/main..HEAD`, Stryker on changed ranges. Spec at `docs/specs/story/inst-2-fresh-machine-install.md`, beside the earlier story specs such as `docs/specs/story/setup-1-rerun-setup-changes-answers.md`. Required pipeline "Tests" (also runs `node e2e/run.mjs`). No review bot. Team rule: reply to every PR comment before resolving it.
- Before-and-after: profile says ask; recommend none (not visible in the Command Center). Architecture diagram: ask; recommend none.

### Commands

- Focused: `node --test install.test.mjs`
- Before commit: `node affected-tests.mjs`
- Full: `node --test` and `node e2e/run.mjs`
- Reproduction: `repro/run.sh <throwaway>` and `repro/run2.sh <throwaway>` in the story folder, with a fresh clone at `<throwaway>/software-factory`.

### Similar earlier changes

- `39b27d5` INST-1 (#80): moved installer backups out of scanned folders and skipped matching copies; its tests show the CLI-output test style.
- `b2c61db` SETUP-1 (#103): setup rerun; touched README.
- `c82e41c` (#3): CLIs run when reached through a link (`is-main.mjs`).

### Risks

- File overlap with running stories: Node-version wording also lives in `skills/jarvis/RUNBOOK.md` (CIRB-1 edits skill and runbook text) and `mission-console/README.md`; any change to harness detection lands in `adapters/harnesses.mjs` (SRVT-1). Plan to merge origin/main before publishing if either is touched.
- #22 and #20 wait on this story because they change `install.mjs`; keep the change small so they rebase easily.
- The installer must keep exit codes and states that `install.test.mjs` and `AGENTS.md` rely on ("No supported harness was found", "blocked", "Story sessions will not start").
- Quoting the printed path must work when pasted into PowerShell, cmd and POSIX shells.
