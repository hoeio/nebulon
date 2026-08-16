# Nebulon — MVP

Worldbuilding platform where a Timeline, an SVG Map and a Markdown Wiki share one
clock, with a Gemini co-creator that can only *propose* changes.

**Live:** https://nebulon-mvp.web.app
**GCP project:** `woobin-1295` · **Firestore:** the project's default database
(only the first database in a project gets free quota — see
`.claude/rules/architecture.md`)

## Shape

| Piece | Where | Why |
| --- | --- | --- |
| Frontend | Vite + React, Firebase Hosting | static files, free tier |
| Data | Firestore (default DB) | one doc per world (metadata + map entities), `docs`/`comments` subcollections |
| Auth | Firebase Auth — email/password + anonymous | anonymous lets visitors sign the guestbook |
| AI | Cloud Run function `ai` (asia-northeast3) | keeps the Gemini key server-side |
| Key | Secret Manager `GEMINI_API_KEY` | never reaches the browser |

The web `apiKey` in `src/firebase.ts` is a public project identifier, not a
credential — `firestore.rules` is what actually guards the data.

## Commands

```bash
npm install
cd functions && npm install && cd ..   # firebase deploy parses triggers locally
npm run dev      # localhost:5173; /api/ai proxies to the deployed function
npm test         # pure-logic checks (panel cycling, ranking, hit tests)
npm run build
npm run deploy   # build + firebase deploy
```

Deploying only the function:

```bash
gcloud functions deploy ai --gen2 --region=asia-northeast3 --runtime=nodejs22 \
  --source=functions --entry-point=ai --trigger-http --allow-unauthenticated \
  --set-secrets=GEMINI_API_KEY=GEMINI_API_KEY:latest \
  --memory=512Mi --cpu=1 --concurrency=8 --max-instances=3 --project=woobin-1295
```

## Cost controls

- **100 AI calls/user/day**, enforced by a Firestore transaction so it survives
  instance recycling, and failing closed. Plus 60/hour as an in-memory burst guard.
- Budget alert at 70,000 KRW/month on this project (50/90/100%).
- Function: scales to zero, `maxInstances=3`, `concurrency=8`.
- Model `gemini-2.5-flash` with `thinkingBudget: 0` (~3× cheaper per call; raise it
  in `functions/index.js` if proposal quality disappoints).
- World context sent to the model is capped at 30k chars, bodies truncated first.
- Edits batch into one Firestore write per ~700ms burst.

Measured: ~$0.004 per AI call (9,014 input + 283 output tokens at the context cap).
Everything except Gemini stays inside the always-free tiers — roughly $1/mo at 10
active users, $12 at 100, $120 at 1,000. Full breakdown in
[`.claude/rules/cost.md`](./.claude/rules/cost.md).

Full developer handoff — architecture, data model, invariants, gotchas, cost
breakdown, and the original MVP spec — is in [`CLAUDE.md`](./CLAUDE.md) and
[`.claude/rules/`](./.claude/rules/). Read those before changing anything.

## Keys

Nebulon uses its own dedicated Gemini key ("Nebulon MVP", restricted to
`generativelanguage.googleapis.com`), stored as version 2 of the
`GEMINI_API_KEY` secret. It has never appeared in a chat log or a file.

The older key named **"Ohlando"** in this project was exposed in a transcript
and no longer powers Nebulon — but if another of your apps still uses it,
rotate it there on its own schedule.

To swap Nebulon's key later:

```bash
printf 'NEW_KEY' | gcloud secrets versions add GEMINI_API_KEY --data-file=- --project=woobin-1295
firebase deploy --only functions   # picks up :latest
```

## Deliberate gaps

- Route "shortest path" is a straight line between markers; intersecting roads
  don't merge into junctions yet.
- Undo history is per-session (50 snapshots in memory), not persisted across reloads.
- `views` can be set to any number by any reader — the rules only constrain *which*
  field changes, so ranking is manipulable. Move it behind a function if it matters.
- No live multiplayer: a world loads once per session; two editors would clobber.
- Full-text search filters client-side over the loaded world. Fine to a few hundred
  documents.
- Google sign-in is off (needs an OAuth client); email/password only. Two clicks in
  the Firebase console to add.
