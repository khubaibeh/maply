# Stage

The stage draws the project and owns the frame. A worker draws the pixels, and the main thread only puts finished pixels on screen. No frame may wait for a full redraw.

## Files

Paths are under `src/stage`.

| File | Holds |
| --- | --- |
| `stage.ts` | `Stage`: mount, listeners, camera, layer plans and the frame loop |
| `input/stageInput.ts` | `StageInput`: pointer, keyboard, wheel, text, crop, paste, canvas resize and context menu routing. `Stage` registers the listeners and hands each event to it. `DrawStage` calls its commands through `stage.input` |
| `raster/workerSync.ts` | `WorkerSync`: the port, the mirror, the asset feed, the pump, tile, index, snap and overview requests, and worker messages. It reaches `Stage` through `SyncHost` |
| `DrawStage.ts` | The Effect UI mount for `Stage`. Its scope owns the listeners and a `FiberSet` runtime for image picks, blob stores, pastes and frame waits |
| `compose/layers.ts` | The layer plan and the compose choice, as pure functions |
| `compose/tiles.ts` | Tile keys, tiles, the tile cache and its limits |
| `compose/painter.ts` | Paint plans over tiles and the overview |
| `raster/port.ts`, `raster/protocol.ts` | The worker port and its messages |
| `raster/raster.ts`, `raster/raster.worker.ts`, `raster/scene.ts` | The worker side: the scene and tile renders |
| `raster/mirror.ts` | Mirror deltas sent to the worker |
| `overlays/overlay.ts` | The selection overlay |
| `points/pointInput.ts`, `points/pointOverlay.ts`, `points/pointChip.ts` | Point editing: input, overlay and chip |
| `cursors/cursors.ts` | The cursor set and its SVGs |
| `input/clipboard.ts`, `input/pointer.ts` | The clipboard and pointer services |

## Parts and calls

```mermaid
flowchart LR
  subgraph Main["Main thread"]
    IN[Pointer + keys] --> FR["frame(): move or commit, flush, compose"]
    FR --> CMP[Compositor]
    TIL[(Tile cache)] --> CMP
    LAY[(Drag layers)] --> CMP
    ENG[Engine] -->|"onScene, O(1)"| MIR[(Mirror queue)]
    PUMP["pump(): idle slices"] --> MIR
  end
  subgraph Worker["Raster worker"]
    WM[(Mirror)] --> RJ[Tile, layer, key, index and snap jobs]
  end
  MIR -->|deltas| WM
  PUMP -->|jobs| RJ
  RJ -->|"ImageBitmaps, BuiltIndex, SnapIndex"| RCV["received()"]
  RCV --> TIL & LAY
  RCV -->|installIndex, installSnap| ENG
```

## A release

```mermaid
sequenceDiagram
  participant F as frame()
  participant E as Engine
  participant L as Drag layers
  participant W as Worker
  F->>E: commitGesture(id, last sample)
  Note over E: change set + group write, no tree build
  F->>L: hold the moved layers
  F->>F: draw final positions in the same frame
  E-->>W: onScene → delta in the next idle slice
  W->>W: raster dirty tiles at the new revision
  W-->>F: tiles
  F->>L: all visible tiles exact → release layers, one swap
```

## Drag start

```mermaid
flowchart TD
  S[selection changes] --> P{plan}
  P -->|every visible element moves| A[all: reuse base tiles, no build]
  P -->|one unbroken run| R[run: worker builds lower + selection + upper]
  P -->|scattered| T[lift: worker builds base without selection + selection layer]
  D[pointer down] --> Q{layers ready?}
  Q -->|yes| M[move the layers]
  Q -->|no| O[outline moves from the first sample]
  O -->|full set lands| M
```

## Rules

1. One worker draws tiles on OffscreenCanvas and sends them back as transferred ImageBitmaps. The main thread composes a bounded tile set with plain calls. No frame walks the elements.
2. Tiles are 512 device px, aligned to the world for each zoom bucket. Each tile pads by real paint extents, text overhang included.
3. One painter owns each frame. It picks one set at one revision for each tile cell: the exact tile, else one other scale that covers the visible part of the cell, else the fit overview when it has the same revision. Only the plain variant uses the overview, so a lifted or split selection never draws over a copy of itself. Older tiles that cover part of a cell draw in their part, and the overview fills only the rest, so each pixel comes from one source. With no overview, they draw alone. The search per cell skips any scale that needs more than 16 tiles, before it looks one up, so a jump from a fine scale costs a bounded number of lookups. It never stacks a see-through tile over the overview. While a new revision has gaps, the frame keeps the last revision it showed in full.
4. Each job carries generation, revision, selection revision, camera, DPR and the asset and font generation. A stale result closes its bitmaps.
5. At most 2 jobs are in flight. A new job replaces a queued job of the same kind. A running job always finishes.
6. The mirror starts from a ref snapshot at mount. Elements are immutable, so an array of element refs plus the paint order is a real snapshot.
7. `onScene` puts the change ref on the queue in O(1). `pump` encodes one delta per idle slice: transform, elements or order, with base revision, target revision and direction.
8. The worker drops a delta with the wrong base and asks for a resync. A resync copies refs in one task off the frame and keeps the newer deltas. No delta ever transfers a buffer the engine owns.
9. On release the frame commits with the sample from the `pointerup` and draws the final positions. Later moves do not change that sample. A mouse move with no button held counts as a release. The moved layers stay until every visible tile at the new revision is exact. Then they swap as one set.
10. All and run drags stay exact on release. A lifted selection stays on top until the swap.
11. On zoom end the stage shows the scaled tiles. It waits up to 150 ms for the full sharp set, then swaps tile by tile at one revision. Moved or restyled content always swaps as one set.
12. A selection change posts one layer job. A drag over at most 400 elements, 40,000 path records and 12 distinct images draws the selection live from its start state, so a resize shows the real shape at each frame. A larger selection moves its layer bitmap. A resize with no live draw moves a dashed outline over the old scene. Release commits either way.
13. All-selected reuses the base tiles only when every visible element moves.
14. No exact small-selection redraw ships. A later fast path must cap tree visits, candidates, segments and pixels on each sample before it draws. An overrun falls back for the rest of the gesture.
15. Fill and stroke scrubs may use two keys, X and M. Each frame draws X, then M × C by `multiply`, added by `lighter`.
16. Keys need an opaque flattened display, source-over, and fixed alpha and coverage. M draws unselected paint with its real alpha and black colour, and images through `brightness(0)`. It draws the selected field white at its real alpha, over opaque black.
17. One key is enough when every selected element shares one old colour and the base is an exact scene at the same revision.
18. Stroke width, alpha, transparent output, blend modes and camera moves use a sample in the control plus a bounds mark on the stage.
19. Keys build when the picker opens. They have no ready deadline. Until they land, the bounds mark shows.
20. The marquee draws only its rectangle while it moves. Its live search caps node visits and hits. The exact selection comes on release.
21. Stage surfaces take at most 128 MiB per visible tab. The cap counts old, new, keys, scratch, padding and bitmaps in flight. Past it, the stage drops offscreen tiles, then lowers resolution and reports it.
22. After 30 s hidden, the stage frees its tiles and the worker drops its mirror. A resync runs on return.
23. If the worker fails, the main thread rasters in slices of 1 ms or less. This mode has its own deadline, 5–8 s at dense fit (est.).
24. Main and worker share one line layout. The worker loads fonts with `FontFace` and invalidates tiles when fonts arrive. Each image decodes once per worker, by asset id, with its crop. A missing image draws a placeholder.
25. Tile and camera origins snap to whole device px.
26. A missing tile fills from the nearest other bucket that covers the whole cell at the same revision, clipped to the cell. Greeked text draws as a light bar at x-height.
27. Content outside the frame draws under a veil of the canvas colour at 55%.
28. The frame loop runs on demand. Input, a publish, a scene change, a worker reply, a resize, focus and tool or edit starts wake it. It keeps running while a pointer, a gesture, a hold, a publish, a job in flight or a tile change is pending. It stops after 2 frames with nothing to do. The DPR check runs on the first frame after a wake and in `measure`. When the stage size changes, `measure` resizes the canvas and draws at once in the `ResizeObserver` callback, so no blank frame shows. After a window resize, a view that matched the fit view refits to the new size, and any other view keeps its zoom and its center. When the window keeps its size, a panel caused the change, as when the right panel opens or closes. Then every view keeps its zoom and its top left corner, so the drawing stays in place. A hidden stage (0 × 0) keeps its last size, so a return from the Names view adjusts from that size. With no gesture, pointer, hold or pending tile change, a frame skips the canvas compose when the camera, size, theme, document, tile cache, layers, split and candidate path are all the same as last time. A hover then costs only the overlay. The first still frame after a gesture always composes, so a refused turn or a cancel leaves no preview on the canvas.

## Budgets

| Item | Budget |
| --- | --- |
| Compose per frame | ≤ 2 ms main |
| Tile transfer and first draw | ≤ 0.5 ms per tile |
| Mirror enqueue | O(1) per commit |
| Delta encode | ≤ 1 ms per idle slice |
| Release | event to display ≤ 100 ms |
| Hover | event to draw ≤ 1 refresh, event to display ≤ 2 refreshes |
| Zoom end | response ≤ 1 refresh |
| Exact after release or zoom | p95 ≤ 1 s at dense fit, DPR 1–3, target 300 ms, zero dropped frames |
| Scrub frame | ≤ 1 refresh, ≤ 1 ms main with keys |
| Stage surfaces | ≤ 128 MiB |

## Owners

| Owner | Holds |
| --- | --- |
| Engine spec | Index groups, delta forest, `installIndex`, `installSnap`, `onScene` |
| Persistence spec | Page buffers the mirror can reuse at load |
| UI spec | Outline, bounds mark, control sample, "Updating" mark |

## Your decisions

| Question | Recommended |
| --- | --- |
| Lift scattered selections on top while they move, and until exact after release | Yes |
| Outline only while drag layers are not ready | Yes |
| Scrub with two keys where B3 admits them, else control sample and bounds mark | Yes |
| Soft pixels after a zoom, sharp within 1 s | Yes |
| Marquee shows only its rectangle while it moves | Yes |
| Text below ~3 device px drawn as a bar | After B2 |
| Worker failure: slow main-thread mode | Yes, with a notice |
| Over 128 MiB: lower resolution, or a maximum stage size | Lower resolution, reported |

## Tests

| Test | Gate |
| --- | --- |
| B1 worker tiles | DPR 1–3, fit, 4x, 16x, 1 vs 2 workers, 256 vs 512 px, GPU vs CPU canvas. Exact p95 ≤ 1 s, zero main dropped frames, compose ≤ 2 ms, ≤ 128 MiB, no stale swap, mirror resync under undo and reorder |
| B2 raster by type | Rect, circle, path by segment count, text with real fonts, images with crop and alpha. Worst single draw. Greeking speed and look |
| B3 scrub keys | One and two keys, deep translucent stacks, images with alpha, selected under unselected, stale base refused. Max RGBA error ≤ 3/255, frame ≤ 1 refresh, one history entry |
| B6 drag and hover | 0, 200 and 500 ms dwell, locks, sparse to dense moves, undo during refinement. Hover injected during commits, timed from the event. Outline ≤ 1 frame, release ≤ 100 ms, zero drops from pointer down |

## Build notes

The code in `src/stage` follows this spec with the changes below.

| Spec | Build |
| --- | --- |
| `StageController` | `Stage` class. `DrawStage` mounts it from Effect UI and closes it on unmount |
| Mirror from a ref snapshot | `Mirror` keeps refs and sends plain elements in chunks of 2000. A certified move sends ids and the matrix. A slot move sends its member ids with the composed matrix, or one translation per step when its steps cover different members. Tiles redraw every cell a slot move touches, and a lift keeps its layer when every moved id is lifted |
| Mirror from page buffers at load | Not built. A load resets the mirror from document refs |
| Worker scene | `RasterScene` keeps the paint order, the paint boxes and a 512-unit grid. A put or transform that keeps every order key patches in place: it swaps the element, rewrites its box and moves only its grid entries. It scans the boxes for the scene bounds only when a patched element sat on an edge. An add, a remove, a new order key, or a patch over half the scene sorts and builds the grid again. `counts` tracks rebuilds and patches for tests |
| Tile staleness | A change marks stale only the tiles its paint boxes touch. A certified translation over more than 1500 elements (`boxLimit`), or with slot moves, uses two boxes: the members' box after the change from `measure`, padded by the largest paint pad, and that box shifted back by the move. The stage measures it in `onScene`, so the box matches the change's revision, and an undo shifts the other way. Slot moves without a certified transform, canvas changes and other large changes mark every tile stale |
| Snap index reuse | The worker builds snap targets into preallocated typed arrays and keeps the set of ids it left out: the lift ids when the lift variant matches the selection revision, else none. Each delta checks its removed, put and moved ids against that set. A snap job that names the build the main thread holds (`have`), with the same left-out set and no other id changed, gets a reply with no arrays. The main thread then installs its held arrays at the new revision. Any other job builds again |
| Delta encode in idle slices | `WorkerSync.pump` runs 4 ms slices. While the mirror has work, the next slice queues through a MessageChannel |
| Run plan | Built for point mode only, as the split plan below. A drag selection with one unbroken run still uses the lift plan |
| Lift layer window | The lift `layer` job draws the selection over the view plus one view on each side (`layerReach` 1), clipped to the selection box. During a move drag the window follows the drag: it shifts back by the drag offset, rounded to half a reach, so the part of the selection that the drag brings into view is in the layer. `layerWindow` in `compose/layers.ts` computes the window. Its key holds the scale and all four window edges, so a new job goes out when any edge moves. The edges move only in half-reach steps of the drag |
| Split plan | While point mode is on, the stage sends `split` with a variant at or above `splitBase` (1 << 30), the path's order key and id. The worker draws that variant's tiles with the path and everything above it left out. A second `layer` job draws everything above the path over the view plus half a view on each side (`aboveReach` 0.5), at a scale that keeps each side at or below 4096 px. Each frame draws the split tiles, then the live candidate path, then the above layer, so the edit keeps its true stacking |
| Split fallback | While the split tiles or the above layer are not ready, or are stale, or the path has more than 40,000 records (`candidateCap`), the frame draws the normal tiles and an outline of the candidate in its stroke or fill colour. On exit the split stays until the normal tiles are exact, then drops |
| Candidate | The path under edit draws from the gesture preview, else from an open Delete and fit preview, else from the document |
| Painter | `compose/painter.ts` plans each frame as tile, patch and backdrop steps. `TileCache` keeps the last tile per key that the next revision replaced, so a frame can show the older full set. A tile is valid from the revision it was drawn at up to the revision a change last missed it |
| Live selection | `drawLive` draws the selection on the main thread over the lift tiles, from the gesture start state and matrix. While the lift tiles of a new selection are not ready, the frame draws the plain tiles, then covers the selection's start spot: it clears each padded paint box and redraws the shapes under it, at most 400 shapes and 40,000 path records. Past that, the spot stays clear. The live selection then draws on top, so it moves from the first frame and leaves no copy. After release the hold keeps covering the start spot until the new tiles land. `MainImages` decodes images for it and keeps 12 (`imageKeep`). A selection with more distinct images than that moves its layer bitmap, so no frame decodes again. After release a live hold keeps it until the lift tiles at the new revision are exact. While the text editor is open, the edited text draws only from the editor |
| All plan | Moves the base tiles. New tiles land as variant -1 and replace the old set at once. When the selection is one element and it is the only one, the stage draws it as a lifted layer, so the text editor and crop can hide it |
| Release | The release frame applies the last sample and draws it. The commit runs in the next frame, behind the held layers |
| Scrub keys | Not built |
| Small shapes | A shape under 2 device px draws as a box of its fill colour |
| Canvas styles | Fill, stroke and line width change only when the value changes |
| Worker failure | The main thread rasters in timer slices |
| Main-thread raster failure | The port frees its job slots, takes no more jobs and the stage shows a notice |
| Image load | `AssetFeed` marks an image sent only once it loads. A failed or missing image shows one notice and retries after 5 s. A worker resync calls `forget`, so every image goes to the new raster core again. `assets.ts` owns `AssetSource`, which pairs an Effect `load` with the mount's `fork`. `AssetFeed`, `MainImages` and `Cropper` share it |
| Camera | `camera/camera.ts` holds the zoom ladder, wheel limits, pan clamp, fit and edge pan |
| DPR | The first frame after a wake compares `devicePixelRatio` with the measured one and re-measures on a change, such as a move to another screen. Headless Chromium fires no media query change for a DPR override, so the gate moves the pointer to wake the stage |
| Text editing | `tools/textEditor.ts` puts a textarea over the text. The edited text hides by the lift tiles while the box is open. Until those land, the textarea draws its text clear so no second copy shows. Typing keeps that state. `layoutText` wraps at the right canvas edge and moves the box up at the bottom edge; the commit uses the same layout. The room to the edge is not rounded. In wrap mode the box is exactly the wrap width, with no right padding, so it ends at the edge. Its height is the text height. For a turned text, the target carries `turn`: the angle and the world point of its own top-left corner. The textarea sits at that point and turns with CSS `rotate` about it, with `transform-origin: 0 0`. The canvas edge rules do not apply. The commit sets x and y through `pinnedSpot`, so that corner stays put while the box grows |
| Crop | `tools/cropper.ts` keeps a draft box and the full image rect. A bar at the bottom of the stage reads "Crop" and holds Reset, Cancel and Apply. Reset shows the whole image again, Cancel acts as Escape and Apply as Enter. It shows the image from a blob URL as DOM nodes and hides the raster copy by the lift tiles. The commit is one `setFields` with the box and the crop. The engine has no crop gesture. A turned image crops in its own frame about the centre of its start box. The `crop-turn` group turns the draft nodes with CSS, a press or drag turns back into that frame through `cropLocal`, and the grab cursor names the nearest world side. The commit turns the new box centre back through `cropPlaced`, so the kept part and the full image stay put |
| Clipboard | The `Clipboard` class in `input/clipboard.ts` keeps the clip and the asset cache. It encodes the clip for the system clipboard as JSON, HTML and plain text. It checks every field of a foreign clip and builds clean shapes from it. Paste adds new ids, fresh names and unlocked copies. The App provides one `ClipboardStore` per session, and its layer takes paste tokens from Effect `Random`. `StageOptions.now` and the `Mirror` clock come from Effect `Clock` in `DrawStage`. Panels and the stage read it from there, and paste takes the view size from the caller |
| Pointer feed | `PointerFeed` in `input/pointer.ts` holds the last world point. The stage writes it, and the cursor readout reads it. The App provides one per session |
| Camera save | `camera/cameraStore.ts` reads and writes the camera per project. `CameraSaver` throttles writes to one per 500 ms with a sleep on the mount's fork, and flushes on `pagehide`, on a project switch and on close. The stage reports each camera change from the frame |
| Frame label | `overlays/frameLabel.ts` puts a button above the frame's top-left corner. Its text lines up with the frame's left edge. It follows the camera and keeps its screen size |
| Empty hint | `overlays/emptyHint.ts` covers the frame's screen box and centres "Start drawing" in it, so the hint pans and zooms with the frame. The App's `hint` arg on `DrawStage` says when it shows, and `Stage.showHint` takes it. A container query hides the text while the box is under 300 × 100 px |
| Backdrop | Outside the frame the stage fills a dot grid: one dot of `--stage-dot` every 16 px on `--stage`. The dots stay fixed on screen. The frame has a 1 px `--paper-edge` line and a soft `--paper-shadow` below it, and no corner ticks |
| Overlay | Hover, marquee hit and multi-select outlines draw the real shape, with the turned corners for a turned rect, text or image. For one turned shape, the selection box and its 8 handles sit in SVG groups with `transform="rotate(a cx cy)"` from `Slices.selection.frame`. A move shifts that frame with the drag; a resize falls back to the outer box. A resize of one turned shape draws its own box from `Slices.gesture.frame`, and the live draw sets that box on the shape. A turn drag draws the turned frame from `Slices.gesture.frame`, and above the live caps it adds the dashed gesture box in the same turned group. The live draw turns each member through `turnElement` about the gesture pivot. A group draws its outer box. A turned rect, a greeked turned text bar and a turned image placeholder draw as a turned path, with no canvas transform. Other turned text and images draw under a canvas transform about the centre of the unturned box. A turned image draws with high smoothing quality. A size pill follows the gesture or draft box. During a turn it shows the angle, such as `45°`. During a resize of one turned shape it shows the own `W × H`. At rest, a selection shows its `W × H` under its box. In point mode with one anchor picked, the pill sits above it and reads its place, such as `2 / 4`. The pill has `aria-live="polite"` |
| Point overlay | `points/pointOverlay.ts` draws the path line, lit and hovered segments, handle arms and knobs, anchors and the point box. Glyph sizes stay fixed across zoom and DPR. It keeps two layers. The still layer redraws only when the path, marks, fit preview, box, marquee or camera change. The live layer draws the hovered segment, its handles, the hovered glyph and the focus ring on each overlay update. Anchors come from a spatial query over the view plus a 16 px margin, with at most 600 shown (`glyphBudget`). Focus goes first, then selected anchors, then the rest. When the view holds more than 600 anchors, or most neighbours sit closer than 8 px, the view is crowded. A crowded view draws only selected anchors, and none when they pass the budget. It shows no anchor handles, and the chip reads "Zoom in to see points". Handles show for selected anchors and the active segment, at most 400. Paths over 4000 records draw only the segments near the view. A dashed ghost shows the old curve under an open fit preview. A ring marks the focused part. A moving point marquee lights its hits. The point box sits 10 px out from the selected anchors, so its handles never cover one |
| Point input | `points/pointInput.ts` maps a press to a point intent. The hit radius is 7 px for a mouse and 12 px for touch, with 5 px of slack on segments. A double press on an anchor with Shift or Alt ends point mode; a plain one starts an anchor drag. `routedKey` names the keys the stage takes from panel focus. When point mode starts and focus sits on the page or a button, the stage takes focus. A right-click in point mode only marks the part under it and opens the point menu; it never leaves point mode. An anchor, handle or segment drag adds the `grabbing` class to the stage until release, and the release re-runs the hover cursor. `dropDraft` drops an open pen draft with no commit; `DrawStage` calls it on a `drop` request, which the App sends with each project open |
| Pen | `tools/pen.ts` keeps the draft path. A click places a corner knot, and a drag past 3 px pulls symmetric handles. The first knot closes the path within 8 px. Knots snap to targets within 6 px. `tools/penBar.ts` shows the draft hints and the Independent, Close, New path and Finish buttons. It shows an idle hint with no draft. Alt mid-pull holds the in-handle where it was. A pull from a snapped anchor moves the handle by the pointer travel. A hover snap to another shape draws its guide across the view, with a ghost anchor at the rubber band end. A close-ring drag draws and lights the closing edge. `tools/tools.ts` counts drafts, so a double press pairs only within one draft |
| Point chip | `points/pointChip.ts` shows "Editing points" with the current hint, a Done button and the Delete and fit preview with Apply and Cancel. Under the preview its text names the fit and Done hides. A hint clears on a timer, a point key or a press. The chip and the pen bar use the app's small buttons. Done, Apply and Finish use the solid look |
| Double press | `doublePress` in `camera/camera.ts` pairs two presses only when they share the tool, the point session and the pen draft |
| Canvas resize | `canvasEdgeAt` finds an edge or corner zone outside the frame. The drag keeps a preview frame and never touches the document. Release runs one `setCanvas` with the held box from the start, and only when the size changed. Escape drops the preview, so history stays as it was. The overlay shows the size pill for the preview frame |
| Cursors | `cursors/cursors.ts` builds main's cursor set as 3x SVG image sets and puts them on the stage as CSS variables. Hover, crop, point and canvas handles use them. A handle on a turned shape shows the resize cursor of the nearest world side. `turn.svg` is the top-left turn cursor. Mirrors of it give the other three corners. `turnCursor` picks the corner from the pointer's place around the centre of the box on hover, and around the pivot during a turn drag, so the arrow follows the pointer as the shape turns. A press checks handles first, then turn zones, then canvas edges |
| Draw snap | A draw tool asks the worker for snap targets with selection revision 0, so no shape is left out |

## Running the gates

1. Install the headless shell with Playwright, or set `GATE_CHROME` to a Chromium binary. The runner picks the newest installed shell.
2. Add the shell's missing system libraries to `LD_LIBRARY_PATH` if it fails to start.
3. Run `pnpm gates`. Set `GATE_COUNT` to change the element count.

The runner starts Vite, opens `gates.html` at 1280 × 800 and DPR 1, and drives real mouse events.

## Measured

These come from headless Chromium on 2 cores with a software canvas. Since format v2, the 50k fixture holds curved and closed paths, so exact tiles take longer to draw than with the old straight-line fixture. Since rotation, the fixture comes from `makeTurnedElements`: every 5th rect and every 3rd text has an angle, and every 13th rect becomes a turned image with no pixels.

| Case | Gate | Measured |
| --- | --- | --- |
| Scattered drag of 500 at 0.5 zoom: release shown | ≤ 100 ms | 7 ms |
| Scattered drag: exact after release | ≤ 1 s | 0.35–0.40 s |
| Scattered drag: input lag p95 | One frame | 14–15 ms |
| All 50k at 0.12 zoom: release shown | ≤ 100 ms | 1–13 ms |
| All 50k: exact after release | ≤ 1 s | 0.69–0.99 s |
| All 50k: input lag p95 | One frame | 16–21 ms |
| Frame gaps over 50 ms | Zero | 1–2 per drag |
| Idle stage: frames over 2 s after 1 s idle | ≤ 4 | 0 |
| Marquee over ~114 at 0.5 zoom, live outlines: input lag p95 | ≤ 34 ms | 15 ms |
| Marquee over ~1k at 0.5 zoom, past the hit cap: input lag p95 | ≤ 34 ms | 17–18 ms |
| Marquee over all 50k at 0.06 zoom: input lag p95 | ≤ 34 ms | 14–15 ms |
| 2,400-knot path in point mode at fit zoom: no anchor glyphs | Zero, with "Zoom in to see points" | Pass |
| Hover over that path: frame time p50, p95 | ≤ 2 ms, ≤ 4 ms | 0.1, 2.2 ms |
| That path at zoom 1: anchor glyphs | Over 50, no note | 325 |
| Wheel zoom on a small doc at DPR 1 and 2: each solid shape's ink per frame | 85–115% of its area in every frame | 0 of 35–64 frames off |
| Corner drag at 0.6 zoom: the strip the shape grows into, mid-drag | Over 80% filled | 100% |
| Drag past the canvas top and back | Shape pinned at the edge mid-drag, ends at its start | Pass |
| Canvas east edge drag | Main's cursor, size pill, new width, one undo restores it | Pass |
| Canvas edge drag with Escape, and out and back | Undo and redo counts and width as before | Pass |
| Typing in the only text | Editor ink shown, old canvas ink under 0.2% | 0.00% |
| Wheel zoom at 50k | No blank cell in any frame | 0 of 13 frames |
| Drag on an unselected shape with lift tiles held back | No still frame, no copy at the start, the shape under it shows | 0 of 44 still, 0.0% copy |
| Press and drag on an unselected shape at 50k, 3 tries | No still frame | 0 of 99 moving frames |
| Text edit | No canvas ink under the editor, ink back after commit | 0.00%, then 2.66% |
| Turn drag of one shape at 50k: release shown, exact after release | ≤ 100 ms, ≤ 1 s | 8–9 ms, 0.22–0.29 s |
| That turn drag: moving frames drawn live or from the layer | No copy at the start | 0 of 122 still |
| Turn drag of 500 scattered shapes, above the live caps | Dashed outline in the turned group on every turned frame but the first | 187 of 188 |
| Refused turn of a 2,400-knot path on a 2,000-unit canvas | No commit, exact pixels after release ≤ 1 s | 21–33 ms |
| Turn of that path on a 12,000-unit canvas: release shown, exact after release | ≤ 100 ms, ≤ 1 s | 4–10 ms, 68–74 ms |
| That turn: the worker's last put of the path | Every chunk, same end point as the engine | 8 of 8 |

`GATE_RENDER=0` skips the render rows. They read pixels from the stage canvas on the gates page. The 50k fixture uses an 11,000-unit canvas, so the all-elements drag has room inside it.

The all-selected release shows one long task of 150–250 ms. A CPU profile puts about 40 ms in JS (`translateAll`, projections). The rest is native bitmap drawing on the software canvas, and it varies by 100 ms between runs. The all-selected commit costs 65–100 ms in the engine. It runs in one task after the release frame, so it shows as one long frame. Fit tiles for 50k take about 280 ms to draw on this machine.
