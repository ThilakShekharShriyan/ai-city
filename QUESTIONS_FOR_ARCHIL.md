# Questions and notes for the Archil team

These were measured on our account in aws-us-east-1, Dec 10. The full numbers are in [RESULTS.md](RESULTS.md).

## Answered (from the docs, while building)

- **Fork latency.** A fork is a checkpoint (about 13 ms) plus a branch (about 33 ms) of the root disk. Pausing and booting the fork make up the rest. We pause once and fork N times in parallel: about 1.8 s per fork at the median.
- **Share URLs** serve pages with scripts disabled. We treat the share link as the winner's source, and play games from our own sandboxed origin.
- **Egress.** `updateNetwork` works on a running sandbox and applies to new connections. A fork inherits the policy. We lock builders to deny-all, and readers to `mount.*` / `data.*.archil.com` only. Mounts and `archil mount --branch` keep working.
- **Usage** lags about a minute and stays readable after deletion, so we read it again once the run settles.

## Open questions

1. **Fork from a checkpoint in the SDK.** The REST fork accepts a `checkpoint`, but `sandbox.fork()` options don't. Is that planned? We'd like to fork "the foundation moment" without keeping the parent paused.
2. **Cost attribution for forks.** A paused parent forked N times: is the shared memory snapshot billed to the parent, the forks, or neither?
3. **Read-only mount freshness.** Through an existing read-only mount, a new object wasn't visible for more than 14 s. After `archil invalidate-cache` it appeared in 90–190 ms. Is calling `invalidate-cache` before each read the intended pattern for producer/consumer handoffs, or is there a cheaper notification?
4. **Cold image pull.** The first create of `mcr.microsoft.com/playwright:v1.65.2-noble` took 53 s, and later creates about 1 s. Is the image cache per account or per region, and how long does it last? Is `images.build` or a stopped template sandbox the recommended way to pre-warm before a demo?
5. **Checkpoint timing.** `disk.exec(...).timing.executeMs` for `archil checkpoints create` is about 19 ms, and the round trip is about 160 ms. Is there a server-side checkpoint duration we should report instead?
