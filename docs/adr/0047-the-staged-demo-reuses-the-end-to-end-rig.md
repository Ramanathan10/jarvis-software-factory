# 0047. The staged demo reuses the end-to-end rig

Status: Accepted
Date: 2026-12-04

## Context

The owner wants to present the Command Center without a repository, code or a model.

## Decision

- `demo/run.mjs` runs the real Command Center with the end-to-end scripted workers and the rig's `isolate` setup, not a driver that replays events. A click then travels the same path as in real use.
- The demo's home is `.demo` in the checkout. The live feed prints worker log paths, and a folder in the system temp directory would put the user name on screen.
- The playbooks record the pull request, its readiness and its merge themselves. The watcher is off and nothing calls `gh`, because the `gh` stand-in needs a git origin and a bare `gh` on Windows reaches the real one.
- `demo/daemon.mjs` stops the turns it started, from the child processes it holds, when `run.mjs` asks or goes away. This covers a turn the store has not recorded yet. Only when the daemon dies or has to be killed does `run.mjs` stop the turns the store still shows running, by their process IDs.
- Deleting the home removes every entry except `.demo-home`, then the marker, then the folder. A delete that fails part way leaves the marker, so the next start still recognises the folder as the demo's own and wipes it.
- The demo waits and retries a failed delete itself, 10 times 500 ms apart, instead of using `rmSync`'s `maxRetries` and `retryDelay`: on Windows with Node 24.18 those threw `EPERM` after about 1 ms without waiting. The wait is synchronous so that a signal cannot start a second delete while the startup one is still running.
- On Windows the fallback proves and stops a recorded turn in one PowerShell call that holds the process handle: it reads `$p.Handle` first, which pins the process (a failed read leaves it running), then reads `StartTime` and the command line from that process, checks them against the recorded session and time, and stops the same object. Any failure leaves the process running and names its ID. It does not use `taskkill /T`.
- Accepted residual on POSIX: the fallback reads the process with `ps`, then calls `kill(-pid)`, and the process ID could be reused between the two. It needs the daemon to have crashed first, and the signal goes to one process group. The owner accepted this.
- The board starts with `LUMEN-12` alone, a feature story played from planning to a lesson pull request that merges. `run.mjs` polls the store about once a second and, when LUMEN-12's history holds the `comparison-choice` the passing reviewer records after its handoff, creates `LUMEN-13`, a bug that stops at its plan approval card, and starts its planner the way it started LUMEN-12. It reads the history, not the current phase, because a poll at pace 0 could miss the brief visit. The store stamps each event with the phase after it, so the reviewer's handoff never carries `review`.
- A LUMEN-12 playbook entry matches on `nth`, the nth assignment of its role in its phase, not on `worker`: a plan send-back adds a planner, which would shift every later `worker` number and let review pass first time.
- The Jarvis quiet period is `1500 ms × pace`, at least 250 ms, so LUMEN-12's automatic stretches take about 1 min 30 s at pace 1. Every `wait` scales with the pace.
