# Nebulon

Worldbuilding web app. One real idea: a Timeline, an SVG Map and a Markdown Wiki
all read the same "current year", so moving the year slider changes what the map
shows and which documents are relevant. A Gemini co-creator reads the world and
**proposes** changes; the user accepts or rejects. It can never write directly.

Live: https://nebulon-mvp.web.app · GCP project `woobin-1295` · Firestore: the
project's **default** database (nam5) · AI: Cloud Run function `ai` in
asia-northeast3, key in Secret Manager `GEMINI_API_KEY`.

Status: feature-complete for MVP scope, deployed, manually verified end to end.
The database is empty on purpose — there is no test data.

The map is more than markers on a plane: terrain can be generated procedurally,
factions and pins carry recorded **eras** so territory grows and shifts across the
timeline rather than blinking on and off, marker types are user-defined, and
characters and events are first-class map entities. See
`.claude/rules/architecture.md` for the data model.

Verify locally without touching production: run the Firestore and Auth emulators
and point the client at them. Nothing in the repo does this by default, on
purpose — `npm run dev` speaks to the live database.

## Commands

```
npm install
cd functions && npm install && cd ..   # REQUIRED before `firebase deploy`
npm run dev      # http://localhost:5173, proxies /api/ai to the DEPLOYED function
npm test         # node --test src/pure.test.ts, Node 22+ type-stripping, no framework
npm run deploy   # vite build + firebase deploy (hosting + rules + function)
```

There is no `.env` and no local secret. Consequence: local AI calls hit
production Gemini (~$0.004 each) and Firestore is the live database.

## Rules

@.claude/rules/invariants.md
@.claude/rules/architecture.md
@.claude/rules/gotchas.md
@.claude/rules/cost.md

`.claude/rules/mvp-spec.md` is the original MVP specification verbatim — the
source of truth for *intent*. The rules above describe what exists. Read the spec
before adding a feature that claims to complete it.

## Known gaps

- Route junctions (spec 4.3E) — the largest unimplemented piece. Routes are
  straight lines between two markers; custom multi-point routes exist in the data
  model (`Ent.points`) but have no UI.
- Recording an era means redrawing the whole polygon; there is no vertex editing.
- Undo history is in memory only; a reload starts a fresh 50-step stack.
- No realtime collaboration — two simultaneous editors overwrite each other.
- No pagination; the home page reads up to 48 public worlds (51 reads/visit).
- Search filters client-side over the loaded world. Fine to a few hundred docs.
- `views` is writable by any reader — rules constrain the *field*, not the value.
- Mobile works (panels stack under 900px) but is untuned.

Next steps in order: route junctions → paginate home → persist undo per world →
move `ents` to a subcollection before a world approaches 1 MiB.
