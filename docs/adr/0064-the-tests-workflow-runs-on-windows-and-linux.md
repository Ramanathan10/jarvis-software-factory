# 0064. The Tests workflow runs on Windows and Linux

Status: Accepted
Date: 2026-12-30

## Context
GitHub often failed to hand the macOS job a runner: it was cancelled after 15 minutes with "The job was not acquired by Runner of type hosted", which left the whole run red although every test that ran had passed.

## Decision
The Tests workflow runs on `windows-latest` and `ubuntu-latest` only.

## Consequences
- No automated run covers macOS. A macOS-only break shows up when someone runs the factory there.
- ADR 0032's heap limit was set for the macOS runner; it stays, as the other runners are unaffected.
