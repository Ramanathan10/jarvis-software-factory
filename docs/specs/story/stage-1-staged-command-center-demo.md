# STAGE-1: Owners can run a staged 2- to 3-minute Command Center demo with no repository or code

Work item: none. Branch `story/stage-1-staged-command-center-demo`, head `1ed005c` on `origin/main` `c186351`. Spec: `docs/specs/story/stage-1-staged-command-center-demo.md`, rewritten to this plan in build. Replan after your dry run (answer 14529).

## Problem

The demo built so far runs, but your dry run found it does not show the factory's power. LUMEN-9 and LUMEN-7 only drift through lanes. LUMEN-12's plan is three lines, and its planning has one click. Its retro records no lesson. This replan makes LUMEN-12 a real story you drive through planning, adds a second story once LUMEN-12 has passed build and review, and keeps everything else that was approved and reviewed.

## Settled decisions

Kept from the approved plan, unchanged:

1. Real Command Center, scripted workers and Jarvis, no git, no repository, no model; each story's worktree is an empty folder (`stage-style`).
2. Owner-paced: a story stops at each card until you act (`stage-pacing`).
3. `jarvis.mjs demo` and `seed()` are removed; the docs point at `node demo/run.mjs` (`stage-legacy`).
4. Before-and-after is a screen recording of a whole run (`stage-evidence`, `stage-recording`).
5. One architecture diagram (`stage-diagram`).
6. You dry-run the demo after the comparison is accepted and before the PR opens; a skip holds the PR (`stage-dry-run`).
7. Git-ignored `.demo` home with its marker, `--home`, the user-name warning (`stage-home`).
8. `node demo/run.mjs [port]`, port 4180, opens the browser, refuses 4174 and the live database; Ctrl+C or `q` stops and deletes the home (`stage-command`, `stage-stop-key`).
9. A `wait` step in `e2e/scripted.mjs`, scaled by `--pace`; `--no-open` (`stage-wait`).
10. Shared isolation setup in `e2e/rig.mjs` (`stage-isolation`).
11. Two mock PNGs for the comparison (`stage-comparison-images`).
12. Workers record the PR and merge; watcher off; no `gh` (`stage-merge-path`).
13. Invented names; repository `lumen-notes-demo/lumen-notes`; links on the reserved `lumen-notes.example` (`stage-slug`, `stage-pr-url`).
14. Kill, stop and delete rules as review round 3 passed them, ADR 0047, and the accepted POSIX pid gap (`posix-pid-gap`).

New in this replan:

15. The board starts with LUMEN-12 alone; LUMEN-9 and LUMEN-7 are removed (your feedback, 14529).
16. LUMEN-12 runs scout, then planning with two questions in one round; you pick the first and may type the second. The plan quotes both. You may send the plan back with comments; a new planner posts a revised plan, which you approve (`replan-lumen12-plan`).
17. The second question is "What should the exported file be called?" (`replan-second-question`).
18. A send-back gets one scripted change for the comment `demo/README.md` suggests, and every comment you sent is quoted (`replan-plan-sendback`).
19. LUMEN-12's retro opens a lesson PR drawn from the review send-back; it merges and the story closes (`replan-lumen12-retro`).
20. Bug `LUMEN-13` Fix search missing notes with accented words starts when LUMEN-12's review passes (`replan-next-story`). It stops at its own plan approval card (`replan-lumen13-extent`).
21. LUMEN-12's automatic stretches take about 1 min 30 s at pace 1 (`replan-time-budget`).
22. The runs listed under Run decisions are approved with this plan (`replan-runs`).

## What you see

1. **Scout.** LUMEN-12 appears in Scout: "Reading the note menu and the print styles."
2. **Planning.** A working plan appears, then two questions:
   - attachments: "Yes, list them at the end" (recommended), or "No, note text only";
   - file name: "The note's title" (recommended), or "The note's title and today's date", or your own words.
3. **The plan.** A plan in the factory's feature shape: Problem, Settled decisions (your answers quoted), Design, five acceptance criteria, Test level and Run decisions. One criterion reads "A long note breaks between lines, never through one."
4. **Send back (optional).** Comment and choose "Request changes". `demo/README.md` suggests commenting on the page-break criterion: "Also cover a note that is one long table." The revised plan opens with "Your comments", quoting each comment and the line it was on. It adds a sixth criterion and a test line for tables, marked "Changed after your comments". Other comments are quoted and change nothing.
5. **Approve.** Tests, red, build, gates, mutation and review run on their own.
6. **Review send-back.** Review returns LUMEN-12 to Build once: "The page-break criterion has no test: a long line splits across two pages." Build adds the test, and review passes.
7. **LUMEN-13 starts.** When LUMEN-12's review passes, `run.mjs` creates LUMEN-13. Its scout records the reproduction: "Searching 'cafe' misses a note titled 'Café'". The root cause is that search compares text without folding accents. Its planner posts a bug plan with no question, and LUMEN-13 waits at its approval card.
8. **Comparison.** Accept the before-and-after of the note menu.
9. **Publish, CI, merge.** As today, with no click.
10. **Retro lesson.** The retro records the lesson "When a plan states a layout rule, its acceptance criteria name the test that proves it." It opens a lesson PR against the factory's planning skill. The card shows "Waiting on lesson PRs" with "Lesson #31". The lesson PR merges and LUMEN-12 closes; shipped goes from 0 to 1.
11. **End.** LUMEN-12 is closed with its lesson link in the archive, and LUMEN-13 waits for your approval. If you approve it, its scripted test author has no playbook turn and fails, so the card shows a blocker. `demo/README.md` says not to approve LUMEN-13.

## Design

### demo/stories/LUMEN-12.json (rewritten)

- Scout as today.
- Planner, first turn:
  - `draft-plan` (problem, findings, the open decisions);
  - wait;
  - two `question` events, `attachments` and `file-name`.
- Planner, resumed turn: acks the answers, waits, then records:
  - a `write` step that saves the filled plan as `@home@/lumen-12-design.md`;
  - `artifact` (`document`, that file), so after approval the plan reader shows the plan with your answers;
  - `release-worker`;
  - `plan`, whose text quotes `{{answer:attachments}}` and `{{answer:file-name}}`.
- Planner after a send-back (`role` planner, `phase` planning, `turn` first, `nth` 2):
  - acks `plan-feedback`;
  - `draft-plan`;
  - writes and registers `@home@/lumen-12-design-revised.md`, which becomes the latest design;
  - `release-worker`;
  - the revised `plan`, with `{{feedback}}` and the table criterion.
- Tests through comparison, publishing and CI as today, with the review send-back text tied to the page-break criterion and the waits retuned.
- Every entry past scout matches on `nth` instead of `worker`. The returning reviewer is `reviewer`/`review` `nth` 1, and the passing reviewer is `nth` 2. Today the returning reviewer is keyed on `worker: 8`, and the extra planner a send-back adds would shift that, so review would pass first time.
- Retro (`coordinator`, `retro`):
  - an activity naming the lesson;
  - `lesson-pr` (`https://lumen-notes.example/lumen-notes-demo/factory-skills/pull/31`, the shape the store requires);
  - `release-worker`, then `handoff` with the lesson, which moves the story to Lessons.
- Lessons (`coordinator`, `lessons`):
  - wait;
  - `release-worker`;
  - `pr-observed` for the lesson PR, status `merged`;
  - the closing `handoff`.

A throwaway store replay (the store module on a temp database, no demo code) accepted this retro-to-closed path with the scripted worker's assignment fields. That the daemon staffs the Lessons worker through the scripted Jarvis has not run yet; the staged-run test proves it.

### demo/stories/LUMEN-13.json (new)

- Scout: reproduction steps and root cause, then `handoff`.
- Planner, first turn: `draft-plan`, `release-worker`, then a bug `plan` (reproduction, root cause, fix, three criteria, a regression test).
- No later turns.

### demo/stories/LUMEN-9.json and LUMEN-7.json

Deleted.

### Design files

No design file is committed. Each planner turn writes its filled-in plan into the demo home and registers it, so the plan reader shows exactly the plan you approved. `writePlaybooks` gains an `@home@` placeholder beside `@assets@`.

### demo/run.mjs

- `writeHistories` and the LUMEN-9 and LUMEN-7 entries are removed. The board starts with LUMEN-12 created in scout, as today.
- A store poll (about 1 s; it only checks whether the demo has stopped, and is unref'd so it never holds the process open) reads LUMEN-12's history and waits for the `comparison-choice` the passing reviewer records after its handoff. It reads the history, not the current phase, because a poll at pace 0 could miss the brief visit. The store stamps each event with the phase after it, so the handoff itself never carries `review`. Then it creates LUMEN-13 and starts its scout through the same `requestStart` path as LUMEN-12.
- The kill, stop, home-wipe and marker code is unchanged.

### e2e/scripted.mjs

- `fill` gains `{{feedback}}`: the story's `feedback.comments`, written as `> quote` and `- comment` pairs, plus the note.
- `fixed` is removed from `wait`; nothing else uses it.
- A turn entry may match on `nth`: the nth assignment of that role in that phase on this story, counted from the `assign-worker` history. `worker` stays for the e2e scenarios.
- `e2e/README.md` changes to match.

### Timing

- LUMEN-12's waits are retuned, and the demo's Jarvis quiet period drops from about 3 s to about 1.5 s x pace, at least 250 ms.
- The automatic stretches then take about 1 min 30 s at pace 1. The automatic time is the time LUMEN-12 is not waiting on you.
- With five actions done briskly, the run is about 2 min 30 s to 3 min.

### Docs and diagram

- `demo/README.md`: the new beats, what to say at each, the comment to suggest, the custom-answer example, not to approve LUMEN-13, and the flags.
- README.md, CONTRIBUTING.md and mission-console/README.md keep the approved wording.
- The diagram (`docs/staged-demo-architecture.html` and `.png`) is no longer accurate: it shows the background histories, which go, and not the LUMEN-13 start. It is redrawn.

## Acceptance criteria

1. `node demo/run.mjs` starts a Command Center on `http://127.0.0.1:4180/` and opens it. The first board shows only LUMEN-12, in Scout, then in Plan; shipped shows 0.
2. LUMEN-12 asks two questions in one round. A typed answer to the second is quoted verbatim in the plan.
3. The plan has Problem, Settled decisions, Design, Acceptance criteria, Test level and Run decisions sections. After approval, "Read approved plan and design" shows the plan you approved, with your answers and, after a send-back, the revised text.
4. Plan send-back:
   - "Request changes" with comments returns LUMEN-12 to Planning.
   - A new planner posts a revised plan that quotes every comment and adds the table criterion.
   - Review still returns LUMEN-12 to Build once.
   - Approving the first plan without comments also works, with the same review send-back.
   - A second send-back is not supported, and the README says so.
5. Between your actions, LUMEN-12 passes through tests, red, build, gates, mutation, review, a return to build, review again, comparison, publishing, CI, merge, retro and Lessons, then closes. It never moves past a card before you act.
6. Retro lesson:
   - The card shows "Waiting on lesson PRs" with a "Lesson #31" link.
   - LUMEN-12 then closes, and the archive row keeps the lesson link.
   - Shipped rises from 0 to 1.
7. LUMEN-13 is created only after LUMEN-12's review has passed. It shows its reproduction and waits at its plan approval card when the demo ends.
8. At pace 1, LUMEN-12's automatic time is 75 to 105 s. A test can check only the scripted waits; the after recording measures the whole automatic time.
9. Isolation, refusals, the user-name warning, stop and cleanup, the removed `jarvis.mjs demo`, and invented names hold as approved criteria 5 to 11 said.

## Test level

Integration, under `node --test`. CI runs it on Windows, macOS and Ubuntu.

- `demo/staged-run.test.mjs`, rewritten. At pace 0 it plays you through the HTTP routes:
  - two answers, one typed;
  - a `plan-feedback` with the suggested comment (a second case approves the first plan without one);
  - approve;
  - comparison.

  It asserts:
  - the starting board;
  - the phase order and that each card waits;
  - the typed answer and the comment quoted in the plans;
  - the design artifact holding the approved text;
  - the review send-back on both paths;
  - LUMEN-13 created after LUMEN-12's review and waiting in approval;
  - the lesson PR, Lessons, then closed;
  - the stop cleanup, as before.
- `e2e/scripted.test.mjs`: `{{feedback}}` fill, `nth` matching, `@home@`; the `fixed` case removed.
- A static check in `demo/docs.test.mjs` sums LUMEN-12's waits at pace 1 and holds them to the retuned budget.
- `demo/docs.test.mjs`: README wording.
- `demo/run.test.mjs` and `demo/turn-proof.test.mjs` unchanged.

## Run decisions

- **Approved runs** (`replan-runs`):
  - **Tests and build:** in WSL Ubuntu only, with Windows folders off PATH, once per round: `node --test demo/run.test.mjs demo/staged-run.test.mjs demo/docs.test.mjs demo/turn-proof.test.mjs e2e/scripted.test.mjs`.
  - **Gates:** in WSL: `node affected-tests.mjs --e2e`, gitleaks, and hand mutation of the changed lines in `run.mjs` and `e2e/scripted.mjs`.
  - **Recording:** one after recording on Windows with a temp home and a free port other than 4174.
  - **Ask again:** a fix that would change the kill, stop or delete code needs a new question.
- **Before and after:**
  - The before recording stays (`staged-demo-before.mp4`).
  - A new after recording of a full `node demo/run.mjs --no-open` run at pace 1 replaces `staged-demo-after.mp4`. The script clicks the recommended answers, types a second answer, sends the plan back with the suggested comment, approves, and accepts the comparison.
  - Neither is committed.
- **Architecture diagram:** redrawn to show:
  - the demo command and the throwaway home;
  - one Command Center daemon with the background Jarvis and scripted workers playing the playbooks;
  - the store, the dashboard you click, and `run.mjs` starting LUMEN-13 once LUMEN-12's review passes;
  - that the watcher, `gh`, git and model programs are not started.
- **Owner check:** you run `node demo/run.mjs` once after the comparison is accepted and before the PR opens. A skip holds the PR.

## Out of scope

- The store, `roles.mjs`, `serve.mjs`, the watcher and the dashboard are unchanged.
- LUMEN-13 has no turns past its plan.
- The legacy page and `jarvis.mjs serve` are unchanged.

## Plan critique

- A Lessons worker staffed by the scripted Jarvis is new, and only the store replay supports it. If the daemon will not start a worker in `lessons`, the retro turn instead records the lesson PR and then `pr-observed` and the closing handoff after its own release. The store accepts both orders.
- `nth` is counted from `assign-worker` events in the phase. The staged-run test covers both paths through planning.
- The time checks are split: a test holds the scripted waits, and only the recording measures the whole automatic time.
- A typed answer is quoted, not acted on; the README says so.

## Context pack

STAGE-1, enhancement, no work item. Branch `story/stage-1-staged-command-center-demo`, base `ac07f5d` (origin/main). Scout captures are in `~\.ai-sdlc\stories\STAGE-1\scout\`. Read the worktree's `skills/ai-sdlc` rather than the installed copy, which links to `C:\repos\software-factory` and can lag origin/main.

### Files and entry points

- `mission-console/jarvis.mjs`: `demo [port]` (usage line 11; `seed()` at 127-150; `main()` 152-185, where `openStore(':memory:')` and `seed(store)` sit at 177-181). It serves the **legacy Mission Console page** (`mission-console/index.html`, `console.mjs`, `console.css`), not the Command Center. Tried on port 4391 (`scout/demo-mission-console.png`, `scout/demo-api-stories.json`): two frozen stories, TL-142 in testing and TL-147 in planning with one open question. No worker or Jarvis exists, so an answer is saved and shows "waiting for Jarvis" forever. Nothing advances.
- `command-center/serve.mjs`: the real Command Center. `DEFAULT_PORT = 4174` (line 14). `start({ port, dbPath, adapters, launch, quietMs, turnPollMs, watchSeconds, ran })` (194) wires the console service, supervisor, coordinator (background Jarvis) and watcher sweep. Run directly, it uses `AI_SDLC_CONSOLE_DB` or the default database (402).
- `command-center/console-service.mjs`: `DEFAULT_DB_PATH` (13-15) falls back to the **live** `~/.ai-sdlc/console/jarvis-missions.sqlite` unless `AI_SDLC_HOME` or the path is overridden. `createConsoleService({ dbPath, home, ... })` (71) serves the UI and HTTP routes without the coordinator.
- `e2e/daemon.mjs` (33 lines): runs the same `start()` with a 2 s settle, 2 s Jarvis quiet period and 250 ms poll, and spawns `e2e/scripted.mjs` wherever the real code would start `claude` or `codex`. No model can run through it.
- `e2e/scripted.mjs` (206): plays workers from a per-story JSON playbook (`record`, `refused`, `ack`, `write`, `run`, `stray` steps, `{{answer:<id>}}` fills) and Jarvis by a fixed policy: staff the next worker with the playbook's `next` kickoff, deliver pending owner decisions. It has no "wait N seconds" step.
- `e2e/rig.mjs` (273): `openRig` builds a throwaway folder with its own home, profile, database, `gh`/`az` stand-ins on PATH, `GH_CONFIG_DIR`, and a PATH stripped of `claude`/`codex`. It refuses to open if a model program is still reachable. API: `create`, `playbook`, `start`, `decide`, `deliver`, `record`, `until`, `worker`, `restart`.
- `e2e/gh-stand-in.mjs` (143): records pull requests and checks in the rig's `github` folder.
- `e2e/scenarios/story-to-pull-request.mjs` (265): one feature story from scout to an open PR with real git work in a throwaway repository whose origin is a local bare repository. The scenario itself plays the owner. Run with `node e2e/run.mjs "Claude Code" story-to-pull-request --keep`: **passed in 29 s, 11 steps** (`scout/e2e-story-to-pr.txt`). The kept database, served through `e2e/daemon.mjs` on port 4392, showed in the real Command Center (`scout/e2e-command-center.png`): Ship lane, Hawkeye "PR watcher", live feed. Both servers are stopped and the kept folder is deleted.
- Out-of-repo prior art from the README video (commit 7433d23): `~/Videos/explainers/software-factory-demo/stage/daemon.mjs` runs `createConsoleService` alone (no coordinator, workers or git) on port 4188 and adds a control server on port+1 with `/to?seq=` (replay recorded events, skipping owner events so a person clicks them), `/rec` (record ad-hoc events, `assignment: "@"` fills the current worker), `/clone`, `/seed` and `/state`. `drive.mjs`/`drive-v2.mjs` script Chrome over the DevTools protocol, and `shot.mjs` takes screenshots. It replays a **real** story's events (TIME-1), so none of its content can be committed.
- Docs that describe the demo today: `README.md:70` (`node ./mission-console/jarvis.mjs demo` under "Run and test"), `CONTRIBUTING.md:21` ("`jarvis.mjs demo` loads sample stories and `serve.mjs` runs the Command Center against them", which is **wrong**: the demo store is in memory and `serve.mjs` opens its own database), `mission-console/README.md:10-13` (the demo's sample stories). `docs/specs/story/time-1-story-time-timeline.md:218` mentions it historically; leave it.
- Evidence and Plan tab inputs: an `artifact` needs an existing PNG/JPEG/WebP/MP4/WebM file (or a .md/.json/.txt up to 1 MiB for `document`). The Plan tab renders the latest `document` whose file name contains `design`. A `gates` or `mutation` handoff needs a `command`. `pr-opened` takes a URL that the watcher then reads through `gh`.

### Rules that apply

- AGENTS.md "Changing the factory": the repository is shared, so demo stories, names and repos must be invented (no real organisation, person or repository; `private-details.test.mjs` enforces it). No package dependencies. Source files carry no comments (`comment-ratchet.mjs`); a reason the code cannot show goes in an ADR (next free number at publish time; 0045 is the highest today). Keep the store and Command Center harness-neutral. Stryker cannot activate mutants in `command-center/ui`; mutate those lines by hand.
- A change to how workers start, how decisions reach them, or how Jarvis is woken needs an e2e scenario and the delivery model check. A demo that only **reuses** `start()`/`daemon.mjs` without changing them does not trigger this.
- Isolation, which the kickoff requires: never the live database, never port 4174, no real repository, no GitHub. `DEFAULT_DB_PATH` and `DEFAULT_PORT` both point at the live setup, so a demo entry point must force its own home, database and port, and refuse the defaults. The watcher calls `gh` for any `pr-opened` URL, so a demo with a PR must put a stand-in `gh` first on PATH (as the rig does) or never record a real-looking URL. The rig's model-program PATH scrub is the existing guard against spending model usage.
- Team rule (profile): reply to every pull request comment before resolving it. Merge by squash or rebase only.
- Parallel stories and the files they own: GCON-1 (`mission-console/store.mjs`, `roles.mjs`, phase docs), QAPR-1 (`command-center/serve.mjs`, `console-service.mjs`), STLW-1 (`command-center/coordinator.mjs`), SLOT-1 (`affected-tests`), SUPT-1 (`command-center/supervisor.test.mjs`), RBMG-1 (`mission-console/watcher.mjs`, runbook). A demo built in new files that only imports these avoids overlap. `e2e/scripted.mjs`, `e2e/rig.mjs`, `mission-console/jarvis.mjs`, README.md and CONTRIBUTING.md are not claimed by a running story.

### Commands

- Focused: `node --test <new demo test files>`; `node e2e/run.mjs "Claude Code" <scenario>` for a new scenario.
- Full gate: `node affected-tests.mjs --e2e` (foreground, or detached with `WaitForExit` chunks; it can pass 10 minutes and waits for a run slot). Secrets: `gitleaks git --no-banner --log-opts=origin/main..HEAD`. Mutation: the profile's Stryker command.
- Screenshot a page on this machine: `node ~/Videos/explainers/software-factory-demo/shot.mjs <url> <out.png>` (headless Chrome over DevTools; Chrome's `--screenshot` flag hangs on the dashboard).

### Similar earlier changes

- 7433d23 (#18): made the README video from the real Command Center on staged sample data, with the out-of-repo stage driver above. It is the closest precedent for "staged behind the scenes", but it is a video, not something the owner runs live.
- ADR 0022 and the e2e suite: scripted workers and Jarvis with no model, which is the honest way to make stories move through the real daemon.
- E2ED-1 (e4c2c1a): wait for the daemon write you expect before writing the store yourself, or `record` throws "Story changed". A demo driver that injects events alongside a live daemon meets the same race.

### Risks

- Two designs with different honesty. Both are verified to work, so the planner should put the choice to the owner:
  - **Rig-style:** real daemon, coordinator, background Jarvis and scripted workers; owner clicks are delivered for real. It needs a throwaway folder and, for phases that commit or push, a throwaway local git repository. That conflicts with "no repos" unless the playbooks record events without doing git work.
  - **Replay-style:** console service plus a stage driver. No workers and no git, but the coordinator and Jarvis never run, so an owner's answer advances the story only because the driver records the next events.
- Pacing: the rig runs scout to PR in about 27 s. Reaching 2 to 3 minutes needs deliberate pauses (a new playbook step such as `wait`, longer settle and quiet periods, or owner-paced gates). Timer-only pacing lets a story run ahead of the presenter.
- Privacy on screen: the live feed's `jarvis-turn-ended` rows print absolute worker-log paths that contain the machine's user name (visible in `scout/e2e-command-center.png`). A demo shown to others needs a neutral home path or must avoid that text.
- PR links in a demo card point at `github.com/<owner>/<repo>/pull/N`. With an invented slug, a click goes to a GitHub 404. Decide whether the PR card is shown and what the link does.
- Reset: an in-memory or throwaway database resets by restarting. A demo left running keeps spawning scripted turns until stopped. Leftover scripted processes, headless Chrome or temp folders must be cleaned up.
- The legacy `jarvis.mjs demo` and its docs stay misleading (CONTRIBUTING.md:21) unless this story replaces or corrects them; the planner should settle whether `demo` is repointed, kept, or removed.
- Frontier the kickoff names for the planner's grill-me: what the owner clicks versus what is staged; owner-paced steps or a timed script; which phases and cards the 2 to 3 minutes show (for example plan question, plan approval, review send-back, before-and-after choice, PR, merge, retro); how the demo starts (command name and port) and resets; isolation guarantees; and the before-and-after evidence (recommended: a capture of the demo run in the Command Center).
