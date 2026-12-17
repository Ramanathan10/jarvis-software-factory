# 0043. The Copilot extension is tested against a stub SDK and reports that it told the coordinator

Status: Accepted
Date: 2026-12-02

## Context
`adapters/copilot/extension.mjs` imports `@github/copilot-sdk/extension`, which exists only inside the GitHub Copilot app. Its `onDecision` return value becomes the `told` of a hand-off (ADR 0002).

## Decision
- The test runs the shipped file in a child process and maps `@github/copilot-sdk/extension` to a stub through a resolve hook.
- `onDecision` resolves to `'coordinator'` once the message is sent, because it wakes the Jarvis chat and not the worker. Copilot reports no worker turns the service could wait on, so `'worker'` would keep the decision claimed in `sent` forever.
- It resolves to `'nobody'` when no message was sent, which keeps the decision deliverable.

## Consequences
- The stub encodes this repository's view of the SDK's API. The test catches breaks in the extension, not drift in the SDK (issue #29).

## Where
- `adapters/copilot/extension.mjs` — `onDecision`
- `adapters/copilot/extension.test.mjs` — the stub and the resolve hook
