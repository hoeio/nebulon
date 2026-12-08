# Nebulon Local Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Rebuild Nebulon as a local web service where map, timeline and wiki share one current year, with a propose-only Gemini co-creator.

**Architecture:** One Node 24 `node:http` server (TypeScript run via native type stripping) persists one JSON file per world and proxies Gemini; the same API handler is mounted into Vite dev as middleware. The React client holds the whole world in one store with label-coalesced undo and debounced whole-world saves.

**Tech Stack:** Node 24, Vite 6, React 19, TypeScript, marked + DOMPurify, diff (jsdiff v8), @fontsource-variable (Newsreader, Instrument Sans). Tests: `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-08-nebulon-local-design.md`

## Global Constraints
- Port 4317. Data dir `data/worlds/` (override `NEBULON_DATA`). Key from `GEMINI_API_KEY` only, read only by the server.
- Every world mutation goes through `commit(label, fn)`. AI output only reaches the world via `acceptProposal → commit`.
- Markdown always through `DOMPurify.sanitize(marked.parse(..))`.
- No `alert/confirm/prompt`. Keyboard shortcuts skip INPUT/TEXTAREA/contenteditable.
- Everything that reads geometry goes through `stateAt(ent, year)`.
- Sentence case copy, plain verbs.

## Review Focus
1. Corrupt or hand-edited world JSON → server returns 500 with the file name, library still lists the other worlds.
2. World id from URL used as a filename → ids restricted to `[a-z0-9-]`, else 400 (path traversal).
3. Two quick saves racing → write is atomic (tmp + rename), last write wins, never a half file.
4. AI proposal referencing an unknown doc/entity id → dropped server-side; accept of a stale proposal (target deleted since) is a no-op with a toast, not a crash.
5. `[[Link]]` to a missing title → rendered as a "create" link, not a dead anchor.

---

### Task 1: Scaffold + pure libs
**Files:** delete legacy (`functions/`, `firebase.json`, `firestore.*`, `.firebaserc`, old `src/`); create `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/lib/{types,geo,terrain,wiki}.ts`, `src/lib/lib.test.ts`.
**Produces:** types `World, Ent, Doc, Key, Proposal`; `alive, stateAt, pointInPoly, chainOf` (geo); `genTerrain(seed,w,h)` (terrain); `rankDocs(docs,q)`, `linksIn(body): string[]`, `backlinks(docs, title): Doc[]`, `nearYear(docs, ents, year): Doc[]` (wiki).
- [ ] Port era/terrain logic from legacy `pure.ts`; drop `cycleSlots`, guide flags.
- [ ] Tests: stateAt interpolation midpoint; pointInPoly; linksIn parses `[[A]]`, `[[A|label]]`; backlinks case-insensitive; rankDocs puts stubs last.
- [ ] `npm test` passes. Commit.

### Task 2: Server
**Files:** `server/files.ts` (`listWorlds, readWorld, writeWorld, deleteWorld`), `server/ai.ts` (`askGemini(world, year, messages)`), `server/api.ts` (`handle(req,res): Promise<boolean>`), `server/main.ts`, `server/server.test.ts`.
- [ ] Tests: write→read roundtrip; bad id rejected; list skips corrupt file and reports it.
- [ ] AI: port SYSTEM/SCHEMA/filter from legacy function (no guide, no visitor, no rate limit); drop proposals whose docId/entId isn't in the world. 503 `{error:'no-key'}` without key.
- [ ] `node server/main.ts` serves `dist/` and API. Commit.

### Task 3: Client state
**Files:** `src/state.ts`, `src/lib/demo.ts`.
**Produces:** `useStore()`, `commit(label, fn)`, `undo(), redo()`, `openWorld(id)`, `setYear(y)`, `select(sel)`, `ask/confirmAsk/notify`, `sendToAI(text)`, `resolveProposal(msg, i, accept)`, entity/doc mutators.
- [ ] 100-step history, same-label coalesce within 1500ms, redo truncation; save debounced 600ms with status `saved|saving|error`.

### Task 4: UI
**Files:** `src/main.tsx, App.tsx, ui/{Library,Studio,MapStage,Timeline,Side,DocView,CoCreator,Palette,Dialogs}.tsx`, `src/styles.css`.
- [ ] Library: world list, new/demo/import, export, delete (confirm).
- [ ] Studio: topbar, tool rail, map stage (pan/zoom, draw terrain/faction, place/person/event pins, routes, generate terrain, record era), timeline (ruler, lifespans, events, play), side panel (This year / Index / Co-creator / Doc / Inspector), ⌘K palette.
- [ ] `npm run build` clean. Playwright screenshots of library + studio at 1440 and 390 width; critique and fix.

### Task 5: Verify + review
- [ ] Tests, typecheck, build, smoke test the API with curl, AI path with and without key.
- [ ] Fresh reviewer over the branch; fix findings. Update `CLAUDE.md`/rules to describe the new app.
