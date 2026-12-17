# 0058. The console shows a story's changes from local git

Status: Accepted
Date: 2026-12-16

## Context
The Implementation stage listed file names. To see what changed, the owner opened the pull request, which does not exist until publishing. The owner asked for a view like GitHub's: collapsible files with the old side left and the new side right.

## Decision
- `GET /api/diff` takes a story ID and nothing else. The folder, branch and commit come from the store.
- An open story is read from its worktree: the commit it left the default branch at, against the files as they are now. Committed and uncommitted work show together. Files git does not track yet are named, not shown.
- A merged story is read from its recorded head commit. When its worktree is gone, another story of the same repository on this machine supplies the commits.
- Git runs with external diff tools, text conversion, the file system monitor and optional locks off, so reading a diff starts no program those settings name and does not touch the index.
- A file shows up to 3,000 lines of patch. A change over 5 MB, or one git cannot read in 10 seconds, shows its file list only. The page says so in both cases.
- When git cannot answer, the page gives the reason, the files the story recorded and the pull request link.
- `/api/diff` and `/api/message` answer only requests addressed to the console's own host, so a web page that points its name at this machine cannot read them.
- Comments and approvals stay on the host. The view is for reading.

## Rejected
- Reading the pull request's diff from GitHub: nothing to show before publishing, and a network call and a second path for Azure DevOps.
- Storing the diff in the story database: it grows with every story and goes stale during the build.
- A diff library: the application has no package dependencies.

## Where
- `command-center/diff.mjs`, `command-center/console-service.mjs`
- `command-center/ui/diff.js`, `command-center/ui/app.js`: `changesSection`, `openChanges`
