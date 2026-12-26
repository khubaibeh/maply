# mappd-stage-menu

The stage context menu, the selection bar and the point bar (A-12). It ports `components/StageMenu.ts`, `components/menuIcons.ts` and the bars in `App.ts`.

## Parts

| Item | Use |
| --- | --- |
| `entries::layout(selection, points, platform) -> Layout` | The menu groups and title. Pass `points` only while point editing is on. |
| `Layout::tall`, `Layout::place(at, room)` | The web size guess (28 per item, 9 per separator, 10 pad, 24 title) and the place rule: left in `[8, w - 256 - 8]`, flip above when the menu would pass the stage bottom. |
| `Entry::disabled(read_only)`, `mark`, `danger` | An entry with `edits` is off when read only. An entry with a reason is off and shows the reason as a left tip. |
| `entries::pick(item, at) -> Pick` | Map a pick to an engine `Action`, or to an app move: `Paste { at }`, `Pen`, `ZoomSelection`, `Fit`, `Reveal`. |
| `view::StageMenu { layout, read_only, open, stage, back }.build(t, on_pick, close)` | The kit `Menu` at the stage point. `open` is `Open::At(stage point)` for a right click or `Open::More` for the bar button. `stage` names the stage element. `back` takes focus on close. |
| `view::selection_bar(t, selection, menu_open, on)` | Name, Duplicate, Rotate (not for circles only), More. |
| `view::point_bar(t, points, on)` | Count, Smooth, Corner, Delete. |
| `view::shows_selection_bar`, `shows_point_bar` | The `App.ts` show rules. |

The app places a bar at the bottom center of the stage, `BAR_BOTTOM` (14 px) above the stage bottom.

## Web rules that this crate ports

- `Open::More` reads the More button rect when the menu builds and uses its top left, 4 px up, as the menu point, like `TrackMenuAnchor`.
- The menu lets outside presses through. A press on the More button does not close it, so the button toggles it.
- Corner, smooth and symmetric are radio items (`Mark::Radio`), checked for the current point mode.
- Lock reads "Unlock" when the whole selection is locked. Hide always reads "Hide".
- Point entries in the second group show only when the engine has no reason against them. Corner, smooth, symmetric, delete and delete-and-fit always show.
- The bars float up 4 px over 160 ms and leave at once.
