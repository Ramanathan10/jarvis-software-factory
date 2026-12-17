# WIN-1: Windows users whose Claude Code or Codex came from npm can run stories

## Problem

On Windows an npm install of Claude Code or Codex leaves `claude.cmd` / `codex.cmd`. The factory starts a worker only from an `.exe` or `.com`, never through a shell (ADR 0004), so `node install.mjs` prints "Story sessions will not start" and the start call refuses. The owner must reinstall before the first story.

Running the `.cmd` itself is unsafe: measured, `cmd.exe` breaks the command at a space in the prefix and at `&`, and with full quoting it still expands `%PATH%` inside arguments (ADR 0025). Reading the npm shim's target and starting that with no shell is safe: arguments, stdin and the exit code arrive unchanged. So the issue's won't-do exit applies only to running the `.cmd`, not to this route.

Measured on the real `@openai/codex@0.173.0` package with a stand-in `codex.exe`, spawned with `run()`'s exact options: `node codex.js` passes argv, stdin, exit code and `taskkill /T` through, but opens a visible console window on every turn (it spawns `codex.exe` without `windowsHide`). Starting the vendor `codex.exe` directly does all the same with no window. Claude Code's npm target is the native `claude.exe` itself.

## Settled decisions

1. Only npm's shim shape is recognized: the shim's last line runs `"%dp0%\<target>" %*`, optionally through `"%_prog%"`. pnpm, yarn, bun and volta shims are not.
2. Any other `.cmd` or `.bat` gets a reworded refusal that says only npm's script is supported: `<Name> is installed as a <command>.cmd script the factory cannot read; only npm's script is supported on Windows. Reinstall <Name> with npm, or install its native program, which provides <command>.exe.`
3. A recognized shim whose target is missing, or is not a Windows program (no `MZ` header, as the placeholder `claude.exe` an install with `--ignore-scripts` leaves), gets: `<Name>'s <command>.cmd points to <target>, which is missing or is not a program. Reinstall <Name>.`
4. Codex starts from the vendor `codex.exe`, found the way `codex.js` finds it: package `@openai/codex-win32-x64` (x64) or `@openai/codex-win32-arm64` (arm64), at `vendor/<triple>/bin/codex.exe`, nested under the `@openai/codex` package or beside it, else `@openai/codex/vendor/<triple>/bin/codex.exe` (codex.js 0.173's own fallback). The child gets the two variables `codex.js` sets, `CODEX_MANAGED_PACKAGE_ROOT` (the package folder, which `codex.exe` checks) and `CODEX_MANAGED_BY_NPM=1`. Not found: the missing-target message of decision 3 names the path tried. `node codex.js` is never run.
5. One resolver serves both the installer and the start call, and `run()` calls it when it spawns with the real `spawn`, so the recorded `command` stays `claude` / `codex`. An injected `spawnProcess` (tests, e2e) still receives the bare command.
6. A new ADR records the decision; ADR 0004's `.cmd` bullet and ADR 0025 line 16 point to it.
7. `skills/jarvis/RUNBOOK.md:61` gets a one-sentence edit, rebased over DIAG-2 at publish. `AGENTS.md:13` is unchanged.
8. No delivery-model change: the resolver is synchronous, so `startWorker`, `messageWorker` and `turns` keep their `await` points.

## Design

### `adapters/harnesses.mjs`

- New exported `program(harness, env = process.env, platform = process.platform)` returning `{ command }` or `{ problem }`:
  - Off Windows: today's rule (bare command on PATH, else "not found").
  - On Windows, any `<command>.exe` or `.com` in any PATH folder: `{ command: <bare command> }`, as today; spawn's own lookup takes a later folder's `.exe` over an earlier `.cmd`. (Spawn also looks in the worktree first; that is today's behaviour and unchanged.)
  - Else the first `<command>.cmd` or `.bat` in PATH order is read, taking the last non-empty line. npm shape (target after `"%dp0%\`, optional `"%_prog%"` before it) with an `.exe`/`.com` target: `{ command: <absolute target> }` if it exists and starts with `MZ`. A `.js` target: the row's `nativeProgram(target, arch)` returning `{ command, env }` (Codex only). Anything else, including a hand-written wrapper with an absolute path, is unrecognized.
  - Else today's "not found" text.
- `launchProblem` returns `program(...).problem ?? null`.
- `run()` gains the harness and `launchEnv`. With the real `spawn` it spawns `program(harness, launchEnv ?? process.env).command`, merging any `env` the row returned into the child's environment; with an injected `spawnProcess` it passes `entry.command`, as today. Arguments, options and stdin unchanged. When the resolver returns a problem it spawns the bare command as today, which fails with ENOENT.
- `explained` keeps mapping ENOENT to `launchProblem`, reading the same environment, so the owner gets decision 2's or 3's text.
- Codex row gains `nativeProgram`. Claude Code needs none.

### `install.mjs`

No logic change: it prints `launchProblem`, so npm installs no longer report, and the other two cases report the new texts.

### Docs

- New ADR, next free number at publish (0044 today), "A worker program installed by npm starts from its shim's target": never through the `.cmd`; npm shape only; Codex skips `codex.js` because of the console window; native `.exe` wins. One row in `docs/adr/README.md`.
- ADR 0004, `.cmd` bullet: "On Windows only an `.exe` or `.com` is started directly. An npm `.cmd` shim is resolved to the program it runs (00xx); any other `.cmd` or `.bat` is refused by `launchProblem` instead of being run through a shell...". The rest of the bullet, including "counts a `.cmd`-only program as found", stays.
- ADR 0025:16: "The worker launcher faces the same limit and never runs a `.cmd`; it starts an npm shim's target instead (0004, 00xx)."
- `skills/jarvis/RUNBOOK.md:61`: "...or on Windows that it is installed as a `.cmd` script the factory cannot read, tell the owner the fix it names...".

## Acceptance criteria

1. Windows, Claude Code from npm (npm 11 shim, prefix path holding a space and parentheses, no `.exe` on PATH): `node install.mjs` prints no "Story sessions will not start" for it, and a start spawns the shim's `claude.exe` with no shell, its arguments and stdin unchanged.
2. Windows, Codex from npm: same, and the spawn is the vendor `codex.exe`, not Node and not `codex.js`.
3. A `claude.exe` / `codex.exe` in any PATH folder wins over a `.cmd` in an earlier one, and the spawn is the bare command (native installs unchanged). Off Windows nothing changes.
4. An unrecognized `.cmd` or `.bat` gets decision 2's text, and a recognized shim with a missing or non-program target gets decision 3's, each from both the installer and the start call; neither the shim nor its target is spawned.
5. With an injected `spawnProcess`, the command it receives stays `claude` / `codex` even when an npm shim is on PATH; `node e2e/run.mjs` passes unchanged.
6. No `.cmd` or `.bat` is ever spawned, with or without a shell.
7. The tests asserting the old rule change with it: `harnesses.test.mjs:275-285` asserts decision 2's text for an unrecognized `.cmd`; `install.test.mjs:678-684` uses an unrecognized `.cmd`, with a new case showing an npm shim reports nothing; `install.test.mjs:827-832` still finds "`.cmd`-only program as found" in ADR 0004.
8. ADR 0004 (its `.cmd` bullet, and `program` added to its Where list), ADR 0025:16, `skills/jarvis/RUNBOOK.md:61` and `docs/adr/README.md` carry the Design wording. `AGENTS.md:13` is unchanged because "pass on the fix it names" stays right for the cases still reported.
9. The real `@anthropic-ai/claude-code` and `@openai/codex` packages, installed with npm into a throwaway prefix whose path holds a space and parentheses, HOME and npm cache (set through environment variables, never `npm config set`; their postinstall scripts run), resolve through `program` and start with `--version`, exit 0. No model runs; no real harness or skill folder is touched.

## Test level

Unit tests in `adapters/harnesses.test.mjs` and `install.test.mjs`, using fixture shims written byte for byte in npm 11's two shapes into a temp folder, a fake Codex package layout, and one real spawn of a stand-in target through `startWorker` with an injected PATH, checking argv and stdin. `node e2e/run.mjs` runs unchanged: the rig already strips every folder holding a `.cmd`. `node --test command-center/delivery-model.test.mjs` runs as a check. Criterion 9 is a scripted check outside the suite, its output kept as evidence. It runs the real programs with `--version` only, because `startWorker`'s fixed arguments would start a model turn; the start path itself is proved by the stand-in through `startWorker` with the real `spawn`.

## Run decisions

- Before and after: command output from the reproduction. Before on unchanged main, captured right after approval (installer and start call refuse); after on the branch (no refusal, target spawned, argv and stdin unchanged).
- Architecture diagram: none.
- Owner checks: none. Criteria 1 and 2 are met by criterion 9 plus the stand-in turns; a live Codex turn is barred by the owner's standing rule.
- Gates from the profile: `node affected-tests.mjs --e2e`, gitleaks, Stryker on changed lines.

## Out of scope

macOS and Linux. pnpm, yarn, bun and volta shims. Running any `.cmd` through `cmd.exe`. A live model run of either harness.

## Plan critique

Two Claude seats (no second provider: cross-model review is off), each given the requirements, constraints and this plan. Resolved:

- Both: resolving inside `run()` would hand e2e and the 56 injected-spawn tests a refusal or an absolute path. Now resolved only with the real `spawn` (decision 5, criterion 5).
- Both: which environment the resolver reads. Now `launchEnv ?? process.env`, the same one `explained` reads.
- Both: skipping `codex.js` loses its environment. Checked 0.173: it adds no PATH entry (`rg.exe` sits in `codex-path` beside `codex.exe`); it sets `CODEX_MANAGED_PACKAGE_ROOT`, which `codex.exe` checks. Now set, with `CODEX_MANAGED_BY_NPM=1` (decision 4).
- Seat 1: `codex.js` falls back to `@openai/codex/vendor`. Added (decision 4).
- Seat 2: the `--ignore-scripts` placeholder `claude.exe` would fail with a raw error. Now treated as a broken install via the `MZ` check (decision 3).
- Both: ADR 0004's Where list; the shim parser's last-line, `%_prog%` and hand-written cases. Added.
- Seat 1: spawn looks in the worktree before PATH. True and unchanged; the claim that the resolver matches spawn exactly was dropped.
- Seat 1: a live Claude Code turn is not barred. Kept out: the owner chose no live run (owner-check answer).

## Context pack

Issue #22 (P2 enhancement, filed as a bug lane story). Scouted on `093f67e` (origin/main), Windows 11, Node v24.18.0, npm 11.16.0.

### Files and entry points

- `adapters/harnesses.mjs`
  - `onPath` (229-233), `launchProblem` (235-242), `explained` (244), `run` (251-257, the only spawn of a harness program), `commandFor` (208-215), `messageWorker` (286-311), `startWorker` (327-360), CLI block (362-).
  - Rows `Claude Code` (`command: 'claude'`, 75-106) and `Codex` (`command: 'codex'`, `promptArgument: '-'`, 107-139). Prompt goes on stdin.
- `install.mjs`: `programExtensions` counts `.cmd`/`.bat` as found (57); the report `Story sessions will not start: <launchProblem>` (192-193).
- `e2e/daemon.mjs:11-22`: injects `spawnProcess`, which receives `command` and records it; `e2e/rig.mjs:233` checks `command === entry.command`.
- `e2e/rig.mjs:26-29, 72-76`: strips any PATH folder holding `claude`/`codex` with any of `'' .exe .com .cmd .bat .ps1`, then throws if `launchProblem` returns null. A fix that makes a `.cmd` launchable keeps this guard correct, because `.cmd` folders are already stripped; the rig needs no change.

**Every copy of the rule this story changes**

- `adapters/harnesses.mjs:239-240`: the refusal text.
- `install.mjs:192-193`: prints it as "Story sessions will not start".
- `AGENTS.md:13`: `"Story sessions will not start": pass on the fix it names.`
- `skills/jarvis/RUNBOOK.md:61`: "...or on Windows that it is installed as a `.cmd` script, tell the owner the fix it names...". **Overlap: DIAG-2 (#138) is changing RUNBOOK.md.**
- `docs/adr/0004-how-a-worker-program-is-started.md:12` (the `.cmd` refusal decision) and `:23` (Where: the install.mjs report).
- `docs/adr/0025-the-azure-reader-validates-instead-of-escaping.md:16`: "The worker launcher faces the same limit and refuses `.cmd` programs (0004)."
- Tests asserting it: `adapters/harnesses.test.mjs:275-285` (`claude.cmd` refused with "Install Claude Code's native program"), `install.test.mjs:678-684` (`.cmd`-only install still reports "Story sessions will not start"), `install.test.mjs:827-832` (ADR 0004 contains `` `.cmd`-only program as found ``).

**Reproduction and safety measurement**

Script: `%USERPROFILE%\.ai-sdlc\stories\WIN-1\repro.mjs`; output: `repro-output.txt` beside it. It builds a throwaway HOME and an npm prefix whose folder name holds a space and parentheses (`npm prefix (x86)`), writes `claude.cmd` and `codex.cmd` byte-for-byte in the shape npm 11 wrote them for `@anthropic-ai/claude-code@2.1.335` and `@openai/codex@0.173.0` (installed with `--ignore-scripts` into a scratch prefix to read them), and sets PATH to that prefix plus the Node folder only. No real harness, skill folder or model was used.

Reproduced on unchanged code:

1. `node install.mjs --check claude-code codex` prints, for each: `Story sessions will not start: Claude Code is installed as a claude.cmd script, which cannot be started directly on Windows. Install Claude Code's native program, which provides claude.exe.` (same for Codex).
2. `node adapters/harnesses.mjs start "Claude Code" <worktree>` and the same for Codex exit 1 with that message. Root cause: `run()` spawns the bare `command` (`claude`/`codex`) with no shell; Windows finds no `.exe`, spawn fails ENOENT, and `explained` turns that into `launchProblem`'s refusal (`adapters/harnesses.mjs:235-244`).

Measured, with harness-shaped arguments (`-c sandbox_mode="workspace-write"`, `Bash(git *)`, `Read(//c/Program Files (x86)/a b/**)`, `100%`, `%PATH%`, `a&b`, `x^y`, `say "hi"`, `-`):

- Spawning `codex.cmd` without a shell: Node refuses, `EINVAL` (CVE-2024-27980 hardening).
- Through `cmd.exe` (`shell: true`): the command breaks at the space in the prefix path and at `&`; Node prints DEP0190.
- Through `cmd.exe` with every argument double-quoted and inner quotes doubled: runs, but `%PATH%` is expanded to the real PATH. Matches ADR 0025: no escaping holds through a `.cmd` that forwards `%*`.
- Reading the target out of the shim (`"%dp0%\<target>" %*` on its last line) and spawning it with no shell: argv arrives identical. For Codex the target is `node_modules\@openai\codex\bin\codex.js`, run with Node; for Claude Code it is `node_modules\@anthropic-ai\claude-code\bin\claude.exe`, run directly (checked with a stand-in exe).

Conclusion: running the `.cmd` itself is unsafe, so the won't-do exit applies to that route only. Resolving an npm shim to its target and spawning the target without a shell is safe and keeps ADR 0004's no-shell rule.

What the two packages do behind the shim:

- Claude Code 2.1.335: `bin` is `bin/claude.exe`. The package ships a 500-byte placeholder there; its `postinstall` (`install.cjs`) hard-links or copies the platform package's native binary over it (`install.cjs:385-389`). So an npm Claude Code is a `.cmd` wrapping the real native `claude.exe`. With `--ignore-scripts` the placeholder stays and prints its own fix.
- Codex 0.173.0: `bin` is `bin/codex.js`, a Node launcher. It finds `vendor/<triple>/bin/codex.exe` in the `@openai/codex-win32-x64` (or arm64) optional package, spawns it with `stdio: "inherit"` and no shell, forwards signals, and exits with the child's code. So `node codex.js` passes stdin, exit code and signals through; `settled` and `stopTree` (taskkill `/T`) still work on the tree.

### Rules that apply

- AGENTS.md: no comments in source (`comment-ratchet.mjs`); a reason the code cannot show goes in an ADR. Keep store and Command Center harness-neutral; harness specifics belong in `adapters/`. No package dependencies. Test gate is `node affected-tests.mjs --e2e`, run to exit. Keep personal and work details out.
- A change to how workers start is tried end to end with `node e2e/run.mjs` (AGENTS.md); `.agents/skills/verify-decision-delivery/SKILL.md` covers how decisions reach a worker and how worker turns start. This story changes which file a turn spawns, not when turns start or how decisions are delivered; the planner should confirm whether the delivery model applies.
- ADR 0004 (no shell for worker programs) and 0025 (no escaping through `cmd.exe`) stand; the fix must not run any `.cmd`.
- Profile: gates `node affected-tests.mjs --e2e`, gitleaks, Stryker on changed ranges; lint/typecheck/build declined. Spec at `docs/specs/story/win-1-windows-npm-installs-run-stories.md`. Pipeline "Tests". Cross-model review off. Merge by squash or rebase.

### Commands

- Focused: `node --test adapters/harnesses.test.mjs install.test.mjs`
- End to end: `node e2e/run.mjs`
- Full gate: `node affected-tests.mjs --e2e`
- Reproduction: `node %USERPROFILE%\.ai-sdlc\stories\WIN-1\repro.mjs <worktree>`

### Similar earlier changes

- `073e06e` LAUNCH-1 (#115): assign before start; `d376a16` INST-2 (#168): fresh-machine install, the `.cmd` report in install.mjs.
- ADR 0025 / 0030: the Azure reader's `az.cmd` handled by validating arguments, because escaping failed.

### Risks

- Shim formats: npm's cmd-shim has two shapes seen here (direct exe; `%_prog%` node + js). pnpm, yarn, bun and volta write different shims; a parser that guesses wrong could run the wrong file. Unrecognized shims should keep today's refusal.
- The shim's own node choice (`%dp0%\node.exe` if present, else `node` on PATH) versus `process.execPath`.
- Claude Code installed with `--ignore-scripts` leaves a placeholder `claude.exe` that exits 1 at once; `settled` reports its log tail, which names the fix.
- `explained` today maps ENOENT to `launchProblem`; it must still give the right message when a shim's target is missing (a broken install).
- Parallel stories: DIAG-2 owns `skills/jarvis/RUNBOOK.md`; CPX-1 touches `adapters/copilot/extension.mjs` (not `harnesses.mjs`). No other running story lists `adapters/harnesses.mjs`, `install.mjs` or `AGENTS.md`.
