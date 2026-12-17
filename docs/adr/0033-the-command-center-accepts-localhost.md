# 0033. The Command Center accepts localhost as well as 127.0.0.1

Status: Accepted
Date: 2026-11-29

## Context
The daemon listens on 127.0.0.1 and refused every POST (decision, clear, deliver, worker start, attachment) unless its `Origin` header equalled `http://127.0.0.1:<port>`. An owner who opened `http://localhost:<port>` saw the board, because GET routes are unguarded, but every action returned 403.

## Decision
The five guarded routes accept exactly two origins, `http://127.0.0.1:<port>` and `http://localhost:<port>`, each compared as a whole string against a set. The match is never a prefix, a hostname test or a pattern, so `http://localhost.evil.example:<port>` and `http://127.0.0.1.evil.example:<port>` stay refused. Another port, `http://[::1]:<port>` and a missing `Origin` stay refused too: the daemon does not listen on IPv6 and nothing it serves sends those origins.

`localhost` adds no trust a local process lacks. A page at localhost on this port is this daemon or another program on the machine, and any local program can already send a forged `Origin`. DNS rebinding sends the attacker's own origin, which stays refused.

## Consequences
- The `serve.mjs start|deliver` CLI keeps posting with the 127.0.0.1 origin.
- A third origin needs a new decision here.

## Where
- `command-center/console-service.mjs` — the `allowed` set and the five guards
- `command-center/console-service.test.mjs` — the origin table test
- `e2e/scenarios/answer-from-localhost-reaches-worker.mjs`
