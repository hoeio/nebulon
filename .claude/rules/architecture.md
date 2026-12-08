# Architecture, data model, file map

## Deliberate choices

- **JSON file per world, not a database.** Human-readable, copy = backup,
  import/export is the same file. The client holds the whole world anyway (undo
  snapshots), so whole-file saves cost nothing extra. Move to `node:sqlite` only
  if worlds reach tens of MB.
- **One API handler, two hosts.** `server/api.ts handle()` is mounted by
  `server/main.ts` (prod) and by a Vite plugin in `vite.config.ts` (dev).
- **No router, no state library.** Hash routing (`#/`, `#/w/<id>`) lives in
  `state.ts route()`. One module-level store read through `useSyncExternalStore`.
- **Hand-rolled SVG map**, not Leaflet/MapLibre: a fictional canvas (default
  1600×1000), pan/zoom is viewBox arithmetic. Labels are kept constant on screen
  by multiplying sizes by `px` (world units per screen pixel).
- **Fixed layout instead of the spec's dual panels:** map is the stage, timeline
  spans the bottom, the side panel holds This year / Documents / Co-creator and
  any open page. ⌘K reaches everything.
- **Fonts are bundled** (`@fontsource-variable/*`) so the app works offline.
- **Co-creator cost:** one Gemini call per message (no verify pass), context
  capped at 40,000 chars in `server/ai.ts`. On the user's own key.

## Data model (`src/lib/types.ts`)

```
World { id, name, blurb, from, to, year, w, h, ents: Ent[], docs: Doc[], updatedAt }
Ent   { id, type: terrain|place|faction|route|person|event, start, end,
        name?, kind?, points?, x?, y?, keys?: Key[], docId?, factionId?, parentId?,
        from?, to?, color? }
Key   { year, points? | x, y }     -- a recorded era
Doc   { id, title, body (markdown with [[Title]] links), year, stub? }
```

- **Eras.** No `keys`: static. With keys, `stateAt` morphs territory (resample to
  48 vertices + rotation-aligned lerp) and interpolates pin positions. Redrawing a
  faction for the first time also pins its old shape at `start` so the past keeps it.
- **Pins and pages.** Placing a place/person/event or drawing a faction creates a
  `stub` doc and links it via `ent.docId`. Stubs are hidden from lists and rank last.
  An entity and its page share a name (`renameEnt` renames both).
- **Lifespans.** A place takes its faction's lifespan, else all of time; a person
  defaults to 70 years from now; an event is a moment (`start == end`).

## File map

```
server/main.ts      prod HTTP server: API + static dist/, 127.0.0.1:4317
server/api.ts       routes + local-only guard
server/files.ts     world files: list/read/atomic write/delete, id validation
server/ai.ts        prompt, response schema, context building, proposal filter
src/state.ts        THE core: store, commit/undo/redo, saving, routing, all
                    mutations, AI calls, proposal application. Read first.
src/lib/geo.ts      stateAt, lerpPoly, pointInPoly, factionAt, labelSpot, smoothPath
src/lib/terrain.ts  procedural continent (heightmap → marching squares)
src/lib/wiki.ts     search ranking, [[links]], backlinks, nearYear
src/lib/demo.ts     the example world
src/ui/MapStage.tsx map rendering, tools, pan/zoom, drawing
src/ui/Timeline.tsx year scrubber with faction/life/event/page lanes, play
src/ui/Side.tsx     This year, Documents index, page view, inspector, doc editor
src/ui/CoCreator.tsx chat + proposal cards with diffs
src/ui/Palette.tsx  ⌘K
src/styles.css      all styling; tokens at the top
```
