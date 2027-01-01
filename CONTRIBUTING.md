# Contributing

Thanks for wanting to improve the software factory. Bug reports, fixes, new harness rows and skill improvements are all welcome.

Please follow the [code of conduct](CODE_OF_CONDUCT.md). For installation or usage questions, see [Getting help](SUPPORT.md).

## Before you start

- For a bug, open an issue with what you ran, what you expected and what happened.
- For a larger change, open an issue first so the approach can be agreed before you write it.
- Report security problems privately; see [SECURITY.md](SECURITY.md).

## Set up

You need Node 24 or later and Git. There are no packages to install.

Fork the repository on GitHub. Replace YOUR-USERNAME with your GitHub login.

```sh
git clone https://github.com/YOUR-USERNAME/jarvis-software-factory.git
cd jarvis-software-factory
git remote add upstream https://github.com/Ramanathan10/jarvis-software-factory.git
git switch -c my-change
node --test
```

The initial test above skips the longest model checks. Run `node affected-tests.mjs` before committing. Allow at least 30 minutes for the first full run. For changes to worker startup, decisions or coordinator wake-ups, also run [the end-to-end scenarios](e2e/README.md) with `node e2e/run.mjs`.

`node ./demo/run.mjs` runs a staged Command Center demo with scripted workers and no repository; `node ./command-center/serve.mjs` runs the Command Center against your own console database.

## Third-party skills

An imported skill stays self-contained in its own folder. Vet an exact upstream revision before importing or updating one, record the source and the revision, and keep the upstream license file in the skill's folder. Update [third-party notices](THIRD_PARTY_NOTICES.md).

## Pull requests

Push your branch with `git push -u origin my-change` and open a pull request against `main` in the upstream repository. CI runs the full test suite and end-to-end scenarios on Windows and Linux.

- One change per pull request, with tests for new behavior.
- Say what changed and why, and how you checked it. Add a screenshot for a visible change to the dashboard.
- By contributing you agree that your contribution is licensed under the repository's [MIT license](LICENSE).
