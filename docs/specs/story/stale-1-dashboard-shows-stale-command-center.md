# STALE-1: The dashboard says when the running Command Center is older than its checkout, or the checkout is behind origin/main

Work item: GitHub issue #139. Branch `story/stale-1-dashboard-shows-stale-command-center`, base `594a087`. Spec: `docs/specs/story/stale-1-dashboard-shows-stale-command-center.md`.

## Problem

A Command Center keeps running the code it loaded at start, UI included (`console-service.mjs:19-30` reads the UI files once). After a fix merges and the checkout is pulled, nothing on the dashboard says the daemon is older than its checkout, so a merged fix can look broken (FAIL-1 retro: a daemon started before STALL-1 ran for 15 hours after it merged). Separately, the checkout itself can lag origin/main: the live daemon on 4174 runs its checkout's HEAD 250be05 today while origin/main is 2 commits ahead with UI changes. The scout reproduced the first case on 594a087: `/api/meta` is identical before and after the checkout gains a `command-center/` commit, and the page names no commit.

## Settled decisions

1. `behind-origin`: show a checkout that is behind origin/main, read from the local `origin/main` ref; the daemon never fetches. Story worktrees share the checkout's `.git`, so their fetches keep that ref fresh.
2. `differ-scope`: committed changes only. The daemon compares the tree ids of `command-center/`, `mission-console/` and `adapters/` at its start commit with those at the checkout's HEAD now. Uncommitted edits do not count.
3. `check-cadence`: checked when `/api/meta` is read, at most once every 30 seconds; meta always answers at once with the last known result while a new check runs.
4. `test-seam`: `start()` takes the checkout folder as an option, defaulting to the factory checkout; tests use temp folders with real git.
5. `banner`: a new notice under the header beside `#profile-problem`, both can show at once, same banner style, `role="status"`. No restart button.
6. `second-start`: the "already running" message of a second `serve.mjs` start is unchanged.
7. `before-after`: screenshots of the dashboard header of a throwaway daemon, before on 594a087 and after on the story head (Run decisions).
8. `diagram`: no architecture diagram.
9. Planner-settled, from the answers above (overrule by plan feedback):
   - No start commit (git missing, folder not a checkout): no notice of either kind, ever, and no further git calls.
   - A check that fails later (git error, ref missing) clears that part of the notice rather than keeping an old one.
   - "Behind" means origin/main has commits touching the three folders that HEAD lacks (`git rev-list --count HEAD..origin/main -- <folders>`), so a checkout ahead of or diverged from origin/main is judged only on what it is missing. No `origin/main` ref: no behind line.
   - The check interval is a second `start()` option (`codeCheckMs`, default 30000) so tests do not wait 30 seconds.
   - The server writes the notice text; the page only shows it, as with `profileProblem`.
   - An open page with no story changes still learns of it: the page re-reads `/api/meta` on an SSE `beat` once its last read is 30 seconds old. Today it reads meta only on a `stories` frame, which an idle board never gets.
   - `start()` waits for the first check before it resolves, so the first page load has the answer, and `close()` waits for a check in flight and starts none after.
   - Existing callers of `start()` keep the factory checkout as default (decision 4), so a test daemon from a worktree behind origin/main carries a behind line; a test that asserts no notice passes its own `checkout`.

## Design

### command-center/serve.mjs

- New option `start({ checkout = factory checkout folder, codeCheckMs = 30000 })`. Production callers pass neither.
- At start, before the service is built, read `git rev-parse HEAD` in `checkout` with the async `execFile` git call (`windowsHide`, as `clear.mjs` does) and keep the full hash and the start time. Any failure leaves it unset and start continues.
- A `codeNotice()` function, cached like `workerRan`/`lastRan`: returns the last known text (or nothing) at once and, when the last check is older than `codeCheckMs` and none is running, starts one. `start()` awaits the first check; `close()` (and the start failure path) awaits a check in flight, and no check starts once stopping.
- One check, only when a start commit is known:
  - Stale: `git diff --name-only <start> HEAD -- command-center mission-console adapters`; the top folders of the listed paths are the changed folders (a folder added or removed shows up too, and a missing path is no error). They give the line: "This Command Center runs <short start hash> (started <Mon D, HH:MM>). Its checkout has newer code in <folder/ list>. Restart it to load the change."
  - Behind: `git rev-list --count HEAD..origin/main -- command-center mission-console adapters`; when N > 0, `git diff --name-only HEAD...origin/main -- <folders>` names the folders: "The checkout is N commit(s) behind origin/main in <folder/ list>. Pull, then restart."
  - Both lines join with a blank line; neither gives no notice.
- The existing `modelPlan` hook adds `codeNotice` when there is one, on both of its return paths (the profile-problem `catch` too), so `/api/meta` carries `codeNotice` beside `profileProblem`. `console-service.mjs` is unchanged.
- Times use a fixed `en-US` 24-hour format in the daemon's local time zone.

### command-center/ui/index.html

`<div class="profile-problem" id="code-notice" role="status" hidden></div>` directly after `#profile-problem`.

### command-center/ui/app.js

`showProfileProblem()` also fills `#code-notice` from `meta.codeNotice` and hides it when absent. `refreshMeta()` notes when it last read meta, and the `beat` listener calls it once that read is 30 seconds old. Placed away from the two lines RBMG-1 adds.

### command-center/ui/app.css

The notice reuses the `.profile-problem` class; that rule gains `white-space: pre-line` so the stale and behind lines show as two paragraphs. `body` has five grid rows (header, `#profile-problem`, `#code-notice`, crew, `main`) and `.layout` is pinned to `grid-row: 5`, so the board keeps the `1fr` stretch with 0, 1 or 2 notices visible.

## Acceptance criteria

1. The daemon records the commit its checkout's HEAD held at start, with the start time.
2. When a commit changes `command-center/`, `mission-console/` or `adapters/` in the checkout after start, `/api/meta` carries `codeNotice` naming the short start commit, its start time and the changed folders, and saying to restart; an open dashboard shows it in `#code-notice` within about a minute even when no story changes. A folder added or removed after start counts as a change.
3. A commit that changes only other folders (for example `docs/`) adds no stale line.
4. When the local `origin/main` has commits touching those folders that HEAD lacks, the notice says how many and in which folders, and to pull, then restart. With no `origin/main` ref, no behind line.
5. A daemon whose checkout folder is not a git checkout starts normally and `/api/meta` has no `codeNotice`.
6. A daemon on current code with HEAD level with origin/main has no `codeNotice`, and `#code-notice` stays hidden.
7. `/api/meta` does not run git on every request: two reads within the interval cause at most one check.
8. `#profile-problem` and `#code-notice` can show at once, including when the profile does not parse; `#code-notice` has `role="status"`.
9. No doc restates this behaviour today (searched `*.md` for banner, restart and profile-problem wording); none changes.
10. The board layout is intact with no notice, #profile-problem only, #code-notice only, and both: header and crew keep their heights and the board and live feed fill the rest of the window.

## Test level

Integration through `start({ port: 0, dbPath, checkout, codeCheckMs: 0 })` in `command-center/serve.test.mjs`, beside the two profile-problem tests, against temp git repos the test creates and a plain temp folder. Every git call in a test passes `-c user.name=… -c user.email=… -c commit.gpgsign=false -c core.hooksPath=` and `git init -b main`, so it runs on CI and on a machine with signing or hooks; the behind case writes `refs/remotes/origin/main` with `git update-ref` instead of a bare remote. Each reads `/api/meta`, polling with a new async helper (the existing `patiently` cannot await a fetch), since a check finishes after the read that starts it:

- current code: no `codeNotice` (AC 6);
- commit in `command-center/` after start: notice names the start hash and folder (AC 1, 2);
- `adapters/` absent at start, added later: notice names `adapters/` (AC 2);
- commit in `docs/` only: none (AC 3);
- origin/main ahead in `adapters/`: behind line with count (AC 4); no origin ref: none;
- plain folder: starts, no notice (AC 5);
- broken profile plus a stale commit: both fields (AC 8);
- cadence: with `codeCheckMs` large, a commit after `start()` resolves (the first check done) does not show on the next reads (AC 7).

The layout (AC 10): a real-browser test, `command-center/notice-layout.browser.test.mjs`, measures the four notice states, with one story and with a full board, at a wide viewport and one under 1100px; it is skipped where no Chrome or Edge is found.

The page: a `header.test.mjs`-style test that `#code-notice` sits after `#profile-problem` with `role="status"` and `hidden`, that `app.js` sets its text and `hidden` from `meta.codeNotice` (AC 8), and that the `beat` listener re-reads meta once 30 seconds have passed (AC 2). Tests stop only the daemons they start, through their own handles.

Focused: `node --test command-center/serve.test.mjs command-center/header.test.mjs command-center/notice-layout.browser.test.mjs`. Full: `node affected-tests.mjs --e2e`. Mutation: Stryker on the changed ranges of `serve.mjs`; the `ui/` lines mutated by hand.

## Run decisions

- Before and after: screenshots. Screen: the dashboard header area (header plus notices). Environment: a throwaway daemon from a temp clone of the worktree, on a free port with its own `AI_SDLC_CONSOLE_DB` and `AI_SDLC_HOME`, after a commit lands in the clone's `command-center/`, as the scout's `repro.mjs` does. Before reference: base 594a087, captured right after approval, before implementation. After: the story head. Captured with the DevTools-protocol script (Chrome `--screenshot` hangs on this machine). The live daemon on 4174 is never touched.
- Architecture diagram: none.
- Owner checks: none; no criterion needs the owner to act by hand.

## Out of scope

- A `git fetch` by the daemon, uncommitted edits, a restart button or automatic restart.
- The second-start "already running" message in the `direct` block, which STDIN-1 is changing.
- Folders other than the three (for example `skills/`).
- Parallel files: STDIN-1 changes `serve.mjs` (stdin read in the `direct` block only); this story changes `start()` and the meta hook. RBMG-1 adds two lines to `ui/app.js`; this story adds the notice beside `showProfileProblem()`. Whichever publishes second rebases.

## Plan critique

Two seats of the same provider (Claude), each given the requirements, constraints, plan and code separately; cross-model review is not authorized, so no second provider reviewed the plan. Both found, and the plan now handles:

1. An idle board never re-reads meta (it reads only on a `stories` frame), so the notice would not show: the page now re-reads on `beat` every 30 seconds.
2. One `git rev-parse` over the three folders exits 128 when one is missing, which would clear the notice exactly when a folder appears: replaced by `git diff --name-only <start> HEAD -- <folders>`, tested with `adapters/` added later.
3. The cadence test could race the first check and pass or fail by timing: `start()` now awaits the first check.
4. `close()` could leave git running in a temp folder and fail cleanup on Windows: `close()` awaits it.
5. The profile-problem `catch` path would drop the notice: both paths carry it, tested.
6. Temp repos need identity, no signing and no hooks for CI: set per call.
7. `patiently` is synchronous: a new async poller.
8. Test daemons default to the factory checkout and may carry a behind line: noted; tests asserting none pass their own `checkout`.

Kept as decided: the stale line says "newer code" (owner's wording) even if a checkout moves to an older commit, a rare case.

## Context pack

### Files and entry points

- `command-center/serve.mjs` — `start()` (line ~196) builds the service; `modelPlan` (passed to `createConsoleService`, ~line 330) is the existing per-request hook whose result is spread into `/api/meta`, and carries `profileProblem` when the profile does not parse (PROF-1). The `direct` block at the bottom starts the daemon (`start({ port, dbPath: process.env.AI_SDLC_CONSOLE_DB, adapters: loadAdapters(), watchSeconds: 30 })`). `workerRan`/`lastRan` (~line 290) is a 5-second cache pattern for a per-request lookup.
- `command-center/console-service.mjs:242-243` — `GET /api/meta` sends `{ roles, phases, columns, ...modelPlan?.() }`. Also used by `serve.mjs` (EADDRINUSE branch) to tell its own daemon apart (`meta.phases`).
- `command-center/clear.mjs:9` — existing async `git` helper (`execFile` with `windowsHide`); the only git call in the daemon today.
- `command-center/ui/index.html:37` — `<div class="profile-problem" id="profile-problem" role="alert" hidden>` under the header.
- `command-center/ui/app.js:1139-1152` — `showProfileProblem()` and `refreshMeta()`; `refreshMeta` runs on every SSE `stories` frame, so `/api/meta` is fetched on every story change. `app.js:1168-1170` first load.
- `command-center/ui/app.css:469-470` — `.profile-problem` banner style.
- Tests: `command-center/serve.test.mjs:1164-1196` (the two profile-problem `/api/meta` tests, `start({ port: 0, dbPath, models })`); `serve.test.mjs:76` (launcher test reads meta); UI tests stub `/api/meta` in `archive.test.mjs:87`, `feed-ui.test.mjs:57`, `timeline-page.test.mjs:104` (they build `meta` objects by hand, so a new optional field does not break them).

Where the commit is read: the factory checkout is `new URL('..', import.meta.url)` from `serve.mjs`; `factoryFile()` in `serve.mjs` already resolves paths there. Checking "differs" means comparing the recorded start commit with the checkout's `command-center/`, `mission-console/` and `adapters/` (for example `git diff --quiet <start> -- command-center mission-console adapters`, which also sees uncommitted edits, or comparing `git rev-parse HEAD:<dir>` tree ids, which sees only commits).

### Rules that apply

- AGENTS.md: no package dependencies; no comments in source (comment ratchet); harness-neutral store and Command Center; no names of people or real work details; ADR only for a reason the code cannot show (next free number at publish time; today 0046).
- Stryker cannot activate mutants in `command-center/ui`; mutate those changed lines by hand and leave them out of `--mutate`.
- Test only against a throwaway Command Center (`start({ port: 0, dbPath: <temp> })` in tests); never restart 4174. Tests that start processes stop only their own children, checked by more than a PID.
- Gates: test `node affected-tests.mjs --e2e` (foreground); secrets `gitleaks git --no-banner --log-opts=origin/main..HEAD`; mutation with the profile's Stryker command on changed ranges of `serve.mjs`/`console-service.mjs`. Lint, typecheck, build, dependencies, static analysis declined.
- Spec at `docs/specs/story/stale-1-dashboard-shows-stale-command-center.md`, first commit after approval.
- This change is not to decision delivery, worker starts or Jarvis wake-ups, so neither model check nor an e2e scenario is required by AGENTS.md; the e2e rig starts the daemon, so the gate still runs it.
- Team rule: reply to every PR comment before resolving it.

### Commands

- Focused: `node --test command-center/serve.test.mjs` (or `--test-name-pattern` on the new tests); a UI test beside `header.test.mjs`/`feed-ui.test.mjs` style if the banner text logic is tested in a fake DOM.
- Full: `node affected-tests.mjs --e2e`.
- Repro: `node ~\.ai-sdlc\stories\STALE-1\repro.mjs <checkout> <free port>`.

### Similar earlier changes

- `c458f42` PROF-1: report an unreadable profile.json on `/api/meta` as `profileProblem` and show it in the `#profile-problem` banner. Closest pattern: a server-computed message in meta, a hidden `role="alert"` div, tests on `/api/meta` through `start({ port: 0 })`.
- `1035544`: `workerRan` with a 5-second `lastRan` cache for a per-request lookup.

### Risks

Reproduction on unchanged code:

Script: `~\.ai-sdlc\stories\STALE-1\repro.mjs`; output: `repro-output.txt` beside it.

1. Clone this worktree into a temp folder, start `node command-center/serve.mjs 4391` there with its own `AI_SDLC_CONSOLE_DB` and `AI_SDLC_HOME`.
2. Read `/api/meta`, `/` and `/app.js`.
3. Commit a change to `command-center/coordinator.mjs` in that clone (HEAD 594a087 → a new commit).
4. Read them again.

Result: `/api/meta` is byte-identical before and after (keys `roles, phases, columns, phaseTiers, models`); nothing in the meta, page or app.js names a commit, a restart or older code. The daemon runs 594a087 while its checkout holds newer `command-center/` code, and the dashboard shows nothing. Reproduced. The throwaway daemon was stopped through its own child handle; port 4174 was only read.

Live observation (read only): the Command Center on 4174 (pid 40268, `node command-center/serve.mjs` in `the live checkout`) started 2026-12-04 09:46 local, after its checkout's HEAD `250be05` (08:54). So it runs its checkout's code today; but that checkout is 2 commits behind origin/main (`87e767e`, `594a087`), which change `command-center/ui/app.js` and `app.css`. That is the separate "checkout behind origin/main" case the issue leaves to planning; the issue's own check would show nothing right now.

Root cause: nothing records what code the daemon loaded. `serve.mjs start()` and `console-service.mjs` keep no commit; `console-service.mjs:19-30` reads the UI files into memory once at module load, so a running daemon also serves its old UI, not the checkout's.

Parallel stories:

- STDIN-1 (#154) changes `serve.mjs` (its stdin read in the `direct` block only).
- RBMG-1 (#167) adds two lines to `command-center/ui/app.js`.
- Keep this change to `start()`/the meta hook and the banner code; whichever publishes second rebases.

Risks and the decisions open at scout time (since settled above):

1. Checkout behind origin/main: the issue leaves it open. Today's live daemon shows that case and not the issue's case. Showing it needs a `git fetch` or a read of the existing `origin/main` ref (stale until someone fetches). Ask the owner.
2. What "differ" counts: committed changes only, or uncommitted edits too. A daemon started from a dirty tree would show the banner at once if uncommitted edits count and the start commit alone is the baseline; record a baseline that includes the start-time state, or compare commits only.
3. Cost: `/api/meta` is fetched on every SSE frame; a git call per request needs a short cache (the `lastRan` pattern) or a timer.
4. Not a git checkout, or git missing: return nothing and start normally (acceptance criterion 3). The test needs a daemon whose factory folder is not a git checkout, or an injectable root/commit reader in `start()` like `models` and `ran`.
5. Wording and place: reuse the `#profile-problem` style or add a sibling banner; both could show at once. The message names the running commit (short hash) and says to restart.
6. `serve.mjs` already-running branch prints "Command Center is already running" on a second start; it could also say the running one is stale. Out of the issue's criteria; planner decides.
