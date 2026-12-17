# 0044. A worker program installed by npm starts from its shim's target

Status: Accepted
Date: 2026-12-02

## Context
On Windows an npm install of Claude Code or Codex leaves only `claude.cmd` or `codex.cmd`. Running the script needs `cmd.exe`, which breaks the command at a space in the prefix path and at `&`, and expands `%PATH%` inside arguments even when they are fully quoted (0025). The script's last line names what it runs, and starting that with no shell passes arguments, stdin and the exit code unchanged. Codex's target is `codex.js`, which starts `codex.exe` without `windowsHide`, so every turn would open a console window.

## Decision
- A `.cmd` or `.bat` is never run. `program` reads it and starts its target.
- Only npm's shape is recognized: the last line runs `"%dp0%\<target>" %*`, optionally through `"%_prog%"`. Anything else is refused.
- For Codex, `program` starts the vendor `codex.exe`, found the way `codex.js` finds it, with the two variables `codex.js` sets, `CODEX_MANAGED_PACKAGE_ROOT` and `CODEX_MANAGED_BY_NPM`.
- A target that is missing or has no `MZ` header is a broken install.
- A native `.exe` or `.com` in any PATH folder wins, and is started by its bare name.
- `run` resolves only when it spawns with the real `spawn`; an injected one receives the bare command.

## Consequences
- pnpm, yarn, bun and volta installs are still refused.
- A change in npm's script or in the layout of Codex's packages makes the install refused until the resolver follows.

## Where
- `adapters/harnesses.mjs` — `program`, `fromScript`, the Codex row's `nativeProgram`, `run`

## Alternatives
- Run the `.cmd` through `cmd.exe`: no quoting keeps the arguments intact.
- Run `node codex.js`: it opens a console window on every turn.
