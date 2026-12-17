# RELOAD-1: Jarvis reads its skills again whenever the installed copy has changed

Work item: GitHub issue 246. Branch `story/reload-1-jarvis-rereads-changed-skills`, base `4fc294e`. Spec: `docs/specs/story/reload-1-jarvis-rereads-changed-skills.md`.

## Problem

A Jarvis chat that loaded `ai-sdlc` early keeps that copy through context summaries. After a reinstall changed the skill, Jarvis acted on the old text. The jarvis skill's step 3.1 tells a chat that has run earlier stories to read the skills again at intake, but a reinstall in the middle of a story is not covered, and nothing lets Jarvis tell that an installed skill changed. The background Jarvis has the same gap: the daemon resumes one session per story, and a resumed session can act on the copy it read on an earlier wake. This affects every owner who updates the factory while a Jarvis chat or a story is running.

## Settled decisions

1. `reload-detect`: a hash command, run at the start of every chat Jarvis turn (step 2); Jarvis reads the skills again when the hash differs from the one it noted, or when it cannot find the one it noted.
2. `reload-files`: the hash covers every file in the three installed skill folders `ai-sdlc`, `jarvis` and `pull-request`; CRLF is read as LF.
3. `reload-background`: the daemon hashes the same folders at each background wake and puts the hash in the kickoff, with a changed-skills line when it differs or is unknown; the hash is in kickoff text only, never in an event's detail. Decision 8 narrows the line to resumed sessions.
4. `reload-rule-home`: jarvis skill step 2 states the rule; step 3.1 drops its sentence; the runbook's Intake and Background Jarvis sections and BACKGROUND.md each point to step 2 in one line.
5. `reload-comparison`: no before and after.
6. `reload-diagram`: no architecture diagram.
7. `reload-command`: `node <harnesses> skills <harness>` prints one JSON line with the 12-digit hash and the folder it read.
8. `reload-kickoff-line`: every background kickoff shows "Skills: <hash>"; a resumed session also gets the changed-skills line when the hash differs from its last wake or is unknown.
9. `reload-missing`: with a skill folder missing, the command exits 1 naming the missing folders and telling the owner to run `node install.mjs`.


## Design

### adapters/harnesses.mjs

New export `skillsFingerprint(folder)`. For each of `ai-sdlc`, `jarvis` and `pull-request` under `folder`, it resolves that skill folder's real path (Claude Code, Codex and Cursor install each skill as a junction to the checkout; the GitHub Copilot app installs copies) and lists every file beneath it. It hashes, with SHA-256, each file as `<skill>/<path under the skill's real folder>` with forward slashes, in sorted order, followed by its bytes with every CRLF replaced by LF; so the hash does not depend on where the checkout lives. It returns `{ skills: <first 12 hex digits> }`, or `{ skills: null, missing: [<names>] }` when a skill folder is absent or cannot be read (a dangling junction, a folder being moved aside). It never throws.

The CLI gains `skills <harness>`: it resolves the harness with `row()` (an id such as `claude-code`, `codex` or `copilot`, or the quoted name), finds its installed skills folder with `folders(row, homedir(), process.env)` (which honours `CLAUDE_CONFIG_DIR` for Claude Code; Codex skills are always under `~/.agents/skills`, as `install.mjs` puts them), and prints `{"skills": "<hash>", "folder": "<folder>"}` on one line, exit 0. With a folder missing it prints to stderr `Missing installed skills in <folder>: <names>. Run node install.mjs from the factory checkout.` and exits 1. The usage text lists the new mode.

### command-center/coordinator.mjs

`wake()` decides whether it will resume the session (`story.jarvis?.session && story.jarvis.lastTurn?.outcome === 'ended'`) before it builds the prompt, and passes it: `kickoff(story, carried, { resumed })`. The resume or launch branch uses the same value.

### command-center/serve.mjs

`jarvisKickoff` computes `skillsFingerprint(join(checkout, 'skills'))` at each background wake; `checkout` is the factory checkout (`factoryFile('.')`) unless a caller passes another, as the coordinator tests and `demo/daemon.mjs` do. In production it is the checkout whose skill files the kickoff names. The Command Center keeps, in memory, the hash it last gave each story's background Jarvis.

- Every kickoff gets `Skills: <hash>.` as its own paragraph right after the BACKGROUND.md paragraph; `Skills: unknown (missing <names>).` when the fingerprint has a `missing` list.
- When `resumed` is true and the hash is unknown, the remembered one is unknown (none given in this Command Center's run), or they differ, the kickoff adds this paragraph after the News paragraph and before the BACKGROUND.md one:

"The factory skills changed since your last turn in this session (skills <old> to <new>), or this Command Center restarted since then. Read BACKGROUND.md again, completely, before acting, and read from the files, not memory, any part of the runbook or ai-sdlc you use."

`<old>` and `<new>` read `unknown` when not known. A new session gets no changed-skills line. The News paragraph stays second, where `serve.test.mjs` reads it. No event's `detail` changes. `demo/daemon.mjs` runs with a `no-checkout` folder, so its kickoffs read `Skills: unknown (missing ai-sdlc, jarvis, pull-request).` and its resumes carry the line; its scripted Jarvis ignores the prompt.

### skills/jarvis/SKILL.md

The overview line "Steps 1 and 2 happen once per session, except that the preflight check in step 1 is run again whenever a story's repository or harness differs from the last check." becomes "Step 1 happens once per session, except that the preflight check in it is run again whenever a story's repository or harness differs from the last check. Step 2 runs at the start of every turn." Step 2 already says it runs every later turn.

Step 2 gains the one statement of the rule, after its first paragraph:

"Read the factory skills again when they change. Whenever you read `ai-sdlc`, this skill, its runbook and `pull-request`, run `node <harnesses> skills <harness id>` with the id of the harness this chat runs in, such as `claude-code`, `codex` or `copilot`, and note its `skills` hash. At the start of every turn, run it again; if you no longer have the `harnesses` path, run the preflight check again as step 1 says. When the hash differs from the one you noted, or you cannot find the one you noted, as after a context summary, read those four again from the installed files before acting, and note the new hash: a long chat keeps the copy it loaded first, and an install or pull since then may have changed them. The background Jarvis gets the same check from its kickoff, which names the hash and says when the skills changed since its session's last turn."

Step 3.1 drops "In a chat that has run earlier stories, first read `ai-sdlc`, this skill, its runbook and `pull-request` again from the installed files: a long chat keeps the copy it loaded first, and an install since then may have changed them." It appears nowhere else. The phase table is not touched.

### skills/jarvis/RUNBOOK.md

Intake (Jarvis) step 1 ends with: "Read the skills again first when the Jarvis skill's step 2 says so." Background Jarvis, "The turn" bullet, ends with: "Each kickoff names the skills hash, and a resumed session's kickoff says when the skills changed; the Jarvis skill's step 2 states the rule."

### skills/jarvis/BACKGROUND.md

After the paragraph that starts "This file is short on purpose", one line: "When the kickoff says the factory skills changed, read the runbook and `ai-sdlc` parts you use from the files again, not from memory; the Jarvis skill's step 2 states the rule."

## Acceptance criteria

1. `node <harnesses> skills claude-code` prints one JSON line `{"skills": "<12 lowercase hex>", "folder": "<installed skills folder>"}` and exits 0 when the three skill folders are installed as junctions, under `CLAUDE_CONFIG_DIR` when set; `node <harnesses> skills copilot` does the same for copied folders under `~/.copilot/skills`.
2. The hash is the same for two runs over unchanged files, for files that differ only in CRLF against LF line endings, and for the same skill files reached through junctions from two different install folders.
3. The hash changes when any file in `ai-sdlc`, `jarvis` or `pull-request` changes, or a file is added to one of them, including a file in a subfolder such as `ai-sdlc/references`. A change in another skill folder, such as `grill-me`, leaves it unchanged.
4. With one of the three folders missing, or a junction whose target is gone, the command exits 1 and its stderr names each missing folder and `node install.mjs`; `skillsFingerprint` returns the `missing` list and does not throw.
5. Every background kickoff contains `Skills: <hash>.`, the hash of the checkout's three skill folders, as a paragraph after the BACKGROUND.md paragraph; the News paragraph stays the second paragraph.
6. A kickoff that starts a new background session contains `Skills: <hash>.` and no changed-skills line.
7. A kickoff that resumes a session whose last wake had the same hash contains `Skills: <hash>.` and no changed-skills line.
8. A kickoff that resumes a session after a skill file changed contains the changed-skills line with the old and new hashes, before the BACKGROUND.md paragraph.
9. A kickoff that resumes a session the Command Center gave no hash in this run (it restarted) contains the changed-skills line with `unknown` as the old hash.
10. With a skill folder missing from the checkout, every kickoff contains `Skills: unknown (missing <names>).`, every resumed one contains the changed-skills line, and the wake records no lost or failed turn and no `action-jarvis-` question.
11. Jarvis skill step 2 contains the rule text quoted in Design; the overview line says "Step 2 runs at the start of every turn." and no longer says "Steps 1 and 2 happen once per session"; step 3.1 no longer contains "In a chat that has run earlier stories".
12. RUNBOOK Intake (Jarvis) step 1 contains "Read the skills again first when the Jarvis skill's step 2 says so." and RUNBOOK Background Jarvis contains "the Jarvis skill's step 2 states the rule"; BACKGROUND.md contains "When the kickoff says the factory skills changed, read the runbook and `ai-sdlc` parts you use from the files again, not from memory; the Jarvis skill's step 2 states the rule."
13. Regression guard, true on base: no event `detail` text changes and the Jarvis phase table is unchanged; the existing tests that read them stay green.

## Test level

Unit and contract tests, written first by the test author:

- New `adapters/harness-skills.test.mjs`, importing the module as a namespace (`import * as harnesses`) so a missing export fails only the new tests: `skillsFingerprint` on temporary folders, with junctions made by `symlinkSync(target, path, 'junction')`, for criteria 2, 3 and 4; the CLI run as a child process with a temporary `USERPROFILE`/`HOME` and `CLAUDE_CONFIG_DIR` for criteria 1 and 4.
- `command-center/coordinator.test.mjs`: the coordinated rig opened with `checkout` set to a non-git temporary folder holding the three skill folders, for criteria 5 to 10 (a launch, a resume with no change, a resume after editing a file, a resume from a second Command Center on the same database, and a missing folder). Each test asserts `Skills: <hash>.` so it is red on base.
- New `skills/jarvis/skills-reread-docs.test.mjs`: `includes()` checks on the three files for criteria 11 and 12.

Focused: `node --test adapters/harness-skills.test.mjs command-center/coordinator.test.mjs skills/jarvis/skills-reread-docs.test.mjs`. Full gate: `node affected-tests.mjs --e2e`, run detached: changing `skills/jarvis/SKILL.md` makes it run the lifecycle model (30 minutes or more), and the e2e scenarios run because the background kickoff changes. No new e2e scenario: the daemon hashes its own checkout, which a scenario cannot change without editing the factory's skills, the scripted Jarvis ignores the prompt, and the coordinator tests cover the kickoff text.

## Run decisions

Before and after: none (`reload-comparison`); the plan event sends `comparison` false. Architecture diagram: none (`reload-diagram`).

## Out of scope

- Story workers, which also resume one session across phases: the issue scopes Jarvis.
- A Jarvis chat that loaded the jarvis skill before this change never sees the new rule; the pull request says to restart such chats once.
- The installer's "Restart open agent sessions" message and `watchCode`'s code-folder notice.
- HWAKE-1, STALEW-1 and other stories that edit `skills/jarvis/*` and `serve.mjs`: the branch takes `origin/main` before publishing.

## Plan critique

Cross-model sharing is not authorized, so two Claude seats reviewed the same packet separately; no second provider reviewed the plan. Findings and changes:

1. A read error in the hash, after `jarvis-woken` is recorded, would end the wake as a lost turn with a false reason (seat 1). `skillsFingerprint` never throws; criterion 10.
2. Tests added to `adapters/harnesses.test.mjs` would fail the whole file at import on base (both seats). A new file with a namespace import.
3. Criteria for an absent line or unchanged text were not red on base (both seats). Each kickoff test also asserts `Skills: <hash>.`; criterion 13 is named a regression guard.
4. Hashing paths relative to the install folder through a junction tied the hash to the checkout's location (seat 1). Paths are `<skill>/<path under its real folder>`; criterion 2 covers two install folders.
5. The chat Jarvis may lose the `harnesses` path in a summary (seat 2). The rule says to run the preflight check again.
6. The overview line said steps 1 and 2 run once per session, against step 2's every turn (seat 2). The line changes; criterion 11.
7. A harness name with a space breaks an unquoted command (seat 2). The rule uses the harness id.
8. The BACKGROUND.md line told a reader already reading the file to read it again (seat 1). It now names the runbook and `ai-sdlc`.
9. Two existing `serve.test.mjs` tests read the News paragraph as the second (seat 2). The new paragraphs go after it; criterion 5.
10. Corrected claims: `CODEX_HOME` does not move Codex skills; `checkout` differs from the kickoff's paths in tests and the demo (seat 1).
11. A missing folder on two resumes in a row would give no line under "differs" (seat 1). Unknown always gives the line on a resume.

Accepted risk: a summary may keep the short hash while losing the skill text, so the chat would not re-read. Decision 4 dropped step 3.1's unconditional re-read in favour of the hash.

## Context pack

### Files and entry points
- skills/jarvis/SKILL.md:40 (step 3.1): the only statement of the re-read rule, intake-only: "In a chat that has run earlier stories, first read ai-sdlc, this skill, its runbook and pull-request again from the installed files". Step 2 (catch-up, :31) runs at the start of every chat turn: the natural place for a per-turn check.
- skills/jarvis/RUNBOOK.md: "Intake (Jarvis)" :126 and "Background Jarvis" :61 state no re-read rule. skills/jarvis/BACKGROUND.md has none either.
- command-center/serve.mjs:183 jarvisKickoff: every background wake, including resumed sessions (coordinator.mjs:209-225 resumes story.jarvis.session with the same prompt), says "Read first, completely, and follow: BACKGROUND.md" and names RUNBOOK and ai-sdlc. A resumed session can treat that as already done. No fingerprint is passed.
- install.mjs: Claude Code, Codex, Cursor install by junction to <checkout>/skills (so a git pull changes the "installed" skill with no reinstall); GitHub Copilot app installs copies (~/.copilot/skills, install:'copy'), so a git commit is not a usable version there; a content hash of the installed files is harness-neutral. install.mjs:234 prints "Restart open agent sessions".
- serve.mjs:197 watchCode already detects newer checkout code (command-center, mission-console, adapters only, not skills) and shows a restart notice: a precedent for a change check.
- mission-console/jarvis.mjs subcommands (serve|record|snapshot|pending|handover|ack|watch|wait|wait-any): a home for a small "skills version" command; preflight.mjs commandCenter output is another.
- Workers also resume one session across phases (same gap), but the issue scopes Jarvis.

Design options for the planner (owner decides): (a) a command printing a hash of the installed ai-sdlc, jarvis (SKILL, RUNBOOK, BACKGROUND) and pull-request files; Jarvis notes it when it reads them and re-runs it in step 2 of each turn, re-reading on a change; (b) the daemon puts that hash in each background kickoff and, on resume, says the skills changed; (c) hand-bumped frontmatter version (brittle). Per AGENTS.md "one statement of each rule", RUNBOOK and BACKGROUND should point to the SKILL.md statement.

### Rules that apply
- AGENTS.md: no comments in source (comment-ratchet); harness-neutral store/Command Center; a phase-ending change lists 8 files that change together (not this story unless it touches phase ends); a change to how Jarvis is woken is tried in e2e (a kickoff text change likely needs a serve/coordinator test, maybe an e2e scenario); stage new files with git add before tests; no personal names.
- ai-sdlc: docs changes still get a red test on the added text (pattern: command-center/*-docs.test.mjs reading files with includes()).

### Commands
- Focused: node --test <new test file>; serve kickoff tests in command-center/serve.test.mjs or coordinator.test.mjs.
- Gate: node affected-tests.mjs --e2e (run detached and wait; long).

### Similar earlier changes
- d555232 (#232) added the intake re-read line, with no test. WAKE-1 (#41) added jarvisKickoff; HNOTE-1 and DLVF-1 changed kickoff text (specs in docs/specs/story/).

### Risks
- Parallel stories HWAKE-1, STALEW-1 and others edit skills/jarvis/* and serve.mjs: merge origin/main before publishing.
- Hashing must use the installed path Jarvis actually read (junction target on link harnesses, copy on Copilot), and CRLF vs LF must not flag a false change.
- A per-turn check adds a tool call to every Jarvis turn; keep it one cheap command.
- The jarvis phase table treats backticked words as store events: keep new wording there free of backticks.
