# 0039. A story shows where its time went

Status: Accepted
Date: 2026-11-30

## Context
The Command Center showed where a story was and when it started, not how its time was spent. Across 48 merged stories, about 39% of the time waited on the owner, 36% had an agent turn running and 24% was neither (#147).

## Decision
- Each story's time runs from its first event to its first `merged` event, or to now while it has none. Nothing after the merge counts, so a story in `retro` or `lessons` stops growing.
- Time has three kinds, tested in this order: waiting on you, agents working, idle.
  - Waiting on you is plan approval, or any open question (more `question` than `answer` events so far), action questions included. It wins over a running turn.
  - Agents working is a worker turn, a Jarvis turn, or an assigned worker that records no turn.
  - Idle is everything else: pipeline checks, a PR ready to merge, the before-and-after decision, blocked time with no question open and gaps between turns. A pull request waiting for merge is not waiting on you.
- A worker turn ends at its own `turn-ended`, even when the worker was released first (ADR 0036). Without one it ends at the worker's release, unmarked, else at the story's next worker assignment, else it runs to the end of the bar.
- A worker with no recorded turn works from its assignment to its release, else to the next assignment.
- A step is one run of a phase, so a phase the story returns to appears again. Neighbouring parts of one step with the same kind join; parts and steps of no length are dropped, except the last of a running story. An event dated before the one ahead of it counts as the same moment.
- The share is the time waiting on you out of the total, idle included, from unrounded times, rounded down to a whole percent so "(100%)" means all of it. Under 1% it reads "(<1%)". A total of nothing has no share. Segment text carries no share.
- The server (`command-center/timeline.mjs`) works out step and part boundaries from the history and sends them with each story, kept by story and revision so an unchanged story reads no history. The boundaries carry no "now": a running story's last part has no end, so an unchanged story still sends only a beat. The page (`ui/timeline.js`) measures against its own clock each second, and lengths and the share are worked out there.
- A story whose history cannot be read is sent with no timeline and shows no bar.

## Consequences
- A page clock behind the server's gives the last part no length, so waiting never exceeds the total.
- Older worker turns with no recorded end are read as ending at the worker's release, which can differ from the real end.
- Each bar is one Tab stop; arrow keys, Home and End move between segments, and focus returns to the same segment after a redraw.
- A segment's text appears in the totals line while it is pointed at or focused, and is the segment's accessible name.

## Where
- `command-center/timeline.mjs`, `command-center/console-service.mjs`
- `command-center/ui/timeline.js`, `command-center/ui/app.js`, `command-center/ui/app.css`
