# Platform: network, libraries, browser APIs and tests

Paths are under `apps/web/` unless noted.

## NET-01 Cloudflare worker

- Status: deferred by user. The native app leaves out the visit ping for good.

- Source: `worker/index.ts`, `cloudflare.config.ts`.
- Worker name `mappd`, compatibility date `2026-11-23`, observability on, workers.dev off.
- Static assets serve the SPA; unknown paths fall back to `index.html` (`notFoundHandling: "single-page-application"`).
- Only `/api/*` runs the worker first.
- `/api/visit`:
  - Other paths → 404.
  - Non-POST → 405 with `allow: POST`.
  - Not a same-origin browser call → 403. A browser call needs `origin` equal to the page origin, `sec-fetch-site: same-origin`, `sec-fetch-mode: cors` and a user agent that does not match the bot list (`worker/index.ts:3`).
  - Else it logs "User accessed the app" and returns 204.

## NET-02 Visit ping

- Status: deferred by user. The native app leaves out the visit ping for good.

- Source: `src/visit.ts`.
- Once per local day (`en-CA` date), the app POSTs `/api/visit` with `keepalive`. On a 2xx reply it stores the day in `mappd:last-visit`.
- It skips under `navigator.webdriver`. All errors are ignored.

## NET-03 Other network use

| ID | Use | Source |
|---|---|---|
| NET-03a | Google Fonts CSS for Inter 400, 500, 600, 700 with preconnect | `index.html` |
| NET-03b | Starry Night demo asset fetch (bundled URL) | `src/demos/starryNight.ts` |
| NET-03c | `fetch` of blob URLs for image decode | `src/stage/raster/mainImages.ts`, `src/persistence/reads.ts` |

No other backend exists. All project data stays in the browser.

## NET-04 Boot page

`index.html`:

- `lang="en"`, `color-scheme: light dark`, favicon `/logo.svg`, title `mappd`.
- Pre-paint background: `#f4f4f4` light, `#111111` dark (system or `data-theme`).
- An inline script reads `mappd:theme` and sets `data-theme` before paint.
- `harness.html` is the perf harness page and is not user-facing.

## LIB-01 Libraries

From `package.json`:

| ID | Package | Version | Use |
|---|---|---|---|
| LIB-01a | effect | ^4.1.6 | runtime, Schema, Layer, Stream, Queue |
| LIB-01b | @effect/ui | pkg.pr.new 22128c6 | Component, Command, Query, Mount, Subscription, UiSchema; `html`: Html, HtmlFiles, HtmlSubscription, BrowserHost |
| LIB-01c | @effect/ui-kit | pkg.pr.new 22128c6 | Menu, Select/makeSelect, VirtualList |
| LIB-01d | @effect/ui-devtools | pkg.pr.new 22128c6 | DevTools in dev builds only |
| LIB-01e | xlsx (SheetJS) | 0.20.3 from cdn.sheetjs.com | reads xlsx, xls, ods in the ingest worker; loaded on demand (`src/transfer/ingest/workbook.ts:53`) |
| LIB-01f | tailwindcss, @tailwindcss/vite | ^4.3.5 | styles |
| LIB-01g | vite | ^8.4.0 | dev server and build |
| LIB-01h | @cloudflare/vite-plugin, cf, @cloudflare/workers-types | 2.0.0-rc.7, 1.0.0-rc.6, ^5 | worker build and deploy |
| LIB-01i | @effect/tsgo | 0.76.0 | type check (`effect-tsgo tsrs`) |
| LIB-01j | vitest, @effect/vitest | ^5.1.2, ^4.1.6 | unit tests |
| LIB-01k | happy-dom, fake-indexeddb | ^21.0.4, ^6.2.8 | test DOM and IndexedDB |
| LIB-01l | playwright-core, @effect/platform-node | ^1.65.1, 4.1.6 | e2e runner |
| LIB-01m | Python (uv): `scripts/starry-night/paint.py` | | builds the demo asset; not shipped |

Zip, CRC32, SVG parse, XML escape, CSV, text decode and the binary codecs are in-house (`src/transfer/*`, `src/persistence/format/*`).

## WEB-01 Browser APIs

| ID | API | Use | Source |
|---|---|---|---|
| WEB-01a | IndexedDB | project storage (PER-02) | `src/persistence/service.ts`, `src/root.ts` |
| WEB-01b | Web Locks (`navigator.locks`) | project owner lease | `src/persistence/ownership.ts` |
| WEB-01c | BroadcastChannel `mappd` | tab hints (deferred by user) | `src/persistence/service.ts` |
| WEB-01d | localStorage | prefs (STA-05) | `src/App.ts`, `src/persistence/workspace.ts`, `src/stage/camera/cameraStore.ts`, `src/visit.ts` |
| WEB-01e | Worker (module) | raster worker, ingest worker | `src/stage/raster/port.ts`, `src/transfer/ingest/port.ts` |
| WEB-01f | OffscreenCanvas, Canvas 2D | tile render, text measure | `src/stage/raster/*`, `src/transfer/measure.ts` |
| WEB-01g | createImageBitmap | image decode and size | `src/stage/DrawStage.ts`, `src/stage/raster/*` |
| WEB-01h | EyeDropper | screen color pick | `src/components/panels/ColorPicker.ts` |
| WEB-01i | showSaveFilePicker | save and export | `src/stage/fileActions.ts` |
| WEB-01j | Clipboard events and `navigator.clipboard` read, write, writeText | copy, paste | `src/stage/input/clipboard.ts`, `src/stage/DrawStage.ts`, `src/components/names/NamesView.ts` |
| WEB-01k | requestAnimationFrame | frame loop, publisher, popovers, drags | several |
| WEB-01l | ResizeObserver, devicePixelRatio | stage size and DPR | `src/stage/stage.ts` |
| WEB-01m | matchMedia `(prefers-color-scheme: dark)` | stage theme follow | `src/stage/DrawStage.ts:245` |
| WEB-01n | Pointer Events, pointer capture | all drags | `src/stage/input/stageInput.ts`, `src/components/mounts.ts`, `ColorPicker.ts` |
| WEB-01o | CompressionStream, DecompressionStream (deflate-raw) | zip, demo data | `src/transfer/zip.ts`, `src/demos/starryNight.ts` |
| WEB-01p | crypto.subtle SHA-256 | asset hashes | `src/persistence/blobs.ts`, `src/transfer/projectFile.ts` |
| WEB-01q | TextDecoder (utf-8, utf-16, windows-1252) | file read | `src/transfer/*` |
| WEB-01r | visibilitychange, pagehide | flush saves, pause frames | `src/persistence/page.ts`, `src/stage/stage.ts`, `src/stage/DrawStage.ts` |
| WEB-01s | `<dialog>` element, Popover API (`popover="manual"`) | dialogs, menus | `src/App.ts:960`, `src/components/panels/LeftPanel.ts:681`, `ColorPicker.ts:378`, `keyOptions.ts:34`, `NamesView.ts:731` |
| WEB-01t | ARIA live regions | status text | `BottomStrip.ts`, `NamesView.ts`, `AssignKeys.ts`, `LeftPanel.ts`, `pointChip.ts` |
| WEB-01u | Drag and drop of files | open, import, insert | `src/stage/DrawStage.ts:274`, `NamesView.ts` |
| WEB-01v | `<input type=file>` | open and image pick | `src/stage/DrawStage.ts:88`, `HtmlFiles.pick` |
| WEB-01w | URL.createObjectURL | crop preview image | `src/stage/tools/cropper.ts` |
| WEB-01x | `navigator.webdriver` | skip ping and DevTools | `src/main.ts`, `src/visit.ts` |
| WEB-01y | `scheduler.yield` when present | yield in long installs and saves | `src/persistence/install.ts:12`, `src/persistence/service.ts`, `src/persistence/takeover.ts` |
| WEB-01z | `Intl.Collator` (numeric, base) | grid sort | `src/engine/gridView.ts` |

## TST-01 Unit tests

Vitest with two projects (`vite.config.ts`): `unit` (all `*.test.ts` except timing) and `timing` (`*.timing.test.ts`, run serially after unit). Counts are `it` and `test` calls found by grep.

| ID | File | Calls | Topics |
|---|---|---|---|
| TST-01 | `src/App.test.ts` | 3 | App story |
| TST-02 | `src/App.play.test.ts` | 1 | play test of the shell |
| TST-03 | `src/components/names/NamesView.play.test.ts` | 3 | names screen |
| TST-04 | `src/components/names/gridOps.test.ts` | 2 | grid ops |
| TST-05 | `src/components/panels/LeftPanel.play.test.ts` | 3 | element list |
| TST-06 | `src/domain/delimited.test.ts` | 2 | CSV and TSV parse |
| TST-07 | `src/domain/geometry.test.ts` | 4 | path bounds, transform, path hit |
| TST-08 | `src/domain/gridImport.test.ts` | 2 | merge by key |
| TST-09 | `src/domain/gridImport.timing.test.ts` | 1 | import at scale |
| TST-10 | `src/domain/names.test.ts` | 2 | name issues, free names |
| TST-11 | `src/domain/path/bezier.test.ts` | 5 | split, tight bounds, nearest point |
| TST-12 | `src/domain/path/pathEdit.test.ts` | 6 | topology, edits, random invariants |
| TST-13 | `src/domain/rotation.test.ts` | 5 | angles, transforms, canvas limits |
| TST-14 | `src/engine/bounds.test.ts` | 3 | canvas bounds |
| TST-15 | `src/engine/engine.test.ts` | 10 | engine core |
| TST-16 | `src/engine/gridEdits.test.ts` | 4 | grid edits, binding counters |
| TST-17 | `src/engine/gridEdits.timing.test.ts` | 1 | grid at scale |
| TST-18 | `src/engine/history.test.ts` | 3 | history bytes |
| TST-19 | `src/engine/indexes/indexes.test.ts` | 2 | indexes |
| TST-20 | `src/engine/interaction.test.ts` | 3 | copy names, settle before busy |
| TST-21 | `src/engine/keyAssign.test.ts` | 2 | assign keys |
| TST-22 | `src/engine/moves.test.ts` | 7 | large moves, deletes, replaces |
| TST-23 | `src/engine/nameEdits.test.ts` | 2 | fix names, loading names |
| TST-24 | `src/engine/nameEdits.timing.test.ts` | 1 | fix names at scale |
| TST-25 | `src/engine/pointMode.test.ts` | 8 | point mode exit, drags, commands |
| TST-26 | `src/engine/rotation.test.ts` | 4 | moves keep angle, turned picks, turn drag |
| TST-27 | `src/persistence/format/format.test.ts` | 7 | path payload, turned shapes in pages |
| TST-28 | `src/persistence/ownership.test.ts` | 2 | lock lease |
| TST-29 | `src/persistence/persistence.test.ts` | 9 | page codec, persistence |
| TST-30 | `src/persistence/project.test.ts` | 13 | project tabs, storage failures |
| TST-31 | `src/persistence/project.timing.test.ts` | 1 | tabs under load |
| TST-32 | `src/queries/views.test.ts` | 3 | panel views at 50k, selection summary, held box |
| TST-33 | `src/stage/camera/contentBounds.test.ts` | 1 | content bounds |
| TST-34 | `src/stage/compose/layers.test.ts` | 4 | selection layer cover |
| TST-35 | `src/stage/compose/tiles.test.ts` | 2 | tile staleness, trim |
| TST-36 | `src/stage/input/clipboard.test.ts` | 6 | clip codec |
| TST-37 | `src/stage/raster/assetFeed.test.ts` | 1 | asset feed |
| TST-38 | `src/stage/raster/port.test.ts` | 1 | raster port |
| TST-39 | `src/stage/raster/raster.test.ts` | 1 | raster images |
| TST-40 | `src/stage/raster/scene.test.ts` | 1 | scene patches |
| TST-41 | `src/stage/stage.test.ts` | 2 | raster scene, worker copy |
| TST-42 | `src/stage/tools/pen.test.ts` | 5 | pen finish, draft history, draw tools |
| TST-43 | `src/transfer/csvExport.test.ts` | 1 | CSV export |
| TST-44 | `src/transfer/ingest/ingest.test.ts` | 5 | text decode, ingest |
| TST-45 | `src/transfer/projectFile.test.ts` | 5 | project file |
| TST-46 | `src/transfer/svg.test.ts` | 4 | mappd SVG |

## TST-02 End-to-end

`scripts/e2e/main.ts` runs Playwright against a local server (`scripts/e2e/server.ts`). Suites:

- `perf`, `points`, `render`, `transfer` (`scripts/e2e/harness/*`) drive `harness.html`.
- `app` (`scripts/e2e/app/*`): clipboard, file-menu, interaction, list-drag, names, panel, points, projects, race, release, scale, shell, text-edge, turn-tab, ui.

Port note: the e2e checks name app behaviors worth turning into native tests. They are not user-facing.
