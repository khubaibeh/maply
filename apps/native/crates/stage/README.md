# mappd-stage

`mappd-stage` is the canvas view of the native app. It is a rune widget on top of `mappd-raster`, `mappd-model` and the engine contract.

The stage does these jobs:

- It mirrors the document into raster items and syncs on engine change notices.
- It owns the camera math: pan, zoom, fit, zoom to selection, limits and the per-project camera save.
- It shows raster tiles as image layers, with the web compositor choice, the overview, paced uploads and the lifted layer.
- It handles wheel, pinch, space-drag, middle-drag and the zoom keys with the web speeds and steps.
- It decodes image assets into RGBA with the `image` crate.
- It falls back to one worker when the pool fails, and stops when that worker fails too.

## API

| Item | Use |
| --- | --- |
| `Stage::new(port, assets, look)` | Make a stage. `Port::renderer()` gives the real pool. `assets` is an optional `Box<dyn AssetSource>`. |
| `Stage::poll(engine, changes, now, store) -> Polled` | Run one frame: sync, receive, pump, request, compose, save. `Polled.wake` asks for the next frame. |
| `Stage::frame() -> &Frame` | The composed frame: paper rect, paper fill, pictures and the shown mode. |
| `Stage::set_viewport(w, h, dpr)` | Set the size in device pixels and the scale. The camera stays. |
| `Stage::layout(engine, w, h, dpr, window)` | The view calls it from layout with the window size. A new window size counts as `Resize::Window`, other size changes as `Resize::Layout`. |
| `Stage::resize(engine, w, h, dpr, Resize)` | Set the size. A window resize refits a fitted view and keeps the center of any other view. A layout resize keeps the camera. |
| `Stage::set_look(Look)` | Set the stage colors. `Look::of(&Theme)` maps a theme. |
| `Stage::set_project(store, Option<String>)` | Name the project for the camera save. A change flushes the old camera. |
| `Stage::restore_camera(engine, store) -> bool` | Load the saved camera for the project. |
| `fit`, `fit_selection` | Fit the world or the selection. Like the web, they move the camera with no clamp. |
| `zoom_step`, `zoom_to`, `zoom_by`, `zoom_around`, `pan_by`, `move_view` | Camera moves. All clamp to the canvas frame plus the content bounds. |
| `wheel`, `magnify`, `key`, `key_up`, `grab`, `drag_to`, `release` | Input entry points. `view()` wires them. |
| `is_settled()` | True when the mirror is idle, no work is in flight and the frame is exact. |
| `take_notices() -> Vec<String>` | Image and worker notices for the app toast. |
| `view(host, window, overlays) -> El` | The rune element tree for the stage. `window` is `cx.window_size()`. |
| `trait StageHost` | The app state gives `stage()`, `stage_parts()`, and may give `tool_drag()` and `tool_cursor()`. |

Modules:

- `camera`: `View`, the zoom ladder, wheel factors, `zoom_at`, `clamp_view`, `fit_rect`, `same_view`, `edge_pan` and `zoom_label`.
- `mapping`: `item_of` and `shape_rect` map model elements to raster items and boxes.
- `bounds`: `ContentBounds` keeps the content box and asks for a rescan when an edge moves in.
- `mirror`: `Mirror` diffs the paint order, makes raster changes and pumps chunked applies.
- `port`: `Port` wraps a `Backend` and owns the pool fallback.
- `compose`: `choose_composition` and `layer_offset`.
- `images`: `decode`, `read_asset`, `Loader` and the notices.
- `saver`: `CameraSaver`, `CameraStore`, `parse_camera` and the camera key.
- `look`: `Look` and the dot and checker patterns.
- `input`: `view_key`, `magnify_factor` and the input methods on `Stage`.
- `view`: `view()` and `StageHost`.

## Embedding in mappd-app

1. Add a `stage: Stage` field to `App`. Build it with `Stage::new(Port::renderer(), assets, Look::of(theme))`.
2. Implement `StageHost` for `App`. `stage_parts()` returns `(&mut self.stage, self.engine.as_mut())`.
3. In `shell::poll`, take the engine changes once. Pass them to `stage.poll(engine, changes, now, prefs)`. Call `tx.wake_after(wake)` when `Polled.wake` is set.
4. Call `set_look(Look::of(theme))` when the theme changes.
5. Call `set_project` and `restore_camera` when a project opens.
6. Replace the body of `crates/app/src/stage.rs` with `mappd_stage::view::view(app, overlays)`.
7. Show `take_notices()` in the toast area.

The example `examples/stage-snap.rs` follows these steps with the fake engine.

## Seams

| Seam | Owner | Hook |
| --- | --- | --- |
| Selection overlays and hit tests | A-04 | `set_selection(revision, ids)`, the `overlays` list of `view()`, `engine.pick_at` and `query_rect`. |
| Tools and cursors | A-06, A-11 | `StageHost::tool_drag` gets primary drags when no pan runs. `StageHost::tool_cursor` sets the cursor. |
| Gesture preview | A-06 | `set_gesture(Gesture { transform, shown })`, `hold_move(dx, dy)` and `hold_live(engine)`. |
| Text editor | STG-09 | `set_text_editing(bool)` and `set_edited(Option<ElementId>)`. |
| Point overlays | STG-08 | The `overlays` list. `engine.points().active` turns the lift off. |
| Drop and clipboard | STG-14, STG-15 | `AssetSource` for image bytes. `View::to_world` maps a drop point. |
| Canvas edits | inspector | `set_canvas_preview(Option<Canvas>)`. |
| Hand tool | A-06 | `set_hand(bool)` makes primary drags pan. |

## Web to Rust

| Web | Rust |
| --- | --- |
| `stage/camera/*` (ladder, wheel, clamp, fit) | `camera` |
| `stage/stage.ts` `moveView`, `zoomAround`, `fit` | `Stage::move_view`, `zoom_around`, `fit` |
| camera store save (500 ms) | `saver::CameraSaver` |
| content bounds `grow`, `leavesEdge` | `bounds::ContentBounds` |
| `raster/mirror.ts` | `mirror::Mirror` |
| `raster/workerSync.ts` | `Stage::poll`, `request_tiles`, `receive` |
| `raster/port.ts` | `port::Port` |
| `compose/compose.ts` `chooseComposition`, `layerOffset` | `compose` |
| `compose/tiles.ts` `shiftBoxes` | `Mirror::sync` with `Damage::shifted` |
| `stage/assets.ts` | `images` and the stage asset feed |
| `input` wheel, pinch, keys | `input` |
| `DrawStage.ts` background, dots, paper, dim, edge | `view` and `look` |

## Web rules that this crate ports

- The mirror takes its target revision from `engine.stamp().revision`. A reset starts at revision 0 and ends at the engine revision.
- Shift plus a vertical wheel with no horizontal delta pans sideways.
- Puts go in chunks of 2000 and moved ids in chunks of 20000. Middle chunks carry `Chunk::More` and the base revision. The last chunk carries `Chunk::Last` and the target revision.
- `Damage::shifted` applies only to a pure move of more than `BOX_LIMIT` items with no canvas change. Other edits use `Damage::of_changes`.
- The overview refreshes at most every 500 ms. An empty overview marks its revision, and the stage does not ask again for that revision.
- A landed image marks every tile stale and clears the request map.
- Tile requests go in batches of `PER_JOB` while fewer than `IN_FLIGHT` jobs are in flight, as in the web.
- A pool failure makes a one-worker backend and resyncs. A second failure stops drawing and shows the notice.

## Tests and snaps

- `cargo test -p mappd-stage` runs camera, input, mapping, bounds, mirror, port, compose, image, saver and pacing tests. It also runs a starry-night settle timing.
- `cargo run -p mappd-stage --example stage-snap -- --snap <file>.png --scene <scene> --settle` renders a scene headless. The scenes are `fit-light`, `fit-dark`, `zoom1-light` and `zoom1-dark`.
- The snaps are not in git, because each one weighs 2 to 4 MB. Run the example to make them again.

## Gaps

- The split compose for the text editor (`composeSplit`) does not exist yet.
- `hold_live` needs engine change sets to run by itself. It is a seam for now.
- The cover uses the stage color on a clear paper, not the checker.
- Live previews that are not moves need `Gesture.shown`.
- Each doc change diffs the whole paint order, because the contract has no element deltas.
- `Damage::shifted` uses paint bounds for the pad and no extra margin.
- The stop notice says "Reload the page", like the web.
- The one-worker fallback runs on a thread, not on the main thread.
- The numpad and key-code digit shortcuts are missing, because rune gives text keys.
