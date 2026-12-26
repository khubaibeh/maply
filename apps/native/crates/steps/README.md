# mappd-steps

`mappd-steps` holds the math of each canvas gesture step. It ports the step math of the web engine (`apps/web/src/engine/session.ts` and `steps.ts`). Inventory items: ENG-07 and the math of GES-01 to GES-08.

Each function takes a start state, the pointer sample, the keys and the zoom. It returns new geometry and snap guides. The crate keeps no engine state and draws nothing.

It builds on `mappd-model` (handles, samples, intents, shape kinds) and `mappd-geom` (frames, turns, shapes).

## Modules

| Module | What it owns |
| --- | --- |
| `snap` | Snap reach, snap targets, the step context, edge and point snaps |
| `guide` | Guide lines and how they reach out to the canvas and near shapes |
| `moving` | Drag start, move steps, nudges, the shift fit check |
| `resize` | Box resize from a handle, resize of a turned box, resize steps |
| `turn` | Turn steps with the 15° step and the 3° quarter pull |
| `handles` | Handle hits, turn zone hits, the handle turn rule |
| `rules` | Gesture needs, which gestures snap, marquee steps, ratio rules |

## API

### snap

- `SNAP_REACH = 6.0` screen pixels.
- `Snapped { delta, at }`: the shift to apply and the line it lands on.
- `SnapTargets { xs, ys }`: sorted target lines from the engine index.
- `Snapping { On, Off }`: the user setting.
- `StepContext { canvas, snap, snapping, zoom }`: the shared input of every step.
  - `reach()` gives `SNAP_REACH / zoom`.
  - `snap_edge(axis, value)` snaps one edge to the targets and the canvas lines.
- `frame_lines(frame, axis)`: the start, middle and end lines of a frame.
- `snap_axis(targets, frame, edges, reach)`: the closest snap of any edge.
  - A target wins only when its gap is `<=` the best gap so far.
  - The canvas lines come after the targets, so they win ties.
  - Between two targets at equal gaps, the lower one wins.
- `snap_point(targets, canvas, at, zoom) -> PointSnap { at, x, y }`: snaps one point per axis.

### guide

- `Axis { X, Y }` with `cross()`.
- `Guide { axis, at, from, to }`.
- `GUIDE_CAP = 400`: the most search hits one guide reads.
- `extend_guides(guides, canvas, zoom, search)`:
  - A guide on a canvas line spans the whole canvas.
  - `search(strip)` gets a strip 0.02 wide, 4000 / zoom past each end.
  - It must yield `Some(frame)` per hit, or `None` for a hit to skip (hidden, in the selection, missing). Each `None` still counts toward the cap.
  - The guide reaches to the nearest hit whose start, middle or end lies on its line.

### moving

- `DRAG_THRESHOLD = 3.0`, `SHIFT_FLOOR = 2048`, `NUDGE = 1.0`, `NUDGE_FAR = 10.0`.
- `drag_started(at, now, zoom)`: true once the pointer moves 3 screen pixels.
- `move_step(at, bounds, context, sample) -> MoveStep { shift, carry, guides }`:
  - Shift locks the move to the longer axis.
  - Alt gives `Carry::Copy`.
  - Snaps each axis unless mods are held or snapping is off.
  - An axis with no snap moves to whole pixels: `round(b + d) - b`.
  - The canvas clamp drops the guide of any axis it changes.
  - `MoveStep::matrix()` gives the translation.
- `nudge(bounds, canvas, want)`: the clamped nudge shift.
- `shift_fits(bounds, canvas, members, d)`: the check the web runs before it stores a compact shift.

### resize

- `Ratio { Free, Keep }` and `Rounding { Whole, Exact }`.
- `TurnFrame { frame, angle }`: a box with its own turn.
- `OwnStart::new(turned, bounds, canvas)` and `OwnStart::quarter()`.
- `Resize { frame, handle, at, ratio, snap, rounding, limits }` and `resize_box(&Resize, sample) -> ResizeResult { matrix, frame, guides }`:
  - Alt resizes about the centre.
  - Shift or `Ratio::Keep` keeps the ratio with the larger scale.
  - A corner snap loses its guide when the other axis sets the scale.
  - `limits` scales the box back inside and drops the guides it breaks.
  - `Rounding::Whole` rounds moved edges and keeps one pixel.
  - `Rounding::Exact` returns the identity for a flat box.
- `own_matrix(own, to)`, `quarter_frame(own, m)` and `own_resize(own, handle, at, sample, ratio)`.
  - `own_resize` works in the box's own frame. When the result leaves the limits, it halves the drag 24 times to find the last fit.
- `ResizeStart::new(at, handle, bounds, own, ratio)`: turns the handle with `turn_handle` for a quarter turned box.
  - `snaps()` is false for a box with a turn that is not a quarter turn.
- `resize_step(start, context, sample) -> Option<ResizeStep { matrix, guides, own }>`: `None` when there is no box.

### turn

- `TURN_STEP = 15.0`, `TURN_PULL = 3.0`.
- `TurnStart { pivot, base, frame }`.
- `turn_step(start, at, snapping, sample) -> TurnStep { by, to, frame }`:
  - Shift turns in 15° steps.
  - Otherwise, with snapping on and no mods, totals within 3° of a quarter turn land on it.
  - `by` and the total round to 0.01°. `to` wraps into (-180, 180].
  - `TurnStep::matrix(pivot)` gives the turn.
- `turn_initial(start)` and `turn_frame(frame, by, pivot)`.

### handles

- `HANDLE_REACH = 6`, `SIDE_HANDLE_MIN = 24`, `INNER_CORNER_MIN = 10`, `TURN_REACH = 18`. All are screen pixels.
- `SelectionBox { frame, angle, locked }`. A locked box has no handle or turn hits, as in the web.
- `handle_at(selection, zoom, at)`: corners first, then sides.
  - A box under 24 screen pixels on a side has no side handles.
  - A box under 10 screen pixels takes corner hits only from outside the box.
- `turn_handle(handle, degrees)`: steps the handle round by `round(degrees / 45)` eighths, with JS rounding.
- `turn_at(selection, kinds, zoom, at)`: the turn zone within 18 screen pixels outside a corner.
- `turns_nothing(kinds)`: true for no kinds or circles alone.

### rules

- `need_of(intent) -> Need { Select, Edit }`.
- `snaps_for(intent)`: true for move, resize, anchors and point box.
- `marquee_step(at, sample) -> MarqueeStep { rect, mode, pick }`: Alt gives `Marquee::Touch`, Shift gives `Pick::Add`.
- `marquee_initial(at)`.
- `RATIO_CIRCLE_CAP = 2000`.
- `keeps_ratio(members)`: the web rule over each member's kind and angle.
- `keeps_ratio_of_kinds(size, kinds)`: the same rule for the case where the engine knows only the kind set.

## Web to Rust

| Web | Rust |
| --- | --- |
| `session.ts` `dragThreshold` | `moving::DRAG_THRESHOLD`, `moving::drag_started` |
| `session.ts` `nearest`, `snapAxis` | `snap::snap_axis` |
| `session.ts` `frameTargets` | `snap::frame_lines` |
| `session.ts` `snapPoint`, `PointSnap` | `snap::snap_point`, `mappd_model::engine::PointSnap` |
| `session.ts` `EdgeSnap`, `Snapped` | `resize::Resize::snap`, `snap::Snapped` |
| `session.ts` `Guide` | `guide::Guide` |
| `session.ts` `Session.preview` case `move` | `moving::move_step` |
| `session.ts` `Session.preview` case `resize` | `resize::resize_step` |
| `session.ts` `Session.preview` case `rotate` | `turn::turn_step` |
| `session.ts` `Session.preview` cases `marquee`, `point-marquee` | `rules::marquee_step` |
| `session.ts` `initialPreview` | `turn::turn_initial`, `rules::marquee_initial` |
| `session.ts` `resizeBox`, `ResizeResult`, `roundEdge` | `resize::resize_box`, `resize::ResizeResult` |
| `session.ts` `ownMatrix`, `quarterFrame`, `ownResize`, `fits` | `resize::own_matrix`, `resize::quarter_frame`, `resize::own_resize` |
| `session.ts` `OwnStart`, `TurnStart`, `TurnPreview` | `resize::OwnStart`, `turn::TurnStart`, `turn::TurnStep` |
| `session.ts` `turnStep`, `turnPull`, `turnTotal`, `turnFrame` | `turn::TURN_STEP`, `turn::TURN_PULL`, `turn::turn_step`, `turn::turn_frame` |
| `steps.ts` `linesOf`, `extendGuides` | `snap::frame_lines`, `guide::extend_guides` |
| `steps.ts` `handleReach`, `sideHandleMin`, `innerCornerMin`, `handleAt` | `handles::HANDLE_REACH`, `handles::SIDE_HANDLE_MIN`, `handles::INNER_CORNER_MIN`, `handles::handle_at` |
| `steps.ts` `turnHandle` | `handles::turn_handle` |
| `steps.ts` `turnReach`, `turnAt`, `turnsNothing` | `handles::TURN_REACH`, `handles::turn_at`, `handles::turns_nothing` |
| `steps.ts` `needOf`, `snapsFor` | `rules::need_of`, `rules::snaps_for` |
| `steps.ts` `circlesOnly`, `keepsRatio` | `rules::keeps_ratio`, `rules::keeps_ratio_of_kinds` |
| `steps.ts` `shiftFloor`, `shiftFits` | `moving::SHIFT_FLOOR`, `moving::shift_fits` |
| `edits.ts` `moveBy` clamp | `moving::nudge` |
| `engine.ts` `ownStart` limits | `resize::OwnStart::new` |
| `engine.ts` `startGesture` point box resize | `resize::resize_box` with `Rounding::Exact`, `Ratio::Free`, no limits |
| `docs/shortcuts.md` nudge 1, Shift nudge 10 | `moving::NUDGE`, `moving::NUDGE_FAR` |

## What the session calls per pointer event

### On gesture start

1. Check that no selected shape is locked. Only `handle_at` and `turn_at` check locks.
2. Check `need_of(intent)` against the document state.
3. Build one `StepContext`:
   - `canvas` is the document canvas.
   - `snap` holds the index targets when snapping is on and `snaps_for(intent)` is true, else `None`.
   - `snapping` and `zoom` come from the session.
4. Build the start state for the intent:
   - Move: keep `at` and the selection box.
   - Resize: build `OwnStart::new` when the selection has its own turned frame. Pick the ratio with `keeps_ratio` or `keeps_ratio_of_kinds`. Then call `ResizeStart::new`.
   - Rotate: build `TurnStart`. Use the frame centre and angle for a turned frame. Use the box centre and base 0 for one shape. Use the kept pivot and sum when the engine kept a turn for this selection and revision.
   - Marquee: call `marquee_initial`.
5. Show `turn_initial(&start)` for a rotate.

### On each pointer sample

1. Before the first step, call `drag_started(at, now, zoom)`. Do nothing until it returns true.
2. Call the step for the intent:
   - Move: `move_step(at, box, &context, &sample)`.
   - Resize: `resize_step(&start, &context, &sample)`.
   - Rotate: `turn_step(&start, at, context.snapping, &sample)`.
   - Marquee and point marquee: `marquee_step(at, &sample)`.
3. Pass the step guides through `extend_guides(&guides, canvas, zoom, search)`. `search` queries the shape index and yields `None` for selected or hidden hits.
4. Store the matrix, guides and frame as the gesture preview.

### On commit

Apply the last step matrix through the engine edit path. The crate has no commit step.

## Handle turn rule

`mappd-steps` owns the handle turn rule (`handles::turn_handle`). The `crates/cursors` crate on the `rune-native-app` branch keeps its own copy of the rule. This branch does not change that crate. The cursors crate should take a handle that `turn_handle` already turned, and drop its own copy.

## Tests

`cargo test -p mappd-steps` runs:

- `tests/ported.rs`: the step math cases of `bounds.test.ts`, `moves.test.ts`, the engine `rotation.test.ts` and `interaction.test.ts`, with the same inputs and expected values.
- `tests/snapping.rs`, `moving.rs`, `resizing.rs`, `turning.rs`, `handles.rs`, `rules.rs`: new cases for each module.
