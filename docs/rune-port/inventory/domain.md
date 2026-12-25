# Domain model and geometry

Pure TypeScript, no DOM. Source: `apps/web/src/domain/`. These types are the base for the scaffold (data types and document model).

## DOM-01 Element model (`domain/model.ts`)

| Type | Fields (besides Base) | Notes |
| --- | --- | --- |
| Base | `id: string`, `name: string`, `orderKey: string`, `locked: bool`, `visible: bool` | `model.ts:28-34` |
| `rect` | `x y width height`, `fill stroke: string`, `strokeWidth: number`, `rotation?: number`, `bindable: bool` | `model.ts:42-46` |
| `circle` | `cx cy r`, fill, stroke, strokeWidth, bindable | no rotation |
| `path` | `x y` (anchor), `path: PathData`, `closed: bool`, fill, stroke, strokeWidth, bindable | path coords are relative to `x,y` |
| `text` | `x y width height`, `rotation?`, `text`, `fontSize`, `fill`, `bindable: false` | |
| `image` | `x y width height`, `rotation?`, `assetId: string or null`, `crop: Rect` (0..1 unit box), `bindable: false` | |

- Colors are strings: `#rrggbb`, `#rrggbbaa` or `"none"`.
- `rotation` is degrees in (-180, 180], absent means 0 (`rotation.ts:102-108`).
- `elementTypes = [rect, circle, path, text, image]`; `bindableByDefault` rect/circle/path true, text/image false; `canBind` only rect/circle/path (`model.ts:84-88`).
- `Tool = select | hand | rect | circle | path | text | image`.
- `NameIssue = empty | spaces | starts-with-number | starts-with-hyphen | invalid-symbols | duplicate | reserved`.
- `CanvasFrame = Rect + color` (the artboard).
- `NameGrid = { headers: string[], rows: string[][] }`; col 0 is the key column.
- `View = { x, y, zoom }` (camera).

## DOM-02 Change sets (`domain/model.ts:110-181`)

- `ElementChange`: add {after} | remove {before} | update {before, after}.
- `GridChange`: cells {row,col,before,after}[] | replace {before, after} | rows {at, removed, inserted} | moveRows {from, count, to} | columns {at, removed: ColumnSlice, inserted: ColumnSlice} | header {col, before, after} | batch {changes}.
- `ChangeSet`: `label`, `elements`, optional `moves` (`SlotMove {ids, members: Int32Array, dx, dy}` for bulk moves by index), `transform` (`GroupTransform {matrix, margin, members, certified}` for bulk affine), `turn: true`, `canvas {before, after}`, `name {before, after}` (project name), `grid: GridChange`, `origin` (source set for merged steps).
- `touchCount` = elements + move members.

## DOM-03 Names (`domain/names.ts`)

- `nameLimit` 256 chars; `reservedPrefix` "mappd-".
- Default prefixes: rect "rect", circle "circle", path "path", text "txt", image "img"; `defaultName(type)` = `PREFIX_1`.
- Issue levels: error = empty, spaces, duplicate, reserved; note = starts-with-number, starts-with-hyphen, invalid-symbols (anything outside `[A-Za-z0-9_-]` and spaces).
- `nameIssues` caches results (cleared above 100,000 entries); fast path for plain names.
- `cleanName`: drop C0/C1 controls, trim, cut to 256 (no broken surrogate pair).
- `sanitizeName(raw, fallback)`: clean, NFKD, strip marks, non `[A-Za-z0-9_-]` runs → "-", trim "-", prefix "_" if it starts with a digit or "mappd-", cut, fallback if empty.
- `nextFreeName(base, taken)`: base if free, else `STEM_N` (stem drops a trailing `_digits`; N from 1, with optional counter cache). `NamePass` tracks names taken during one batch.

## DOM-04 Name grid (`domain/grid.ts`)

- Limits: 50 columns, 1,000,000 cells; one cell max 32,767 chars (`cleanCell`). Key header "name".
- `normalizeGrid`: empty headers → ["name"]; cut columns > 50; header cleaned with `cleanName` (blank col 0 → "name"); rows capped at `floor(1e6 / columns)`; rows padded or cut to width; key cells cleaned. Returns notices: unreadable, rows-cut, columns-cut, cells-cut, keys-cleaned (counts).
- `coerceGrid(unknown)`: tolerant reader; numbers and booleans become strings; bad shape → `unreadable` notice.

## DOM-05 Grid import (`domain/gridImport.ts`)

- `headerWords` name, id, key, code, label. `previewRows` 50.
- `guessHeader`: true if row 0 holds a header word, or a column whose head is text while the next 50 rows hold only numbers.
- `guessKeyColumn`: first header word column if header, else the column with most cells that match an existing bound name.
- `incomingGrid`: moves the key column first, generated headers `name`, `column_N`; keys cleaned.
- `importStats`: rows, matched, duplicates (sum of repeated keys), blank, keyErrors.
- `mergeGrid(current, incoming)`: match columns by trimmed lowercase header, add new columns at the end; match rows by key (first unused match), update matched rows, append the rest. Returns updated, added, newColumns.

## DOM-06 Delimited text (`domain/delimited.ts`)

- Delimiters `,` `\t` `;`. `detectDelimiter` samples first 10 records (quote aware, BOM stripped) and picks the delimiter whose most common per-record count wins (ties → larger count). Default ",".
- `parseDelimited(raw, d, limits)`: RFC 4180 style; doubled quotes; CR, LF, CRLF; quoted CR → LF; unterminated quote re-scans as literal `"`; errors `columns` or `cells` against limits; pads rows to max width.
- `readTable(raw, d, {rows, columns})`: like parse but cuts extra rows and columns and counts filled cells cut; `squareRows` trims trailing empty columns and rows.
- `encodeCell(value, d, guard)`: guard prefixes `'` when the value starts with `= + - @ \t \r` (formula guard); quotes when it holds d, `"`, LF or CR.
- `toTsv` / `fromTsv` (clipboard; trailing newline dropped). `csvFile(rows)` = UTF-8 BOM + CRLF rows + trailing CRLF, formula guard on.

## DOM-07 Order keys (`domain/order.ts`)

- Fractional index strings over the 62-char alphabet `0-9A-Za-z`. `keyBetween(a, b)` (throws if a >= b), `keysBetween(a, b, n)` (balanced), `sequentialKeys(n)` = "a" + fixed width suffix digits from index 1 (radix 60). Stacking order = string compare of `orderKey`.

## DOM-08 Reading order (`domain/reading.ts`)

- `readingOrder(placed)`: sort by center y, then group into lines while |y − line mean y| ≤ median line height / 2; each line sorted by x. Used by "Assign keys" in grid order and the Names "view order".

## DOM-09 Rotation (`domain/rotation.ts`)

- Turnable = rect, text, image. `normalizeAngle`: to (-180, 180], snaps within 0.005° to 0/±90/180, rounds to 0.01°, −180 → 180. `cosSin` exact at quarter turns. `turnAbout`, `turnPoint`, `toLocal`, `toWorld` (around box center), `cornersOf`, `turnedBox` (AABB of a turned box), `outerBox`, `withRotation` (drops the field at 0), `polygonsMeet` (SAT test).

## DOM-10 Geometry (`domain/geometry.ts`)

- Affine `{a,b,c,d,e,f}` (SVG order): identity, translation, scaling about a point, compose, determinant, invert, `conditionNumber`; `isSingular` = |det| < 1e-9 or condition > 1e6. `mapBox` widens by ulp (`|v|·1e-12 + 1e-9`).
- Paint bounds (`paintBoundsAt`, `geometry.ts:117-172`): rect + half stroke (turned box when rotated); circle r + half stroke; path bounds + half stroke + `rasterPad` 1; text overhang `max(2, fontSize·0.3)`; image exact. `paintPad` gives the same pad (scaled by |cos|+|sin| when turned).
- `shapeRect` (outer box, no stroke), `ownRect` (unturned box), `sizeOf`, `placeElement`, `translateElement`.
- `marqueeHit(element, rect, inside)`: inside mode needs full containment of `shapeRect`; touch mode uses SAT for turned boxes.
- Scale checks: `scaleProblem` → non-finite | zero-axis | shear | reflection | singular. `skews` tests whether a matrix shears a turned box.
- `transformElement(element, m)`: translation fast path; circle keeps a circle (r × min |scale| or min stretch); path maps points (`mapPath` axis scale or `mapPathLinear`); turnable boxes stay boxes (center mapped, width and height scaled along local axes, angle from the mapped x axis; throws on skew). `upright` picks the nearer of angle and angle+180.
- `turnElement(element, deg, px, py)`: circle moves center; path rotates points; boxes rotate center and add to `rotation`.
- `resizeMember(element, m, inGroup)`: text in a group only moves (keeps size); others mapped then rounded to whole pixels, min 1 (`roundElement`; quarter-turned boxes keep whole edges).
- Hit test `hitElement(element, wx, wy, tol)` (`geometry.ts:638-670`): hidden never hits; turned boxes test in local space; rect: inside box + (half stroke + tol); with fill "none" only the ring hits; circle similar by distance; path: `pickPath` (stroke reach = tol + half stroke; fill by even-odd crossings; cubic subdivision with a budget of 20,000 steps, `pickBudget`); text and image: box + tol.
- `rectContains`, `rectsIntersect`, `normalizeRect`.

## DOM-11 Bounds and fitting (`domain/bounds.ts`)

- `slanted` = angle not a quarter turn. `slack` 1e-6. `unionRect`, `unionOf`, `holds`, `limitsFor(canvas, box)` = union (things already outside may stay out).
- `clampShift` keeps a box inside limits while moving; `reach` and `scaleInto` cap a resize at the limits from an anchor (uniform keeps ratio); `clampEdges`.
- `fitScale` ≤ 1; `fitInside(element, limits)` shrinks about the top-left then shifts in; `tidy` snaps values within 1e-7 of a whole number.
- `fitChange`, `frameAround(frame, held, min 1)`, `turnShift`, `confine(changeSet, canvas)` (pulls changed elements inside the canvas), `fitGroup` (`bounds.ts:120-232`).

## DOM-12 Path data (`domain/path/path.ts`)

- Record list. Tag codes: M 0, L 1, C 2, Q 3, Z 4; points per tag 1, 1, 3, 2, 0. Each record has 6 float64 coords (unused zero) and 1 meta byte.
- Meta byte: bits 0–1 node mode (0 unspecified, 1 corner, 2 smooth, 3 symmetric; unspecified acts as corner); bit 2 `aliasBit` = this span ends at the contour start (closing curve); bits 3–7 reserved (must be 0).
- Storage in chunks: `chunkBytes` 16,384; 50 bytes per record with meta (327 records per chunk), 49 without (legacy, 334). Chunks have `id` and `version` stamps (global counter) so render caches and saves reuse unchanged chunks.
- `PathData`: `chunks`, `starts`, `count`, `byteLength`, `locate`, `tagAt`, `records()`, `bounds(out)` (exact curve extrema), chunk summaries (entry/exit context, box, anchors, spans).
- Builders: `PathBuilder` (moveTo, lineTo, cubicTo, quadTo, `cubicHome` = closing cubic with alias bit, close), `pathFromArrays`, `patchPath`, `splicePath`, `replaceRecords`, `setPoint`, `mapPath`, `mapPathLinear`.
- Walking: `walkPath(path, visitor, legacyClosed)`; a span with no current point starts a subpath; legacy closed paths without Z get a closing line.
- Validation `pathFault`: tag (code > 4), number (non-finite), meta (reserved bits or meta on Z), alias (bad alias use), grammar (span before M when meta present).
- `normalizedRecords` / `normalizePath`: insert missing M, drop empty Z, re-open after Z, add Z for legacy closed paths.

## DOM-13 Bezier math (`domain/path/bezier.ts`)

- `relEps` 1e-9. Evaluate, derivative, split (cubic and quad), elevate quad → cubic, `lineCubic`, exact boxes, `wangSteps` (flattening count for a tolerance), `segmentNearest`, `nearestOnCubic` (subdivision, budget 4096), `inverseCubic` and `inverseQuad` (rejoin split halves), `fitFixedTangents`, `bendCubic` and `bendQuad` (drag a point on a curve), `autoTangent`, `snapAngle` (45° steps).

## DOM-14 Path editing (`domain/path/pathEdit.ts`, `pathNodes.ts`, `pathShape.ts`, `pathRepair.ts`)

- `Topology` (contours with first, last, close index; nodes; handles) and `Patch` (record edits) classes. `bendGainLimit` 8.
- `EditResult` = unchanged | rejected {problem} | changed {path, remap, nodes, segments, focus, fallback}.
- Problems (each has a user message in the point UI): point-gone, no-handle, no-segment, no-direction, segment-gone, near-end, outside-segment, needs-two-sides, two-ends, contour-closed, contour-empty, point-no-segment, not-editing, select-two-points, locked, hidden, select-point, select-one-point, select-one-segment, select-segment, already-curve, already-curves, already-straight, select-point-or-segment, one-open-contour, one-open-end, not-a-number, select-handle, no-incoming, no-outgoing, not-path.
- Node ops (`pathNodes.ts`): moveNodes, handle get/set, moveHandle (independent breaks symmetry), pullHandle (in/out), retractHandles, convertNodes (corner/smooth/symmetric), straighten, curveSegments, bendAllowed / bendSegment / bendReach, transformNodes, insertPoint (split at t), pullPair.
- Shape ops (`pathShape.ts`): deletePoints (with or without curve refit), deleteSegments, canOpen / openAt, joinEnds, closeContour, continueBase / continueHandle (pen continues an open end), replaceContour, draftRecords.
- `modeFor(mode, p, a, b)` fits a node mode to its handles; `repairModes` fixes modes that no longer match handles (count reported on load).

## DOM-15 Demo data (`domain/demo.ts`)

- `random(seed)` xorshift32. `makeElements(count, seed=1, span=10000)`: 55% rects (`#88aaff`, half stroked `#223344`), 25% circles (`#ffaa88`, stroke `#000000` 2), 15% paths (polyline, open or closed smooth curve, `#c8e6c9` fill when closed, stroke `#111111` 2), 5% text ("label", 80×20, 14px, `#000000`). Margin 120. `makeTurnedElements` adds rotations and turns every 13th rect into an empty image. `smoothCurve` builds Catmull-Rom style cubics. Used by tests, harness and perf.
