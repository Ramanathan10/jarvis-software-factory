# 0057. Pull requests show captures uploaded with gh

Status: Accepted
Date: 2026-12-16

## Context
GitHub took uploads only through its web page, so a headless worker listed each capture's local path in the description. Of 30 merged pull requests whose stories had captures, 4 showed images and 11 gave paths nobody else could open, some naming a local user folder. Since version 2.99.0, `gh pr create` and `gh pr edit` take `--attach`, which uploads an image or recording and puts its address in the body.

## Decision
- A publisher on github.com attaches the story's captures and diagram with `--attach`: pairs side by side in a table, recordings as players.
- Only to a private or internal repository. In a public one, anyone can open an upload.
- The publisher looks at each file first. An upload follows the repository's visibility, so captures in a private repository become public if it does.
- When it cannot upload, the description gives the comparison in words and names files by caption and file name, never by path. It also says why, so an old `gh` shows up where the owner looks.
- Azure DevOps keeps words. Its attachments API needs the pull request first, and whether a recording plays in a description is not confirmed.

## Rejected
- A branch in the repository that holds captures: it adds weight to every clone, recordings do not play from it, and it goes public with the repository too.
- Release assets and gists: the first clutters releases, and a secret gist is open to anyone with the link.
- A version check in preflight: the publisher checks `gh` itself when it needs it, and a story with no captures does not.

## Where
- `skills/pull-request/SKILL.md`: the evidence paragraph and Publishing step 6
- `skills/before-and-after/SKILL.md`: Where evidence goes
