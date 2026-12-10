# Questions for the Archil team (Discord)

Measured on our account, region aws-us-east-1, Dec 10. These are the open points.

1. **Fork latency.** Forking a *running* sandbox takes 1.7–5.7 s for us (create is about 1 s warm). The docs mention checkpoints in 13 ms and branches in 33 ms. Is that the checkpoint path, which needs a mounted disk? Is there a faster way to branch a running sandbox N times? Right now we `pause()` once (3.7 s) and then fork N times in parallel.
2. **Concurrency.** Does a *paused* parent count toward the 5-sandbox Free limit? Do forks count while they boot?
3. **Usage API.** `GET /api/sandboxes/{id}/usage` returns $0 for a sandbox that was paused and then forked. Are the costs attributed to the forks instead? Which field should we read for per-sandbox cost?
4. **Share URLs.** `disk.share()` works. Does the URL serve `text/html` inline, or does it force a download? We'd like the winning game to be playable straight from the share link.
5. **HOLIDAYHACK credits.** Does the code move the account to the Developer plan (20 concurrent sandboxes)? It would let us run 3–4 rivals instead of 2.
6. **Egress.** Can a sandbox's network be locked down *after* setup (`npm install`), so the test lab runs untrusted game code without internet access?
7. **Cold image pull.** The first create of `mcr.microsoft.com/playwright:v1.65.2-noble` took 53 s, and later creates took about 1 s. Is the image cache per account or per region, and how long does it last? We'd like to pre-warm it before a demo.
