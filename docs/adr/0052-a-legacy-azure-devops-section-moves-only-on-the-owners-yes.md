# 0052. A legacy Azure DevOps section moves only on the owner's yes

Status: Accepted
Date: 2026-12-15

## Context
Before #287 an Azure DevOps repository was keyed `_git/<repository>`. Since then the key is `<organization>/<project>/<repository>`, so an owner who upgraded had a section preflight refused as an ambiguous legacy key and no way to use it except editing `profile.json` by hand (ADOKEY-1, #319). The old key carries no organization or project, so one `_git/App` section may have served two projects that share a repository name (#259), and an old setup told owners to leave the old entry in place when they copied settings.

## Decision
- `check` offers a move only when exactly one stored key matches and that key is `_git/<name>`. It reports one problem naming the old key, the new key and the `migrate` command, and returns `legacy` with the section's gates and required pipelines so setup can show them before the owner answers.
- A `<project>/<name>` key is still a candidate but is never moved alone: that shape is also a GitHub `owner/name` section.
- When a `_git/<name>` key exists and another repository's three-part key ends in `/<name>`, that key joins the candidates and the case stays ambiguous. `_git/App` beside `org/alpha/app` may be alpha's, and offering it to `other/beta/app` would move alpha's gates to beta.
- Keys are compared decoded and lowercased, so `_git/%C3%9Cnits` matches the slug's `%c3%bcnits`.
- `migrate` moves the section: the old key is removed, so the next project with that repository name gets the normal setup interview instead of the same section again.
- `migrate` writes a byte-for-byte copy of `profile.json` first, named from the UTC time, with the `wx` flag. If that name exists it throws before touching `profile.json`, and it never overwrites a copy.
- `migrate` runs only on the owner's yes; with no candidate, several, a lone `<project>/<name>` key or the new key already present it throws and writes nothing.
- The new key keeps the remote's URL encoding. It matches the remote, profiles saved since #287 need no second move, and it has no spaces to quote on a command line, where Jarvis passes it as `--repo`.

## Consequences
- An owner with several candidates still edits by hand, as before.
- Every `migrate` leaves a copy in the profile folder; setup does not delete them.

## Where
- `skills/ai-sdlc-setup/scripts/preflight.mjs` — `loadProfiles`, `check`, `migrate`
- `skills/ai-sdlc-setup/SKILL.md` — 1. Detect, 3. Save
- `skills/ai-sdlc-setup/assets/profile.schema.json` — `repos`
