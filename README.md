# Jarvis Software Factory

[![Tests](https://github.com/Ramanathan10/jarvis-software-factory/actions/workflows/test.yml/badge.svg)](https://github.com/Ramanathan10/jarvis-software-factory/actions/workflows/test.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Jarvis Software Factory takes a development task from a plan to a reviewed pull request. AI agents work in separate Git worktrees. You use the local Command Center to answer questions, approve plans and follow tests and reviews across stories.

[Try the demo](#quick-start) · [Install](#install) · [Get help](SUPPORT.md) · [Contribute](CONTRIBUTING.md) · [Report a vulnerability](SECURITY.md)

## Quick start

Try the Command Center with scripted workers and sample stories. You need Git and Node.js 24 or later. The demo needs no AI account, package install or target project.

```sh
git clone https://github.com/Ramanathan10/jarvis-software-factory.git
cd jarvis-software-factory
node demo/run.mjs
```

Open [the demo](http://127.0.0.1:4180/) if your browser does not open automatically. Answer the planning questions, then send the plan back with a comment to see how the worker responds. Follow the [demo guide](demo/README.md) for the full walkthrough. Press Ctrl+C to stop.

For a real task, [install the skills](#install) and use Claude Code, Codex or the GitHub Copilot app. Workers started from the command line have full control by default. Read the [security policy](SECURITY.md) before running a story.

## See it work

These recordings use the original project name. Use the clone commands on this page for Jarvis Software Factory.

[![The software factory in 45 seconds: the Avenger crew with the phase each one owns; one story starting and moving through the Command Center, sent back from review to build, a second joining it, then many in parallel and Track view; where the owner decides, answering a question and sending a plan back with a comment; and the two install steps](docs/software-factory-demo.gif)](docs/software-factory-demo.mp4)

The GIF links to the full-resolution MP4.

For the longer version, watch the narrated walkthrough. It follows one story from a GitHub issue to a merged pull request and its retro, with every owner decision made in the Command Center.

[![A narrated walkthrough of one story, two minutes and twenty seconds: the issue, the planning questions, the plan sent back and approved, tests first, the build, gates, mutation testing and review, a return to build, the before-and-after capture, the pull request and its review comment, the retro lesson, and six stories in parallel](docs/software-factory-walkthrough.png)](docs/software-factory-walkthrough.mp4)

The walkthrough replays a real story's recorded events on a throwaway Command Center. The steps after its first review are staged for the recording.

## Architecture

Start at the owner. The owner talks to Jarvis in the harness chat and makes every decision in the Command Center dashboard. The dashboard, the supervisor, the story store and the PR watcher run as one local process, the factory daemon. Jarvis asks the supervisor to start a story's worker; the supervisor starts it through the harness table, hands it the owner's decisions, and records when each of its turns starts and ends. The worker runs the lifecycle skills in its own worktree and records each step in the story store. Jarvis does no phase work: it asks for workers and hears about their progress from the store.

![Runtime components: the owner, Jarvis, story workers, the factory daemon with its supervisor, dashboard, story store and PR watcher, and GitHub](docs/architecture.png)

### Story lifecycle

Each story moves through the `ai-sdlc` phases in order. The ten phases are grouped into five here; the phase numbers on each box match the `ai-sdlc` skill.

![Story lifecycle: plan, test-first, implement, verify and pull request, with rework loops and the owner's decisions](docs/lifecycle.png)

The diagrams are drawn in `docs/architecture.html` and `docs/lifecycle.html`. Edit those, then export the PNGs again with the `diagram-design` skill.

## Contents

| Path | What it is |
|---|---|
| `skills/` | The lifecycle skills (below). |
| [`mission-console/`](mission-console/README.md) | Story store (SQLite), event rules, `jarvis.mjs` CLI, PR watcher, and the original standalone dashboard. Works from any agent harness. |
| `command-center/` | The factory daemon: one local process that serves the dashboard, starts each story's worker and watches its turns (`supervisor.mjs`), and observes registered pull requests. The dashboard UI: stories, questions, plan approval with comments, evidence, attachments. Shows the number of stories waiting on the owner in its tab title and, once allowed, as desktop notifications. Harness-neutral; wakes the coordinator through an `onDecision` callback. `serve.mjs` runs it on its own, `serve.mjs start <story>` starts a story's worker, and `serve.mjs deliver <story>` hands a story's waiting decisions to its worker when the owner decided in chat. |
| `adapters/harnesses.mjs` | The one table of harnesses: how each is installed and how its story workers are started and messaged. The [factory runbook](skills/jarvis/RUNBOOK.md) describes its use. |
| `adapters/copilot/extension.mjs` | Hosts the Command Center inside the GitHub Copilot app, the one harness that only runs code as an extension. |
| `readiness-sync/` | Optional read-only check that a story is finished in the team's work tracker. `trackers.mjs` is the one table of trackers (Azure DevOps, GitHub, Linear); it never writes to any of them. The [factory runbook](skills/jarvis/RUNBOOK.md)'s Readiness check says which trackers have read a real story and what Azure DevOps needs from the owner. |
| `install.mjs` | Installs the skills into every harness in the table, and reports what is installed. |

## Skills

| Skill | Role in the factory |
|---|---|
| `ai-sdlc` | The lifecycle: preflight, plan, test-first, implement, required gates, review, pull request (handed to `pull-request`), retro. |
| `pull-request` | Phase 8 of the lifecycle: publish the pull request, watch required pipelines, rerun a check, and run PR review. |
| `ai-sdlc-setup` | One-time interview per machine and per repository; saves the profile and provides the preflight check. |
| `jarvis` | Coordinator: delegates stories to workers and mirrors `ai-sdlc` phases into the Command Center. |
| `grill-me` | Plan interview. |
| `ponytail` | Smallest complete implementation. |
| `adversarial-code-review` | Cross-model code review with unanimous sign-off. |
| `before-and-after` | Matched before-and-after evidence of a visible change. |
| `diagram-design` | Architecture diagrams for pull request descriptions. |
| `greploop` | Iterating on Greptile review feedback. |
| `learnings`, `self-improvement` | The retro: lessons for the target repository and for the workflow. |
| `explainer` | Explanations in the right format, including video. |

You can replace some of these with your own skill; `Replacement skills` in `skills/ai-sdlc/SKILL.md` says which and how.

When the `ai-sdlc` phases change, update `mission-console/roles.mjs`, the store's transitions, and the phase table in `skills/jarvis/SKILL.md` in the same change.

## Run and test

Node 24 or later. No package installation.

```powershell
node --test
node ./demo/run.mjs
node ./command-center/serve.mjs
```

`demo/run.mjs` runs a staged 2- to 3-minute Command Center demo on port 4180; see `demo/README.md`.

`serve.mjs` runs the Command Center at `http://127.0.0.1:4174/` (pass another port as its argument). Starting it twice reports the one already running.

## Install

You need Node 24 or later, git, and the GitHub CLI `gh` signed in, which pull requests use. Clone the repository and run one command, on any operating system:

```powershell
git clone https://github.com/Ramanathan10/jarvis-software-factory.git
cd jarvis-software-factory
node install.mjs
```

The installer refuses an older Node before it changes anything. The linked harnesses read the skills from this checkout, so it must stay where it is. After moving it, or after changing `CLAUDE_CONFIG_DIR`, run the installer again.

It sets up each harness it finds on the machine: one whose folder is in your home folder, one whose program is on PATH (Claude Code, Codex), or one you name (`codex`, `claude-code`, `cursor`, `copilot`) to set it up anyway. `CLAUDE_CONFIG_DIR` moves Claude Code's skills and backups, and `CODEX_HOME` is honoured for finding Codex; a value that is not an absolute path is ignored, and the installer says so. Cursor gets the skills, but stories cannot run there yet. `node install.mjs --check` reports what is installed without changing anything.

| Harness | How it is installed |
|---|---|
| Codex, Claude Code, Cursor | One link per skill, so they read the skills in place. A skill of the same name that is already there is left alone and reported as blocked, and the installer exits with an error, because the harness would use that one and not this repository's. `node install.mjs --replace` moves each blocking skill aside to `ai-sdlc-backups/<time>/skills/<name>` in the harness folder (`~/.claude` or `CLAUDE_CONFIG_DIR`, `~/.cursor`, or `~/.agents` for Codex) and installs this one; nothing of yours is deleted. If the harness's skills folder is itself a single link to another repository, the installer says so and leaves it alone. |
| GitHub Copilot app | Copies, because the app does not follow links: the skills and the Command Center extension go under `~\.copilot`. Untracked files, such as a local story database, are not copied (ADR 0008). A skill or extension that already matches this repository is left alone and reported as current. One that differs is moved to `~/.copilot/ai-sdlc-backups/<time>/<skills\|extensions>/<name>`, outside the folders the app scans, and replaced; nothing of yours is deleted. An existing `diagram-design` is kept. After updating this repository, quit the GitHub Copilot app, run the installer again, then start the app and open the Command Center canvas. While the app runs, its extension holds its folder, and the installer stops and says so. Every run also moves older `<skill>.bak-<digits>` folders out of the scanned folders into the same place. |

Then restart the harness and say "Be Jarvis. Run AI SDLC." in a repository that has an `origin` remote; a story ends in a pull request, so one that has not been pushed anywhere is refused. The first run asks the `ai-sdlc-setup` questions once and saves the profile; later runs ask any answer the profile lacks, then show the saved answers so the owner can change any of them.

Which harness and operating system pairs have run a real story, and what to expect on one that has not, is in the [factory runbook](skills/jarvis/RUNBOOK.md#proven-harnesses-and-operating-systems).

## State and the profile

- Stories, shared by every project: `AI_SDLC_CONSOLE_DB` when set; otherwise an existing `~\.copilot\ai-sdlc-console\jarvis-missions.sqlite`; otherwise `console\jarvis-missions.sqlite` in the AI SDLC home (`AI_SDLC_HOME`, default `~\.ai-sdlc`).
- Everything about how a person works: one file, `profile.json` in the AI SDLC home, written by the `ai-sdlc-setup` skill. It holds the owner, sharing rules, implementation level, review round limit, before-and-after and diagram settings, worker permissions, the model each harness runs for each tier of work, each repository's gates, branch pattern, worktree folder, team rules, shared resources, verification environment and work tracker, where the Command Center is, and a section for any adapter that needs its own answers. It is each person's own; nothing is written into the repository a story runs in. Workers started from the command line have full control unless the profile saves `"workerPermissions": "restricted"`; in the GitHub Copilot app a worker has the Jarvis chat's permissions.

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Report security problems privately as [SECURITY.md](SECURITY.md) describes.

## License

Jarvis Software Factory uses the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for imported skills and the bundled font.
