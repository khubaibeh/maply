# Engine

The engine holds the open document, the session (selection, hover, gesture, point editor), history, the indexes and the derived slices the UI reads. All paths are under `apps/web/src/engine/` unless noted.

## ENG-01 EngineCore and modes

- Source: `engine.ts:126`, `access.ts:3`
- Modes: `loading`, `ready`, `read-only`, `closed` (`access.ts:3`).
- Needs per call: `read`, `point`, `select`, `edit` (`access.ts:7`). Edit calls fail in `read-only`, `loading` and `closed`.
- Phases: `idle`, `planning`, `dispatching` (`access.ts:9`). A call made during a dispatch returns the `busy` error.

Public API (`engine.ts`):

| Line | Method | Purpose |
|---|---|---|
| 197 | `mode()` | current mode |
| 201 | `snapOn()` | snap toggle state |
| 209 | `documentAssets()` / 213 `liveAssets()` | asset hashes held by doc and by doc plus history |
| 413 | `run(command)` | plan and apply one command |
| 421 / 433 | `undo()` / `redo()` | history steps |
| 445 / 500 / 519 / 575 | `startGesture` / `moveGesture` / `commitGesture` / `cancelGesture` | pointer gestures, see ENG-07 |
| 583 / 599 | `enterPoints(id)` / `exitPoints()` | point edit mode |
| 603..682 | `selectPoints`, `hoverPart`, `setPointFlags`, `runPoints`, `pointAction`, `nudgePoints`, `setPointField`, `openFit`, `applyFit`, `cancelFit` | point editor |
| 688 / 695 | `select(intent)` / `hover(id)` | selection, hover |
| 700 | `moveCamera(view)` | camera slice |
| 705 / 710 | `suggest(id, draft)` / `keySuggestions(id, draft, limit)` | name fix and key picks |
| 724 / 733 / 757 | `previewKeys` / `keyPlan` / `applyKeys` | key assign flow |
| 764 / 769 / 774 / 779 | `pickAt`, `pickHandle`, `pickTurn`, `queryRect` | hit tests |
| 788 / 793 / 799 | `rows`, `gridRows`, `binding` | virtual list windows |
| 804 / 815 | `runGrid` / `clearGridProblem` | grid commands |
| 821 / 825 | `view()` / `scene()` | slices and render read |
| 833..849 | `attachStage`, `flush`, `onCommit`, `onFrame`, `onScene` | publish hooks |
| 853..869 | `installIndex`, `indexDue`, `indexInput`, `replayIndex`, `installSnap` | worker built indexes |
| 873 / 879 | `setSnap`, `setResources` | toggles |
| 884 / 888 | `prepare(source, keep)` / `install(prepared)` | load a document (`prepare.ts:29` PreparedLoad) |
| 909 | `applyRemote(generation, patch)` | follow mode patch from another tab |
| 920 / 924 / 935 | `endSession`, `setMode`, `close` | life cycle |

## ENG-02 Errors

`commands.ts:10` EditError kinds: `locked{ids}`, `read-only`, `loading`, `closed`, `busy`, `stale`, `invalid{reason}`.

`commands.ts:19` InvalidReason kinds: `missing{id}`, `duplicate{id}`, `members`, `empty-selection`, `foreign-prepare`, `order-collision`, `zero-size`, `no-room`, `no-turn`, `grid-range`, `grid-limit{columns|cells}`.

## ENG-03 Topics

`topics.ts:1`. A bitmask tells UI parts which slice changed.

| Topic | Bit |
|---|---|
| doc | 1 |
| selection | 2 |
| summary | 4 |
| camera | 8 |
| hover | 16 |
| gesture | 32 |
| rows | 64 |
| grid | 128 |
| resources | 256 |
| access | 512 |
| points | 1024 |
| keys | 2048 |

## ENG-04 Publisher

- Source: `publisher.ts:41`.
- `Commit {generation, revision, changeSet, direction, selection, invalidated}` (`publisher.ts:6`).
- `SceneChange`: `commit`, `remote{revision, changeSet}`, `load{generation}` (`publisher.ts:15`).
- Frame scheduler: `requestAnimationFrame`, or `setTimeout(16)` when absent (`publisher.ts:22`).
- Pending topics merge and flush once per frame to listeners that subscribe by mask. Settlers run after the stage settles.

## ENG-05 Slices (derived state)

`projections.ts:23`. Every slice carries `{generation, revision}`.

| Slice | Fields |
|---|---|
| doc | name, canvas, total, types count per type, issueCount, minSize |
| selection | size, primary, box, frame (TurnFrame box+angle), locked, types, selectionRevision |
| summary | ready, fields: map of `Mixed<value>` (`same` or `mixed`) for the inspector |
| camera | View (x, y, zoom) |
| hover | id |
| gesture | active, kind, box, guides, frame, angle |
| grid | headers, rowCount, totals, problem |
| resources | fontsReady, pendingImages |
| access | mode |
| points | PointsInfo (ENG-10) plus editorRevision |

- `RowFilter {search, types, issuesOnly}`, default `noFilter` (`projections.ts:74`).
- `Row {id, name, type, issues, visible, locked, selected, bind}` (`projections.ts:90`).
- `RowWindow {total, start, rows}` (`projections.ts:101`). The list asks for a window by `start` and `count`.
- Search lists rank by score (`projections.ts:176`); keyed searches use `exact 0, prefix 1, contains 2`.

Stored versus derived:

- Stored: document elements, canvas, name, grid, history, session selection ids, camera, snap flag, point editor marks and flags.
- Derived: all slices above, rows, indexes, snap targets, summary fields, issue counts, bindings.

## ENG-06 Session and selection

- Source: `session.ts`.
- Selection: `{revision, size, ids, membership, slots, primary}` plus an `anchor` for range picks.
- SelectIntent (`session.ts:22`): `set|add{ids}`, `toggle{id}`, `range{to, filter}`, `listed{filter}`, `rect{rect, inside, add}`, `same{type|fill}`, `all`, `none`.
- Marquee: `inside` true means full containment; Alt switches to touch mode. Shift adds.

## ENG-07 Gestures

`session.ts:34` GestureIntent:

| Kind | Input | Preview |
|---|---|---|
| move | at | transform matrix translation; `copy` when Alt held (`session.ts:599`) |
| marquee | at | rect, inside, add (`session.ts:654`) |
| resize | at, handle n ne e se s sw w nw | transform matrix (`session.ts:631`) |
| rotate | at | transform with own frame (`session.ts:607`) |
| style | field fill, stroke or strokeWidth | style value (`session.ts:661`) |
| point-marquee | at, add, leave | rect (`session.ts:664`) |

Constants:

| ID | Name | Value | Source |
|---|---|---|---|
| ENG-07a | dragThreshold | 3 screen px before a move starts | `session.ts:332` |
| ENG-07b | snapReach | 6 / zoom world units | `session.ts:330` |
| ENG-07c | turnStep | 15° with Shift | `session.ts:188` |
| ENG-07d | turnPull | 3°, pulls to 0/90/180/270 | `session.ts:189` |
| ENG-07e | handleReach | 6 / zoom | `steps.ts:393` |
| ENG-07f | sideHandleMin | 24 px screen size before side handles show | `steps.ts:394` |
| ENG-07g | innerCornerMin | 10 px; under it corners hit only from outside | `steps.ts:395` |
| ENG-07h | turnReach | 18 / zoom, outside box near corners | `steps.ts:442` |
| ENG-07i | shiftFloor | 2048 members, bulk move path | `steps.ts:107` |
| ENG-07j | guideCap | 400 guides max | `steps.ts:198` |

Modifier rules:

- Move: Shift locks to one axis. Mod skips snapping. Alt copies.
- Resize: Alt resizes from center. Shift keeps ratio. `keepsRatio` is forced for images, turned shapes and circles (`steps.ts:182`).
- Rotate: Shift steps 15°.
- Handles turn with the shape: `turnHandle` maps by 45° steps on ring `e se s sw w nw n ne` (`steps.ts:436`). The stage picks resize cursors from that.
- Handle hit (`steps.ts:397`): corners first, then sides when the box is at least 24 px on screen both ways. Locked selections show no handles.
- Rotate hit (`steps.ts:444`): outside the box, within 18 px of the nearest corner. None for locked or for types that do not turn.

Snapping targets: canvas edges and center, plus the worker snap index `{xs, ys, owners}` (`indexes/indexes.ts:10`) of other shapes' edges and centers.

## ENG-08 Commands and edits

`edits.ts` plans:

| Command | Line | Rules |
|---|---|---|
| setFields | 82 | label default "Edit"; optional coalesce key |
| rotateBy / setRotation | 123 / 145 | label "Rotate"; `no-turn` if nothing turns |
| moveBy | 167 | locked rejects; clamps to bounds |
| duplicate | 197 | offset 10, 10 |
| reorder | 206 | front, back, forward, backward via order keys |
| align | 283 | left center right top middle bottom; single shape aligns to canvas, many to union box; locked rejects |
| resizeSelection | 318 | turned single shape uses own frame |
| canvas | 380 | label "Canvas", coalesce "canvas" |

`actions.ts:115` EngineAction (Schema tagged union) maps UI messages to commands. Cases: Undo, Redo, SelectSet, SelectToggle, SelectRange, SelectAll, SelectListed, SelectNone, SelectKey, SelectSame, Patch, MoveBy, Place, Resize, Rotate, Align, Reorder, Restack, Duplicate, Remove, Canvas, RenameProject, Snap, Copy, Cut, Toggle(locked|visible|bindable), FixNames, ApplySuggestion, RenameTo, PreviewKeys, ClearKeys, ApplyKeys, SetCells, WriteBlock, InsertRows, AddKeyRows, AddElementRows, AddSelectionRows, RemoveRows, MoveRows, InsertColumns, RemoveColumns, RenameHeader, ClearGridProblem, EnterPoints, ExitPoints, PointEdit, PointField, PointFlag, OpenFit, ApplyFit, CancelFit, CutPath, DuplicatePath.

Undo labels: Add, Delete, Edit, Move, Duplicate, Reorder, Align, Resize, Rotate, Canvas, Rename project, Rename, Fix names, Assign keys (`engine.ts:99`), Edit cells, Add rows, Delete row(s), Import grid, Lock/Unlock, Show/Hide, Bindable/Not bindable.

## ENG-09 History

- Source: `history.ts:422`.
- Limits (`history.ts:31`): 200 entries, 67,108,864 bytes, single payload 33,554,432 bytes. Oldest entries go first.
- Cost model: entry 256, object 64, change 48, cell 48, number or boolean 8 (`history.ts:33`).
- Coalesce: a new record joins the top one when both carry the same coalesce key (`history.ts:470`).
- Point edit keys: `pts:<lineage>:<nodes>`, `pts:<lineage>:h<node><side>`, field scrubs `ptf:...` (`points.ts:1492`).
- Undo and redo restore selection too.

## ENG-10 Point editor

- Source: `points.ts:368` PointEditor.
- Marks `{anchors, segments, focus}`. Focus is anchor, handle(in|out) or segment.
- Picks: `hit{part, distance}`, `none`, `unresolved`.
- PointSelect: set, anchor(toggle), segment(toggle), all, none, toggle-focus, rect(add), focus, traverse(±1).
- glyphBudget 600: above that many nodes the overlay stops drawing every glyph (`points.ts:100`).
- Edit names (`points.ts:1128`): corner, smooth, symmetric, retract, pull-in, pull-out, add, curve, straighten, delete, open, join, close, delete-segments.
- Action names add: delete-fit, continue, transform, independent, independent-bend (`points.ts:1147`).
- Flags: boxOn, independent, independentBend (`points.ts:339`).
- Blocks: locked gives `locked`, hidden gives `hidden` (`points.ts:1125`). When idle every action reports `not-editing`.
- PointsInfo (`points.ts:1158`): active, target, total, anchors, place, segments, mode (corner|smooth|symmetric|mixed), point, box, handle, disabled reasons per action, deleteNote, fit {open, fallback}, flags, breaks, summary, focus text.
- Nudge and field edits (`points.ts:1480`, `points.ts:1510`) clamp to bounds limits.
- Fit: preview of a curve fit over chosen segments, then apply or cancel.

## ENG-11 Indexes

- Source: `indexes/indexes.ts:115`, `indexes/spatial.ts:48`, `indexes/flatTree.ts`, `indexes/indexCore.ts:59`.
- Spatial: a packed R-tree built off the main thread (`buildIndex`, `indexes/indexes.ts:610`), node size 16, plus small delta trees for edits since the build.
- Limits (`indexes/indexes.ts:34`): groups 16, forest 4, snapSteps 64, catchUpMs 1, rebuildWithinMs 300, replayWeight 512, quietMs 60, logEntries 4096, bulkFloor 2048.
- Read API: slotOf, idOf, names map, keyRows, withIssues, locked set, docAssetRefs, type counts, minWidth/minHeight, heldBox, measure, selectable, issuesOf, search(rect), pick(point, tolerance).
- Type bits: rect 1, circle 2, path 4, text 8, image 16; flags locked 32, unlocked 64, visible 128, hidden 256 (`indexes/indexCore.ts:18`).
- Row status by holders: 0 missing, 1 bound, 2+ conflict. Row issues: blank-key, duplicate-key, key-error, key-note. Only key-note alone is not an error (`indexes/indexCore.ts:45`).
- Bind status: bound, unbound, off, plus none.

## ENG-12 Grid, names and keys

- Grid view (`gridView.ts`): problems `columns`, `cells`, `key-column`, `range` (`gridView.ts:62`).
- Key assign (`keyAssign.ts:52`, `keyAssign.ts:71`): `rankKeys` ranks exact 0, prefix 1, contains 2. `KeyPlan {pairs, shapes, skipped, left, keys}`.
- Name edits (`nameEdits.ts`): fix names, apply suggestion, rename.
- Grid edits (`gridEdits.ts`): set cells, write block, insert/remove/move rows and columns, rename header.

## ENG-13 Document defaults

- `defaultCanvas` (`document.ts:53`): x 0, y 0, width 1920, height 1080, color `#ffffff`.
- A document holds `byId`, `order` (ids by order key), `rank`, `canvas`, `name`, `grid`, `generation` and `revision` (`document.ts`).
- `generation` changes on each load. `revision` changes on each commit.
- New document name "Untitled"; empty grid `{headers: ["name"], rows: []}` (`document.ts:51`, `document.ts:115`).
