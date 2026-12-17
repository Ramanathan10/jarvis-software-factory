# Getting help

If you are new to Jarvis Software Factory, [try the scripted demo](README.md#quick-start). You can explore the dashboard without giving a worker access to a project.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The installer stops before setup | Run `node --version`. Use Node.js 24 or later. |
| Skills are missing | Run `node install.mjs --check` from the checkout. Restart the agent app after installation and start a new chat. For a blocked skill, read the [replacement and backup rules](README.md#install) first. |
| A story will not start | Check the [supported environments](skills/jarvis/RUNBOOK.md#proven-harnesses-and-operating-systems). In the target repository, run `git remote get-url origin` and `gh auth status` locally. Confirm that the remote points to your project and that you are signed in. |
| The demo port is busy | Run `node demo/run.mjs 4181` and open the address it prints. The live Command Center uses port 4174. |

## Ask for help

Search [existing issues](https://github.com/Ramanathan10/jarvis-software-factory/issues) first. If you need help, [open an issue](https://github.com/Ramanathan10/jarvis-software-factory/issues/new/choose). Use a blank issue for a usage question. Include the command, expected result, operating system, Node version and agent app version. For an installed copy, include the factory revision from `git rev-parse --short HEAD` in the factory checkout.

Share only the smallest example that shows the problem. Remove personal paths, private repository URLs, tokens and story content. Never upload a profile, database or raw authentication output.

For a suspected vulnerability, follow the [private reporting process](SECURITY.md). For patches, see [Contributing](CONTRIBUTING.md).
