# Architecture, data model, file map

## Deliberate choices

- **No router, no state library.** Hash routing is ~10 lines (`App.tsx useHash`):
  `#/` home, `#/w/<id>` editor workspace, `#/v/<id>` public viewer. State is a
  single module-level object in `src/store.ts` read through React's built-in
  `useSyncExternalStore`. Every component subscribes to the whole state. Fine at
  this size — add selectors only if profiling says so.
- **Hand-rolled SVG map, deliberately not Leaflet/MapLibre.** Those assume
  geographic coordinates and tile servers; this is a fictional 2000x1200 unit
  canvas. Pan/zoom is viewBox arithmetic. Zero map dependencies, zero tile cost.
- **`diff` (jsdiff) v8** for proposal line diffs. v8+ ships its own types; v7 does
  not and breaks `tsc`.
- **One Firestore document per world** holding metadata AND all map entities, with
  wiki docs in a subcollection. Loading a world is 1 + N reads; saving a burst of
  edits is one batched write.
- **The default database, not a named one.** Firestore's no-cost quota applies to
  only the *first* database created in a project, whatever its ID. This was
  originally on an isolated named database (`nebulon`, Seoul) and was deliberately
  migrated to claim the free quota. Cost of that: ~150ms Firestore round trips from
  Korea instead of ~20ms (felt on load, not during editing), and a shared namespace
  with a pre-existing `events` collection that belongs to something else.
  `firestore.rules` never matches `events`, so it stays inaccessible to browsers.
  To reverse, pass a database id as the second argument to `getFirestore()` in
  `src/firebase.ts` — but that trades ~$2/month at 1,000 users for the latency.
- **Auth:** email/password + anonymous. Anonymous exists so a visitor can sign a
  guestbook and later delete their own entry without registering. Google sign-in is
  off (enabling it via API needs an OAuth client; two clicks in the console).
- **The AI function exists for exactly one reason:** keeping the Gemini key
  server-side. It verifies a Firebase ID token, rate-limits per user, builds world
  context, calls Gemini with a forced JSON response schema, returns
  `{reply, proposals}`.

## Data model

```
worlds/{worldId}
    name, blurb, ownerUid, pub, tMin, tMax, views, updatedAt
    kinds: MarkerKind[]          <-- user-registered marker types; absent = [City]
    ents: Ent[]                  <-- ALL map geometry lives inline here
                                     points are "x,y x,y" STRINGS on the wire
worlds/{worldId}/docs/{docId}
    title, body (markdown), year, x?, y?, empty?, guide?
worlds/{worldId}/comments/{commentId}
    uid, name, text, at
aiUsage/{uid}_{YYYY-MM-DD}
    uid, day, count, expiresAt   <-- written only by the ai function via Admin SDK;
                                     rules deny all client access; TTL reaps at 7d
```

`Ent` (`src/store.ts`) is one tagged union covering the whole map:

```
type        'terrain' | 'marker' | 'faction' | 'route' | 'character' | 'event'
start, end  lifespan in years — drives ALL timeline filtering
            (an event is a moment: start == end)
kind?       terrain: land|mountain|river|lake|forest|stamp · marker: a kinds[] id
points?     polygon vertices [[x,y],...] for terrain/faction
x?, y?      pin position, or stamp position
name?       pin/faction name, or the emoji glyph for a stamp
docId?      pin -> its linked wiki document
factionId?  marker/character -> the faction it belongs to
parentId?   faction -> the faction that subsumes it (hierarchy)
color?      per-entity override of the palette default
from?, to?  route endpoints (marker ids)
keys?       recorded eras: [{year, points?, x?, y?}]
```

**Eras.** With no `keys` an entity is static and only appears and disappears at
its lifespan bounds. With them, `pure.ts stateAt(e, year)` returns the geometry
*as of that year*: territory is morphed between the two surrounding keyframes
(arc-length resample to 48 vertices, then rotation-aligned lerp so the shape does
not twist inside out) and pin positions are interpolated. Everything that reads
geometry — rendering, the faction hit test for a dropped marker, terrain context
— must go through `stateAt`, never raw `e.points`, or it will show the wrong era.

Doc flags:
- `empty: true` — auto-created by placing a map marker and never edited. Hidden from
  the wiki list, excluded from the visitor view, ranked last in search. Any real
  edit flips it to false (`patchDoc` does this).
- `guide: true` — the Visitor Guide. Shown to visitors as the landing document and
  deliberately excluded from AI context. Exactly one per world (`setGuide` clears
  the others).

The **1 MiB document limit** applies to the world doc, which holds every polygon.
`store.ts flush()` refuses to save past ~900 KB and surfaces an error rather than
failing silently. The fix when a world approaches it: move `ents` into its own
subcollection.

## File map

```
src/store.ts       The core. State, undo/redo, persistence, all mutations, panel
                   logic, AI calls, proposal application. Read first.
src/pure.ts        No React/Firebase: panel cycling, search ranking,
                   point-in-polygon, faction chain, era interpolation,
                   procedural terrain. Testable.
src/pure.test.ts   The only tests. Node's built-in runner.
src/App.tsx        Hash routing, auth bar, home dashboard (3:7 split).
src/Workspace.tsx  Dual-panel shell, keyboard handling, popup overlay.
src/views.tsx      Wiki list, document editor, AI chat, proposal cards, diff.
src/MapView.tsx    SVG map editor, drawing tools, timeline slider, inspector.
src/Viewer.tsx     Public read-only view + guestbook.
src/firebase.ts    SDK init. The apiKey here is PUBLIC by design.
src/styles.css     All styling. Dark ink-and-brass theme, no CSS framework.
functions/index.js The AI endpoint: auth, rate limit, context, schema, dedupe.
firestore.rules    Authorization. The only thing protecting the data.
```
