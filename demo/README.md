# Staged Command Center demo

A 2- to 3-minute run of the real Command Center with invented Lumen Notes stories. Scripted workers and a scripted Jarvis only record console events: no repository, no code, no model, no GitHub.

## Start

From the checkout:

```
node demo/run.mjs
```

It serves `http://127.0.0.1:4180/`, prints that address and opens it. `node demo/run.mjs 4181` uses another port. Port 4174, the live Command Center, is refused.

## The beats

The board starts with `LUMEN-12` alone, in Scout. You drive it; it waits at each card until you act. Its automatic stretches take about 1 min 30 s at the default pace, so with your five actions the run is about 2 min 30 s to 3 min.

1. **Scout.** Say: a scout reads the code first and records what it found.
2. **Planning questions.** A working plan appears, then two questions in one round. Pick the first answer. For the second, type your own words, for example "The note's title, then the notebook name". Say: the planner asks before it plans, and nothing moves until you answer.
3. **The plan.** Read it: problem, settled decisions with your answers quoted, design, five acceptance criteria, test level and run decisions. A typed answer is quoted, not acted on.
4. **Send back (optional).** Comment on the page-break criterion, "Also cover a note that is one long table.", and choose "Request changes". A new planner posts a revised plan that opens with "Your comments", quoting every comment and the line it was on, and adds a sixth criterion and a test line marked "Changed after your comments". Any other comment is quoted and nothing else changes. A second send-back is not supported. Or approve the first plan as it is.
5. **Approve.** Say: tests, build, the quick gate, mutation and review now run on their own. Review returns the story to Build once, because the page-break criterion has no test, then passes.
6. **LUMEN-13.** When review passes, the bug `LUMEN-13` starts: its scout reproduces "Searching 'cafe' misses a note titled 'Café'" and names the root cause, and its planner posts a bug plan with no question. It waits at its own approval card. Do not approve LUMEN-13: it has no further scripted turns, so approving it shows a blocker.
7. **Before and after.** Accept the comparison. Say: you judge the result on screen before a pull request opens.
8. **Merge and retro.** No click. Publishing runs the final gate and opens a draft pull request, CI passes its pipelines and the draft is marked ready for review, then merge runs, then the retro names one lesson and opens a lesson pull request. The card shows "Waiting on lesson PRs" with "Lesson #31", the lesson pull request merges and `LUMEN-12` closes.

The pull request links point at `lumen-notes.example`, a reserved address that leads nowhere. Do not click them.

## Stop and reset

Type `q` and Enter, or press Ctrl+C. That stops the Command Center and its scripted turns and deletes the demo's home. If the Command Center dies on its own, the demo stops only the turns it can prove are its own and names any other process it leaves running. Run it again for a fresh board.

A host that cannot send Ctrl+C, such as an agent's shell tool that only ends the shell, stops the demo too: the demo checks every two seconds that the process that started it is still running, and stops as above when it is not. Where the demo was started with `--detached`, stop it by typing `q` into its input, or end its `node demo/run.mjs` process and delete the home yourself.

## Flags

- `--home <folder>`: where the throwaway home goes. The default is `.demo` in the checkout, which git ignores. The demo wipes it, so it must be empty or hold the demo's `.demo-home` file.
- `--pace <factor>`: scales the pauses. The default is 1; 0 removes them, and 1.5 slows the run for a relaxed talk.
- `--no-open`: prints the address without opening a browser.
- `--detached`: keeps the demo running after the process that started it has gone. Without it the demo stops, and deletes its home, within a few seconds of its parent ending.

The live feed shows worker log paths under the home. When that path holds your user name or lies under your user profile, the demo warns you at start; pass `--home` with a folder outside it before presenting.
