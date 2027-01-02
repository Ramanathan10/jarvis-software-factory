# 0071. A sent-back thread owes a reply

Status: Accepted

A review thread sent back for a fix gets its one reply right after the fix is pushed. A fix often makes the thread outdated, and outdated threads do not block `pr-ready`, so a missed reply went unnoticed.

Each `to-build` entry of a `return-to-build` from PR review carries the thread's id. The store keeps them in `prOwed` and refuses `pr-ready` until Hawkeye reports each as answered: a posted reply, or the owner's own comment in a thread someone else opened, newer than the send-back, or the thread deleted. Only such a report removes an entry. A finding with no thread id, such as a GitHub conversation comment or a review body, is not in `prOwed`: the publisher replies to it from the `return-to-build` events, and `pr-ready` does not check it.

## Consequences

- "Newer than the send-back" compares with the newest PR activity Hawkeye had seen then, on the host's clock. Times are compared as instants, and with such a time a comment with no readable date does not count. With none observed, any reply of ours counts. The local clock is never used.
- The store cannot see when the push happened. The rule that nothing is posted between the owner's answer and the push covers the gap.
- The id must have the host's shape, so a comment id or URL is refused rather than read as a deleted thread. A mistyped id of the right shape still reads as deleted.
- A PR host Hawkeye does not read owes nothing, because nothing could clear it.
- Replay accepts recordings from before thread ids were required.
- Lesson PRs have no readiness gate, so their replies are not enforced.
- A reply that posted but whose thread stayed unresolved is not posted again: the worker resolves the thread.
