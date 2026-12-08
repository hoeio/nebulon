# Invariants — do not break these

1. **Every world mutation goes through `state.ts commit(label, fn)`.** It records
   undo history, clears redo, and schedules the save. A direct `set({ world })`
   silently breaks undo AND persistence. The one exception is `setYear`: the
   year is a view setting, saved but deliberately not an undo step.

2. **The AI never writes.** `server/ai.ts` returns proposals; they take effect
   only through `resolveProposal(..., accept=true)` → `applyProposal()` →
   `commit()`. Never add a path where a model response mutates the world.

3. **Undo coalesces by label within 1500ms.** Typing a title is one step. Labels
   that should merge carry the target id (`제목 ${id}`); unrelated actions must not
   share a label. Each accepted proposal gets its own label.

4. **Keyboard shortcuts never fire while typing.** `isTyping()` in
   `MapStage.tsx` guards INPUT/TEXTAREA/SELECT/contenteditable; the studio
   handler also yields while a dialog or the palette is open.

5. **Sanitize all markdown.** `src/ui/md.ts md()` is the only way markdown
   reaches `dangerouslySetInnerHTML`, and its DOMPurify call is the security
   boundary for both user and model text.

6. **The Gemini key is read only by the server** (`process.env.GEMINI_API_KEY`).
   Never in client code, a Vite env var, the world file, or the repo.

7. **The server only trusts local requests.** `server/api.ts trusted()` rejects
   non-local `Host` headers (DNS rebinding) and non-JSON writes (forces a CORS
   preflight we never grant). Any other web page the user has open can send
   requests to localhost — keep both checks. `main.ts` binds 127.0.0.1 only.

8. **World ids are filenames.** `files.ts validId` (`[a-z0-9-]`) is what stops
   path traversal. Keep every disk path built through `file(id)`.

9. **Saves are atomic.** `writeWorld` writes a temp file and renames it. Never
   write the target file in place.

10. **Every geometry read goes through `stateAt(ent, year)`** — rendering, hit
    tests, AI context. Raw `e.points` / `e.x` is the wrong era for keyed entities.

11. **No browser dialogs.** `alert/confirm/prompt` are never called; use
    `ask()` / `confirmAsk()` / `notify()` from `state.ts`, rendered by `Dialogs`.

12. **Saves carry their base version.** `flush()` sends `x-nebulon-base` (the
    `updatedAt` last loaded/saved); `writeWorld` answers 409 if the file moved
    on, and the client asks before overwriting. Leaving a world goes through
    `canLeave()`, which flushes and asks before discarding unsaved edits.
