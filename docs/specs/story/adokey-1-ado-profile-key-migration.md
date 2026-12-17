# ADOKEY-1: setup moves a single old `_git/<repository>` Azure DevOps profile section to the new key, on the owner's yes

Work item: GitHub issue #319. Branch `story/adokey-1-ado-profile-key-migration`, base `29508cd`. Spec: `docs/specs/story/adokey-1-ado-profile-key-migration.md`.

## Problem

After upgrading past #287, an Azure DevOps repository whose profile section was saved under the old `_git/<repository>` key cannot start a story. Preflight refuses the old section as ambiguous, reports no section for the new key, and offers no way out except editing `profile.json` by hand. It affects every owner who set up an Azure DevOps HTTPS repository before #287.

## Reproduction

An out-of-repository script builds a temporary repository with origin `https://dev.azure.com/example-org/My%20Project/_git/Widgets` and a temporary `AI_SDLC_HOME`, then runs `check` (output in the story's `reproduction.txt`):

- A. Only `repos["_git/Widgets"]`: `ok: false`, slug `example-org/my%20project/widgets`, no gates or pipelines, two problems: "Ambiguous legacy profile _git/Widgets ..." and "No repository section for example-org/my%20project/widgets ...".
- B. `_git/Widgets` and `My%20Project/Widgets`: both named in one "Ambiguous legacy profile" problem, plus "No repository section".
- C. Section moved by hand, unchanged, to `example-org/my%20project/widgets`: `ok: true` with its gates and pipelines.
- D. Section under the decoded `example-org/my project/widgets`: "No repository section".

## Root cause

`loadProfiles` (`skills/ai-sdlc-setup/scripts/preflight.mjs:107-114`) finds legacy candidates but only reports them: no code path moves a section, and one candidate reads the same as several. `check` (`preflight.mjs:271`) adds "No repository section", which setup's step 1 (`skills/ai-sdlc-setup/SKILL.md:44`) and `skills/jarvis/RUNBOOK.md:132` treat as a reason for a full repository interview. The candidate match also lowercases the stored key without decoding it (`preflight.mjs:111-112`), so an old key for a non-ASCII name (`_git/%C3%9Cnits`) never matches the slug's `%C3%BCnits`.

## Settled decisions

1. adokey-q1: `preflight.mjs` gets a `migrate` mode. Check names the old key, the new key and the command; setup shows the owner the section's gates and pipelines and runs `migrate` on their yes. Tests cover the move end to end.
2. adokey-q2: move. Keep a copy of `profile.json` beside it first, write the section under the new key unchanged, remove the old key, and drop "Leave the old entry in place" from `SKILL.md`.
3. adokey-q3: keep the key encoded and say why in setup's `SKILL.md` and the schema: it matches the remote, needs no second migration of profiles saved since #287, and has no spaces to quote on a command line.
4. adokey-q4: no before-and-after capture and no architecture diagram.
5. Planner, from the issue: the move is offered only when exactly one candidate exists and it is a `_git/<repository>` key. A `<project>/<name>` key is still a candidate, so `_git/App` plus `Alpha/App` stays ambiguous, but it is never moved alone: that shape is also a GitHub `owner/name` section.
6. Planner, from the plan critique: when a `_git/<name>` candidate exists and another repository's new-style key (three parts) already ends in `/<name>`, that key joins the candidates, so the case stays ambiguous. An old setup told owners to leave the old entry in place, so `_git/App` beside `org/alpha/app` may be alpha's; offering it to `other/beta/app` as the only match would move alpha's gates to beta.
7. Planner: in the one-candidate case `check` reports one problem, not two. The move offer replaces both "Ambiguous legacy profile" and "No repository section", so `RUNBOOK.md` (CPPROV-1's area) needs no edit; setup's step 1 gets a branch for it. `ok` stays `false` until the move. Every other case keeps today's problems.
8. Planner, from the plan critique: the candidate match compares decoded, lowercased keys, so a non-ASCII name matches. This is the same rule extended, not a new kind of candidate.

## Fix

### skills/ai-sdlc-setup/scripts/preflight.mjs

- `loadProfiles`: compare each stored key and `_git/<name>`, `<project>/<name>` after `decodeURIComponent` and lowercasing each side, with spaces treated as `%20` as today; a key that fails to decode is compared as today. When a `_git/` candidate exists, add each other three-part key whose last part decodes to the same name. When the list is exactly one `_git/` key, push one problem: `Legacy profile section <old key> matches <slug>. It may also have served another repository named <name>. Show the owner its gates and required pipelines, and on their yes run node "<this script's path>" migrate "<root>" to move it to <slug>, then check again.` and return `legacy: { from, to, gates, requiredPipelines }` (from the old section, `[]`/`{}` when absent). Otherwise keep today's "Ambiguous legacy profile" text unchanged.
- `check`: skip "No repository section for ..." when `loadProfiles` returned `legacy`, and put `legacy` (or `null`) in the result so setup can show the section before the owner says yes.
- New export `migrate(repo = '.', env = process.env)`: runs `loadProfiles`; without `legacy` (no candidate, two or more, a lone `<project>/<name>` key, or the new key already present) it throws an `Error` naming why and writes nothing. Otherwise it writes a byte-for-byte copy of `profile.json` to `profile.<UTC timestamp, colons removed>.json` in the same folder with the `wx` flag, so it throws before touching `profile.json` if that name exists, then writes `profile.json` as `JSON.stringify(machine, null, 2)` plus a newline, with the section under `<slug>` unchanged and `<old key>` removed. It returns `{ from, to, backup, gates, requiredPipelines }`.
- CLI: `migrate [repoDir]` prints that result as JSON and exits 0; on a refusal it prints the message on stderr and exits 1. The usage line appends ` | migrate [repoDir]` after `answers [repoDir]` (the regex at `preflight.test.mjs:425` reads that prefix).

### skills/ai-sdlc-setup/SKILL.md

- Line 15: `repos["owner/name"]` becomes `repos["<repo.slug>"]`.
- Step 1, after the sentence ending "do not show the change table until the asked answers are saved in 3. Save.", add: "When `check` reports a legacy profile section that matches instead, follow the legacy step in 3. Save before anything else."
- Section 3: replace "If check reports an ambiguous legacy key, confirm the mapping with the owner before copying settings. Leave the old entry in place." with: "If check reports a legacy profile section that matches, show the owner the old key, the new key and the gates and required pipelines in check's `legacy`, and say the old key may also have served another repository of that name; on their yes run the `migrate` command check names. It keeps a copy of `profile.json` beside it and moves the section unchanged. If check reports an ambiguous legacy profile, confirm the mapping with the owner before saving the section under the new key by hand." After "Azure DevOps uses organization/project/repository." add: "The key keeps the remote's URL encoding, such as `%20` for a space: it matches the remote, profiles saved since then need no second move, and it has no spaces to quote on a command line."

### skills/ai-sdlc-setup/assets/profile.schema.json

`repos` description becomes: "The owner's settings for each repository, keyed by repo.slug: owner/name, or organization/project/repository for Azure DevOps, URL-encoded as in the remote."

### docs/adr: new ADR (next free number at implementation, checked again after each rebase)

"A legacy Azure DevOps section moves only on the owner's yes": why one `_git/` match is offered and several are not, why a new-style key with the same name makes it ambiguous, why move not copy (#259), why the copy is written first and never overwritten, and why the key stays encoded. Its Where names `preflight.mjs` `loadProfiles`, `check` and `migrate`.

### skills/ai-sdlc-setup/scripts/preflight.test.mjs

New tests below. The assertion at line 626 stays unchanged.

## Acceptance criteria

1. The reproduction no longer fails: with only `repos["_git/Widgets"]` and origin `https://dev.azure.com/example-org/My%20Project/_git/Widgets`, `check` reports exactly one problem, which names `_git/Widgets`, `example-org/my%20project/widgets` and `migrate`, and returns `legacy` with `from`, `to` and the old section's gates and required pipelines while `profile.json` is unchanged; after `migrate`, `check` returns `ok: true` and `legacy: null`, `repo.gates` and `repo.requiredPipelines` equal the old section's, and `profile.json` has no `_git/Widgets` key.
2. The same holds for a stored key in another case, `_GIT/widgets`, and for a non-ASCII made-up name: origin `.../_git/%C3%9Cnits` with only `repos["_git/%C3%9Cnits"]` is offered and moved to the slug's key.
3. The command in the problem text, run as printed through a shell (`spawnSync(..., { shell: true })`) from a repository folder whose path contains a space, exits 0 and moves the section.
4. `migrate` leaves a copy beside `profile.json` whose bytes equal the original file, and its result names the copy's path, `from`, `to`, gates and required pipelines. When a file with the copy's name already exists (test passes a fixed clock or creates every name the run could use), `migrate` throws and `profile.json` is unchanged.
5. `migrate` throws, the home folder holds only `profile.json`, and `profile.json` is byte for byte unchanged when: there is no candidate; there are two candidates (`_git/Widgets` and `My%20Project/Widgets`); the only candidate is `My%20Project/Widgets`; `example-org/my%20project/widgets` already exists beside `_git/Widgets`; or `_git/Widgets` sits beside `other-org/alpha/widgets`.
6. After `migrate`, every other machine field and repository section in `profile.json` deep-equals the original.
7. The CLI `node preflight.mjs migrate <repo>` exits 0 and prints the result as JSON on success, and in the two-candidate case exits 1 with the refusal on stderr, the home folder holding only the unchanged `profile.json`.
8. Two candidates still report "Ambiguous legacy profile ..." naming both, plus "No repository section", and `legacy: null`; the assertion at `preflight.test.mjs:626` is unchanged and passes. A lone `My%20Project/Widgets` still reports "Ambiguous legacy profile My%20Project/Widgets ..." and "No repository section". `_git/Widgets` beside `other-org/alpha/widgets` reports "Ambiguous legacy profile" naming both.
9. Setup's `SKILL.md` contains the three new texts quoted under Fix and no longer says "Leave the old entry in place" or `repos["owner/name"]`; `profile.schema.json` contains "URL-encoded as in the remote" and no longer says "keyed by owner/name"; the new ADR exists and names `migrate`.

## Test level

Unit and CLI tests in `skills/ai-sdlc-setup/scripts/preflight.test.mjs`, using the `workspace` helper's temporary repository and `AI_SDLC_HOME`, with made-up names only (`example-org`, `other-org`, `My Project`, `Widgets`, `Ünits`). `migrate` is reached by a dynamic `import()` inside the test or by spawning the CLI, never a new static import: a missing export fails the whole file at link time. Red on base: criteria 1 to 7 and 9, and criterion 8's third sentence (base names only `_git/Widgets`). Criterion 8's first two sentences guard today's behaviour and pass on base. Tests write only inside the helper's folders.

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs`
- Quick gate: `node affected-tests.mjs` (foreground); secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with the profile's Stryker command on the changed lines of `preflight.mjs`.
- Final check in publishing: `node e2e/run.mjs`, then the required pipeline "Tests".

## Run decisions

No before-and-after (`comparison: false`) and no architecture diagram (adokey-q4).

## Out of scope

- `skills/jarvis/RUNBOOK.md` (CPPROV-1), `install.mjs` (INSTFL-1), Copilot wakes (WAKEFR-1), Azure DevOps CI evidence (ADOCI-1).
- Case-insensitive lookup of stored new-style keys (`Example-Org/...`).
- Moving a lone `<project>/<name>` SSH-era key, and decoding the key.
- `skills/ai-sdlc-setup/assets/profile.example.json` keeps `owner/name`: it is a correct GitHub example.

## Plan critique

Two Claude seats reviewed the plan separately; cross-model sharing is off, so no second provider reviewed it. Both found that setup's step 1 (`SKILL.md:44`) would never reach the new section 3 text, and that the copy's name collision had no defined result: fixed with a step 1 branch and the `wx` write. One seat found that `check` gave the owner nothing to see before saying yes, and that the printed command broke on a path with a space: `check` now returns `legacy`, and the paths are quoted and tested through a shell. The same seat found other restatements of the key shape: `SKILL.md:15` and a new ADR are added. The other seat found that an old key left in place beside another repository's new key would be offered to the wrong repository (now ambiguous, decision 6), that non-ASCII names never matched (decision 8, verified: `_git/%c3%9cnits` against `%C3%BCnits`), and that the CLI refusal test did not check for a stray copy (criterion 7). The note that one old key may have served several repositories is now in the problem text and the setup step.

## Context pack

Story: setup moves an old `_git/<repository>` Azure DevOps profile section to the new key (GitHub issue #319). Branch `story/adokey-1-ado-profile-key-migration`, base `29508cd`. Scouted read-only by Black Widow, 2026-12-14.

### Summary

Reproduced on base (`reproduction.txt` beside this file). With origin `https://dev.azure.com/example-org/My%20Project/_git/Widgets` and a profile holding only `repos["_git/Widgets"]`, `check` returns `ok: false`, slug `example-org/my%20project/widgets`, no gates or pipelines, and two problems: "Ambiguous legacy profile _git/Widgets. Confirm the repository with the owner and explicitly save its gates and required pipelines under example-org/my%20project/widgets before starting a story." and "No repository section for example-org/my%20project/widgets ... Run the ai-sdlc-setup skill." With two candidates (`_git/Widgets` and an old SSH key `My%20Project/Widgets`) it reports both keys in the same message. Moving the section unchanged to `example-org/my%20project/widgets` by hand makes `check` pass. Saving it under the decoded `example-org/my project/widgets` does not.

Root cause: #287 (`fbbf8a5`, Refs #259) changed `repoSlug` from "last two path parts of the remote" (which gave `_git/<repository>` for every Azure DevOps HTTPS remote and `<project>/<repository>` for SSH) to `organization/project/repository`. It deliberately refuses to reuse the old key, because one `_git/App` section could have served two projects that share a repository name (#259). It offers no route out except the owner editing `profile.json` by hand, and nothing tells setup which key the section belongs under in a single-candidate case beyond the problem text.

### Files and entry points

- `skills/ai-sdlc-setup/scripts/preflight.mjs`
  - `azureSlug` (53-79): parses HTTPS (`dev.azure.com`, `<org>.visualstudio.com` with optional `DefaultCollection`) and SSH (`ssh.dev.azure.com:v3`, `vs-ssh.visualstudio.com:v3`) remotes; returns `undefined` for a non-Azure host, `null` for an Azure-looking remote it cannot read. Line 75 lowercases and re-encodes each part: `encodeURIComponent(decodeURIComponent(part).toLowerCase())`, so a space is `%20` in the key.
  - `repoSlug` (81-88): Azure first, else last two path parts, else folder name; a bare `_git/x` match returns `null` (self-hosted Azure DevOps Server).
  - `loadProfiles` (100-117): exact lookup `machine.repos[slug]` (case-sensitive on the stored key). When there is none and the slug has three parts, lines 110-113 list legacy keys whose lowercased, space-to-`%20` form equals `_git/<name>` or `<project>/<name>`, and push one "Ambiguous legacy profile ..." problem naming all of them. The branch runs only when `!repoProfile`, so a copy under the new key silences it as well as a move.
  - `check` (261-347): adds "No repository section for <slug> ... Run the ai-sdlc-setup skill." at 271 whenever `repoProfile` is missing, so the legacy case always prints two problems.
  - `detect` (378-404) and `answers` (351-369) report the same `slug`.
  - CLI (406-434): modes `detect`, `check`, `answers` only. No mode writes anything.
- `skills/ai-sdlc-setup/scripts/preflight.test.mjs`: `workspace(t, ...)` helper (14-26) builds a temp repo and `AI_SDLC_HOME`; Azure tests at 606-638 and 640-655.
- `skills/ai-sdlc-setup/SKILL.md` section 3 Save, line 103: "Write `profile.json` ... under the exact `repo.slug` key reported by detect in `repos`. Azure DevOps uses organization/project/repository. ... If check reports an ambiguous legacy key, confirm the mapping with the owner before copying settings. Leave the old entry in place. Before starting a story, verify the gates and required pipelines returned by check against the confirmed repository."
- `skills/ai-sdlc-setup/assets/profile.schema.json:61`: `repos` description still says "keyed by owner/name" (stale since #287).
- No repository code writes `profile.json`: `git grep "profile.json"` outside tests finds only readers (`preflight.mjs:105`, `mission-console/profile.mjs:7`) and e2e fixtures (`e2e/rig.mjs:56`, `e2e/scenarios/story-to-pull-request.mjs:63`). Setup's agent writes the file today. A script mover would be the first writer.

Consumers of the key (for the encoded-or-decoded decision):

- Profile lookup only, in `preflight.mjs` and `readiness-sync/check-story.mjs:24` (`profile.repos[repo]`). Azure DevOps readiness takes organization and project from the readiness settings, not from the key.
- `skills/jarvis/RUNBOOK.md:132` and `skills/jarvis/SKILL.md:45`: Jarvis records `create` with `repo` = `repo.slug`. `mission-console/store.mjs:900` caps it at 2048 characters (raised from 200 by #287 for encoded keys).
- `skills/jarvis/RUNBOOK.md:215`: `node <readiness> <story id> --repo <owner/name>`, with `<owner/name>` = `repo.slug`, on a command line. A decoded space needs quoting there.
- `command-center/clear.mjs:243` compares `item.repo === story.repo`; `command-center/serve.mjs:165` prints it in the worker prompt.
- `preflight.test.mjs:637` pins `org/my%20project/app`; `:640-655` pins an encoded multibyte project through preflight and story creation.
- Every profile saved by a build since #287 already holds encoded keys. Decoding would orphan those sections and need a second migration (encoded to decoded).

### Rules that apply

- `AGENTS.md`: no real organization, project, repository or person names in files, commits or PRs (use made-up names; `private-details.test.mjs` checks); source files carry no comments (`comment-ratchet.json`; `preflight.test.mjs` is held at 1, `preflight.mjs` at 0); profiles and databases are never committed; stage new files with `git add` before tests; a test that opens a temp folder closes what it opened first, in one `t.after` (the `workspace` helper only removes a folder, so it is fine for these tests); quick gate here is `node affected-tests.mjs`, never bare `node --test`.
- `CONTRIBUTING.md:27` names `node affected-tests.mjs` before commit and CI's `node --test`; `AGENTS.md` names the same and `node e2e/run.mjs` as the final check. These match the profile. No gate or check mismatch.
- No `CLAUDE.md`, `.cursor/rules` or `.github/copilot-instructions.md` in the repository. Team rule: reply to every pull request comment before resolving it.
- `ai-sdlc-setup` SKILL.md "Change an answer": keep a copy of `profile.json` before writing, and the old answer stays until the new one passes the check. A move is a profile write, so the same rule plausibly applies.
- A story worker under the Command Center cannot write the profile (ai-sdlc Preflight section); the move happens in a chat (Jarvis or setup), not in a story worker.

### Commands

- Focused: `node --test skills/ai-sdlc-setup/scripts/preflight.test.mjs`
- Quick gate (profile): test `node affected-tests.mjs` (foreground); secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation `stryker run --testRunner command --commandRunner.command "node --test {tests}" --reporters "clear-text,progress,json" --concurrency 6 --timeoutMS 120000 --mutate "{ranges}"`. Lint, typecheck, build, dependencies, static analysis declined.
- Final gate (profile): `node e2e/run.mjs`, then required pipeline "Tests" (`.github/workflows/test.yml`). No review bot.
- Reproduction: `node <scratch>/repro.mjs <checkout>` (out of repo); output in `reproduction.txt`.

### Similar earlier changes

- #287 `fbbf8a5` (Refs #259): introduced the key and the ambiguous-legacy refusal; touched `preflight.mjs`, its test, `SKILL.md:103` and the store's repo length cap.
- #303 `7ccbd12` PREFX-1 and #300 `1948241` GSTAGE-1: latest edits to `preflight.mjs` (checks), not the key.

### Risks

- Red test: "move the section by hand, then preflight passes" is already green on base (reproduction case C). The fix needs a new code path a test can fail on: a distinct one-candidate signal from `loadProfiles`/`check` (its own message, or a structured field such as the candidate key and the target key), and/or a function or CLI mode that performs the move. Where the move lives is a planning decision.
- Candidate set: the legacy filter also matches `<project>/<name>`. That shape is identical to a GitHub `owner/name` section: a GitHub repository `alpha/app` and an Azure DevOps `org/alpha/app` would make the GitHub section a candidate, and moving it would take it from the GitHub repository. Only a `_git/` key can come from an Azure DevOps HTTPS remote. The issue names only `_git/<repository>` for the offer.
- One `_git/App` section may have served two projects sharing a repository name (#259). "Exactly one candidate" does not prove it belongs to this project; the owner's yes is the only safeguard, and the offer should name the old key, the new key and its gates and pipelines.
- Move or copy: `SKILL.md:103` says "Leave the old entry in place"; the issue says move. A copy also makes the check pass. Owner decision. If the old key is removed, a second project that shared it would then get plain "No repository section" instead of the legacy warning.
- Case A prints two problems; `RUNBOOK.md:132` sends Jarvis into the full repository interview on "No repository section". Whether the one-candidate case should suppress that problem is a planning decision. `skills/jarvis/RUNBOOK.md` is CPPROV-1's area (#320): editing it here risks a conflict.
- Contract test to update: `preflight.test.mjs:626` matches `/Ambiguous legacy.*_git\/App.*Alpha\/App.*other\/alpha\/app/` (two candidates). It must still hold, or be updated in the same commit, if the wording changes.
- Stored keys are matched exactly; a hand-saved key in another case (`Example-Org/...`) is not found. Not this story's bug; noted only.
- Encoded vs decoded: evidence above favours keeping the encoded key and documenting why (matches the remote, stable across HTTPS/SSH, no second migration, safe on a command line). Owner decision per the issue's second expectation.
- Parallel stories: INSTFL-1 (`install.mjs`), CPPROV-1 (`skills/jarvis/RUNBOOK.md`), WAKEFR-1, ADOCI-1 (Azure DevOps CI evidence, possibly `skills/pull-request`). None expected to touch `skills/ai-sdlc-setup`; rebase before publishing.

### Planning corrections (planner, after the owner's answers and the plan critique)

- Owner decisions settled: `migrate` mode in `preflight.mjs` (adokey-q1), move with a copy of `profile.json` first (adokey-q2), key stays encoded and documented (adokey-q3), no before-and-after or diagram (adokey-q4).
- Also restating the old routing or key shape: `skills/ai-sdlc-setup/SKILL.md:44` (step 1 sends "no repository section" to the interview; the one-candidate case needs its own branch there) and `skills/ai-sdlc-setup/SKILL.md:15` (`repos["owner/name"]`). `profile.example.json:17` is a correct GitHub example and stays. ADR 0014 covers preflight problems; the move gets a new ADR.
- Probed: the legacy match does not decode the stored key, so a non-ASCII name never matches: the slug part is `%C3%BCnits` while `_git/%C3%9Cnits` lowercases to `_git/%c3%9cnits`.
- Risk confirmed by critique: setup's old text said "Leave the old entry in place", so `_git/App` can sit beside `org/alpha/app`; for `other/beta/app` it would be the lone candidate today. The plan makes that case ambiguous.
- No docs test pins the changed `SKILL.md` sentences; `preflight.test.mjs:425` reads the usage line's prefix up to `answers [repoDir]`.
