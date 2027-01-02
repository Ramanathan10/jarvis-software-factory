# 0071. The Command Center follows checks left running at a merge

Status: Accepted
Date: 2027-01-01

## Context
A pull request can merge before its CI run finishes. A retro worker then waited for the run, which can take over an hour, and nothing else reported the result: a merged pull request reads `merged` whatever its checks say.

## Decision
No agent waits. The daemon, which already reads pull requests, follows the checks left running at the merge, also on a closed story and after a restart. It gives up six hours after the merge and shows the result as unknown. It has no age limit on reading a merge it has not read, so a daemon that was down for days still reports a failure.

A failed check is an Inbox card with a Seen button, not a question. A question would hold up a running retro and wake Jarvis for something only the owner decides.

`merged-checks` and `checks-seen` are nobody's activity. They do not cancel a Hold, make a stalled worker look active or repeat an in-app message.

## Consequences
- A story merged before this change is never read again.
- Lesson pull requests are not followed.
- Clear refuses a story until its checks are settled and its failures are seen, since a cleared story cannot be followed.
- Whether Azure DevOps keeps updating policy results after a pull request completes is unverified, so builds are read from their runs. A build that cannot be read never hides the merge: a lost Build read permission must not strand a story in `merge`.
