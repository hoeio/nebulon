# Cost model

Measured, not guessed — from `countTokens` and `generateContent` with a realistic
world context at the function's 30,000-char cap (20 documents + 20 map markers):

```
input:  9,014 tokens   (8,683 context + ~330 system prompt)
output:   283 tokens   (a reply plus one document body)
```

gemini-2.5-flash paid tier: $0.30 / 1M input, $2.50 / 1M output.

```
worst-case call (context at cap, short doc):  ~$0.0034
worst-case call (context at cap, long doc):   ~$0.0055
early call (small world, few documents):      ~$0.0010
```

Plan with **~$0.004 per AI call**. The key lives in `woobin-1295`, which has
billing enabled, so Gemini bills at the PAID tier — no free-tier request allowance
(and correspondingly no free-tier rate limit).

Monthly, assuming an active user makes 30 AI calls over 20 sessions:

| | 10 users | 100 users | 1,000 users |
| --- | --- | --- | --- |
| AI calls/month | 300 | 3,000 | 30,000 |
| Gemini API | $1.20 | $12.00 | $120.00 |
| Cloud Run / Firestore / Hosting / Auth | free | free | free |
| Artifact Registry | ~$0.10 | ~$0.10 | ~$0.10 |
| **TOTAL** | **~$1.30** | **~$12** | **~$120** |

Gemini is essentially the entire bill.

**Worst case is bounded.** The durable daily cap means monthly Gemini spend cannot
exceed `(registered users) x 100 calls x 30 days x $0.004`, and a single abusive
account is capped at ~$12/month instead of the ~$173/month the hourly-only limit
allowed. Registration is open, so the bound scales with signups — the budget alert
is the backstop.

## Why the rest stays free

- **Cloud Run** — 2M invocations, 200K CPU-seconds, 400K GB-seconds/month free.
  30,000 calls at ~4s and 1 vCPU is ~120K CPU-seconds. Billing starts somewhere
  past ~50,000 calls/month. `minInstances=0` means zero idle cost.
- **Hosting** — 10 GB storage, 360 MB/day transfer free. Bundle is 210 KB gzipped
  and `/assets` is immutable-cached, so 20,000 page loads/month is ~4.6 GB against
  a ~10.8 GB/month allowance.
- **Auth** — free to 50,000 monthly active users.
- **Firestore** — 50K reads / 20K writes / 20K deletes PER DAY, which applies
  because Nebulon lives in the project's first (default) database. Budget ~75 reads
  and ~30 writes per user session, so ~600 sessions/day (~18,000/month) before
  anything bills. Reads bind first, and the home page is the biggest consumer at up
  to 51 per visit — paginating it is the first optimization near the ceiling.

## Cost levers, cheapest first

1. `MAX_CONTEXT_CHARS` in `functions/index.js` (currently 30000). Input is ~80% of
   per-call cost, so halving the cap nearly halves the bill. Bodies are truncated
   before whole documents are dropped, so the timeline stays coherent.
2. `thinkingConfig.thinkingBudget` is 0 — roughly 3x cheaper per call than leaving
   thinking on. Raise it only if proposal quality is the complaint.
3. `PER_USER_PER_DAY` is 100 (durable cap), `PER_USER_PER_HOUR` is 60 (burst).
   Lowering the daily number is the most direct way to lower the worst case;
   100/day is generous for a human.
4. `maxInstances=3` caps concurrency, NOT spend.

A budget alert exists: 70,000 KRW/month filtered to this project, notifying at
50%/90%/100%. A budget **alerts, it does not stop spending** — the daily cap is
what bounds it. If you recreate the budget the amount must be in KRW; this billing
account is KRW-denominated and a USD amount is rejected with a bare
INVALID_ARGUMENT.
