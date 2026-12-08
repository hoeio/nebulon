# Nebulon Local — design

## Intent
A worldbuilding tool that runs on your own machine. One idea survives from the
cloud MVP: **the map, the timeline and the wiki share a single "current year"**.
Scrub the year and territory morphs, people move, events light up, and the wiki
re-sorts around what matters *then*. A Gemini co-creator reads the world and
**proposes** changes as diffs; nothing lands until you accept, and accepted
changes are undoable like your own.

## Goals
- Local web service: `npm start`, open `http://localhost:4317`. No account, no cloud DB.
- One coherent screen: map as the stage, timeline across the bottom, wiki on the right,
  co-creator as a drawer. Keyboard-first (⌘K palette, ⌘Z/⇧⌘Z, [ / ] year, space = play).
- Data you own: one JSON file per world in `data/worlds/`. Copy = backup. Import/export.
- Works fully without an AI key; AI turns on with `GEMINI_API_KEY`.

## Non-goals (deliberately dropped)
Auth, multi-user, public viewer, guestbook, home rankings, rate limits / cost caps,
visitor-guide doc, Firestore wire encoding, 1 MiB limit handling, deployment,
dual-panel slot cycling/locking (replaced by a fixed purposeful layout).

## Anti-goals
- AI writes directly to the world. Never.
- Unsanitized markdown rendering. DOMPurify stays.
- Native alert/confirm/prompt.

## Approaches considered
1. **Node `http` server + JSON file per world** (chosen). Zero server deps, human-readable,
   atomic write (tmp + rename). A world is a few hundred KB at most; whole-file saves are fine.
2. `node:sqlite` with rows per doc/entity. Granular writes, but data is no longer
   inspectable/copyable and the client holds whole-world snapshots anyway for undo.
3. Pure browser app with IndexedDB. No server — but then the Gemini key lives in the browser
   and data is trapped in one browser profile.

## Shape
- `server/` — `node:http`: `GET/PUT/DELETE /api/worlds[/id]`, `POST /api/ai`, static `dist/`.
  Same handler mounted into Vite dev as middleware, so dev and prod share one code path.
- `src/lib/` — pure logic (era interpolation, terrain gen, search, wikilinks) + tests.
- `src/state.ts` — one store, `useSyncExternalStore`, `commit(label, fn)` with 100-step
  undo coalesced by label, debounced save.
- `src/ui/` — Library (world list), Studio (map + timeline + wiki + co-creator), Palette.

## Data model
World { id, name, blurb, from, to, year, ents[], docs[], updatedAt }
Ent { id, type: terrain|place|faction|route|person|event, start, end, name, kind,
      points?, x?, y?, keys?: [{year, points? | x,y}], docId?, factionId?, parentId?, from?, to?, color? }
Doc { id, title, body(md), year, stub? } — `[[Title]]` links + computed backlinks.
A pin's document is found via `ent.docId`.

## Left to the builder
Visual language (see frontend-design pass), exact shortcuts, demo-world content.
