# mappd-path

Path point editing for the native maply app. It ports these web files:

- `apps/web/src/domain/path/pathEdit.ts`
- `apps/web/src/domain/path/pathNodes.ts`
- `apps/web/src/domain/path/pathShape.ts`
- `apps/web/src/domain/path/pathRepair.ts`
- the record rules of `apps/web/src/domain/path/path.ts`

The crate works on `mappd_model::doc::PathData`. All curve math comes from `mappd-geom`. The crate knows nothing of the engine, the overlay or rune.

## Model

- A path is a flat list of `Node` records: `Move`, `Line`, `Cubic`, `Quad` or `Close`.
- A record key is its index in that list.
- A node (an anchor) is a `Move` that starts a contour, or a span end that is not an alias.
- A segment is a span, or a `Close` with no alias before it.
- `meta` keeps the mode in bits 0-1 (`MODE_BITS`) and the alias flag in bit 2 (`ALIAS_BIT`). Bits 3-7 (`RESERVED_META`) must stay zero.
- An alias is the last span of a closed contour when it ends on the start point. It is not a node of its own.

## API

### Reading

| Item | Use |
|---|---|
| `topology::Topology::new(&path)` | Splits the path into contours. Every edit takes a `&Topology`. |
| `topology::PathQuery` | Reads one topology: `point`, `control`, `mode`, `is_node`, `is_segment`, `nodes_of`, `segments_of`, `all_nodes`, `all_segments`, `ends`, `incoming`, `outgoing`, `is_end`, `curved`, `handle`, `in_handle`, `out_handle`, `cubic`, `evaluate`, `fitted_mode`. |
| `topology::Contour` | `start`, `last`, `close`, `alias`, and `end()` for the key after the contour. |
| `topology::mode_for` | The mode that the handles of one node allow. |
| `topology::unit` | A unit vector, or `None` for a zero or endless length. |
| `meta::Mode` | `Unspecified`, `Corner`, `Smooth`, `Symmetric`, with `of`, `bits`, `linked` and `effective`. |
| `meta::{end_slot, point_count, is_span}` | Record layout facts. |
| `build::PathBuilder` | Builds paths: `move_to`, `line_to`, `cubic_to`, `quad_to`, `cubic_home`, `close`. |

### Bounds

| Item | Use |
|---|---|
| `bounds::BoundsCache` | Keeps one `ChunkSummary` per chunk of `CHUNK_SEGMENTS` records, like the web `PathChunk` summary cache. Keep one cache for each path element. |
| `BoundsCache::bounds(&path)` | The tight path box. It walks only the chunks whose records or entry state changed. |
| `BoundsCache::span_count(&path)` | The number of spans, from the same summaries. |
| `BoundsCache::summaries(&path)` | The summary of each chunk, in order. |
| `BoundsCache::walked()` | How many chunk walks the cache did. |
| `bounds::path_bounds(&path)` | The same box with no cache. |
| `bounds::chunk_summary(records, Entry)` | The summary of one record run. |

The web shares unchanged chunk objects between path versions and caches a summary on each one. The model has one flat record list. So the cache cuts the list into windows of `CHUNK_SEGMENTS` (327) records, the web chunk size. It reuses a window summary when the records match bit for bit and the entry state is equal. An insert or delete moves every later window, so the cache walks those windows again.

### Records

| Item | Use |
|---|---|
| `records::path_fault(&path, MetaSource)` | The first `PathFault` (`Number`, `Meta`, `Alias`, `Grammar`), or `None`. `MetaSource::Missing` reads meta as zero and skips the grammar check, like a web path with no meta. |
| `records::editable_path(&path, Ends)` | Normalizes legacy data. It borrows the input when nothing changes. |
| `records::closed_of(&path)` | True when the last record is a `Close`. |
| `repair::repair_modes(&path)` | Fits stored modes to the handles. Returns `Repair {path, repaired}`. |

### Edits

Every edit returns `edit::EditResult`:

- `Unchanged`: the edit did nothing.
- `Rejected(EditProblem)`: the edit is not allowed. `EditProblem::key` gives the web key and `EditProblem::text` gives the user message.
- `Changed(Changed)`: `path`, `remap`, `nodes`, `segments`, `focus` and `fallback`.

`Changed::remap` is an `edit::Remap`. Call `remap.apply(old_key)` to move a selection key to the new path. It gives `None` for a key that is gone.

| Function | Web | Effect |
|---|---|---|
| `nodes::move_nodes(topo, nodes, d)` | `moveNodes` | Moves nodes with their handles. |
| `nodes::transform_nodes(topo, nodes, scale, offset)` | `transformNodes` | Scales and offsets nodes with their handles. |
| `nodes::handle_segment(view, HandleRef)` | `handleSegment` | The segment that holds one handle. |
| `nodes::handle_at(view, HandleRef)` | `handleAt` | Where one handle sits. |
| `nodes::set_handle(topo, HandleRef, target, Coupling)` | `setHandle` | Puts a handle at a point. `Coupling::Linked` keeps smooth and symmetric nodes aligned. `Coupling::Independent` makes the node a corner. |
| `nodes::move_handle(topo, HandleRef, d, Coupling)` | `moveHandle` | Moves a handle by an offset. |
| `nodes::pull_handle(topo, node, HandleSide)` | `pullHandle` | Grows one handle along the auto tangent. |
| `nodes::retract_handles(topo, nodes)` | `retractHandles` | Pulls handles onto their nodes. |
| `nodes::convert_nodes(topo, nodes, Mode, Option<HandleRef>)` | `convertNodes` | Sets the node mode and aligns the handles. |
| `nodes::straighten(topo, segments)` | `straighten` | Turns curves into lines. |
| `nodes::curve_segments(topo, segments)` | `curveSegments` | Turns lines and closes into cubics. |
| `nodes::bend_allowed(topo, segment, t)` | `bendAllowed` | False near the ends, where the bend gain passes `BEND_GAIN_LIMIT`. |
| `nodes::bend_segment(topo, segment, t, d, Coupling)` | `bendSegment` | Drags the spot at `t` by `d`. |
| `nodes::bend_reach(topo, segment, Coupling)` | `bendReach` | The segments a bend can change. |
| `nodes::insert_point(topo, segment, t)` | `insertPoint` | Splits a segment at `t`. |
| `nodes::pull_pair(topo, node, target)` | `pullPair` | Pulls two mirrored handles out of a node. This is the pen drag. |
| `contours::delete_points(topo, nodes, Rejoin)` | `deletePoints` | Deletes nodes. `Rejoin::Fit` fits one curve over the gap. `Rejoin::Plain` keeps the outer handles. |
| `contours::delete_segments(topo, segments)` | `deleteSegments` | Deletes segments and splits contours. |
| `contours::can_open(topo, node)` | `canOpen` | True when a node has a segment on each side. |
| `contours::open_at(topo, node)` | `openAt` | Splits a contour at a node. |
| `contours::join_ends(topo, a, b)` | `joinEnds` | Joins two open ends. |
| `contours::close_contour(topo, contour)` | `closeContour` | Joins the two ends of one contour. |
| `contours::continue_base(topo, node)` | `continueBase` | The contour seen from an open end, for the pen. |
| `contours::continue_handle(base, Mode, in_handle, next)` | `continueHandle` | The first out handle of a pen continuation. |
| `contours::replace_contour(topo, contour, &DraftShape)` | `replaceContour` | Writes a pen draft over a contour. |
| `contours::draft_records(&DraftShape)` | `draftRecords` | The records of a draft, for the pen preview. |

## What callers must call

### ENG-10 point editing

1. Normalize the element path once with `records::editable_path(&path, ends)`.
2. Build `Topology::new(&path)` for each edit. Read marks and handles through `PathQuery`.
3. Map each edit name to a function:

| ENG-10 name | Call |
|---|---|
| corner, smooth, symmetric | `convert_nodes` with `Mode::Corner`, `Mode::Smooth` or `Mode::Symmetric`. Pass the focused handle. |
| retract | `retract_handles` |
| pull-in, pull-out | `pull_handle` with `HandleSide::In` or `HandleSide::Out` |
| add | `insert_point` |
| curve | `curve_segments` |
| straighten | `straighten` |
| delete | `delete_points` with `Rejoin::Plain` |
| delete-fit | `delete_points` with `Rejoin::Fit`. Show `Changed::fallback` as the fit note. |
| open | `open_at`. Use `can_open` for the disabled state. |
| join | `join_ends` |
| close | `close_contour` |
| delete-segments | `delete_segments` |
| transform | `transform_nodes` |
| independent | `Coupling::Independent` for `set_handle` and `move_handle` |
| independent-bend | `Coupling::Independent` for `bend_segment` and `bend_reach` |
| node drag, nudge | `move_nodes` |
| handle drag | `set_handle` or `move_handle` |
| segment drag | `bend_segment`, after `bend_allowed` |
| anchor drag that pulls handles | `pull_pair`. Focus the out handle of `remap.apply(node)`. |

4. On `Changed`, store `path`. Remap old marks with `remap.apply`, then select `nodes` and `segments` and focus `focus`.
5. On `Rejected`, show `EditProblem::text`.
6. The engine owns `locked`, `hidden`, `not-editing` and the select-first problems. The `EditProblem` variants exist so that all messages stay in one place.
7. Run `repair::repair_modes` on each path read from storage or pasted in. The web does this in `persistence/reads.ts` and `transfer/shape.ts`.

### Pen tool

1. To draw on from an open end, call `continue_base(topo, node)`. Its `knots`, `spans` and `in_handle` seed the draft.
2. To place the out handle of a knot with an in handle, call `continue_handle(knot, mode, in_handle, next)`. The web calls it in `stage/tools/pen.ts`.
3. For a new path element, call `draft_records(&draft)` on the world draft to get the box. Then call it again on the draft moved by the rounded box origin. The web does this in `penElement`.
4. To commit a continued contour, move the draft into element space. Then call `replace_contour(topo, base.contour, &draft)`.

## Web to Rust

| Web | Rust |
|---|---|
| `modeBits`, `aliasBit`, `reservedMeta` | `meta::{MODE_BITS, ALIAS_BIT, RESERVED_META}` |
| `modeCodes`, `modeName`, `effectiveMode`, `corner`, `smooth`, `symmetric` | `meta::Mode` |
| `endSlot`, `pointCount`, `isSpan` | `meta::{end_slot, point_count, is_span}` |
| `tagCode`, `tagName` | `mappd_model::doc::Segment` |
| `chunkBytes`, `segmentBytes`, `chunkSegments` | `bounds::{CHUNK_BYTES, SEGMENT_BYTES, CHUNK_SEGMENTS}` |
| `EntryContext`, `startContext` | `bounds::Entry`, `Entry::START` |
| `ChunkSummary`, `PathChunk.summary` | `bounds::ChunkSummary`, `bounds::chunk_summary` |
| `PathData.summaries`, `PathData.bounds`, `PathData.spanCount` | `BoundsCache::{summaries, bounds, span_count}` |
| `PathBuilder` | `build::PathBuilder`. Every call takes a `Mode`; the web default is corner. |
| `pathFault` | `records::path_fault`. The `tag` fault cannot occur: the model rejects bad tags. |
| `normalizedRecords`, `normalizePath`, `editablePath` | `records::editable_path` |
| `contourEnds`, `closedOf` | `records::closed_of` |
| `Topology`, `View`, `Contour`, `contourEnd` | `topology::{Topology, PathQuery, Contour}`, `Contour::end` |
| `Patch` | crate-private `topology::Patch` |
| `modeFor`, `unit` | `topology::{mode_for, unit}` |
| `EditResult`, `Changed`, `unchanged`, `rejected`, `changed` | `edit::{EditResult, Changed}`, `EditResult::changed` |
| `EditProblem` strings | `edit::EditProblem` with `key` and `text` |
| `Remap` closures, `sameKeys` | `edit::Remap` data, `Remap::Same` |
| `bendGainLimit` | `edit::BEND_GAIN_LIMIT` |
| `independent: boolean` | `edit::Coupling` |
| `fit: boolean` | `contours::Rejoin` |
| `side: "in" \| "out"` | `mappd_model::engine::HandleSide` |
| `-1` keys and `null` | `Option<usize>` |
| span `{tag, c}` in drafts | `contours::Curve` |
| `chain`, `patched`, `neighbours`, `records` | crate-private helpers |
| `repairModes` | `repair::repair_modes` |
| `pathNodes.ts` and `pathShape.ts` exports | `nodes` and `contours`, same names in snake case |

## Not ported

- `PathChunk` storage, stamps, `stampPath`, `unstamped`, `walkPath`, `patchPath`, `splicePath`, `replaceRecords`, `activeCoords` and `pathFromArrays`. The model stores one flat record list, so there are no chunks to share or stamp. The web chunk identity check (`sameChunks`) becomes a record compare.
- `mapPath` and `mapPathLinear`. They live in `mappd_geom::path::map_points`.
- `setPoint` and `forEachSegment`. Edits change records through the crate-private `Patch`.
- The web has no rect or ellipse to path conversion. In `pathShape.ts`, "shape" means the knots and spans of one contour.
- The quick pre-scan in `modesNeedRepair` is not ported. `repair_modes` skips paths with no smooth or symmetric node, then compares each node with `fitted_mode`. The result is the same.

## Tests

- `tests/path_edit.rs` ports every case of `pathEdit.test.ts`. The random tests use the web xorshift seeds and draw order.
- `tests/bounds.rs` ports the path bounds cases of `geometry.test.ts`, with the chunk seam case at line 34. It also checks which chunks the cache walks again.
- `tests/turns.rs` ports the baked path turn case of `rotation.test.ts` at line 101, with the mode repair check.
- `tests/nodes.rs`, `tests/contours.rs` and `tests/records.rs` cover the exported functions that the web tests miss.
