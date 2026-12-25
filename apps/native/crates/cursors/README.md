# mappd-cursors

This crate draws the canvas cursors of the web app as RGBA bitmaps for rune. Rune has no SVG cursors (gap G3). The crate rasterizes the web SVGs with `resvg` at the display scale that rune reports.

## API

| Item | Purpose |
|---|---|
| `Kind` | One of the 18 canvas cursors. `Kind::ALL` lists them. |
| `Kind::resize(handle, degrees)` | Resize cursor for a handle on a shape turned by `degrees`. |
| `Kind::turn(dx, dy)` | Turn cursor for a point at `dx, dy` from the pivot. |
| `Kind::hotspot()` | Hot spot in points, on the 24 pt cursor. |
| `Kind::fallback()` | System cursor to show when the image cursor fails. |
| `Handle::turned(degrees)` | Handle after a turn, in 45° steps. |
| `Scale::parse(factor)` | Checks a display scale. Accepts `0 < factor <= 256 / 24`. |
| `Cursors::bitmap(kind, scale)` | Cached `Arc<Bitmap>` for a kind at a scale. |
| `Bitmap` | `width`, `height`, straight-alpha `rgba`, `hot` in pixels, `scale` in pixels per point. |

A cursor is 24 pt square. At scale `s` the bitmap side is `round(24 * s)` px and the hot spot is `round(hot * s)` px. For example, 1x gives 24 px, 1.5x gives 36 px and 2x gives 48 px.

The cache key is the kind and the scale. Resize and turn angles resolve to a kind before the lookup, because the web app picks one of four pictures and never turns the picture itself. So all angles that snap to one kind share one bitmap.

## Use in the app

The crate does not depend on rune. Build the rune cursor in one line:

```rust
let cursor = CursorImage::rgba(b.width, b.height, &b.rgba, b.hot, b.scale).map_or(fallback, Cursor::Image);
```

Here `b` is the `Arc<Bitmap>` from `Cursors::bitmap`, and `fallback` is the `rune::Cursor` for `kind.fallback()`:

| `Fallback` | `rune::Cursor` |
|---|---|
| `Default` | `Default` |
| `Crosshair` | `Crosshair` |
| `Pointer` | `Pointer` |
| `Move` | `Move` |
| `Text` | `Text` |
| `Grab` | `Grab` |
| `Grabbing` | `Grabbing` |
| `AllScroll` | `AllScroll` |
| `ResizeEw` | `ResizeEw` |
| `ResizeNs` | `ResizeNs` |
| `ResizeNwse` | `ResizeNwse` |
| `ResizeNesw` | `ResizeNesw` |
| `Alias` | `Alias` |

Rune interns equal RGBA buffers, so a repeat `CursorImage::rgba` call for one cached bitmap reuses the OS cursor.

## Cursors

| ID | Kind | SVG | Hot spot (pt) | Fallback | Rotation |
|---|---|---|---|---|---|
| CUR-01 | `Default` | `cursor.svg` | 5, 1 | `Default` | none |
| CUR-02 | `Plus` | `cursor-plus.svg` | 10, 10 | `Crosshair` | none |
| CUR-03 | `Pen` | `pen-nib.svg` | 0, 0 | `Crosshair` | none |
| CUR-04 | `PenClose` | `pen-nib.svg` + ring | 0, 0 | `Pointer` | none |
| CUR-05 | `PenContinue` | `pen-nib.svg` + slash | 0, 0 | `Pointer` | none |
| CUR-06 | `PenLast` | `pen-nib.svg` + caret | 0, 0 | `Move` | none |
| CUR-07 | `Text` | `cursor-text.svg` | 10, 10 | `Text` | none |
| CUR-08 | `Hand` | `hand.svg` | 10, 8 | `Grab` | none |
| CUR-09 | `Grabbing` | `hand-grabbing.svg` | 10, 10 | `Grabbing` | none |
| CUR-10 | `AllScroll` | `all-scroll.svg` | 10, 10 | `AllScroll` | none |
| CUR-11 | `ResizeHorizontal` | `arrow-hor.svg` | 10, 10 | `ResizeEw` | handle turns in 45° steps |
| CUR-12 | `ResizeVertical` | `arrow-vert.svg` | 10, 10 | `ResizeNs` | handle turns in 45° steps |
| CUR-13 | `ResizeDiagonalDown` | `arrow-out-1.svg` | 10, 10 | `ResizeNwse` | handle turns in 45° steps |
| CUR-14 | `ResizeDiagonalUp` | `arrow-out-2.svg` | 10, 10 | `ResizeNesw` | handle turns in 45° steps |
| CUR-15 | `TurnNw` | `turn.svg` | 10, 10 | `Alias` | quadrant of `dx, dy` |
| CUR-16 | `TurnNe` | `turn.svg`, mirrored on x | 10, 10 | `Alias` | quadrant of `dx, dy` |
| CUR-17 | `TurnSw` | `turn.svg`, mirrored on y | 10, 10 | `Alias` | quadrant of `dx, dy` |
| CUR-18 | `TurnSe` | `turn.svg`, mirrored on x and y | 10, 10 | `Alias` | quadrant of `dx, dy` |

Rotation rules:

- Resize: `steps = round(degrees / 45)`, with JS `Math.round` (halves round up). The handle moves `steps` places on the ring e, se, s, sw, w, nw, n, ne. Then e/w gives horizontal, n/s vertical, nw/se diagonal down, ne/sw diagonal up.
- Turn: `dy < 0` picks north, else south. `dx < 0` picks west, else east. Zero counts as east or south.
- The mirrored turn cursors keep the 10, 10 hot spot, as in the web app.

The web app also shows the system `not-allowed` cursor on a segment that cannot bend. That cursor has no SVG, so the app uses `rune::Cursor::NotAllowed` direct.

## Web to Rust

| Web (`apps/web/src/stage/cursors/cursors.ts`) | Rust |
|---|---|
| `canvasCursor.<key>` | `Kind::<Key>` |
| `url(svg, x, y, fallback)` | `Kind::hotspot`, `Kind::fallback`, `Cursors::bitmap` |
| `cursorSize = 24`, `oversample = 3` | 24 pt cursor, drawn at the scale rune reports |
| `badged(penNibSvg, ring / slash / caret)` | `PenClose`, `PenContinue`, `PenLast` |
| `flipped(turnSvg, matrix(...))` | `TurnNe`, `TurnSw`, `TurnSe` |
| `resizeCursor(side)` | `Kind::resize(handle, 0.0)` |
| `resizeCursor(turnHandle(handle, angle))` | `Kind::resize(handle, angle)` |
| `turnHandle` (`engine/steps.ts`) | `Handle::turned` |
| `turnCursor(dx, dy)` | `Kind::turn(dx, dy)` |
| `Side` | `Handle` |
| `installCursors` (CSS vars) | none; the app asks `Cursors` when it sets a cursor |

## Tests

- `tests/rules.rs`: hot spots, fallbacks, scale checks, rotation steps and snapping, turn quadrants, cache hits.
- `tests/pixels.rs`: every kind at 1x, 1.5x and 2x against the PNGs in `tests/refs`, with a tolerance of 2 per channel. It also checks that no cursor is blank and that the turn cursors mirror each other.

To redraw the reference PNGs after a change to an SVG, run:

```sh
MAPPD_CURSORS_BLESS=1 cargo test --test pixels
```
