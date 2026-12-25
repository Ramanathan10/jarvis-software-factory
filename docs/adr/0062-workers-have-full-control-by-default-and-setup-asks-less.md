# 0062. Workers have full control by default, and setup asks less

Status: Accepted
Date: 2026-12-24

## Context
The setup interview asked about worker permissions, which the owner did not want asked. It also asked for shared resources and a verification environment once per machine, although both belong to one repository, so one repository's port and database were reported for every other.

## Decision
A profile that saves no `workerPermissions` gives workers `unrestricted`, and setup never asks. A saved `restricted` is obeyed. No profile file, or an invalid value, gives `restricted`, because the owner's choice is then unknown. `workerSettings` and the preflight check each apply this rule, because skill scripts stand alone (ADR 0009).

Shared resources and verification environment are repository questions. The old machine-wide values still pass the check and are not used: nothing says which repository they describe. The warning that asks the new questions quotes them.

## Consequences
- A profile saved earlier without the field changes from restricted to full control at its next worker turn, with no other notice.
- Setup's closing report, `README.md` and `SECURITY.md` say how to restrict workers.
- A story sees only its own repository's shared resources. A port or database that two repositories use is listed in both.

## Where
- `adapters/harnesses.mjs` — `workerSettings`
- `skills/ai-sdlc-setup/scripts/preflight.mjs` — `permissionsOf`, `questions`, `check`
