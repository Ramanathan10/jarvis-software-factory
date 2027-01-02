# Stage summary and notes

The story window shows, for each stage, what it produced (`summary`) and what the owner must act on or know (`notes`). Both are fields on the event that ends the stage, beside the `detail` that the next agent reads. Send a summary, then keep your closing message to one or two lines.

## Fields

Every text field is at most 300 characters. All are required unless marked optional. The store refuses a wrong shape and names the right one: correct it and record the event again.

| Event and phase | `summary` |
|---|---|
| `handoff` from scout | `touches`, `finding`, `risks` |
| `plan` | none: send `notes` only |
| `handoff` from testing | `new` and `updated` (whole numbers), `types` (`unit`, `integration`, `e2e`, `docs`, adding up to new plus updated), `covers`, `notCovered` (optional) |
| `handoff` from red | `asExpected` (true or false), `reason` |
| `handoff` from building | `changed`: 1 to 3 strings, each a change in behaviour |
| `handoff`, `return-to-build` or `return-to-testing` from gates | `checks`: 0 to 8 of `name`, `result` (passed, failed or not-run) and `note` (required unless passed). Leave tests and mutation out: `counts`, `notRun` and `reusedPass` give their rows |
| `handoff` or `return-to-testing` from mutation | `{}` |
| `handoff` from review | `verdict`: CLEAN, APPROVE or ACCEPTED |
| `return-to-build` from review | `verdict`: CONCERNS or BLOCK |
| `handoff` from comparison | `differs` |
| `handoff` from diagram | `shows` |
| `pr-opened` | `draft` (true or false) |
| `handoff` or `return-to-build` from pr-review | `feedback` |
| `handoff` from retro, or `release-worker` in a merged retro | `lessons` and `followups` (follow-ups not yet filed), 0 to 5 strings each |

`notes` is 0 to 3 strings. Leave it out when there is nothing the owner needs. Send it only with a summary, except on `plan`.

A `return-to-testing` from building, and a `return-to-build` from comparison, publishing, ci or merge, take no summary.

A finding in `findings` takes an optional `severity`: critical, high, medium or low. On a review `handoff`, `findings` lists the ones the owner accepted and left open, each with the `path` and `summary` it was first listed with; ACCEPTED needs at least one.

## Wording

- Plain words for the owner, not for the next agent.
- The prose you write is at most five lines. Check rows, findings, threads, files and CI checks are data and do not count.
- Do not repeat what the store already holds: `counts`, `findings`, `threads`, changed files.
- No commit hash and no event number; the store refuses both.
- No assignment or handoff wording, background commands or skill extraction.
