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
