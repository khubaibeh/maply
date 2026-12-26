# mappd-raster

`mappd-raster` draws the stage scene into 512 px tiles on the CPU with `tiny-skia`.
It is the tile renderer for the native canvas. It ports the drawing rules of the web stage
(`apps/web/src/stage/raster` and `apps/web/src/stage/compose`).

The crate has no window, no GPU and no rune code. It outputs straight-alpha sRGB RGBA8
buffers. Rune takes that format through `Pixels::from_rgba`.

## API

| Item | Role |
| --- | --- |
| `Item`, `Shape`, `ItemId`, `OrderKey` | One render item. `Shape` is `Rect`, `Circle`, `Path`, `Text` or `Image`. Items draw in `(order, id)` order, the same order as the web `orderKey` then `id` sort. |
| `Color`, `Stroke`, `PathData`, `Segment`, `Ending`, `Rect` | Shape parts. `None` fill or stroke means the web `"none"`. `rotation` is in degrees, `0.0` means no rotation. |
| `Item::paint_bounds` | Port of `paintBounds`: stroke pad, path pad of 1, text overhang, turned boxes. |
| `Scene` | Owns the items. `put`, `remove`, `translate`, `clear`. `snapshot()` settles the index and returns `Arc<Index>`. A move of less than half the items patches the index. Anything else rebuilds it. |
| `Index` | Settled scene: sorted items, 512 world-unit grid cells, big items, scene bounds. `query(bounds)` returns sorted hits. |
| `render_tile`, `render_region`, `render_overview` | Draw one tile, one layer region (at most 4096 px a side) or the overview (1024 px on the long side). They return a `Bitmap`. |
| `Layers` | What to draw: an `Index`, the `Assets` and a `Filter`. |
| `Filter`, `Split` | `All`, `Nothing`, `Only(ids)`, `Except(ids)`, `Above(split)`, `Below(split)`. These are the web `filterFor` cases. |
| `Bitmap` | `width`, `height`, `rgba`, `into_rgba`. Straight alpha. |
| `Fonts`, `Typesetter` | `Fonts::load_system()` reads the system fonts once. Each thread that draws text owns one `Typesetter`. `measure_box(text, size, wrap)` is the web `measureText`: with a wrap the width stays and the height is `ceil(lines * size * 1.25)`. Without one the width is `max(1, ceil(widest) + 2)`. |
| `Image`, `Assets` | Decoded images. `Image::from_rgba` takes straight RGBA8. The crate does not decode PNG or JPEG. |
| `AssetFeed` | Port of `assetFeed.ts` as a pure state machine: `sync`, `settle`, `forget`. |
| `Scale`, `TileSpec`, `VisibleRange`, `Camera` | Scale buckets, tile address, visible tile range. |
| `TileCache<T>` | Port of `TileCache` from `tiles.ts`. `T` is the canvas bitmap type, for example rune `Pixels`. |
| `Change`, `Edit`, `Damage` | Invalidation input for `TileCache::invalidate` and `process`. |
| `plan_paint`, `missing_tiles` | Ports of `planSet` from `painter.ts` and of the tile request order from `workerSync.ts`. |
| `plan_layers`, `layer_window`, `layer_covers` | Ports of the lifted selection layer rules from `layers.ts`. |
| `Renderer` | Background worker pool. Commands go in on a channel, `Output` comes back on a channel. `deliver()` paces the output. |

## Constants

| Constant | Value | Web source |
| --- | --- | --- |
| `TILE_PX` | 512 | `tilePx` in `scene.ts` |
| tile world size | `512 / scale` | `tileWorld` |
| `Scale::for_zoom` | step `ceil(log2(zoom * dpr) * 2 - 1e-9)`, scale `2^(step / 2)` | `bucketFor` |
| `BUDGET_BYTES` | 134,217,728 (128 tiles, trim at 112) | `tileLimits.budgetBytes` |
| `IN_FLIGHT` | 2 jobs | `tileLimits.inFlight` |
| `PER_JOB` | 4 | `tileLimits.perJob` |
| `ZOOM_WAIT_MS` | 150 | `tileLimits.zoomWaitMs` |
| `EXACT_WITHIN_MS` | 1000 | `tileLimits.exactWithinMs` |
| `BOX_LIMIT` | 1500 | `tileLimits.boxLimit` |
| scene grid cell | 512, items over 64 cells go to the big list | `cellSize`, `bigCells` |
| tiny item | paint box under 2 device px on both sides | `tinyPx` |
| tiny text | `fontSize * scale < 3`, bar at alpha 0.18 | `drawPlain` |
| `LAYER_MAX_PX` | 4096 | `maxLayerPx`, `layerSide` |
| layer pad | 64 screen px | `layerPad` |
| `OVERVIEW_PX` | 1024 | `overviewPx` |
| `ASSET_RETRY` | 5000 ms | `assetRetryMs` |
| `FRAME_BYTES` | 4 tiles (4 MiB) of output per frame | new, see pacing |
| missing image | fill `#d8dbe2`, cross `#9aa0ac` at 1 device px | `drawPlain` |
| miter limit | 10 | canvas default |

## Feed the renderer

1. Start one renderer: `Renderer::spawn(workers)`. Use the core count minus one.
2. On a document load, call `reset(generation, revision)`. Then call `apply` with all items.
3. On each document change, call `apply`. Put new or changed items, list removed ids, or pass a `Translate` for a block move. Map hidden elements to removals, because the renderer never draws hidden items.
4. Send each image with `put_asset` after you decode it. `reset` drops all images.
5. For a lifted selection, call `lift(variant, ids)`. Tiles of that variant leave the ids out. A `layer` job of that variant draws only the ids. `split` does the same for an edit split at one item.

Map the document model like this:

| Web element | `Shape` |
| --- | --- |
| `rect` | `Rect` with `rotation`, `fill`, `stroke` |
| `circle` | `Circle` |
| `path` | `Path`. Tags 0..4 map to `Move`, `Line`, `Cubic`, `Quad`, `Close`. `closed` maps to `Ending::Closed`. |
| `text` | `Text`. Skip text with fill `"none"`, because it never draws. |
| `image` | `Image` with `asset` and `crop` |

## Consume tiles

1. Each frame, compute `VisibleRange::of(camera, width, height, dpr)`.
2. Call `missing_tiles` and send up to `PER_JOB` specs per `tiles` call while `in_flight()` stays under your cap. `in_flight()` counts jobs, like the web port. A tile job ends when its last tile lands.
3. Call `deliver()` once per frame. It returns at most `FRAME_BYTES` of output, and always at least one item. This cap stops a zoom from landing a dozen uploads in one frame.
4. Put each `Output::Tile` into a `TileCache` with its `Stamp` generation and revision. Convert the `Bitmap` to rune `Pixels` first.
5. Call `TileCache::invalidate` with an `Edit` for each document change. Use `Damage::of_changes` for element changes, `Damage::shifted` for a large certified move, and `Damage::Everything` for canvas or slot moves. Call `process` before you plan.
6. Call `plan_paint` and draw its ops: `Tile` at its box, `Patch` clipped to its cell, `Backdrop` from the overview.
7. Call `trim` with the keys you still need.

## Web to Rust

| Web file | Rust module |
| --- | --- |
| `stage/raster/draw.ts` | `draw.rs`, `text.rs` |
| `stage/raster/scene.ts` | `scene.rs`, `tile.rs` |
| `stage/raster/raster.ts` | `pool.rs` (`Core`) |
| `stage/raster/raster.worker.ts` | `pool.rs` (`worker`) |
| `stage/raster/port.ts` | `pool.rs` (`Renderer`) |
| `stage/raster/protocol.ts` | `pool.rs` (`Command`, `Output`) |
| `stage/raster/workerSync.ts` | `plan.rs` (`missing_tiles`), rest is canvas work |
| `stage/raster/assetFeed.ts` | `assets.rs` (`AssetFeed`) |
| `stage/raster/mirror.ts` | `Renderer::apply`, the canvas keeps the change queue |
| `stage/compose/tiles.ts` | `cache.rs`, `tile.rs` |
| `stage/compose/painter.ts` | `plan.rs` (`plan_paint`) |
| `stage/compose/layers.ts` | `layer.rs` |
| `domain/geometry.ts` `paintBounds` | `item.rs` |
| `domain/path/path.ts` bounds | `item.rs` (`PathData::bounds`) |

## Text

Text uses `cosmic-text` for shaping and glyph outlines. It asks for `Segoe UI`, which is what
`system-ui` means on Windows, and falls back to other system fonts. Glyph outlines fill as
paths, so rotation and zoom stay sharp. Line wrap, the `1.25` line step, the clip to the box
and the tiny-text bar follow `drawPlain`. The `top` baseline uses the em ascent from the OS/2 table,
`sTypoAscender / (sTypoAscender - sTypoDescender)`. For Segoe UI that is 1491 / (1491 + 431). A font with no OS/2 table uses the hhea ascender and descender, and a font with neither uses 0.8 em. The text clip uses a mask the size of the text box.

## Tests

- `cargo test` runs all tests. They are headless and open no window.
- `tests/pixels.rs` renders each fixture in `tests/fixtures` and compares it with `tests/refs`.
  - The text refs come from the Segoe UI on the machine that made them. A machine with another Segoe UI version can differ in the text pixels.
- `tools/make-refs.mjs` makes the references. It loads the real web `RasterScene` and draw code in Node and renders through Skia (`@napi-rs/canvas`), with Segoe UI as `system-ui`. To remake them, install `@napi-rs/canvas` in a scratch folder and run `node <crate>/tools/make-refs.mjs <crate> <repo>/apps/web` from that folder.
- `tests/timing.rs` loads the starry-night demo from `apps/web/src/demos/starry-night.bin` and prints tile times. Run `cargo test --release --test timing -- --nocapture` to see release numbers.
