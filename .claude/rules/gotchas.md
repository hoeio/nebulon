# Gotchas already paid for

1. **Gemini structured output drops optional fields.** It once returned
   `updateDoc` with no body — an Accept button that did nothing. `body` is in the
   schema's `required`, and `filterProposals` drops bodyless doc proposals. Any
   field the model must always supply goes in `required`.

2. **Never convert screen to map coordinates from the bounding box.** The SVG
   letterboxes its viewBox; use `getScreenCTM().inverse()` (`MapStage toWorld`).

3. **A keystroke that opens a dialog can also submit it.** Enter closed a drawn
   polygon and opened the naming dialog; the dialog focused its input before the
   same keystroke's keypress, which submitted the form empty. Any key handler
   that opens `ask()` must `preventDefault()` the key.

4. **Server files run under Node type stripping, not tsc.** Only erasable syntax
   (`erasableSyntaxOnly` in tsconfig): no enums, no parameter properties, no
   namespaces; imports need explicit `.ts` extensions.

5. **Interpolated polygons must not twist.** Two polygons with different vertex
   counts or starting points morph inside out unless resampled and
   rotation-aligned first (`lerpPoly`).

6. **Playwright on this Mac** (for screenshots/flow checks): no global install.
   Use `NODE_PATH=~/.npm/_npx/<hash>/node_modules` and
   `executablePath` under `~/Library/Caches/ms-playwright/chromium_headless_shell-1254`.

7. **Shortcuts match `e.code`, not `e.key`.** With the Korean IME on, V arrives
   as "ㅍ"; with Shift, `]` arrives as `}`. In Playwright press
   `Shift+BracketRight`, not `Shift+]` (that sends key `]` with shiftKey, which
   no real keyboard does).

8. **Number fields commit on blur/Enter (`NumField`).** Clamping per keystroke
   made "600" impossible to type when start was 90. In tests, `fill()` then
   press Enter.

9. **A year change does not bump `updatedAt`.** It's a view setting, so it never
   makes another tab stale; only `commit()` does. A conflict test needs a real edit.

10. **Restart the test server after editing `server/*`.** `node server/main.ts`
    doesn't reload; a stale process silently runs the old code.
