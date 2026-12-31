# Replay a story

Run `node evals/replay.mjs run evals/revision.json` for a step score and a nonzero exit on drift. The fixture records a scripted plan rejection, revision and approval. The tests also exercise duplicate delivery, isolation between stories and missing evidence. Run `node --test evals/replay.test.mjs` or use the regular test suite.

Use `node evals/replay.mjs capture DATABASE STORY /private/path/story.json` to save one story's accepted requests and expected event types, phases and revisions. This reads SQLite in read-only mode. Keep recordings outside the checkout. They contain raw requests, including paths, prompts and private project data. Never commit them. Replay uses temporary placeholders for artifact paths. It checks registration without opening original files or judging their contents. Erased histories are unsupported. A recording whose `create` step expects `scout` comes from an earlier version, and replay starts that story in `scout`.

The runner uses a new in-memory story store. It never starts a worker or runs recorded commands. It scores store behavior under the default configuration. It cannot grade model responses, process delivery or acknowledgements outside the event log. Add hand-authored `expect.pending` (event types), `expect.replayed` or an exact `expect.reject` message for those store assertions.

Replay uses the default three review returns without reading the local profile. Duplicates use the original event’s phase, revision and type. Pending decisions reflect the current queue. For an observation that writes no event use only `"expect": {"unchanged": true}`.
