# Progress ledger

This file is the hand-off point between work sessions. **Read it first.** Every
milestone below is committed and pushed as soon as it is done, so a fresh
session can pick up exactly where the last one stopped without redoing work.

How to resume:

1. `git pull`, then `npm install`.
2. Run `npm run check` (typecheck + lint + unit tests). Fix anything red first.
3. Find the first milestone that is not `[x]` and continue from its notes.
4. When a milestone is done: tick it, add notes/decisions, commit and push.

Status legend: `[x]` done · `[~]` in progress (notes say what is left) · `[ ]` not started

## Milestones

- [x] **M0 — Scaffold & contracts** (Vite + React + TypeScript renderer, Electron shell skeleton, pdf-lib + pdf.js, Zustand store, data model in `src/core/types.ts`, platform abstraction, build scripts, test configs, this ledger).
- [x] **M1 — Core PDF engine**: `src/core/import.ts` (PDF + image import, blank page source) and `src/core/export.ts` (merge/reorder/rotate/duplicate, flatten annotations with display→user transform). Unit tests in `tests/unit/` (import, export incl. text position/orientation on 0/90/180/270 pages, geometry).
- [x] **M2 — Rendering & page grid**: `src/core/render.ts` (pdf.js document cache, page/thumbnail rendering), `src/components/PageGrid/` (sortable thumbnails via dnd-kit incl. multi-page block moves, multi-select, rotate/delete/duplicate/insert blank, keyboard navigation, lazy thumbnails, list + grid variants).
- [x] **M3 — Page editor**: `src/components/Editor/` (pdf.js canvas + SVG overlay, tools: select/move/resize/delete, text with inline editor, pen, highlighter, rectangle, highlight box, whiteout, signature placement, fit-to-width zoom + ctrl-wheel). Pure logic in `tools/*.ts` with unit tests.
- [x] **M4 — Toolbar & signatures**: `src/components/Toolbar/` (file menu, undo/redo, view toggle, page navigation, page ops, tools, context-sensitive options that also restyle the selected annotation, zoom) and `src/components/Signature/` (draw / type / upload, trimmed transparent PNG, saved signatures in localStorage).
- [x] **M5 — Desktop shell**: `electron/` (secure window, `app://` protocol with traversal protection, native open/save dialogs with validated IPC, menu, single instance + file association / CLI open, unsaved-changes prompt, window state), electron-builder config, app icon (`build/icon.svg` → `scripts/make-icon.mjs`), GitHub Actions `ci.yml` + `release.yml`, `docs/INSTALL.md`. Electron smoke test in `tests/e2e/electron/`.
- [x] **M6 — Integration & web e2e**: everything wired in `src/App.tsx`; integration fixes applied (pdf.js legacy build, annotation remap on page rotation, Ctrl+O / zoom shortcuts, native undo in text fields from the macOS menu, scrollbar gutter, Windows portable artifact name, icon as extra resource, pdf.js standard fonts + CMaps bundled, vendor chunks split). Playwright specs in `tests/e2e/` (open, pages, annotate, signatures): 19/19 green; Electron smoke: 10/10 green under xvfb; `electron-builder --dir --linux` succeeds.
- [x] **M7 — Review & hardening**: six area bug-hunters + adversarial verification produced 47 confirmed findings; all fixed except keyboard access to annotations (recorded below). Results: `npm run check` green (230 unit tests), web e2e 34 tests (the last full local run was 33/34; the failure was a mistake in the new non-Latin test, fixed and re-run on its own; all 34 passed in the full M10 run), Electron smoke 11/11 under xvfb. Decisions recorded in the log below.
- [x] **M8 — Packaging verification**: `electron-builder --dir --linux` builds (12 MB asar, node_modules excluded, icon shipped as extra resource); `scripts/smoke-packaged.mjs` launches the packaged binary under xvfb, opens a PDF from the command line and confirms rendering (`npm run smoke:packaged`). Windows/macOS installers are produced by `.github/workflows/release.yml` on a `v*` tag — **not yet exercised in GitHub Actions** (needs the repository on GitHub with Actions enabled).
- [x] **M9 — Docs**: README (get it / use it / shortcuts / development / resuming work), docs/INSTALL.md (per-OS install, Gatekeeper/SmartScreen notes, build from source, publishing a release), docs/ARCHITECTURE.md, docs/testids/*.md.
- [x] **M10 — Converters**: PDF → images (all or selected pages, PNG/JPEG, 72–600 dpi; new folder on desktop, ZIP on the web) and images → PDF (order, page size; saved separately or opened as pages). Entry points: start screen, toolbar *⋮* menu, desktop File menu. Code: `src/app/convert.ts`, `src/core/image-export.ts`, `renderPdfPages` in `src/core/render.ts`, `src/components/Convert/`, shared `src/components/Modal.tsx`, `Platform.startImageBatch`, `images:*` IPC. Test ids: `docs/testids/convert.md`. Reviewed before merging (four area reviewers plus verifiers): 18 distinct defects confirmed and fixed, each notable one with a regression test that fails on the old code. A second review of those fixes found 5 more (one a regression: the image list collapsed in short windows), also fixed. Results: 241 unit tests, web e2e 57/57, Electron 23/23 under xvfb. Not tested: tapping the backdrop on iOS Safari (no WebKit here).

## Release status

- [x] `main` is the default branch of `harshtodi/test` (the repository keeps its name; rename to `pdf-editor` any time, GitHub redirects).
- [x] GitHub Pages enabled; the web app deploys from `main` and is live at https://harshtodi.github.io/test/ (deploy run 38040259513 succeeded).
- [x] `release.yml` verified on GitHub runners via `workflow_dispatch`: Windows, macOS and Linux builds all succeed (run 38039925141, artifacts `release-windows`, `release-linux`, `release-macos`).
- [ ] Publish v0.1.0: push the tag (`git tag -a v0.1.0 -m "PDF Editor 0.1.0" && git push origin v0.1.0`); the Release workflow then attaches the installers to a GitHub Release. Tag pushes are not possible from the cloud session (proxy policy), so this is a one-command step for the owner.
- [ ] Install one build per OS and fix anything platform-specific (macOS/Windows code paths have only been compiled, not run).

## Optional improvements

- Embed a Unicode fallback font (`@pdf-lib/fontkit`) so non-Latin text stays selectable instead of rasterised.
- Keyboard access to annotations (focusable overlay, arrow-key nudging).
- Code signing / notarisation when certificates are available.

## Decisions log

- **Stack**: Electron 39 + Vite 7 + React 19 + TypeScript 5.9. pdf.js (`pdfjs-dist` 5.x) renders; `pdf-lib` edits/writes. Zustand holds state with an undo/redo snapshot history. `@dnd-kit` for page reordering.
- **Annotation coordinates** live in *display space* (points, origin bottom-left of the rotated page). The exporter applies one `cm` matrix per page (`displayToUserMatrix`) so rotated pages need no special-casing in tools. See the header comment in `src/core/types.ts`.
- **Images and blank pages are converted to one-page PDFs on import**, so every page in the document has a PDF source. Keeps rendering and export uniform.
- **"Edit pages" scope**: page-level operations (reorder, rotate, delete, duplicate, insert blank) plus an annotation layer (text, ink, highlighter, shapes, whiteout to cover existing content, signatures). Editing a PDF's original text runs is out of scope.
- **Renderer is a plain web app**: it also runs in a browser (`npm run dev:web`), which is how the Playwright suite exercises the UI. Electron-only features go through `src/platform`.
- **Repository**: the project was built in `harshtodi/test` on branch `claude/vigilant-wozniak-hh1v75` because the session could not create repositories. Move it with `git push <new-remote> HEAD:main` once the destination repo exists.
- **pdf.js legacy build**: `pdfjs-dist` 5.7's modern build calls `Map.prototype.getOrInsertComputed`, which Chromium 141/142 (Playwright, Electron 39) lack, so nothing rendered. `src/core/render.ts` imports `pdfjs-dist/legacy/build/*` (bundles the polyfills). Keep it that way until the engines catch up.
- **Import** keeps the original PDF bytes; the visible box is CropBox ∩ MediaBox (matches pdf.js `page.view`); a `/Rotate` that is not a multiple of 90 is treated as 0 (pdf.js behaviour); images become a Letter page oriented by aspect ratio, fit + centered.
- **Export** copies duplicated source pages in separate `copyPages` rounds (same page leaf cannot be added twice); the annotation layer is its own content stream `q <cm> … Q`; one ExtGState per page per (opacity, blend mode); standard fonts embedded once per document; images cached by data URL per export; text sanitized to WinAnsi (`?` for unsupported glyphs).
- **Rotating a page remaps its annotations** (`src/core/annotation-transform.ts`) so they stay on the content they were drawn over.
- **An import into an empty document with no history is not undoable**; after deleting every page the import is recorded so undo can restore the old pages, and the new file names the output. `clearDocument` resets tool/zoom/view.
- **Unicode text**: the exporter embeds only the standard 14 fonts (WinAnsi). Before saving, `src/app/text-raster.ts` rasterises any text annotation containing other characters (CJK, Arabic, Cyrillic, emoji…) with the browser's fonts at ~288 dpi and exports it as an image, so the saved page matches the screen; Latin text stays real PDF text. `exportPdf` reports residual problems through `ExportOptions.warnings`, which the save toast shows. A fontkit-embedded fallback font would make such text selectable; not done.
- **Original page content is isolated in a Form XObject** on export (`q /PEfmN Do Q`), so unbalanced `q`/`cm` operators in a source page cannot shift the annotation layer (one unmatched `q` after a `cm` was enough to break the old approach).
- **Lenient page trees**: `repairPageTree` (pdf-utils) gives `/Type` to untyped page-tree nodes after load so pdf-lib and pdf.js enumerate the same pages (otherwise the editor could show one page and export another).
- **JPEG EXIF orientation** is honoured: the app re-encodes oriented JPEGs upright before import; `importFile` also reads the tag as a fallback.
- **Busy state**: imports are serialised and saves are guarded (`store.busy`); the toolbar disables Save while busy and `Notice` shows a busy indicator.
- **Memory**: `releasePage` frees pdf.js's decoded page data when the editor leaves a page; thumbnails release after rendering.
- **Multi-selection** in the sidebar is honoured by the toolbar page actions and the Delete key in either view.
- **Electron**: `app.enableSandbox()` is deliberately not used (it forces `--enable-sandbox`, which overrides `--no-sandbox` and kills child processes when running as root in CI); per-window `sandbox: true` instead. `PDF_EDITOR_USER_DATA_DIR` env overrides the prefs dir for tests. Unsigned macOS builds need right-click → Open the first time.
- **Web deployment**: `.github/workflows/deploy-pages.yml` publishes the renderer to GitHub Pages from `main` (enable Pages → Source: GitHub Actions once). `public/manifest.webmanifest` makes it installable from the browser.
- **PDF → images renders the flattened export**, not the editor's layers, so an image is what a saved PDF would show. It uses its own pdf.js worker, one page at a time. pdf.js pauses in hidden windows (requestAnimationFrame), so `renderInBackground` clears an internal flag of its render task: re-check that when upgrading `pdfjs-dist` (the Electron test "keeps exporting while the window is hidden" fails if it breaks).
- **Image page size**: dropped/opened images still get a Letter page; the converter defaults to a page in the image's own shape with an 11 in long side, so that text and signatures keep a sensible size on high-resolution photos.
- **pdf.js needs its `wasm/` files** (`bundledAssets()` in `render.ts`): without them CCITT fax, JBIG2 and JPEG 2000 images, i.e. most office scans, are skipped with only a console warning and the page is blank in the editor and in exports. `useWorkerFetch: false` stays with it: otherwise the web build alone turns on pdf.js's ICC engine, which drops images with a mismatched profile.
- **PNGs are checked before pdf-lib sees them** (`readSource`): its decoder never returns from a truncated file and froze the app. The browser test-decodes whole still PNGs; animated or cut ones are re-encoded from what the browser can show.
- **Save dialogs without an extension**: when the main process adds the extension and that file exists, it asks before replacing it (GTK only checks the name as typed).
- **Exported images never overwrite files**: the main process creates a new folder inside the one the user picks and accepts only PNG/JPEG base names for it. Stopping removes only what the export wrote.

## Known gaps / follow-ups

- Converters: exported images carry no dpi tag (some programs assume 72 or 96 when placing them); pages above 100 megapixels are scaled down (with a warning); HEIC photos cannot be read (Chromium has no decoder); an export in a hidden window runs at roughly a page per second.
- Export: non-Latin text is rasterised (not selectable/searchable); embedding a Unicode fallback font via `@pdf-lib/fontkit` would fix that. Duplicated pages embed shared fonts/images once per copy; ink is exported as polylines (no smoothing); imported photos are not downsampled.
- Export re-parses every source on each save (200 pages ≈ 0.4 s); cache pdf-lib documents per source if large files feel slow.
- AcroForm fields: widget appearances are copied but the output has no `/AcroForm`, so forms are flattened-looking, not interactive.
- Editor: annotations cannot be reached, selected or nudged from the keyboard (the overlay is not focusable) — deliberate later milestone. Pen/highlighter points are not clamped to the page; devicePixelRatio changes do not trigger a re-render until the next zoom/page change; `render.ts` never times out if the pdf.js worker fails to load.
- Signature dialog: changing colour/width recolours the whole drawing; saved signatures capped at 8 (oldest evicted when localStorage is full; a signature that does not fit alone is not remembered).
- Electron: only Linux (xvfb) exercised locally; macOS/Windows code paths untested until the release workflow runs. GTK may not fire accelerators of hidden menu items (zoom twins) on Linux.
- Web app: saving uses a download when the File System Access API is unavailable; the reported name is then the suggested one.
