# Engine

The engine runs in sync, and each open project has one. No part of it may cost speed on the editing path.

## Files

Paths are under `src/engine`.

| File | Holds |
| --- | --- |
| `engine.ts` | `EngineCore`, its read types and outcomes |
| `service.ts` | `EngineInstance`, the one service tag. Its layer builds the clock, the id source and the stamp seed from Effect `Clock` and `Random` |
| `actions.ts` | `EngineAction` and `applyAction`, the panel command map |
| `steps.ts` | Shared steps: the id source (`makeIds`), needs, snaps, gesture checks, names |
| `commands.ts` | Commands, plans, outcomes, `InvalidReason` |
| `edits.ts` | Edit builders: add, remove, set fields, move, duplicate |
| `nameEdits.ts` | Rename, rename in reading order, Fix names, name suggestions |
| `gridEdits.ts` | Grid edit builders: cells, paste blocks, rows, columns, headers, key rows, grid replace |
| `gridView.ts` | Grid row windows with search, filter and sort, element binding, grid totals |
| `document.ts` | The document and its read view |
| `prepare.ts` | The sliced load that builds a document and its index |
| `indexes/indexes.ts` | `Indexes`: names, locks, issues, size heaps, snap targets |
| `indexes/indexCore.ts`, `indexes/spatial.ts`, `indexes/flatTree.ts`, `indexes/heap.ts` | The flat R-tree, affine groups, the delta forest and heaps |
| `history.ts` | Undo and redo stacks, byte count, pins |
| `session.ts` | Selection, gestures, preview, camera |
| `points.ts` | The point editor, point picks and point commands |
| `access.ts` | Modes, needs, phases |
| `publisher.ts`, `topics.ts` | Topics, commits, the frame flush |
| `projections.ts` | Slices, rows, grid rows, the stage read view |

## Parts and calls

```mermaid
flowchart LR
  subgraph UI["Effect UI (project scope)"]
    LP[Left panel] & RP[Right panel] & SB[Status bar] & GR[Grid view]
  end
  subgraph Stage["Stage Mount (owns the rAF)"]
    IN[Pointer + keys] --> DRAW[Tiles + layers + overlay]
    MIR[(Mirror queue)] --> WRK[Raster worker]
  end
  subgraph Engine["Engine"]
    CTL[EngineController.setMode / close] --> ACC{Access}
    ACC --> CMD[run / undo / redo]
    ACC --> GES[gestures]
    ACC --> SEL[select intent]
    DOC[(Document)] --- IDX[(Indexes)]
    HIS[(History)] --- SES[(Session + preview)]
    PRJ[(Projections)] --- PUB[(Publisher)]
    SCN[(Scene read view)]
  end
  IN -->|start / move / commit / cancel| GES
  IN -->|pickAt / pickHandle| IDX
  DRAW -->|scene, once per mount| SCN
  DRAW -->|flush at end of rAF| PUB
  PUB -->|"onScene, O(1)"| MIR
  WRK -->|installIndex, installSnap| IDX
  LP & RP & SB & GR -->|"slice / rows / gridRows + generation"| PRJ
  PUB -->|onFrame mask| UI
  PUB -->|onCommit, every edit| SAVE[Persistence]
```

## A drag

```mermaid
sequenceDiagram
  participant S as Stage rAF
  participant E as Engine
  participant P as Session preview
  participant D as Document + Indexes + History
  S->>E: startGesture(intent) → id
  Note over E: lock check, snap targets from cache in O(1)
  loop every frame
    S->>E: moveGesture(id, sample) → MOVED
    E->>P: update preview in place
    Note over D: untouched
    S->>E: flush()
    S->>S: compose tiles + drag layers
  end
  alt release
    S->>E: commitGesture(id, last sample)
    E->>D: one change set, group write, one history entry
    E-->>S: onCommit, onScene, frame marks
    S->>S: hold layers until the new tiles are exact
  else Escape
    S->>E: cancelGesture(id) → CANCELLED
    E->>P: drop preview, zero writes
  end
  S->>E: late call with old id → stale
```

## One edit

```mermaid
flowchart LR
  A{gate: mode, phase, gesture} -->|denied| R[rejected]
  A --> B["plan (phase = planning)"]
  B -->|rejected| R
  B -->|unchanged| U[no revision, no publish]
  B -->|"planned, empty"| S[selection only]
  B -->|planned| C[document.apply]
  C --> D["indexes.apply: affine group or delta forest, never a tree build"]
  D --> E[session.reconcile + replace]
  E --> F[history.record]
  F --> G["publish (phase = dispatching)"]
```

## Moving selection on the stage

```mermaid
flowchart TD
  A{selection in paint order?} -->|every visible element moves| X[all: reuse the base tiles]
  A -->|one unbroken run| Y[run: lower + selection + upper layers]
  A -->|scattered| L[lift: selection on top while it moves]
  Y & L --> Q{layers ready at pointer down?}
  Q -->|no| O[outline until the full set lands]
```

## The index while a rebuild runs

```mermaid
flowchart TD
  C[commit] --> K{change kind}
  K -->|"move with certified containment"| G[write the affine group: matrix, margin, version]
  K -->|other geometry| F[delta forest: ≤ 4 trees]
  K -->|style only| N[no tree work]
  G -->|"over 16 groups, singular, reflow"| F
  G & F --> W["worker rebuild starts ≤ 300 ms after the first unfolded commit"]
  W --> I{"installIndex: catch-up ≤ 1 ms?"}
  I -->|yes| S[swap the base tree]
  I -->|"no, 2 drops"| R[replay in ≤ 1 ms idle slices, then swap]
```

## Modes

The engine checks the gesture id before the mode, so an old call always gets `stale`.

| Call | loading | read-only | ready | closed |
| --- | --- | --- | --- | --- |
| `slice`, `rows`, `gridRows`, `binding`, `moveCamera` | yes | yes | yes | no |
| `hover`, `pickAt`, `pickHandle` | null | yes | yes | no |
| `select`, marquee | no | yes | yes | no |
| `run`, `runGrid`, `undo`, `redo`, edit gestures | no | no | yes | no |
| `applyRemote` | yes | yes | no | no |
| `prepare` | yes | yes | yes | no |
| `install` | yes | yes | no | null |

`closed` is final. `setMode` ends a gesture only when the new mode forbids it.

## Rules

1. A gesture lives in the Session preview. The document, indexes, history and save queue stay untouched until commit.
2. Each gesture call carries a `GestureId`. `commitGesture` takes the last sample first. `cancelGesture` writes nothing.
3. Only move, resize, `anchors` and `point-box` gestures get snap targets. They come in O(1) from a cache built in idle time. If the cache is not ready, snapping uses the artboard only.
4. Locks block move and resize. `pickHandle` returns null for a locked selection. Point gestures check their target at start through `pointTarget`. A pick skips locked elements, so a press on one starts a marquee or hits the element below.
5. A command reads the document, indexes and selection through read-only types. All checks that can fail run during planning, before any write.
6. A write during planning or during commit listeners gets `busy`. There is no commit queue. Listener errors stay isolated.
7. An edit runs in this order: document, indexes, selection, history, publish.
8. Undo applies the stored change set backward. It builds no inverse.
9. `select` returns `busy` during a gesture. Before that reply, every gated call runs `settle`. It asks the attached stage to commit a gesture whose pointer already came up, so a key in the same tick as a release still lands. `applyAction` and copy call `settle` first too, so they read the new selection. A gesture still under the pointer stays `busy`. The marquee resolves against `gesture.selection` with its `inside` and `add` flags. `inside` tests the outer box. The crossing mode tests the turned corners of a rect, text or image against the marquee through `marqueeHit`.
10. The UI selects by intent, including a Shift range. It never sends 50k ids.
11. `TopicMask` numbers carry every mark, so no flush allocates.
12. The stage rAF is the only frame driver. It calls `moveGesture`, then `flush`, then draws. With no stage attached, the Publisher runs its own rAF. With a stage attached, each `mark` calls the stage's wake callback, so an idle stage still sees selection, hover and camera changes.
13. Each topic has one immutable slice. Slice, row and grid row queries carry the generation. A stale generation returns null.
14. Rows and grid rows come in bounded windows. The filtered id list gets cached per generation, filter and the revisions that affect it. Camera, preview and fill changes never rebuild it. With no search or filter, the list reads the document stack in place, top first, and finds a row by binary search, so an edit rebuilds nothing. The cache keeps the last eight lists of the current revision and drops older ones. A filtered list is an Int32Array of slots, so the GC never walks it. The index core caches each lowercase name per slot, and the scan walks the stack as slots, cached per order change. A longer search that holds an older one filters that list and skips the full scan. Scratch buffers get reused across searches.
15. The stage reads one live view per mount: document, indexes, selection, gesture and camera. It never copies elements per frame. `onScene` hands it each commit, remote patch and load in O(1).
16. Fixed results are shared constants: `MOVED`, `CANCELLED`, `SELECTED`, `UNCHANGED`, `busy`, `stale`.
17. The pointer path uses a scratch area, reused traversal stacks and caller-owned output arrays. Production client calls are plain sync calls.
18. Index updates look at the changed fields. A fill change never touches the tree. No commit builds a tree on the main thread.
19. The base tree is a flat STR tree in typed arrays, 16 entries per node. Boxes hold paint bounds with real stroke outsets. Each entry carries its `orderKey`, so a pick needs no sort.
20. Each base entry has a group id in an Int32Array: 0 in place, −1 removed, else one of at most 16 affine groups. A group holds a matrix, a world margin and a version.
21. A query on a group expands by its margin, maps through the inverse matrix, and takes the box with outward rounding. The exact test uses current geometry.
22. An element joins a group only when its containment is certified. A path command certifies in O(1). A near-zero determinant, a large condition number or a text reflow sends it to the delta forest.
23. A move of a whole group composes its matrix in place. A group goes back to 0 only at identity with margin 0. Undo restores the recorded group state, never the inverse matrix.
24. The delta forest holds at most 4 trees. A new batch merges with every tree no larger than itself. If none fits, it inserts per item or merges with the smallest.
25. The worker rebuild starts at most 300 ms after the first unfolded commit, and requests coalesce. `installIndex` replays the commits since the build. The replay takes at most 1 ms, and its cost check is O(1).
26. After 2 dropped installs, the replay runs in idle slices of 1 ms or less, then swaps.
27. A dense Int32Array maps slot to base entry. `SelectionRef` carries its slots. A large selection keeps its membership as a byte per slot, not as a `Set`.
    - The index core keeps an anchor, a box offset and size, and type, lock and show flags for each slot. The anchor is `x` and `y`, or `cx` and `cy` for a circle. The box is the anchor plus the offset, and the far edge adds the size. A zero flag word marks a slot whose facts need a fresh read of its element.
    - `moveBy` reads the selection box from those arrays. The core keeps the last box with its slots and a version, so the move reuses the box the panels read.
    - A `moveBy` below 2048 members builds one change per element, as before. From 2048 members up it builds a slot move: `{ ids, members, dx, dy }` in `ChangeSet.moves`, with no element changes and the usual certified group transform. A move drag of 2048 or more members commits the same slot move, as long as each member stays inside the limits that `confine` would check. Otherwise it builds one change per element, as before.
    - A slot move adds `dx` and `dy` to each member's anchor and marks the slot as drifted. It builds no element. The drifted slot keeps its old element object for every other field.
    - A read builds the element on demand: `byId.get`, `element(slot)`, a pick hit and any iteration of `byId`. The new element goes back into the document map and the slot. So it is built once per batch of moves, not once per move.
    - Search, the worker index input and the forest read paint boxes from the anchors with `paintBoundsAt`, with no element built. The summary reads `x` and `y` from the anchors.
    - An undo subtracts the step. When `x + dx - dx` would not give back `x` for some member, the forward pass keeps the old anchors for that move, and the undo writes them back. A slot whose anchor lands on its old element's anchor stops drifting, so undo before any read gives back the same element objects.
    - Any other edit of a drifted element reads it first, so the change holds a built element.
    - The spatial index records the group of each moved member. When all members share one group it stores that one number, not an array.
    - The selection box, lock state and type list come from one pass over those arrays.
    - Slots follow the document's id order until an id comes back to an old slot, such as on the undo of a delete. Until then, select all walks the slots and their flags and needs no id lookups.
    - The summary reads the lock and show flags from that pass. It reads each other field only from the types that hold it, and it stops a field at its first mismatch.
    - A delete of 2048 or more slots retires them from the spatial index under one record. Its undo puts each slot back in its old group when that group keeps the same matrix and margin. Any other slot goes back through the usual batch.
    - One apply revives its added slots before it retires its removed ones. A record serves only the same slots, in the same or the reverse order. So a change that removes and adds 2048 or more slots each puts the new slots through the batch, and its undo and redo revive.
    - A delete of the whole selection, in selection order, clears the selection in one step. It also clears the hover and the anchor when they were in it.
    - A delete and a resize read the selected elements by slot. The resize ratio check reads the type flags from the measure pass. The measure pass also returns `pad`, the largest gap between a member's shape box and its paint box, so a caller can pad the box to cover the paint.
28. Snap targets build in the worker at 64 steps per axis and arrive through `installSnap`. Moved groups drop out.
29. These cases may miss the hover gate and need the user's approval: paste, duplicate, import, non-uniform commands, singular transforms, failed containment, group overflow, forest merge, undo of a delete.
30. The minimum canvas size uses two max heaps over element width and height, as in v1. They compact when stale entries outnumber live ones. A move never touches them. The canvas panel hint uses the held box instead, read only while nothing is selected.
    - The index core keeps the held box for the last canvas it saw. An edit grows it in O(1).
    - It scans again only when an element on its edge moves or goes, a group move runs, or the canvas changes. That scan reads the per-slot boxes.
    - `setCanvas`, the canvas drag and the panel hint all read this one box.
31. The name grid stores cell changes. A name-to-row index serves renames.
    - A name of only ASCII letters, digits, `_` and `-` that does not start with a digit, `-` or `mappd-` has no issues. `nameIssues` returns at once for it, with no cache lookup.
    - `issueLevel` sorts issues. `empty`, `spaces`, `duplicate` and `reserved` are errors. `starts-with-number`, `starts-with-hyphen` and `invalid-symbols` are notes.
    - `withIssues` and `issueCount` hold only elements with an error. `issuesOf(id)` still lists notes, so the list can show its hint mark.
    - Names and grid keys hold at most 256 characters. `cleanName` in `src/domain/names.ts` drops control characters, trims and cuts at a whole character. Every rename, paste and load runs it.
    - `fixNames` sorts its targets by stack rank and runs one `NamePass` for all of them. It reads the grid keys from `keyRows` and skips any name that equals one. The change set is one entry labelled "Fix names".
    - `renameEach` names a multi selection `base_1` to `base_n`. Its `NamePass` counts a name as taken only when an element outside the selection holds it.
32. History bytes = undo `before` bytes + redo `after` bytes + change-set structure + fixed entry cost. A field counts only when its identity changes. Each entry charges its `selectionBefore` in full, and its `selectionAfter` only when it differs. All sizes are upper bounds.
    - Two coalesced group moves over the same members merge change by change, with no id map. The merged entry keeps one group transform: the two matrices composed and the margins added. So it keeps the group move byte count.
    - Two coalesced slot moves join their step lists. They keep the composed transform only over the same members. A slot move counts its members, ids and steps as structure.
    - A merge of slot moves that keeps the group transform sets `origin` to the first change set of the merge. The spatial index keys its group records by `origin` when a change set has one. So the undo of a merged entry restores the group state from before its first step, and puts no member through the forest.
    - A slot move also counts the old anchors that the core keeps for its exact undo. History asks the index core for that size when it records or merges the entry.
    - A slot move coalesces with an element change set only when that set is a plain move: a certified translation whose updates change only the anchor, and whose undo by subtraction gives back each old anchor. History then turns the set into a slot move and joins the step lists. Any other element change set starts a new entry.
33. History keeps asset pins. When history becomes an asset's last holder, the save that drops the durable ref to 0 also writes a lease row. The lease lasts as long as that tab's Web Lock.
34. Each asset gets its ref or lease row before the commit that uses it. A new blob writes the row in the same transaction as its put. A reused hash checks that the blob still exists, then puts the bytes again or rejects the edit.
35. The collector runs only when the save queue is empty. Its last check and the delete share one IndexedDB transaction.
36. Saves track dirty pages. Pages get decoded once, at load and import.
37. Path and text caches key on shape and layout inputs, never on the whole element.
38. `PathData` holds sealed, immutable chunks of up to 16 KiB, split at segment ends. An edit copies at most 2 chunks. Code reads a chunk through tag iterators.
39. The overlay is imperative SVG inside the stage Mount. The engine Layer lives at project scope, so a switch to the grid keeps history.
40. Binding:
    - A row binds to each bindable element whose name equals its key, by exact match with case. A blank key binds to nothing. The grid stores no blank row for elements.
    - The index core keeps `keyRows` (rows per key), `bindCount` (bindable holders per name), `unbound` (bindable elements with no row), `rowTotals` and `bindableCount`. Each rename, bindable change, add, remove and grid change updates them in O(1) per touched key. `bindRevision` counts those changes.
    - A row is `missing` with no holder, `bound` with one and `conflict` with more. A row issue is `blank-key`, `duplicate-key`, `key-error` or `key-note`. `rowTotals.issues` counts rows with any issue except a lone `key-note`.
    - An element is `bound`, `unbound` or `off` (not bindable). The rows window adds `bind` to each row: one of those, or `none` for a type that cannot bind.
    - The indexes mark `Topic.grid` when `bindRevision` or the live count moves, or when a change set has a grid change.
41. Grid edits:
    - `gridEdits.ts` builds each edit as one change set with one `GridChange`. A paste that adds columns and rows is one `batch` entry. A delete of scattered rows is one `batch` of row runs, last run first.
    - Column 0 holds the keys. `insertColumns` and `removeColumns` refuse it with `key-column`. A blank header 0 reads as `name`.
    - A key cell runs `cleanName`. Any other cell keeps its spaces and cuts at 32,767 characters with `cleanCell`.
    - The grid holds at most 50 columns and 1M cells. Rows have no cap of their own, so a one-column grid holds 1M rows. The cell cap also keeps an `.xlsx` export under Excel's row limit. An edit past a limit gets `invalid` with `grid-limit`. An index out of range gets `grid-range`.
    - `replaceGrid` and every load, import and remote patch run `normalizeGrid` first. It pads or cuts rows to the header width, cleans keys and cuts past the limits. It returns the same grid when nothing changed.
    - `runGrid` runs a grid command and keeps its problem: a limit, `key-column` or `range`. The grid slice shows it until the next grid edit or `ClearGridProblem`.
    - `addElementRows` adds one row per bindable element with no row, in stack order. It skips blank names and names with an error.
42. Grid views:
    - `gridRows` serves a window of rows. Each row carries its index, its cells for the asked columns, its status, its issues, its holder count and a key suggestion. `keySuggestion` cleans a key with an issue and gives it a free `_N` name among the grid keys. The window holds at most 20k cells.
    - A search, filter or sort builds an Int32Array of row indexes. The cache keys it by grid object, index core and query. A status filter also keys it by `bindRevision`. It keeps six lists.
    - Search matches any cell, with no case. Sort uses a numeric collator, so `seat_2` comes before `seat_10`. Blank cells go last in both directions.
    - `binding(id)` returns the element's status and its first row. The first-row map builds once per grid object.
    - The grid slice holds the headers, the row count, the totals and the problem. Totals count rows by status and issues, and elements as bound, unbound and off.
    - `gridOrder(query)` hands out the same cached list, or null for the plain view. The Names view maps view positions to grid rows through it.
    - A rows filter with `unboundOnly` walks only slots in `unbound`. Its cache key adds `bindRevision`. `SelectRange` and `SelectListed` take the same flag.
    - `SelectKey` selects the top holder of one key, by document rank, through `holdersOf`.
43. Text and image elements have `bindable: false`. `bindableByDefault` in `src/domain/model.ts` is the one source for the default of each type, and `canBind` says which types may bind. `setFields` drops a `bindable` patch for text and images.
44. Stage surfaces take at most 128 MiB per visible tab. One surface = CSS width × CSS height × DPR² × 4.
45. A read-only tab changes its document only through `applyRemote` or `install`. Neither writes history or calls `onCommit`, so the save queue never sees them.
46. `applyRemote` builds `before` from the document itself. It returns `busy` during a gesture and `stale` when the generation moved.
47. A user edit to a missing id gets `rejected`, never an upsert. New elements from another tab arrive only through `applyRemote`.
48. Gesture ids stay unique across loads.
49. An element payload caps at 32 MB. The history byte pass checks it for each changed payload field and returns `invalid` before any write. A move skips it.
50. `prepare(source, keep)` builds the next document in idle slices, and the worker builds its index. `"session"` keeps the surviving selection and anchor. A takeover uses `"fresh"`.
51. `install(prepared)` swaps document and indexes in at most 2 ms. It returns `busy` during a phase or gesture. It returns `stale` when the selection or the patch base moved, and the caller prepares again.
52. `onScene` fires for each commit, remote patch and install. It only hands over a ref.

## Point mode

The Session holds one `PointEditor`. Its target is a path id, or null outside point mode. Each entry starts a new `session` number, so old history marks never match a new session.

| Call | Does |
| --- | --- |
| `enterPoints(id)` | Gates on `edit`. Refuses a missing, non-path, hidden or locked target. Selects the path alone, then calls `editor.begin` |
| `exitPoints()` | Calls `leavePoints` |
| `selectPoints(intent)` | Gates on `select`. Changes marks only. `toggle-focus` toggles the focused anchor or segment |
| `runPoints(command)` | Gates on `edit`, runs the command on the editor, then commits through `commitPlan` with `points` in the plan |
| `openFit`, `applyFit`, `cancelFit` | Hold one Delete and fit preview. Apply checks that the element did not change |

`pointTarget` returns the target element only when all of these hold:

1. The element exists and is a path.
2. It is visible and unlocked.
3. The mode is `ready`.
4. The selection holds that element alone.

Rules:

1. One routine, `leavePoints`, leaves point mode. It ends an open point gesture, then ends the editor. Every exit goes through it.
2. `syncPoints` runs after each selection change, commit, remote patch and mode change. When `pointTarget` returns null, it calls `leavePoints`. When the element changed, it binds the editor to the new element and keeps valid marks.
3. `applyPoints` runs a plan's `points` part. `exit` leaves point mode. `topology` bumps `lineage`, so a drag after a topology change never merges with the edit before it. `marks` and `select` set the marks after the bind.
4. `commitPlan` stores `points.keep()` before and after the write as `pointsBefore` and `pointsAfter`.
5. Undo and redo call `restorePoints` only while point mode is on. It restores the stored marks only when `editor.matches(keep, element)` holds: same target, same session, same `PathData` ref and same origin. In other cases it binds the editor afresh, or leaves point mode when the target fails.
6. Undo and redo never enter point mode.
7. A history admission failure writes nothing. The gesture ends, while the revision, the path, the undo stack and the marks stay as they were.
8. `install` and `close` end the editor through `session.reset` and `points.end`.

## Owners

| Owner | Holds |
| --- | --- |
| Stage spec | rAF, overlay, input, tiles, drag layers, mirror, raster worker, `attachStage` |
| Query spec | Generation keys, idle lifetime, row and cell limits |
| Persistence spec | Dirty pages, page format, decode at load, leases, collector |
| Project spec | Web Lock, takeover, read-only follow, `applyRemote`, `prepare` and `install` callers |

## Your decisions

| Question | Recommended |
| --- | --- |
| Select-all with locked elements | Leave locked elements out |
| One edit over 64 MB | Open: keep it and drop older entries with a warning, or make it non-undoable |
| Slow index cases in rule 29 | Approve them if B6 shows they miss the hover gate |

## Tests

| Test | Gate |
| --- | --- |
| Release of a 50k drag | Event to display ≤ 100 ms. Exact pixels p95 ≤ 1 s, zero dropped frames |
| Hover | Event to draw ≤ 1 refresh, event to display ≤ 2 refreshes, with commits running |
| Input lag | Input to paint during a drag takes one frame |
| Lifted drag | Pixel match with a full ordered repaint after the swap |
| Index | Group and forest queries match a brute-force scan. Rebuild starts ≤ 300 ms, replay ≤ 1 ms. Time each case in rule 29 |
| Snap cache | Worker build time, how often the artboard fallback runs |
| Style scrub | B3 in the stage spec |
| Marquee | Capped visits while it moves, release time |
| Stage memory | ≤ 128 MiB at DPR 1, 2 and 3 |
| PathData | Edit, split and iterate cost by segment count (B2) |
| 50k load | First paint ≤ 1.5 s, install swap ≤ 2 ms (B4) |
| 50k save | ≤ 1 s, main thread ≤ 150 ms in ≤ 2 ms slices (B4) |
| History bytes | Formula vs a brute-force count over random undo, redo, eviction |
| Row list | Live streams and cost after a fast fling |

## Build notes

The code in `src/engine` follows this spec with the changes below.

| Spec | Build |
| --- | --- |
| `ownIssues` map | `issuesOf(id)` builds the list on demand |
| `minSize` | `minWidth()` and `minHeight()` read two max heaps |
| `names` holds a set per name | A name with one holder stores the id. A set appears at the second holder |
| `FlatTree.orderKeys` | Not built. A pick reads the document order key |
| `BuiltIndex` | Carries `generation` |
| `Prepared` | Carries `baseGeneration` and `input()` for a worker build |
| `IndexRead` | Adds `element(slot)` and `rowsRevision`. `element` builds a drifted element on read |
| `Slices.selection`, `Slices.gesture` | Add `selectionRevision` and `kind` |
| `EditError` | Has no `owner` kind. `Errors.owner` stays read-only |
| Point intents | `anchors`, `handle`, `bend` and `point-box` build a baseline at start through `pointBaseline`. `point-marquee` has none. A `point-marquee` click without a move and without `add` clears the point selection. With `leave`, set when the press found no hit and no marks, that click leaves point mode. A drag never leaves |
| Point coalesce | Point drags, nudges and field scrubs merge per `target:session:lineage:epoch` and node set |
| Drag start | A gesture other than a style scrub stays still until the pointer goes 3 screen px (`dragThreshold`) |
| Move | Snaps first. An axis with no snap rounds the new edge to a whole unit. Then the move stops at the canvas bounds |
| Resize | `resizeBox` moves only the dragged edges, snaps them and rounds them. Alt mirrors around the centre. Shift, a selection of only circles, a selection with an image, or a selection with a shape at an angle that is not a multiple of 90° keeps the ratio. A plan that would skew a turned shape returns `invalid` with a `shear` scale problem. A side handle then grows the other axis around its centre. Each sample starts from the gesture start box, so a drag out and back lands on the start box. A uniform resize keeps one exact factor after rounding: the dragged axis rounds, and the other axis follows it. One turned rect, text or image resizes in its own frame (`OwnStart`). At an angle that is not a multiple of 90°, `ownResize` turns the pointer into the start frame, runs `resizeBox` there with snaps off, and turns the new centre back. The far side keeps its world point. Only an image keeps the ratio. The turned outer box must stay inside the canvas limit; when a sample breaks it, the sample bisects toward the press point, as point drags do. The preview carries `own`, the new own box and angle, and the commit writes that box. At a multiple of 90°, the outer box edges are the real edges: `turnHandle` names the world side of the grabbed handle, and the plain resize runs with its snaps. Both paths put the own box in `Slices.gesture.frame` |
| Canvas bounds | `src/domain/bounds.ts` holds one rule. An edit may not move an element's geometry box past the union of the canvas and its box before the edit. The box leaves out stroke. Move, resize, nudge, the X Y W H fields, align, point drags and the pen stop at that line. A uniform resize scales back to the first edge it hits. A W or H field on one shape stops the edited side at the edge and leaves the other side alone; an image keeps its ratio, at any selection size. A W or H field on a group clamps the whole group box, so each shape scales by the same factor. Results within 1e-7 of a whole unit snap to it, so no value like 999.999999 lands in the document. A point drag bisects the sample until the path fits. A point nudge or point field stops the edited knot at the edge and leaves the other knots where they were. A new element must fit the canvas. Paste and duplicate shift the whole group in and scale it down with its ratio kept when it is too big. `confine` checks each commit as a last net. A turn never scales: when the union of the turned outer boxes leaves the limit, the whole set shifts by one vector through `clampShift`, and a turn that no shift can fit gets refused. A turn change set carries `turn: true`, so `confine` applies that rule and skips the per-shape fit. Undo, redo, a load and a remote patch skip it, so old documents keep their positions |
| Turn commands | `rotateBy(degrees)` turns the selection about the centre of its outer box. `setRotation(ids, degrees)` sets the angle of each rect, text and image about its own centre and skips circles and paths. Both send plain element changes with `turn: true` and label "Rotate", take an optional coalesce key, and return `invalid` with `no-room` when no shift fits the canvas. A selection of only circles returns `unchanged` |
| Turn drag | The `rotate` intent starts from a turn zone. `startGesture` sets the pivot and the base angle. One rect, text or image turns about its own centre from its own angle. Any other selection turns about the centre of its outer box from 0. After a committed drag, the engine keeps that pivot and the summed angle while the selection and the document revision stay the same. So a second drag on a group turns about the same point, and the pill shows the sum. The kept pivot moves with any shift back into the canvas. Each sample measures the angle about the pivot from the press point. Shift steps the total by 15° (`turnStep`). Otherwise the total pulls to the nearest multiple of 90° within 3° (`turnPull`), unless Ctrl or ⌘ is held or snapping is off. The total rounds to 0.01°. The preview is a `transform` with `turn: { by, to, frame }`, and `Slices.gesture` carries `frame` and `angle`. The commit turns each member through `turnElement` and plans through `planTurn`, like `rotateBy`. A selection of only circles returns `invalid` with `no-turn`, and a locked one returns `locked`; neither adds an undo step |
| Turn actions | `Rotate` takes `by` or `to`. `by` runs `rotateBy`, and `to` runs `setRotation` on the selection. A `Patch` with `rotation` runs `setRotation` and sends the other fields through `setFields` |
| Turned size edits | A `Resize` on one turned rect, text or image sets its own width and height and keeps the world point of its own top-left corner. An image keeps its ratio. A `Resize` on a group with a shape at an angle that is not a multiple of 90° keeps the ratio. `SelectionInfo` carries `angle` for one rect, text or image, and `own` for one turned shape, so the panel shows the own W and H |
| Canvas size | `setCanvas` grows the asked frame to hold every element that the old frame held. A drag passes the held box from its start and a coalesce key, so one drag is one history entry |
| Snap off | `setSnap(false)` turns off the frame lines too. Ctrl or ⌘ turns off snapping for one sample |
| Guides | `extendGuides` stretches a guide to cover the nearest shape on that line and the frame |
| Handles | A corner reaches 6 screen px. Side handles cover the edge between the corners and turn off under 24 screen px. Under 10 screen px a corner counts only outside the box. For one turned rect, text or image, `Slices.selection.frame` holds its own box and angle. `handleAt` turns the pointer back into that frame and measures the cutoffs on the own size. A group uses the outer box. `turnAt` finds a turn zone: a point outside the box within 18 screen px of a corner (`turnReach`), in the same frame. It returns null for a locked selection, a selection of only circles and point mode. `pickTurn` wraps it |
| `Engine` and `EngineController` | One `EngineCore` class holds every part in private fields. Callers read through read types: `DocumentRead`, `SessionRead`, `IndexesRead`, `HistoryRead`, `ProjectionsRead` and `View`. `mode()`, `snapOn()`, `framesPending()`, `gestureActive()`, `documentAssets()` and `liveAssets()` answer the rest. Persistence sees only `ProjectSink`. `EngineInstance` is the one service tag |
| Time, ids and stamps | `EngineOptions` requires `now` and `ids`. Commands read new ids from `CommandContext.newId`. No module reads a clock or random source at import. Path stamps start at 0; the `EngineInstance` layer and the raster worker entry raise them to wall time times 1000 through `seenStamp`, and reads raise them past every stored version. Tests use `testEngine` from `testing.ts` |
| Path edits | `src/domain/path/pathEdit.ts` holds the topology, the patch and the result types. `pathNodes.ts` moves knots and handles and bends segments. `pathShape.ts` deletes, opens, joins, closes and continues contours. `pathRepair.ts` repairs node modes on load |
| Point editor | `PointEditor` keeps its fields private. One nullable state holds the target, element and topology, so they are set or clear together. Session calls `setHover`, `setFlags`, `openFit`, `clearFit` and `bumpLineage`. Readers get `PointsRead`. The overlay owns handle density and passes it to each pick |
| Reasons | `EditError` `invalid` carries an `InvalidReason` union, never text. Path and point edits fail with an `EditProblem` literal. `pointsInfo().disabled` holds `EditProblem | null`. `src/ui/text.ts` holds the text for each problem, and the views map it once |
| Copy names | Duplicate and Alt-drag give each copy the next free `base_N` through one `NamePass`. Paste keeps a free name and gives a taken one the next free `base_N` |
| Align | One element aligns to the canvas frame. Centres round to whole units |

The tree build sorts packed keys with the native typed array sort. Each key holds a quantized centre and the slot, so ties keep slot order.
