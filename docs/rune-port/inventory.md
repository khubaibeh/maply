# mappd web app inventory for the rune port

This index covers `apps/web` at commit `979feba`. It guides a 1-1 port of the web app to a native Rust app on rune. Detail lives in `inventory/<area>.md`. Every item has a stable ID and a `path:line` source.

## Layout

| File | Covers | IDs |
|---|---|---|
| [inventory/screens.md](inventory/screens.md) | screens, views, dialogs, menus, toasts, empty and error states, panels, names screen | SCR-01..26k, KEY-N01..N16, KEY-SEARCH, CMP-40 |
| [inventory/components.md](inventory/components.md) | shared UI parts with props, looks and states | CMP-01..20 |
| [inventory/tokens.md](inventory/tokens.md) | design tokens with light and dark values, type, spacing, radii, shadows, z-index, motion, breakpoints, icons, assets | TOK-01..199 |
| [inventory/domain.md](inventory/domain.md) | data types, names, grid, order keys, geometry, rotation, paths, bezier | DOM-01..15 |
| [inventory/engine.md](inventory/engine.md) | engine core, errors, topics, slices, selection, gestures, commands, history, point editor, indexes | ENG-01..13 |
| [inventory/stage.md](inventory/stage.md) | canvas render, camera, input, gestures, cursors, tools, pen, point edit input, overlays, clipboard, drop | STG-01..15, GES-01..20, CUR-01..18 |
| [inventory/shortcuts.md](inventory/shortcuts.md) | key routing, global shortcuts, Esc order, help groups | KEY-00..42 |
| [inventory/state.md](inventory/state.md) | state layers, message loop, undo, selection, prefs, tabs, read-only | STA-01..08 |
| [inventory/persistence.md](inventory/persistence.md) | storage backends, IndexedDB schema, binary formats, saves, tabs, blobs, files, SVG, CSV, ingest | PER-01..13, IO-01..07 |
| [inventory/services.md](inventory/services.md) | Effect services, layers, commands, queries | SVC-01..06 |
| [inventory/flows.md](inventory/flows.md) | user flows with edge and error paths, UI message texts | FLW-01..16, TXT-01..04 |
| [inventory/platform.md](inventory/platform.md) | worker and Cloudflare config, libraries, browser APIs, tests | NET-01..04, LIB-01, WEB-01, TST-01..02 |

## Counts

Distinct IDs found across the area files:

| Prefix | Count | Prefix | Count |
|---|---|---|---|
| SCR | 45 | ENG | 23 |
| CMP | 25 | STG | 30 |
| TOK | 143 | GES | 20 |
| KEY | 60 | CUR | 15 (CUR-15..18 share one row) |
| DOM | 15 | SVC | 51 |
| PER | 13 | STA | 8 |
| IO | 8 | NET | 7 |
| FLW | 17 | LIB | 14 |
| TXT | 4 | WEB | 27 |
| TST | 46 | | |

Counts include lettered sub-items (for example SCR-26a, SVC-03k).

## Hard to port

- UI model. The app uses `@effect/ui` model, update and view with Command and Query services (SVC-03, SVC-04). Commands in `switch` mode cancel older runs. Queries follow engine topic masks once per frame (ENG-03, ENG-04).
- Renderer. Tiles of 512 px render in a worker on OffscreenCanvas, with scale buckets, a byte budget and a lifted selection layer (STG-13). Text uses Canvas 2D measure with `system-ui`, while the chrome uses Inter (TOK-100).
- Storage. IndexedDB holds a custom binary page format with path chunks (PER-05, PER-06). Tabs share one project through Web Locks, BroadcastChannel hints and polling (PER-07..09). The user chose a single-instance app for now, so these items are deferred by user (A-18).
- Cursors. Cursors are SVG data URLs with hotspots and fallbacks, and resize cursors turn with the shape (STG-05).
- Clipboard. The clip has a custom MIME, an HTML fallback and base64 assets, with version rules (STG-14).
- Browser-only APIs: EyeDropper, `showSaveFilePicker`, Popover, `<dialog>`, ARIA live regions (WEB-01).
- Sheet import uses SheetJS for xlsx, xls and ods (LIB-01e, IO-05).
- Tooltip timing, popover placement and roving focus live in DOM code (SCR-16, SCR-18).
- Tokens use `color-mix` and gradients in CSS. Some values are mixes, not flat hex (TOK-10..89).

## Accepted departures

- Too-small screen (TOK-144). The native window has `window::MIN_SIZE` 1100 × 660, so it never gets small enough to need that screen.

## Unresolved

- `apps/web/docs/*.md` (README, app, engine, persistence, stage, tabs, transfer) hold the authors' own notes. This survey works from source and did not read them.
- `scripts/e2e/*` checks appear by suite name only (TST-02), not check by check.
- Test counts in TST-01 come from a grep of `it` and `test` calls and may miss loops.
- `harness/*` and `harness.html` are listed as not user-facing and are not described.
- The Starry Night build script (`scripts/starry-night/paint.py`) is listed but not described; only its output format is (IO-07).

## File coverage

Every file under `apps/web/src` maps to an area file or is marked not user-facing.

| File | Where |
|---|---|
| `App.play.test.ts` | not user-facing (test, platform.md TST-01) |
| `App.test.ts` | not user-facing (test, platform.md TST-01) |
| `App.ts` | screens.md SCR-01..13, services.md SVC-03, state.md, shortcuts.md KEY-00 |
| `app.css` | tokens.md |
| `components/BottomStrip.ts` | screens.md SCR-15 |
| `components/Icon.ts` | components.md CMP-05 |
| `components/KeyChips.ts` | components.md CMP-04a |
| `components/MenuSelect.ts` | components.md CMP-11 |
| `components/StageMenu.ts` | screens.md SCR-17 |
| `components/Tips.ts` | screens.md SCR-16, components.md CMP-20 |
| `components/TopStrip.ts` | screens.md SCR-14 |
| `components/brand.ts` | components.md CMP-19, screens.md SCR-14 |
| `components/engineAction.ts` | services.md SVC-02d, engine.md ENG-08 |
| `components/menuIcons.ts` | components.md CMP-05a |
| `components/mounts.ts` | screens.md SCR-18 |
| `components/names/ImportDialog.ts` | screens.md SCR-26j |
| `components/names/NamesView.play.test.ts` | not user-facing (test, platform.md TST-01) |
| `components/names/NamesView.ts` | screens.md SCR-26 |
| `components/names/gridKeys.ts` | screens.md SCR-26h |
| `components/names/gridOps.test.ts` | not user-facing (test, platform.md TST-01) |
| `components/names/gridOps.ts` | screens.md SCR-26i |
| `components/names/importCommands.ts` | screens.md SCR-26j, services.md SVC-03v |
| `components/panels/AssignKeys.ts` | screens.md SCR-25 |
| `components/panels/ColorPicker.ts` | screens.md SCR-24 |
| `components/panels/Field.ts` | screens.md CMP-40 |
| `components/panels/LeftPanel.play.test.ts` | not user-facing (test, platform.md TST-01) |
| `components/panels/LeftPanel.ts` | screens.md SCR-20 |
| `components/panels/RightPanel.ts` | screens.md SCR-23 |
| `components/panels/color.ts` | screens.md SCR-24 |
| `components/panels/keyOptions.ts` | screens.md SCR-22 |
| `components/panels/kinds.ts` | screens.md SCR-20, SCR-23 (kind icons and labels) |
| `components/panels/rowDrag.ts` | screens.md SCR-21 |
| `components/panels/rowMenu.ts` | screens.md SCR-20 (row menu styles) |
| `components/projects/ProjectsDialog.ts` | screens.md SCR-19 |
| `components/projects/projects.ts` | screens.md SCR-14, SCR-19 |
| `components/shortcuts.ts` | shortcuts.md KEY-01..40 |
| `demos/starry-night.bin` | persistence.md IO-07 (asset) |
| `demos/starryNight.ts` | persistence.md IO-07 |
| `domain/bounds.ts` | domain.md |
| `domain/delimited.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/delimited.ts` | domain.md |
| `domain/demo.ts` | domain.md |
| `domain/geometry.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/geometry.ts` | domain.md |
| `domain/grid.ts` | domain.md |
| `domain/gridImport.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/gridImport.timing.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/gridImport.ts` | domain.md |
| `domain/model.ts` | domain.md |
| `domain/names.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/names.ts` | domain.md |
| `domain/order.ts` | domain.md |
| `domain/path/bezier.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/path/bezier.ts` | domain.md DOM-12..14 |
| `domain/path/path.ts` | domain.md DOM-12..14 |
| `domain/path/pathEdit.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/path/pathEdit.ts` | domain.md DOM-12..14 |
| `domain/path/pathNodes.ts` | domain.md DOM-12..14 |
| `domain/path/pathRepair.ts` | domain.md DOM-12..14 |
| `domain/path/pathShape.ts` | domain.md DOM-12..14 |
| `domain/reading.ts` | domain.md |
| `domain/rotation.test.ts` | not user-facing (test, platform.md TST-01) |
| `domain/rotation.ts` | domain.md |
| `engine/access.ts` | engine.md ENG-01 |
| `engine/actions.ts` | engine.md ENG-08 |
| `engine/bounds.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/commands.ts` | engine.md ENG-02 |
| `engine/document.ts` | engine.md ENG-13, domain.md DOM-01 |
| `engine/edits.ts` | engine.md ENG-08 |
| `engine/engine.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/engine.ts` | engine.md ENG-01 |
| `engine/gridEdits.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/gridEdits.timing.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/gridEdits.ts` | engine.md ENG-12 |
| `engine/gridView.ts` | engine.md ENG-12 |
| `engine/history.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/history.ts` | engine.md ENG-09 |
| `engine/indexes/flatTree.ts` | engine.md ENG-11 |
| `engine/indexes/heap.ts` | engine.md ENG-11 |
| `engine/indexes/indexCore.ts` | engine.md ENG-11 |
| `engine/indexes/indexes.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/indexes/indexes.ts` | engine.md ENG-11 |
| `engine/indexes/spatial.ts` | engine.md ENG-11 |
| `engine/interaction.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/keyAssign.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/keyAssign.ts` | engine.md ENG-12 |
| `engine/moves.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/nameEdits.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/nameEdits.timing.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/nameEdits.ts` | engine.md ENG-12 |
| `engine/pointMode.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/points.ts` | engine.md ENG-10 |
| `engine/prepare.ts` | engine.md ENG-01 (prepare and install) |
| `engine/projections.ts` | engine.md ENG-05 |
| `engine/publisher.ts` | engine.md ENG-04 |
| `engine/rotation.test.ts` | not user-facing (test, platform.md TST-01) |
| `engine/service.ts` | services.md SVC-02c |
| `engine/session.ts` | engine.md ENG-06, ENG-07 |
| `engine/steps.ts` | engine.md ENG-07 |
| `engine/testing.ts` | not user-facing (test helper) |
| `engine/topics.ts` | engine.md ENG-03 |
| `harness/bridge.ts` | not user-facing (perf harness page) |
| `harness/contract.ts` | not user-facing (perf harness page) |
| `harness/handlers.ts` | not user-facing (perf harness page) |
| `harness/harness.ts` | not user-facing (perf harness page) |
| `harness/recorders.ts` | not user-facing (perf harness page) |
| `harness/stages.ts` | not user-facing (perf harness page) |
| `harness/transfer.ts` | not user-facing (perf harness page) |
| `main.ts` | screens.md SCR-01, services.md SVC-01 |
| `persistence/blobs.ts` | persistence.md PER-01..12 |
| `persistence/catalog.ts` | persistence.md PER-01..12 |
| `persistence/follow.ts` | persistence.md PER-01..12 |
| `persistence/follower.ts` | persistence.md PER-01..12 |
| `persistence/format/codec.ts` | persistence.md PER-02, PER-05, PER-06 |
| `persistence/format/format.test.ts` | not user-facing (test, platform.md TST-01) |
| `persistence/format/locator.ts` | persistence.md PER-02, PER-05, PER-06 |
| `persistence/format/records.ts` | persistence.md PER-02, PER-05, PER-06 |
| `persistence/install.ts` | persistence.md PER-01..12 |
| `persistence/ownership.test.ts` | not user-facing (test, platform.md TST-01) |
| `persistence/ownership.ts` | persistence.md PER-01..12 |
| `persistence/page.ts` | persistence.md PER-01..12 |
| `persistence/persistence.test.ts` | not user-facing (test, platform.md TST-01) |
| `persistence/project.test.ts` | not user-facing (test, platform.md TST-01) |
| `persistence/project.timing.test.ts` | not user-facing (test, platform.md TST-01) |
| `persistence/reads.ts` | persistence.md PER-01..12 |
| `persistence/saves.ts` | persistence.md PER-01..12 |
| `persistence/scheduler.ts` | persistence.md PER-01..12 |
| `persistence/service.ts` | persistence.md PER-01..12 |
| `persistence/state.ts` | persistence.md PER-01..12 |
| `persistence/takeover.ts` | persistence.md PER-01..12 |
| `persistence/testing.ts` | not user-facing (test helper) |
| `persistence/workspace.ts` | persistence.md PER-01..12 |
| `queries/views.test.ts` | not user-facing (test, platform.md TST-01) |
| `queries/views.ts` | services.md SVC-04, state.md |
| `root.ts` | screens.md SCR-01, services.md SVC-01 |
| `stage/DrawStage.ts` | stage.md STG-02, STG-14, STG-15 |
| `stage/assets.ts` | stage.md STG-13 (asset source) |
| `stage/camera/camera.ts` | stage.md STG-03 |
| `stage/camera/cameraStore.ts` | stage.md STG-03 |
| `stage/camera/contentBounds.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/camera/contentBounds.ts` | stage.md STG-03 (content box for fit) |
| `stage/compose/layers.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/compose/layers.ts` | stage.md STG-13 |
| `stage/compose/painter.ts` | stage.md STG-13 |
| `stage/compose/tiles.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/compose/tiles.ts` | stage.md STG-13 |
| `stage/cursors/all-scroll.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/arrow-hor.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/arrow-out-1.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/arrow-out-2.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/arrow-vert.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/cursor-plus.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/cursor-text.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/cursor.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/cursors.ts` | stage.md STG-05 |
| `stage/cursors/hand-grabbing.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/hand.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/pen-nib.svg` | stage.md STG-05 (cursor art) |
| `stage/cursors/turn.svg` | stage.md STG-05 (cursor art) |
| `stage/fileActions.ts` | stage.md STG-15, flows.md FLW-13 |
| `stage/input/clipboard.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/input/clipboard.ts` | stage.md STG-14 |
| `stage/input/pointer.ts` | stage.md STG-01, services.md SVC-02e |
| `stage/input/stageInput.ts` | stage.md STG-04 |
| `stage/overlays/emptyHint.ts` | stage.md STG-11 |
| `stage/overlays/frameLabel.ts` | stage.md STG-11 |
| `stage/overlays/overlay.ts` | stage.md STG-11 |
| `stage/points/pointChip.ts` | stage.md STG-08 |
| `stage/points/pointInput.ts` | stage.md STG-08 |
| `stage/points/pointOverlay.ts` | stage.md STG-08 |
| `stage/raster/assetFeed.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/raster/assetFeed.ts` | stage.md STG-13 |
| `stage/raster/draw.ts` | stage.md STG-13 |
| `stage/raster/mainImages.ts` | stage.md STG-13 |
| `stage/raster/mirror.ts` | stage.md STG-13 |
| `stage/raster/port.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/raster/port.ts` | stage.md STG-13 |
| `stage/raster/protocol.ts` | stage.md STG-13 |
| `stage/raster/raster.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/raster/raster.ts` | stage.md STG-13 |
| `stage/raster/raster.worker.ts` | stage.md STG-13 |
| `stage/raster/scene.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/raster/scene.ts` | stage.md STG-13 |
| `stage/raster/workerSync.ts` | stage.md STG-13 |
| `stage/stage.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/stage.ts` | stage.md STG-01, STG-12, STG-13 |
| `stage/tools/cropper.ts` | stage.md STG-10 |
| `stage/tools/imagePlace.ts` | stage.md STG-06 |
| `stage/tools/pen.test.ts` | not user-facing (test, platform.md TST-01) |
| `stage/tools/pen.ts` | stage.md STG-07 |
| `stage/tools/penBar.ts` | stage.md STG-07 |
| `stage/tools/textEditor.ts` | stage.md STG-09 |
| `stage/tools/tools.ts` | stage.md STG-06 |
| `tailwind.css` | tokens.md |
| `transfer/csvExport.test.ts` | not user-facing (test, platform.md TST-01) |
| `transfer/csvExport.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/imageHeader.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/ingest/decode.ts` | persistence.md IO-05 |
| `transfer/ingest/ingest.test.ts` | not user-facing (test, platform.md TST-01) |
| `transfer/ingest/ingest.ts` | persistence.md IO-05 |
| `transfer/ingest/ingest.worker.ts` | persistence.md IO-05 |
| `transfer/ingest/port.ts` | persistence.md IO-05 |
| `transfer/ingest/workbook.ts` | persistence.md IO-05 |
| `transfer/measure.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/openFile.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/projectFile.test.ts` | not user-facing (test, platform.md TST-01) |
| `transfer/projectFile.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/shape.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/svg.test.ts` | not user-facing (test, platform.md TST-01) |
| `transfer/svgExport.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/svgFormat.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/svgImport.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/xml.ts` | persistence.md IO-01..06, PER-13 |
| `transfer/zip.ts` | persistence.md IO-01..06, PER-13 |
| `ui/focus.ts` | stage.md STG-04 (focus without scroll or ring) |
| `ui/inputKind.ts` | shortcuts.md KEY-00, tokens.md TOK-02 |
| `ui/keys.ts` | shortcuts.md KEY-00, KEY-42 |
| `ui/styles.ts` | components.md, tokens.md |
| `ui/text.ts` | flows.md TXT-01..04 |
| `visit.ts` | platform.md NET-02 (deferred by user) |

Files outside `src`:

| File | Where |
|---|---|
| `index.html` | platform.md NET-04 |
| `harness.html` | not user-facing |
| `public/logo.svg` | tokens.md TOK-190..199 |
| `worker/index.ts` | platform.md NET-01 (deferred by user) |
| `cloudflare.config.ts` | platform.md NET-01 (deferred by user) |
| `vite.config.ts` | platform.md TST-01 |
| `package.json` | platform.md LIB-01 |
| `scripts/e2e/*` | platform.md TST-02, not user-facing |
| `scripts/starry-night/*` | persistence.md IO-07, not user-facing |
| `docs/*` | authors' notes, not read |

## Port checklist

Each area fits one IC session. Areas marked **scaffold** belong to the scaffold and come first. Dependencies name other area IDs.

| ID | Area | Covers | Key files | Depends on |
|---|---|---|---|---|
| F-01 | Theme and tokens (**scaffold**) | TOK-01..199, STA-05 theme key, NET-04 pre-paint colors | `src/tailwind.css`, `src/app.css`, `src/ui/styles.ts`, `index.html` | none |
| F-02 | Data types (**scaffold**) | DOM-01, DOM-02, DOM-07, DOM-12, IO-02 | `src/domain/model.ts`, `src/domain/order.ts`, `src/domain/path/path.ts`, `src/transfer/shape.ts` | none |
| F-03 | Document model and engine core (**scaffold**) | ENG-01..05, ENG-09, ENG-13, STA-01..04, SVC-02c | `src/engine/engine.ts`, `document.ts`, `history.ts`, `topics.ts`, `publisher.ts`, `projections.ts`, `access.ts`, `commands.ts` | F-02 |
| F-04 | Persistence core (**scaffold**) | PER-01..06, PER-10, PER-12, SVC-02a, SVC-02b | `src/persistence/service.ts`, `saves.ts`, `scheduler.ts`, `reads.ts`, `format/*`, `blobs.ts` | F-02, F-03 |
| A-01 | UI kit | CMP-01..20, CMP-40, SCR-16, SCR-18 | `src/ui/styles.ts`, `src/components/Icon.ts`, `KeyChips.ts`, `MenuSelect.ts`, `Tips.ts`, `mounts.ts`, `brand.ts` | F-01 |
| A-02 | App shell, toasts and covers | SCR-01..04, SCR-08, SCR-09, SCR-11, SCR-14, SCR-15, STA-02, STA-07, STA-08, SVC-01, SVC-03, FLW-01, FLW-09, FLW-16, TXT-03 | `src/App.ts`, `src/root.ts`, `src/main.ts`, `src/components/TopStrip.ts`, `BottomStrip.ts`, `src/queries/views.ts` | A-01, F-03, F-04 |
| A-03 | Canvas view and camera | STG-01, STG-03, STG-12, STG-13, GES-14..17, FLW-15 | `src/stage/stage.ts`, `camera/*`, `raster/*`, `compose/*` | F-03, F-01 |
| A-04 | Selection, hit tests, indexes and snapping | ENG-06, ENG-07, ENG-11, DOM-10, DOM-11, GES-01..08, STG-04, STG-11 | `src/engine/session.ts`, `steps.ts`, `indexes/*`, `src/domain/geometry.ts`, `bounds.ts`, `src/stage/input/stageInput.ts`, `overlays/overlay.ts` | A-03 |
| A-05 | Edits: move, resize, rotate, align, order, duplicate, delete, lock, hide | ENG-08, DOM-09, FLW-03, KEY-09..28 | `src/engine/edits.ts`, `actions.ts`, `src/domain/rotation.ts` | A-04 |
| A-06 | Create tools and text editor | STG-06, STG-09, FLW-02, FLW-04, IO-06 | `src/stage/tools/tools.ts`, `textEditor.ts`, `imagePlace.ts`, `src/transfer/imageHeader.ts` | A-04 |
| A-07 | Pen tool | STG-07, DOM-13, FLW-05 | `src/stage/tools/pen.ts`, `penBar.ts`, `src/domain/path/bezier.ts`, `pathShape.ts` | A-06 |
| A-08 | Point editing | ENG-10, STG-08, DOM-14, TXT-01, SCR-07, SCR-23d, FLW-06 | `src/engine/points.ts`, `src/stage/points/*`, `src/domain/path/pathEdit.ts`, `pathNodes.ts`, `pathRepair.ts` | A-07 |
| A-09 | Images: crop and replace | STG-10, SCR-05, FLW-07, PER-10 | `src/stage/tools/cropper.ts`, `src/stage/DrawStage.ts`, `raster/mainImages.ts`, `raster/assetFeed.ts` | A-06, F-04 |
| A-10 | Clipboard and drop | STG-14, STG-15, FLW-08 | `src/stage/input/clipboard.ts`, `src/stage/DrawStage.ts` | A-06, A-09 |
| A-11 | Cursors, shortcuts, tool rail and help | STG-05, CUR-01..18, KEY-00..42, SCR-10, SCR-13 | `src/stage/cursors/*`, `src/components/shortcuts.ts`, `src/ui/keys.ts`, `src/ui/inputKind.ts`, `src/App.ts` | A-02, A-05 |
| A-12 | Context menu and selection bar | SCR-06, SCR-17, GES-19 | `src/components/StageMenu.ts`, `src/components/menuIcons.ts`, `src/App.ts` | A-05, A-01 |
| A-13 | Elements list panel | SCR-20, SCR-21, SCR-22, ENG-05 rows, SVC-04e | `src/components/panels/LeftPanel.ts`, `rowDrag.ts`, `rowMenu.ts`, `keyOptions.ts`, `kinds.ts` | A-01, F-03 |
| A-14 | Properties panel and color picker | SCR-23, SCR-24, CMP-40, WEB-01h | `src/components/panels/RightPanel.ts`, `Field.ts`, `ColorPicker.ts`, `color.ts` | A-05, A-01 |
| A-15 | Names, fix names and key assign | DOM-03, ENG-12, SCR-25, FLW-14 | `src/domain/names.ts`, `src/engine/nameEdits.ts`, `keyAssign.ts`, `src/components/panels/AssignKeys.ts` | A-13 |
| A-16 | Names screen grid | SCR-26a..i, SCR-26k, DOM-04, DOM-08, KEY-N01..N16 | `src/components/names/NamesView.ts`, `gridKeys.ts`, `gridOps.ts`, `src/engine/gridView.ts`, `gridEdits.ts`, `src/domain/grid.ts`, `reading.ts` | A-15 |
| A-17 | Grid import and sheet ingest | SCR-26j, DOM-05, DOM-06, IO-04, IO-05, LIB-01e | `src/components/names/ImportDialog.ts`, `importCommands.ts`, `src/domain/gridImport.ts`, `delimited.ts`, `src/transfer/ingest/*` | A-16 |
| A-18 | Tabs: ownership, follow and take over (deferred by user: single instance for now) | PER-07, PER-08, PER-09, FLW-10, STA-06 | `src/persistence/ownership.ts`, `takeover.ts`, `follow.ts`, `follower.ts`, `state.ts`, `page.ts` | F-04, A-02 |
| A-19 | Projects, workspace and demos | PER-11, SCR-19, IO-07, DOM-15, FLW-11 | `src/persistence/catalog.ts`, `workspace.ts`, `install.ts`, `src/components/projects/*`, `src/demos/*`, `src/domain/demo.ts` | F-04, A-02 |
| A-20 | Project file and zip | IO-01, PER-13, FLW-12 | `src/transfer/projectFile.ts`, `zip.ts`, `openFile.ts`, `src/stage/fileActions.ts` | F-04, A-19 |
| A-21 | SVG export and import, export dialog, CSV export | IO-03, IO-04, SCR-12, FLW-13, TXT-04 | `src/transfer/svgExport.ts`, `svgImport.ts`, `svgFormat.ts`, `xml.ts`, `csvExport.ts`, `measure.ts` | A-20, A-15 |
| A-22 | Visit ping (deferred by user: left out for good) | NET-01, NET-02 | `src/visit.ts`, `worker/index.ts` | A-02 |
| A-23 | Test port | TST-01, TST-02 | `src/**/*.test.ts`, `scripts/e2e/*` | each area it tests |
