# Invariants — do not break these

1. **Every mutation to world or docs goes through `store.ts commit()`.** commit()
   pushes undo history, truncates the redo stack, and schedules the save. A direct
   `set()` silently breaks undo AND persistence.

2. **The AI never writes.** Gemini returns proposals. They only take effect through
   `resolveProposal(..., accept=true)` → `applyProposal()`, which routes through the
   same `commit()` path — which is why accepted AI changes are undoable exactly like
   the user's own. Never add a code path where a model response mutates state
   directly. This is the product's core promise.

3. **The visitor guide document is never sent to the model.**
   `functions/index.js buildContext()` filters `d.guide`. Keep that filter through
   any refactor of context building.

4. **Undo coalesces bursts by label.** commit() merges same-labelled commits within
   1500ms, so typing a title is one undo step, not one per keystroke. New mutations
   need a stable descriptive label; reusing an unrelated label merges unrelated
   actions into one undo step.

5. **Keyboard shortcuts must not fire while typing.** `Workspace.tsx` checks
   INPUT/TEXTAREA/contenteditable before handling Shift+Arrow (text selection in a
   textarea) and Cmd+Z (native undo in a textarea). Keep that guard.

6. **Sanitize all markdown.** `marked` parses, `dompurify` sanitizes, rendering goes
   through `dangerouslySetInnerHTML` — so the DOMPurify call in `src/views.tsx md()`
   is load-bearing security, not decoration. Never render user or AI markdown
   without it.

7. **Never put the Gemini key in client code, a Vite-read env var, or a committed
   file.** Secret Manager only, read only by the function.

8. **The SVG's tool class is namespaced `tool-<name>`.** It used to be the bare tool
   name, which made `.marker circle` match every circle on the map while the marker
   tool was active. Keep the prefix.

9. **Do not create a second Firestore database for this app.** Only a project's
   first database gets free quota; a second makes every operation billable.

10. **No browser dialogs.** `alert`, `confirm` and `prompt` are never called.
    Every prompt and notification goes through `store.ts ask()` / `confirmAsk()` /
    `notify()`, rendered by `Dialogs` in `views.tsx` and mounted once in `App`.
    They keep the imperative await-a-value shape of what they replaced, so there
    is no reason to reach for the native ones.

11. **The daily AI cap fails CLOSED.** If the Firestore transaction in
    `claimDailyCall()` throws, the request is refused rather than allowed. An outage
    that makes the counter unreadable must not become an outage that makes spending
    unbounded.
