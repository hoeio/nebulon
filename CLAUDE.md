# Nebulon

A worldbuilding tool that runs on your own machine. One idea: the **map, the
timeline and the wiki read the same "current year"**. Scrub the year and
territory morphs between recorded eras, people travel, events light up, and the
side panel shows what exists *then*. A Gemini co-creator reads the world and
**proposes** changes; the user accepts or rejects. It can never write directly.

This branch (`reinvent`) is a ground-up rewrite of the earlier Firebase cloud
MVP (commit 33b0091 and before). Auth, the public viewer, guestbook, home
rankings, rate limits and deployment were dropped on purpose — see
`docs/superpowers/specs/2026-12-08-nebulon-local-design.md`.

## Commands

```
npm install
npm run dev        # http://localhost:4317, Vite + the same API as middleware
npm start          # build, then serve dist/ + API from server/main.ts (127.0.0.1 only)
npm test           # node --test, no framework (lib + server)
npm run typecheck  # tsc -b
GEMINI_API_KEY=… npm start   # co-creator on; GEMINI_MODEL overrides the model
```

Node >= 23.6 (native TypeScript type stripping runs `server/*.ts` directly).
Worlds live in `data/worlds/<id>.json` (gitignored); `NEBULON_DATA` overrides
the directory. Tests and manual checks should point `NEBULON_DATA` at a temp dir
so they never touch real worlds.

## Rules

@.claude/rules/invariants.md
@.claude/rules/architecture.md
@.claude/rules/gotchas.md

`.claude/rules/mvp-spec.md` is the original MVP specification verbatim — the
source of truth for the *idea*. The rewrite deliberately departs from its
dual-panel layout and community/viewer features.

## Known gaps

- Routes are straight lines between places; no junctions or shortest-path routing (spec 4.3E).
- Recording an era redraws the whole polygon; no vertex editing.
- Undo history is in memory; a reload starts a fresh 100-step stack.
- One editor at a time: a second tab on the same world gets a conflict dialog (keep mine / load theirs), not a merge.
- Co-creator chat history is per-browser (localStorage), not in the world file.
