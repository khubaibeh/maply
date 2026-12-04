# App shell

The code lives in `src/App.ts` and `src/components`. `src/root.ts` wires the services, and `src/main.ts` mounts the app. `src/components/shortcuts.ts` maps keys to shortcuts, and `src/components/StageMenu.ts` builds the canvas menu. `src/persistence/workspace.ts` picks the project to open at start.

## Layout

The shell is one CSS grid with five areas:

| Area | Size | Module |
| --- | --- | --- |
| Top | 44 px | `TopStrip` |
| Left | 250 px | `LeftPanel` |
| Middle | Rest | Stage card with the tool rail, or the Names view, plus the image toolbar, hints and toasts |
| Right | 268 px | `RightPanel` |
| Bottom | 34 px | `BottomStrip` |

The stage sits in a card with a 1 px border and 10 px corners, 6 px in from the side panels. The tool rail floats inside that card, on its right edge and centred top to bottom. It shows at 60% strength and at full strength on hover or focus. The rail shows only on the Canvas tab.

On the Names tab, the line under the left panel's filter row continues the bottom line of the grid header. The filter row has 1 px above the chips and 9 px below them for this. A change to the left panel head, its search or the Names toolbar has to keep the two lines level.

The panel button at the right end of the top strip hides and shows the right panel. While hidden, the stage takes its width. The panel slides over the stage, and the stage width changes once, under the panel. See Motion. The `SavePanel` command keeps a hidden panel in `localStorage` under `mappd:panel` and removes the key when the panel shows again. `main.ts` reads the key before the first render, so a reload keeps the choice.

The shell turns off text selection. Inputs, text areas and the text editor keep it. A press on the stage clears any page selection.

The app needs a window of at least 1100 × 660 px. A smaller window shows a notice in place of the shell. The app has no phone layout.

## Data flow

Panels never hold engine state. Each panel reads one of the views in `src/queries/views.ts`:

| View | Topics | Used by |
| --- | --- | --- |
| `DocView` | doc, access, grid, selection | Top strip, left panel head and Unbound count, right panel canvas, bottom strip |
| `SelectionView` | selection, summary, doc, access | Right panel, bottom strip |
| `ZoomView` | camera | Bottom strip zoom; emits only when zoom changes |
| `ElementRows` | rows, selection, doc, grid for one filter and page | Left panel list, Names side list |
| `SaveView` | persistence status | Bottom strip |
| `PointsView` | points, doc, access | Right panel, stage menu |
| `NameSuggestion` | rows, grid, doc | Left panel rename field and fix menu |
| `GridInfoView` | grid, doc, access | Names view headers, row count, filter counts and problem |
| `GridRows` | grid, doc for one query and page | Names view rows |
| `BindingView` | grid, rows, doc, selection | Right panel Row line |

`ElementRows` reads pages of 64 rows. The list asks for the pages that cover the visible rows, plus the first page. The first page keeps the row count known while a far jump loads its pages, so a scrollbar drag holds its place. A page key is its page number, because the last page clamps its start. `GridRows` pages the name grid the same way. Its args hold the search, the filter, the sort column and the sort direction.

Panels send edits as `EngineAction` values to `applyAction` in `src/engine/actions.ts`. The engine holds the action cases as plain `effect` schemas; `src/components/engineAction.ts` builds the UI constructors from them, so the engine never imports `@effect/ui`. The same file holds `EngineActions`, one service that runs an action with the system clipboard. Each component keeps its own command and calls `EngineActions.run`. The engine gates each call, so edits do nothing unless the mode is `ready`. Selection and snap still work in read-only mode. Copy and cut go through a `ClipPort` that the shell passes in; `systemClip` in `src/stage/input/clipboard.ts` writes the system clipboard.

Grid actions (`SetCells`, `WriteBlock`, `InsertRows`, `AddKeyRows`, `AddElementRows`, `RemoveRows`, `MoveRows`, `InsertColumns`, `RemoveColumns`, `RenameHeader`) run through `runGrid`. A refused grid edit leaves its problem in the grid slice. `ClearGridProblem` clears it. `SelectKey` selects the top element that holds one key.

## Element list

The list shows the top of the stack first. A search changes the order. `SlotList` in `src/engine/projections.ts` puts an exact name first, then names that start with the text, then names that hold it. Shorter names come first in each group, then names in text order, then stack order. So `rect_1` lists before `rect_10` and `rect_19999`. It buckets the matches by score and length in one pass. It sorts a bucket only when a row in it gets read, so the first page sorts only the first few buckets. Row drags do nothing while a search is on, because the order is not the stack.

A drag on a row moves it in the stack:

- The drag starts after the pointer moves 4 px. A line shows where the rows will land.
- Near the top or bottom 28 px of the list, the list scrolls by itself. It goes faster closer to the edge.
- A drag on a selected row moves every selected row, and they keep their order. A drag on another row moves only that row.
- While the drag runs, the moving rows show at 45% opacity. A style rule from `movingRule` dims them, so rows that scroll into view dim too. The rule goes away on drop or Escape.
- The drop selects the moved rows and makes one undo step. Locked rows move too.
- Escape cancels the drag. The click after a drag does not change the selection.
- The list is virtual, so the line only lands next to rows on screen. With a type or issue filter on, the rows land next to the row under the line, and rows the filter hides keep their place.

`RowDrag` in `src/components/panels/rowDrag.ts` is a mount on the list. It reads row boxes from the DOM through `data-index` and `data-id`, and sends one drop with the pressed row, the target row and the side. `EngineAction.Restack` takes the selection when the pressed row is in it. `restack` in `src/engine/edits.ts` gives the rows new order keys between the target and its neighbour, skipping the moved rows. A drop that keeps the order changes nothing.

Row names use the sans font, like the rest of the panel.

A row bound to a grid row shows a link mark after its name, and its label ends with ", bound". A rect, circle or path row set as not bindable shows an unlinked mark in the same place, and its label ends with ", not bindable". Text and image rows show no mark. The link mark and the issue mark each keep a fixed place in the row. The unlinked chip after the issues chip filters the list to bindable elements without a row. Each of the two chips hides while its count is 0, unless it is on. Its count is `DocView.unbound`, the size of the engine's `unbound` set. With the chip on, `SelectRange` and `SelectListed` carry `unboundOnly`, so Shift click and select all keep to the listed rows.

The issues and unlinked chips show short counts: the number under 1,000, then one decimal and "k" under 10,000 ("9.9k"), then whole thousands ("95k"). They round down. The tooltip and the label keep the full count. The two chips sit at the right end of the filter row as one group. When the row has no room, the group wraps to a second line, still at the right.

### Name marks

The name rules in `src/domain/names.ts` sort each issue into an error or a note.

- Errors: an empty name, a name with spaces, a name another element holds, and a name that starts with `mappd-`. The app keeps that prefix for its own ids.
- Notes: a name that starts with a digit or a hyphen, and a name with symbols other than letters, digits, `_` and `-`. Notes are hints. Some tools skip such ids, but mappd takes them.
- A row with an error shows a warning button. Its tooltip lists the issues. A click opens a fix menu under the row. The menu lists the issues, then "Rename to …" with a suggested name, then "Rename…".
- A row with only notes shows a quiet hint mark. Its tooltip starts each line with "Tip:".
- The issues filter chip and its count take errors only.
- With the issues filter on, a bar above the list counts the names with errors and holds a "Fix names" button.

`suggestName` in `src/engine/nameEdits.ts` builds the suggestion on demand. A name with an error goes through `sanitizeName`: it drops accents, turns runs of other symbols into one `-` and puts `_` before a leading digit or `mappd-`. A name with no error but a second holder keeps its text. Then `nextFreeName` adds the lowest free `_N`. A name with no error and no other holder gets no suggestion.

"Fix names" runs `fixNames`. It fixes every name with an error in one pass, as one undo step:

- One shared set of taken names, so two fixes never land on one name.
- For a name many elements hold, the lowest element in the stack keeps it. The others get the next free `_N`.
- A name that equals a key in the name grid stays, so a fix never breaks a binding.
- Notes stay as they are.

### Layer menu

A right-click on a row opens the layer menu. The ContextMenu key and Shift F10 open it on the focused row.

- A right-click on a row that is not selected selects that row first. On a selected row, it keeps the selection.
- The items come in six groups: Focus on canvas, Rename, Fix names, Assign keys and Select all; Make bindable or Make not bindable; Duplicate and Delete; Bring to front, Bring forward, Send backward and Send to back; Rotate 90° right, Rotate 90° left and Reset rotation; Hide or Show, and Lock or Unlock. Each item shows its key, if it has one.
- The bindable item shows only for a rect, circle or path row. Its label reads the clicked row's `bind` state from the rows window.
- Fix names shows only when the selection holds names with errors. It reads "Fix name" or "Fix N names" and fixes only the selected names. `SelectedRowView` counts them.
- Assign keys… shows when two or more elements are selected and the clicked row can bind. It opens the Assign keys panel.
- Items act on the selection. Hide and Lock read the state of the clicked row, so the label says Show or Unlock when that row is hidden or locked.
- In read-only mode, every item but Focus on canvas is disabled.
- The menu opens at the pointer. From a key, it opens under the row. It moves left or flips up to stay in the window.
- The first item takes focus. Arrows, Home and End move between items. Escape or Tab closes the menu and gives focus back to the row. The row shows its focus ring only when the menu opened from a key. A press outside the menu and a window resize close it too.
- Opening the layer menu closes the stage menu.

`RowMenu` in `src/components/mounts.ts` places the menu and handles its keys. The menu is a manual popover, so it sits above the panels. It is the last child of the panel, so it never shifts the list rows.

### Rename

A double-click on a row name, or Rename in the menu, turns the name into a field.

- Enter or a click away saves the name. Escape cancels.
- `cleanName` drops control characters, trims the name and cuts it to 256 characters. Every name field takes at most 256 characters. An empty or unchanged name keeps the old one.
- A name with an error still saves, and the row shows its warning. While typing, the field lists the issues in its tooltip and gets a warning ring for an error. When a fix exists, the tooltip adds "Suggested: …" and a check button next to the field applies it.
- One rename makes one undo step.
- In read-only mode, a double-click only selects the row.
- For a bindable element, the field lists up to 8 free keys under it while the draft differs from the name. See Key suggestions.

The right panel name field renames the selection.

- An empty field keeps the old name.
- With two or more elements selected, the field shows their name, or "Mixed" when the names differ. A typed base names them `base_1` to `base_n` in reading order, as one undo step. Names the selection holds count as free, and names other elements hold get skipped.
- `readingOrder` in `src/domain/reading.ts` sorts by centre y. It reads the turned bounds of a rotated shape. A new line starts when a centre sits more than half the median line height from the line's mean. Each line sorts by centre x.
- A selection of rects, circles or paths shows a Bindable switch with checkbox semantics. It reads "Bindable (mixed)" when the selection differs. Text and images never bind.
- With one bindable element selected, the name field lists free keys as in the row rename field.
- One bindable element shows a Row line under the switch. A bound element shows a link mark, "Row N" and a grid button. The mark's tooltip reads "Bound to row N". The grid button, "Show row in Names", opens the Names view on that row. An unbound element shows only "Add as row". A name with an error turns that button off.
- The panel head shows the kind of the selection, or the count and the kinds for two or more elements. Lock, Hide and Delete sit at the right of the head.
- A locked selection shows "Locked. Unlock to edit." under the name field, with an Unlock button.
- Duplicate lives in the menus and on Ctrl or ⌘ D, not in the panel. "Select same type" lives in the canvas menu.

### Key suggestions

A free key is a grid key with status missing and no name error. `FreeKeys` in `src/engine/keyAssign.ts` lists them once each, in grid order. It keeps the list until the grid or the binding revision changes.

| Topic | Rule |
| --- | --- |
| Rank | Exact match first, then keys that start with the draft, then keys that hold it. Case does not count. Shorter keys come first in each group, then grid order |
| Taken | A key that any element holds stays out, so a pick never makes a repeated name |
| Size | Up to 8 keys. An empty draft lists the first free keys |
| Keys | Arrow Down and Arrow Up move through the list. Enter picks the active key. Without an active key, Enter saves the draft |
| Pick | A click or Enter renames the element to the key, as one undo step |

The list is an ARIA listbox in a manual popover. The field gets `role="combobox"` and `aria-activedescendant`. `PlaceUnder` in `src/components/mounts.ts` places the list under the field and flips it up near the bottom of the window.

### Assign keys

Assign keys gives free keys to the selected shapes. The layer menu and the right panel open it. It is a small panel at the bottom of the canvas, not a modal, so the canvas stays in view. It has a head with a close button, a body and a foot with Cancel and Assign. A note about shapes with no key, or shapes that do not bind, shows as a warning banner.

1. The panel picks the key source: "Names view order" or "Grid order", and a start row.
2. Names view order uses the last sort, filter and search of the Names view. The panel names them, such as "Names view: sorted, missing only". With none set, the panel adds no line.
3. With no free key from the start row, the summary reads "N shapes picked. Keys go from row R down." The banner reads "N shapes get no key. No keys are left."
4. The engine plans the names at once. Shapes take keys in reading order. Text, images and shapes that do not bind keep their names.
5. The canvas shows each planned key at the centre of its shape, for up to 400 shapes on screen.
6. Assign renames all shapes in one undo step, "Assign keys". The toast says "Assigned N keys." and adds "M shapes got no key." when the keys ran out.
7. Cancel, Escape and the close button drop the plan.

The plan follows edits while the panel is open. A new selection, grid edit or rename plans again. `EngineAction.PreviewKeys`, `ApplyKeys` and `ClearKeys` drive it, and `KeyPlanView` reports the counts.

## Color picker

A click on a color chip in the right panel opens the picker for that field: Fill, Stroke or the canvas Color. `ColorPicker` in `src/components/panels/ColorPicker.ts` draws it, and `color.ts` holds the color math and the 16 swatches. The picker sits to the left of the right panel, level with the chip. The field of the open chip shows its focus ring.

1. The picker has a color area, a hue bar, an opacity bar and an eyedropper button.
2. Below them sit a format select (Hex, RGB or HSL), the value field and an opacity field in percent. The select is a `MenuSelect`, as the Theme section describes.
3. A "Swatches" label and two rows of eight swatches close the picker. The swatch that matches the color shows a ring.
4. A drag on the area or a bar edits the color live. Each drag is one undo step. A hue drag shows the angle above the thumb.
5. Arrow keys move the focused area or bar by 1, and Shift moves it by 10.
6. A bad value turns the field red and shows a tip below it, such as "Use 3 or 6 hex digits". Enter commits a good value. Escape drops the draft.
7. The eyedropper picks a color from the screen. A browser with no `EyeDropper` disables the button.
8. The canvas picker has a "No color" chip. A canvas with no color shows a checker board. The chip also shows for a fill or stroke that is `none`.
9. Opacity below 100% saves the color as `#rrggbbaa`.
10. A click outside the picker or a second click on the chip closes it. Escape closes it from any part but a text field. A document listener in the capture phase hears that Escape, so the canvas keeps its selection. While the format list is open, Escape closes only the list.

## Names view

Two tabs in the top strip, after the project name, switch between Canvas and Names. N switches too. The Names view covers the stage, and the stage gets `inert` while it shows. A tool pick, the Escape key and the other canvas keys do nothing there, but N, `?`, undo and redo still work. The code lives in `src/components/names`.

The view holds one grid:

- Column 0 holds the keys and stays first. The other columns hold the user's data.
- Each row shows its number, a status mark, its cells and an Elements count.
- The status is missing, bound or conflict. A conflict row matches more than one element.
- A row with a blank, repeated or broken key shows only a warning mark. A click on it opens a fix menu. The menu lists the issues and offers "Rename to" the suggestion, "Edit name…" and "Delete row".
- A click on the Elements count selects the top element of that name. Once the select runs, the canvas shows and zooms to it.
- A click on a header sorts up, then down, then off. Blanks sort last, and numbers sort in number order. A double-click renames the header.
- In a sorted or filtered view, an edit can move its row. When the edit ends with Enter, Tab or a blur, the active cell follows the row. A click on another cell keeps the click's cell.
- The search matches any cell. The filter chips are All, Missing, Bound, Conflict and Issues, each with its count.

The grid is an ARIA grid with one tab stop and `aria-activedescendant`. `VirtualList` draws the rows, 30 px each, and `GridRows` loads pages of 64. Keys work as in a spreadsheet:

| Keys | Action |
| --- | --- |
| Arrows, Home, End, Page Up, Page Down | Move the active cell. Ctrl or ⌘ jumps to the edge |
| Shift with a move | Grow the range from the anchor |
| Shift Space, Ctrl or ⌘ A | Select the row or the whole grid |
| Tab, Shift Tab | Move right or left, and wrap to the next or last row |
| A typed character | Start an edit with that character |
| Enter, F2, double-click | Edit the cell |
| Enter, Shift Enter, Tab in an edit | Save and move down, up or right |
| Arrows in an edit started by typing | Save and move that way. After Enter, F2 or a double-click, arrows move the caret |
| Escape | Drop the edit, or shrink the range to the active cell |
| Delete, Backspace | Clear the range |
| Ctrl or ⌘ C, X, V | Copy, cut and paste TSV |

The mouse selects too:

- A press on a cell makes it active. Shift with a press grows the range from the anchor.
- A drag across cells grows the range to the cell under the pointer.
- A press on a row number selects the whole row. Shift with a press, or a drag down the numbers, selects a run of rows. The active cell stays in the first column, so the grid does not scroll sideways.
- A press on the empty space under the rows drops the range. Only the active cell stays.
- A one-cell range shows only the active cell ring, with no fill. The grid itself draws no focus ring.

Column widths:

- The row number, status and Elements columns keep a fixed width.
- The key column takes the rest of the width, with 180 px at least. Other columns start at 160 px.
- A drag on a header's right edge sets that column's width, down to 60 px. For the key column, the drag sets its least width.
- A double-click on the edge drops the set width. Widths live in the view only and follow the column index.

`planGridOp` in `gridOps.ts` turns each key into engine actions. It reads the view order from `projections.gridOrder`, so a sorted or filtered view writes to the right grid rows. Copy writes TSV with `toTsv` from `src/domain/delimited.ts`, and paste reads it with `fromTsv`. A paste in the plain view runs `WriteBlock`, which grows rows and columns. In a sorted or filtered view, a paste writes only to the rows on show. One copied value fills the whole range. Each op is one undo step.

The toolbar adds a row under the active cell, deletes the selected rows, moves them up or down, adds a column and deletes the selected columns. Moves need the plain view. The key column can't go. A grid limit shows an alert with a Dismiss button.

The "Without a row" chip opens a side list of bindable elements whose name has no row. A click on one selects it and goes back to the canvas. "Add as rows" runs `AddElementRows` for all of them. Names with errors stay out. In read-only mode, the grid still moves, sorts, searches and copies, but every edit is off.

### Import and export

The toolbar has Import and Download mapping. The toolbar sits on its own row under the search and filters. Below 700 px it hides the Import and Download mapping labels, and below 560 px it hides every button label. Tooltips and screen reader names stay. A file dropped on the view also opens the import dialog. The rules for reading and writing the files live in `spec/modules/transfer/transfer.md`, under Grid files.

`ImportDialog` in `src/components/names` walks four steps:

1. Choose: a drop zone with a "Choose file" button and the file types, and a box for pasted rows.
2. Reading: a busy line while the worker reads the file.
3. Preview: a card with the sheet pick, the header toggle, the key column and Replace or Merge by key, then the stats and the first 50 rows. The title adds the file name. Each option row says what it does, and the Mode line follows the pick. The sheet pick and the key column are `MenuSelect`s. Their list opens below the trigger, flush with its right edge. The model keeps which list is open, at most one. Escape closes an open list and keeps the dialog. Escape on a closed trigger closes the dialog.
4. Apply: one undo step, then a toast says "Imported N rows." or "Merged N rows.".

The file lives in the `ImportStage` service, not in the model. The model keeps only the read id, so a late read or preview drops. "Pick another" goes back to step 1. Import is off in read-only mode.

The list head in the element list has an export button. It writes the names on show, in list order, as a CSV.

### SVG export check

The export dialog picks the area and offers "Transparent background". The SVG export collects bindable shapes whose names cannot become ids. With any, a warning banner shows the count and the names as chips. The footer offers "Fix names" on the left, and "Cancel" and "Export anyway" on the right. The background option and the hint hide while the warning shows. "Fix names" goes to the canvas and turns on the Issues filter. The App passes a fresh `issues` number to the left panel, and a subscription keyed on it sets the filter.

## Tooltips

Controls name their tooltip in `data-tip`, and `data-tip-side` picks the side. `TipLayer` in `src/components/Tips.ts` shows one tooltip at a time in the top layer, so no panel or divider covers it.

- A tooltip shows 450 ms after the pointer rests on a control. Within 300 ms of the last one, the next shows at once. The wait is a sleep in a `FiberHandle`, so a new wait ends the old one and the mount scope ends both.
- Keyboard focus shows a tooltip at once.
- A press, Escape, wheel, scroll or window blur hides it.
- A tooltip hides when its control leaves the page, as when Delete removes the row under the pointer.
- A tooltip flips to the other side when it has no room, then moves to stay 8 px inside the window.
- When a control changes its `data-tip`, the open tooltip follows. The rename field uses this for its live warning.
- Disabled controls show their tooltip at full strength.

## Lock notices

`ProjectView` turns the persistence status into one lock state. The top strip shows a notice for each state:

| State | Notice | Action |
| --- | --- | --- |
| `reader` | Open in another tab | Take over |
| `waiting` | Asking the other tab to let go | Cancel |
| `moved` | Editing moved to another tab | Take back |
| `removed` | Another tab deleted this project | Save as new |
| `closed` | A newer mappd opened in another tab | Reload |

While a reader catches up, the stage shows a pill, "Other tab is updating", with a spinner. It appears only after 250 ms, so short catch-ups do not flash. In any state but `owner`, the draw tools turn off and fields turn read-only.

## Tab icon and title

`src/components/brand.ts` draws the mark as a sticker: a white die-cut edge around a rounded tile with a white bolt.

- `tintOf` picks the tile colour from the project id, out of 7 colours. With no project, the tile is pink. Two projects can share a colour.
- `tabIcon` tilts the sticker by 8° and gives it a hard shadow. The `ShowTab` mount sets it as the tab icon and sets the page title. `public/logo.svg` is the pink tab icon, for the first paint.
- `Sticker` draws the same shapes as inline SVG in the top strip, so the edge stays sharp at 22 px. CSS tilts it by 8°. On hover it turns almost straight, lifts, and its bottom-right corner peels back. With reduced motion, the change has no transition.
- The white edge is 38 of 512 units wide. The inner corner radius is the outer one less the edge, so the edge keeps one width all round.
- The title reads "name · mappd", or "mappd" while a project opens.
- In `owner` or `none`, the tile is solid. In any other lock state, the tile fades to 28% and the bolt takes the tile colour. A second tab on the same project shows this faded look.

## Projects

The project menu holds New project, Rename, New 50k demo, Starry Night demo, All projects, Open file, Import SVG, Download project, Export SVG, Delete project and the 8 newest other projects under Recent. Recent leaves out the open project.

- Open file, Import SVG, Download project and Export SVG follow `spec/modules/transfer/transfer.md`. Import SVG needs edit mode.
- A dropped `.mappd` opens as a new project. A dropped SVG from mappd adds its shapes. Any other SVG shows "This SVG was not exported from mappd."

- "New project" names the project `Untitled`, or `Untitled N` with the smallest free N of 2 or more. `untitledName` in `src/persistence/workspace.ts` picks it.
- "All projects" opens a modal list of every project, newest first. Each row shows the name, the shape count and the save time. The open project says "Open now", and its row does not open again.
  - A search field filters names without case. The count above the list reads "1 project", "3 projects" or "1 of 3 projects". `projectCount` builds it.
  - Rename, in the menu and on each row, uses the pencil icon. Rename turns the row into a field. Enter or blur commits, and Escape cancels. The open project renames through the engine, and its row shows the engine's live name before the save lands. A closed one renames its stored meta.
  - Delete asks first, in the same dialog.
- "Delete project" asks about the open project. The confirm names the project, gives its shape count and says the delete cannot be undone. The confirm buttons read "Cancel" and "Delete". Cancel and Escape keep it.
- "Open" on a row closes the dialog and opens the project.
- The dialog foot holds "Open a file" and "New project". Each closes the dialog first. `ProjectsDialog` emits `RequestedOpenFile` and `RequestedNew`, and the App runs the matching project menu command.
- A delete removes the project's records and its saved camera. Other tabs on it show the `removed` notice.
- After a delete of the open project, the app opens the newest other project, or makes a new one when none is left. A toast says which project went.
- `ProjectsDialog` in `src/components/projects/ProjectsDialog.ts` holds the list, the search, the rename draft and the confirm. `AllProjects` reads the list again after each rename or delete.

### Starry Night demo

`?starry-night-demo=true` opens a copy of The Starry Night in 200,000 shapes: 7,900 rects, about 167,000 paths and about 25,000 circles. `src/demos/starryNight.ts` owns the link, the file reader and the download.

- `src/main.ts` reads the link once and passes `demo` to the App. The App sends it to `OpenWorkspace` as `fresh: "starry-night"`.
- Starry Night demo in the project menu sends the same `fresh: "starry-night"`, so it acts as the link does.
- The first visit downloads `src/demos/starry-night.bin`, builds the shapes and creates the project `starry-night`. `mappd:demo:starry-night` in local storage keeps its id.
- A later visit with the link opens that project again. It makes a new copy only when the old one is gone.
- The link names the demo project. Each project open runs `rememberProject`, which adds the flag when the open project is the demo and drops it for any other project.
- If the download or the read fails, the app opens the last project and shows "Could not load the Starry Night demo.".
- The reader yields to the page every 2,000 marks.

The file is gzip. Inside, all numbers are little-endian:

| Part | Holds |
| --- | --- |
| Head, 17 bytes | `MPDS`, version 1, the rect cell in canvas units, the canvas colour, width and height as u16, the mark count as u32 |
| Rects | One colour per cell, row by row, as three planes: red, green, blue |
| Marks | A head byte (layer × 8 + point count, 1 to 7), the radius × 8, and the colour as three planes |
| Points | The first point as u16 x and y planes, in half units. Each next point is an i8 x and y step, in half units |

A mark with one point is a circle. A mark with more points is a round-capped path through them, built by `smoothCurve` in `src/domain/demo.ts`. Rects overlap their neighbours by 0.6 units, so no seam shows. Names follow the layer and the count: `base_r3_c40`, `stroke_l2_17`, `dab_l4_5`.

`scripts/starry-night/paint.py` makes the file from `scripts/starry-night/source.webp`:

```
uv run --project scripts/starry-night scripts/starry-night/paint.py scripts/starry-night/source.webp src/demos/starry-night.bin
```

It runs five brush sizes from wide to fine. Each stroke follows the direction of the paint and stops when its colour stops matching. The seed is fixed, so a run gives the same file.

## Stage tools

`src/stage/tools/tools.ts` drafts new elements:

- Rect and circle take a drag or a click. A click makes a 100 × 100 shape with its top left at the click. Shift keeps the ratio. Alt draws from the centre. Sizes and points round to whole units. A drag that starts or ends outside the canvas uses the nearest point on the canvas edge, so the draft box stays inside.
- Text takes a click or a drag. It opens a text box in place (`src/stage/tools/textEditor.ts`). A drag sets the wrap width. Escape, Ctrl or ⌘ Enter, or a click away commits. An empty box adds nothing. Text that grows past the right canvas edge wraps there. Text that grows past the bottom edge moves up, but never above the top edge.
- Path is the pen. The next section holds its rules.
- Image: a click on the rail button or `I` arms the tool. A drag then draws the largest box the image may take. After the picker, the image fits inside that box with its ratio kept, centred. A plain click opens the picker and centres the image on the click point. A double click on the rail button opens the picker at once and centres the image in the part of the canvas on screen. Outside a drawn box, an image keeps its natural size, scaled down to fit the canvas and the visible canvas part less a 32 px margin. It never scales up. A drop or a paste of an image file follows the same rule at the drop point or pointer. The picker takes PNG, JPEG, WebP and GIF. SVG left the picker, because Chromium cannot decode an SVG blob with `createImageBitmap`. `src/stage/tools/imagePlace.ts` holds these rules.
- Escape cancels a rect, circle or text draft. For the pen, see below.
- A draw tool stays on after each draft, so the next draft needs no rail click. Escape with no draft, V or another tool pick ends it. The double-click image pick is the one case that goes back to Select after the draft.

## Pen

`src/stage/tools/pen.ts` holds the draft as a pure model in Float64 world points. `tools.ts` feeds it pointer samples and draws it. `penBar.ts` shows the pen bar.

- A click adds a Corner knot. A drag of 3 CSS px or more adds a Symmetric knot: the out-handle follows the pointer, and the in-handle mirrors it.
- Only sides with a neighbour segment get handles. Two clicks make an `L`.
- A pull from a snapped anchor moves the handle by the pointer travel, so a straight drag gives a straight handle.
- On hover, a snap to another shape shows its guide across the view, and a ghost anchor marks where the click lands.
- Live Alt during a pull frees the out-handle. The in-handle stays where it was when Alt went down. The knot then stores Corner. Alt up couples the handles again. The Independent button in the pen bar frees the out-handle without Alt.
- Shift gives 45° steps for handles, and for a click from the previous knot. Ctrl or ⌘ turns snapping off.
- Anchors snap within 6 CSS px to the frame, to the box lines of other shapes, and to the draft's own knots. Under Shift, only targets on the 45° line snap. Handles never snap.
- Each key change re-runs the last sample, and the release uses the final state.
- A click on the last knot retracts its out-handle. A drag from it pulls a free out-handle. Neither adds a knot.
- With 2 or more knots, the first knot shows a close ring within 8 CSS px. A click on it closes the path. A drag on it sets the first knot's in-handle under that knot's mode, and draws and lights the closing edge while it moves.
- A closed pen path gets the creation fill. An open one gets fill `none`.
- Enter, a double click or Finish ends a draft of 2 or more knots. A double click adds its knot on the first press and finishes on the second.
- Escape during a press cancels only that press. Escape on an idle draft discards it. The bar reads "Enter to finish · Esc to discard".
- Backspace or Delete removes the last knot. Ctrl or ⌘ Z and Shift Ctrl or ⌘ Z undo and redo draft steps. Draft steps never enter document history.
- A tool switch cancels a pending press, then finishes a valid draft. A draft under 2 knots adds nothing.
- A change of access, of document generation, or to a continued path drops the draft. A project open drops it before the tool goes back to Select, so it never lands in the old project.
- No context menu opens while a draft is open.
- The pen bar shows while the pen is the tool. With no draft, or a draft undone back to no knots, it reads "Click for a corner · drag for a curve" and hides Close and Finish. Redo still brings the knots back.
- The cursor is main's pen nib (`src/stage/cursors/cursors.ts`). Over the close ring it adds a circle, over a Continue ring a slash, and over the last knot a caret.
- A knot stays inside the canvas. A pull shortens both handles so each stays inside the canvas.
- The resize handles of the selection hide while the pen is the tool.

**Continue.** When the pen starts with one open path selected, its open ends show Continue rings. A press on a ring resumes that path from that end.

- The rings disarm on a new draft, a selection change, New path in the bar, or a path this pen finished. A press with Ctrl or ⌘ skips them.
- The first new handle follows the end's stored mode. Symmetric mirrors the incoming handle. Smooth points the other way at chord/3. Corner starts collapsed.
- "Continue path" in point mode, from the panel or the menu, does the same for one selected open end. It leaves point mode and switches to the pen.
- The finish replaces the contour in place. A stale or locked path refuses with a notice.

## Point editing

`src/engine/points.ts` holds one `PointEditor` per target path. The stage routes input to it through `src/stage/points/pointInput.ts`.

**Entry and exit**

- Double click on a path, Enter with one selected path, or "Edit points" enters. Double click and Enter work only under the Select tool, so a kept draw tool never mixes with point editing. Entry needs edit access, an unlocked path and a visible path.
- Escape, Enter, Done, a tool pick, a press on another shape, a selection change, the loss of the target or of access, and a project switch all exit through one engine routine.
- Escape first cancels a running gesture or the fit preview. Otherwise it exits at once.
- The chip reads "Editing points · Esc to finish". Keys in point mode never reach the App keymap. Fields and IME keep theirs.
- A capture listener on the window routes Escape, Delete, Backspace, the arrows and Ctrl or ⌘ A, X and D to the point editor. It does so when focus sits on a panel button. It skips text fields, open menus and dialogs.
- Each point key first settles a released gesture. A key while a point drag is still down does nothing.
- A plain click on empty space or on the fill clears the point selection. A second such click with nothing selected leaves point mode and keeps the path selected. Shift keeps the selection.
- A press on empty space always starts a point marquee. A drag from there selects points and stays in point mode, even with nothing selected before.
- When point mode starts while focus sits on the page or a button, such as Edit points or a list row, the canvas takes focus.
- A double click on another path while editing points leaves, selects that path and enters it.
- A right-click in point mode never leaves it. On a part it selects that part, unless it is already selected. On empty space or another shape it keeps the selection. The menu has a "Point" label. It shows the point actions, the path actions, Delete and Delete and fit, then Done.
- Enter on a selected locked or hidden path shows "Unlock the path to edit points" or "Show the path to edit points". The disabled Edit points button gives the same reason. A press never picks a locked or hidden shape, so a double click cannot reach one.

**Picks**

- Mouse picks reach 7 CSS px and touch picks 12 CSS px. Segments add 5 CSS px to the painted half stroke.
- The press order is the focused handle, then anchors and handles by distance, then box handles, then segments, then a point marquee.
- Glyphs draw for parts in view, at most 600. Focused, hovered and selected parts come first. A spatial query still reaches every part.

**Edits**

- A drag moves the selected anchors and their own handles. Shift locks one axis. The grabbed anchor snaps to the frame, to other shapes and to the path's own still anchors. A drop on another anchor never merges.
- A handle drag follows the knot's mode. Alt moves one side and stores Corner.
- A segment drag bends it. The linked default touches at most 3 spans. Alt, or "Bend one span" in the panel, bends only that span. A bend with a gain over 8 does not run.
- A double click on a segment inserts one point, exactly, so the shape never moves.
- The panel and the menu run Corner, Smooth, Symmetric, Retract handles, Pull in-handle, Pull out-handle, Add point, Curve, Straighten, Open path, Join, Close path, Continue path and Delete segment. A disabled action shows its reason.
- Delete removes points, or the selected segments. "Delete and fit…" opens a preview named "Approximate curve fit", with Apply and Cancel. A note says when a contour or the whole path goes.
- While the fit preview is open, the chip reads "Approximate curve fit · Enter to apply · Esc to cancel". Apply is the main button. The panel shows only the fit block, and its head hides Done, so Apply and Cancel are the only buttons. A dashed line shows the old curve.
- The panel groups its buttons under Point, Handles, Segment, Path, Delete and Options. A group with no enabled action hides. On a middle knot of an open contour, Open path reads "Break path". Action buttons sit in equal columns: three for a group of three, two otherwise. The three Options are switch rows, and each tip says what its switch does.
- The menu marks the mode of the selected points with a check.
- The X and Y fields use world points. With several points they move the point box.
- Arrows nudge the points or the focused handle by 1, or 10 with Shift. A focused handle wins over the selected anchors. Nudges coalesce until the selection changes.
- Transform points stays on for the session. Its box shows whenever 2 or more points are selected, 10 px out from them.
- Glyphs use a white fill with a blue outline, and a solid blue fill when selected, in both themes. The focus ring is 2 px in the app focus colour, with a halo in the stage colour.
- When the view holds too many points to tell apart, no anchor glyphs show and the chip reads "Zoom in to see points". Hover, selection and the marquee still work.
- Tab moves focus over anchors, handles and segments. The focused part shows a ring. A collapsed handle shows its ring 14 CSS px out from the anchor, and arrows on it pull the handle out.
- Shift+Enter toggles the focused anchor or segment in the selection.
- The chip live region speaks each new focus, such as "Point 2 of 4, Corner", "Out-handle, point 1" or "Segment 2", with ", selected" when it is selected. Other changes speak the selection summary.
- The cursor is "grabbing" while an anchor, handle or segment drag is down. Over empty space it is the plain arrow, because a press there selects with a band and adds no point.
- A point marquee shows its hits while it moves.
- Copy path, Cut path and Duplicate path act on the whole path. Ctrl or ⌘ X shows a hint and cuts nothing. Ctrl or ⌘ C shows "Copied path". A hint clears after a few seconds, or on the next point key or press.

## Canvas interaction

`src/stage/input/stageInput.ts` turns pointer and wheel input into gestures:

- A press on a selected shape in a multi-selection narrows the selection to it on release, unless it drags.
- Shift with a press on a selected shape takes it out of the selection only on a release with no drag. A drag moves the whole selection, locked to one axis. Shift with a press on a shape outside the selection adds it at once, and a drag moves the new selection.
- A release fixes the gesture's last point. Moves after the release only update the hover, so a quick move after a click does not drag. A mouse move with no button held ends a gesture that missed its release, at the last point.
- A press on empty space inside the selection box moves the selection. A click there without a drag clears it.
- A press on a locked shape starts a marquee. Locked and hidden shapes never get a hover outline.
- The marquee selects shapes fully inside. Alt selects shapes it touches. Shift adds. Up to 200 live hits show as outlines.
- A draw tool snaps the start and the dragged corner to shape edges and centres and to the frame, within 6 screen px. Ctrl or ⌘ turns snapping off. The guides show while it snaps.
- A pill under the box shows `W × H` while you draw or resize, `X, Y` while you move, and the angle while you turn. Sizes and places show whole units, and the angle shows up to two decimals. With no room below, it goes above the box. It stays 4 px inside the stage on every side.
- One or more selected shapes, other than one image, show a selection bar at the bottom of the stage. It reads the type name, or "N elements", then Duplicate, Rotate and a more button. Rotate turns 90° right and hides for a selection of only circles. The more button opens the canvas menu above it. The bar hides in point mode, while Assign keys is open and while a toast shows.
- The selection bar, the point bar and the image toolbar show on the Canvas tab only. A row picked in the element list while Names is open shows no bar over the grid.
- In point mode with anchors picked, a point bar takes that place. It reads "Point" or "N points", then Smooth, Corner and a delete button.
- Double click on an image, Enter, or Crop on the image toolbar opens crop mode. The full image shows under a dark scrim behind the crop window. White corner brackets and edge bars with a 1 px dark outline mark the window, so it does not look like a resize. An edge or corner drag crops and keeps the image still. A turned image crops along its own sides, and the edge under the pointer moves. A drag inside pans the image in the window. Enter, Apply or a click outside commits one undo step. Escape or Cancel cancels. Reset shows the whole image. The crop bar replaces the image toolbar while crop mode is open. An outside change to the image closes crop mode.
- Double click on text edits it in place. A turned text edits in a turned box, and its top-left corner stays put while the box grows. A double press tests the shape before the resize handles, and it cancels the default so the mouse event after it keeps focus in the editor. Double click on a path, or Enter, enters point editing. A double click needs both presses in the same tool, point session and pen draft.
- Space pans while held when the pointer is over the stage or the stage has focus. A field keeps Space. A blur of the window or a hidden tab lets go.
- A press while a panel field has focus blurs the field first and waits 16 ms, so the field commit lands before the gesture. A key during the wait replays the press first.
- The wheel pans. Ctrl or ⌘ with the wheel, and a pinch, zoom by at most 1.2× per event. Line and page wheel modes turn into pixels.
- Shift with the wheel pans across.
- A drag near the stage edge pans the camera, and the gesture follows the new camera.
- The stage keeps the last pointer spot while the mouse is over it. On every camera change, such as a wheel pan, a zoom key or a fit, it maps that spot to the new world point. The bottom strip, the hover hit test and the paste spot then use the fresh point.
- The camera keeps 96 px of the frame and content box on screen. Fit covers the frame and all content.
- A label above the frame's top-left corner shows `Canvas · W × H` at a fixed screen size. A click on it clears the selection, so the right panel shows the canvas settings.
- With the select tool, an 8 px band outside each frame edge resizes the canvas. The corner marks sit in 20 px corner zones that move two edges. The hover shows main's resize cursors. A drag shows the size pill and a preview of the new frame. Release sets the canvas as one undo step, and the save picks it up like any edit. A drag that ends at the start size records nothing. Escape drops the preview and leaves history as it was.
- The canvas never shrinks past the elements it held when the drag or the field change began. Elements already outside do not block it. The canvas panel hint reads the size those elements need.
- Right click opens the canvas menu. It selects the shape under the pointer first. With a selection, the menu has the same four stack moves as the layer menu: Bring to front, Bring forward, Send backward and Send to back. The turns share a group with Lock and Hide. Zoom to selection, Select same type and Focus in sidebar follow, and Delete sits alone at the end. Select same type runs `SelectSame` by type. With no selection, the menu has a "Canvas" label over Paste, Select all and Fit canvas.
- A selection with any shape other than a circle adds Rotate 90° right and Rotate 90° left to the canvas menu. A selection with a rect, text or image also gets Reset rotation.
- With the select tool, a drag that starts within 18 px outside a selection corner turns the selection. The hover shows a turn cursor whose arrow curves around the nearest corner. It changes corner as the pointer passes around the selection during the drag. A selection of only circles, a locked selection and point mode show no turn zone. The pill shows the angle. Shift turns in 15° steps. The angle pulls to the nearest multiple of 90° within 3°, and Ctrl or ⌘ turns that pull off. One rect, text or image turns about its own centre. A group turns about the centre of its outer box, and a second drag on the same group keeps that point and adds to the angle in the pill. Each drag is one undo step.
- A handle drag on one turned rect, text or image resizes it along its own sides, and the far side stays put. The pill shows its own `W × H`. At an angle that is not a multiple of 90°, the drag does not snap, and the shape stops when its outer box meets the canvas edge. A group with a shape at such an angle resizes with its ratio kept.
- A turn moves a group about the centre of its outer box. A rect, text or image keeps its own size and gains an angle. A path takes the turn into its points. A circle moves only its centre, so a turn of only circles does nothing and adds no undo step. A turn never scales. When the turned box leaves the canvas, the whole set shifts back in. A turn that cannot fit does nothing.
- Copy and cut write three types to the system clipboard:
  - `application/x-mappd+json` holds the shapes, the box and the image bytes. Paths store flat tag, coordinate and meta lists. The envelope is version 2. A version 1 clip still pastes, with every point as Corner. A clip with bad path structure rejects whole. A paste runs the same mode repair as a load.
  - `text/html` holds the same JSON in a `data-mappd-clip` attribute, so the async clipboard can read it back.
  - `text/plain` holds the text of the text shapes, or else the shape names.
- The menu Copy and Cut run `execCommand("copy")` to reach the same copy handler. If that fails, they write plain text only.
- While the Names view shows, the stage is `inert`. Its document copy, cut and paste handlers, Space and point keys then do nothing, so a paste in the grid never lands on the canvas.
- A paste reads the custom type first, then the HTML copy. A clip from the same tab pastes from memory. A clip from another tab stores its image bytes first and points the copies at the stored hashes.
- A clip that is present but does not decode stops the paste, so its plain text never pastes as names. A clip from a newer build shows "This clip comes from a newer version of mappd. Reload to paste it." Any other bad clip shows "This clip could not be read." `readClipData` and `readClipHtml` in `src/stage/input/clipboard.ts` tell the cases apart. The canvas menu Paste does the same for the HTML clip.
- Image bytes come from a 48 MB cache that fills as the stage loads or adds images. One clip carries at most 12 MB. An image outside the cache keeps its hash, and other tabs on the same origin read it from the shared blob store.
- Every paste gives new ids and unlocked copies, and selects them. A pasted name stays when it is free in this project; otherwise it takes the next free `_N`. It lands in place when the copy is on screen, else at the view centre.
- An image file pastes as an image at the pointer, or at the view centre.
- Plain text from outside pastes as one text shape at the pointer, or at the view centre. It keeps its line breaks and wraps at 640 px. The new shape gets the selection. Text equal to this tab's own copy pastes the clip instead.
- A text paste keeps the first 50,000 characters and shows a toast when it cuts. A text taller than the view puts its top-left at the pointer. With no pointer it starts 24 px below the top of the view.
- The canvas menu keeps Paste on. It reads `navigator.clipboard.read()` in the same order: the HTML clip, then an image, then plain text. With no access or no content it uses the clip in memory. With nothing at all it shows "Nothing to paste".
- An engine action in the same tick as a mouse release still lands. The engine commits the released gesture before it checks for `busy`. Lock and hide read the selection inside the engine, after that commit.
- The camera saves per project to `localStorage` under `mappd:camera:<project>`. It saves at most once per 500 ms while it moves, and again on `pagehide`. On open it comes back through the pan clamp. A project with no saved camera fits.

New names come from `nextFreeName`. A drawn shape starts from `defaultName`, the type prefix from `namePrefix` (`rect`, `circle`, `path`, `txt` or `img`) plus `_1`. A name that is free stays. Otherwise the name drops a trailing `_N` and takes the lowest free `_N`. `NamePass` holds the names one edit hands out, so one paste or duplicate never gives two elements one name. The 50k demo names its elements the same way.

## Keymap

`src/ui/keys.ts` lists every shortcut. `main.ts` adds `watchKeyCodes` as a scoped layer to track the physical key code. The same root layer forks `recordVisit`, so `Layer.launch` is the only run call. The help dialog and the tooltips read from it. `?` opens the dialog, and Escape closes it. The Tools group lists Select, Hand, Rectangle, Circle, Path, Text, Image and Pan while held. The dialog head has a "Find a key" search. It filters rows by label or key, and Escape clears it before it closes the dialog. With no match, the dialog says so. Rows are 30 px tall. A row can list a second way in, such as Enter or double-click; the dialog puts "or" between them.

The App keymap listens on the document. It skips keys typed in a field, keys during IME input and keys while a dialog is open. Only Ctrl or ⌘ S still works in a field. The stage keeps Space for panning and Escape for a draft.

| Group | Keys |
| --- | --- |
| Tools | V, H, R, O, P, T, I. E is a second key for the circle |
| Edit | Undo, redo, select all, duplicate, delete, nudge by 1 or 10, lock, hide, clear selection. Shift R turns the selection 90° right and Alt Shift R turns it 90° left; both read `event.code` |
| Order | `]` and `[` move one step. With Ctrl or ⌘ they move to the front or back |
| Clipboard | Ctrl or ⌘ X, C and V. Copy works in read-only mode |
| View | `+` and `-` zoom, as do Ctrl or ⌘ with `=` and `-`. Ctrl or ⌘ 0 shows actual size. Shift 0, 1 and 2 show actual size, fit the canvas and fit the selection. N switches between Canvas and Names |
| Names | The grid keys in the Names view section |
| Drawing | Shift, Alt and Ctrl or ⌘ while drawing. Pen keys: click, drag, Alt drag, Shift click, Enter or double click, Escape, Backspace, draft undo and redo, Ctrl or ⌘ click to skip rings |
| Points | Enter or double click, Escape, Shift click, select all, Tab, Shift Enter, arrows, Delete, Shift Delete, and the held keys for segments, handles, pulls, axis lock and snap |
| List | Double-click a row to rename it. Right-click or Shift F10 opens the layer menu |
| App | Ctrl or ⌘ S saves now. `?` shows the shortcuts |

Zoom steps follow a ladder from 2% to 6400%. The strip shows whole percents, with one decimal under 10%.

Letters and digits read `event.code` when the key is not a Latin letter. Tool keys then work on other layouts, and Shift with a digit works on layouts that put symbols there.

On a Mac the keys show ⌘ and ⌥. Elsewhere they show Ctrl and Alt.

Number fields take sums such as `200+50`. A value that does not parse goes back to the shown value. A drag on the X, Y, W, H, R, size and width tags scrubs the value. One scrub makes one undo entry.

The Layout section shows a Rotation field in degrees only for exactly one rect, text or image. It wraps a typed value into −180 to 180, so `370` reads `10`. A reset button beside it sets the angle to 0. A locked selection or a read-only tab turns the field and the button off. For one turned shape, X and Y show the top-left of its outer box, and W and H show its own size. A W or H edit on it keeps its own top-left corner in place on the canvas. A W or H edit on a group with a shape at an angle that is not a multiple of 90° scales the whole group by one factor.

## Accessibility

- The shell uses `header`, `nav`, `main`, `aside` and `footer` landmarks, each with a label.
- Every icon button has an `aria-label`. Every icon has `aria-hidden`.
- The stage is focusable, and a hidden note describes how to use it with keys.
- The screen tabs form a tablist. Left and Right switch tabs. The name grid uses `role="grid"` with row and column counts, `aria-sort` on headers and `aria-selected` on cells. A live line reads the active row, column and status.
- A toast has a tone: ok, info or bad. The tone picks the icon: a green check, a grey info mark or a red alert. Bad toasts use `role="alert"`, and the rest use `role="status"`. Lock notices, save state and counts are live regions.
- A toast for one undo step, such as "Imported N rows." or "Assigned N keys.", shows an Undo button. The button shows only while that step is still on top of the undo stack. It runs one undo and closes the toast.
- The help dialog is a native modal. It keeps focus inside and gives it back on close.
- Muted text meets 4.5:1 contrast on both panel colours in both themes.
- `prefers-reduced-motion` drops slides and scales. Fades and loaders stay. See Motion.

## Screens and notices

- An empty canvas shows "Start drawing" and "Pick a tool, or press R for a rectangle." The hint sits in the centre of the frame and moves with it. It shows once the project is ready, with no elements, the Select tool, edit rights and no toast. The App works that out and passes it to the stage as `hint`.
- A page load covers the whole window with a spinner and "Opening mappd…". The model's `booting` flag keeps the cover up. After the first open succeeds, the `HoldBoot` command waits 500 ms and sends `HeldBoot`, which drops the cover. In that time the stage fits, the panels fill and the strips settle, so all of them show in one frame. Keys do nothing while the cover is up. A failed first open drops the cover at once.
- A later project open shows a spinner and "Opening project…" over the stage only. A file open shows "Opening <file>…", or "Importing <file>…" for an SVG, with a progress bar and a Cancel button.
- A project that fails to open shows a red file icon, "This project failed to open", the error, and two buttons: "All projects" and "Try again". "Try again" runs the workspace open again.
- Saved data that cannot be read shows "The saved data could not be read. Your other projects are safe."
- A file drag over the stage shows "Drop to import".
- The bottom strip shows the pointer spot on the canvas as `(x, y)`, with a true minus sign.
- The bottom strip count reads "Empty" when the canvas holds no elements.

## Motion

Motion shows only where it tells the user something. The tokens sit on `:root`: `--ease`, `--ease-in-out`, `--ease-drawer` and the `--dur-*` times.

| Surface | Motion |
| --- | --- |
| Project and scheme menus | Fade and scale from 0.96 at the trigger. 180 ms in, 125 ms out. The kit `Menu` keeps the popup until its transitions end |
| Fix menus and the color picker | The same fade and scale on open, from `@starting-style`. They unmount on close, so they close at once. `RowMenu` and `PlacePicker` set the transform origin on the mark or the chip |
| Canvas, layer and point menus, key list | No motion |
| Segments and screen tabs | A `::before` pill slides to the pressed button in 180 ms. `:has()` picks its place, so the markup has no extra element. The buttons in a tray have equal widths |
| Switches | The track ink fades and the knob slides 12 px in 120 ms. The registered `--ka` and `--kb` colors let the knob color fade |
| Right panel | It lies over the stage. It slides in from the right edge in 300 ms and out in 200 ms. The shell column changes once: at once on close, after the slide on open |
| Names side list | It slides over the grid in the same way. The grid narrows after the slide |
| Assign keys panel | It rises from the bottom edge of the stage card, with the same times |

- The Names side list and the Assign keys panel stay mounted while they close. `AwaitExit` in `src/components/mounts.ts` waits for their CSS transitions and reports the end. `NamesView` then sets `unbound` to `closed`, and the App sets `assign` to `null`.
- A reopen during the exit gives the Assign keys panel a new key, so it starts fresh.
- `watchInputKind` in `src/ui/inputKind.ts` sets `data-input` on the root to `pointer` or `key`. A modifier key alone keeps the old value.
- Under `data-input="key"`, the transitions above are off. A change from a key shows at once.
- Under `prefers-reduced-motion`, menus, drawers and switches keep their fades and lose their slides and scales. The pill jumps. Floating bars, toasts and dialogs fade in. Spinners, the progress bar and the save pulse still loop.

## Theme

Colours live as CSS tokens on `:root`. The dark set repeats under `prefers-color-scheme: dark` and under `:root[data-theme="dark"]`. `readTheme` in `src/stage/DrawStage.ts` reads `--stage`, `--stage-dot`, `--muted`, `--paper-edge` and `--paper-shadow` for the canvas, so the stage follows the theme. Content outside the frame shows dimmed. Handles have a white fill, a blue border and a halo, so they show on any fill. The scheme button in the top strip shows the current scheme: a sun for Light, a moon for Dark and a monitor for System. It opens the "Color scheme" menu: System, Light and Dark, with a check on the current one. Light and Dark are kept in `localStorage` under `mappd:theme`. System removes the key and the `data-theme` attribute, so the page follows the OS setting. An inline script in `index.html` sets the attribute before the first paint. An inline style there gives the page its `--chrome` colour before the app CSS loads, so a reload in dark mode shows no white frame.

- `--accent` marks focus, the size pill and the drop zone. `--on-accent` is the text on it.
- A selected list row uses `--active`.
- Pressed toggles and tabs in a tray use `--seg-on`, `--seg-on-border` and `--seg-on-shadow`.
- Menus, dialogs, toasts, floating bars and the Assign keys panel use a gradient border from `--pop-top` to `--pop-bot`.
- Fields use a gradient border from `--f-top` to `--f-bot`. Focus swaps it for `--ff-line` with a `--ff-ring` halo.
- No view uses a native `<select>`. `MenuSelect` in `src/components/MenuSelect.ts` draws the parts of a kit `Select`. The trigger looks like a field and shows the focus ring while its list is open. The list uses the menu look, with a check by the current value. It is at least as wide as the trigger and at most 320 px wide and tall, and it scrolls past that. Each caller sets the placement: `alignItemWithTrigger: false`, `modal: false`, below the trigger with a 4 px gap.
- Selected text shows a `--select` tint, a see-through accent. One `::selection` rule owns it, and it sets no `color`, so the text keeps its own color. A `::selection` with `color: inherit` reads the parent's highlight in Chrome, not the field's text color, so no field sets its own.
- In dark mode, the solid and outline button looks apply only to enabled buttons, so a disabled button always looks off.
- Scrollbars take their look from the `::-webkit-scrollbar` rules in `src/app.css`. In Chrome, an element with `scrollbar-width` or `scrollbar-color` drops those rules and shows the native bar. So only `.panel-right` sets `scrollbar-width`, to `none`. Browsers without the webkit rules get a thin bar.

## Measured

`pnpm gates` runs app gates after the stage gates. Set `GATE_APP=0` to skip the app gates, or `GATE_PERF=0` to skip the stage gates. The transfer gates run last, and `GATE_TRANSFER=0` skips them. Their numbers live in `spec/modules/transfer/transfer.md`. Dev builds mount the Effect UI DevTools, but not when a test browser drives the page (`navigator.webdriver`), so the gates measure the app alone.

These numbers come from headless Chromium on 2 cores with a software canvas, at 1280 × 800:

| Gate | Limit | Measured |
| --- | --- | --- |
| Size notice | Shown below 1100 × 660, hidden above | Pass |
| Theme switch survives reload | — | Pass |
| Tool keys and help dialog | — | Pass |
| Named controls, unique ids, hidden icons, landmarks | Zero faults | Zero |
| New 50k demo to panels | ≤ 4 s | 0.92 s |
| First list rows at 50k | ≤ 500 ms | 73 ms |
| List search at 50k | ≤ 500 ms | 213 ms |
| Select all reaches every panel at 50k | ≤ 500 ms | 277 ms |
| Second tab opens read-only | — | 1.4 s |
| Reader follows a 50k delete | ≤ 3 s | 1.1 s |
| Take over | ≤ 3 s | 0.41 s |
| Idle app: main thread busy over 2 s | ≤ 100 ms | 13 ms |
| Canvas follows a DPR change | Backing size 2×, then 1× | Pass |
| Draw gives whole sizes | Integer X, W and H | Pass |
| Rotation: Shift R, a typed sum, reset and undo | 90° with the own W and H and a turned frame, then 45, then 0 with no turn, then 45 after undo | Pass |
| Rotation: drag outside a corner | Turn cursor, pill `90°`, turned frame while dragging, angle 90, 0 after undo | Pass |
| Rotation: handle drag on a 30° shape | Own width grows, height and angle stay, pill shows the own `W × H` | Pass |
| Rotation: a turned text edits in a turned box | Textarea has `rotate(30deg)`, text kept, box grows, angle stays | Pass |
| Rotation: a read-only tab follows a turn | Reader shows 30, follows the owner to 60, keeps 60 after a reload | 0.4 s to follow |
| Field value survives a click on the canvas | Typed value kept | Pass |
| Small shape (18 units) moves instead of resizing | Width stays | Pass |
| Draw snaps to nearby edges | Top and bottom meet the shape beside it | Pass |
| Size pill stays inside the stage | Pill box inside the stage near the bottom-right corner | Pass |
| Size pill on draw and move | `W × H`, then the final `X, Y`, hidden after | Pass |
| Marquee overlay follows every step | Rect width matches each sample | Pass |
| Marquee starts on a locked shape | Selects the shape inside | Pass |
| Double click finishes a path and keeps the pen | One more element, pen still on | Pass |
| Text tool types in place | Tool keys stay quiet | Pass |
| Double click opens a selected text | Editor has focus, at the centre and at the edge | Pass |
| Frame label shows canvas settings | Label text, selection cleared, canvas fields shown | Pass |
| A draw tool stays on after each draft | Two drafts, then Escape gives Select | Pass |
| Crop from an edge | X grows, W shrinks, right edge stays, one undo restores it | Pass |
| Crop button opens and Escape cancels | Width kept | Pass |
| Space pans without stage focus, then lets go | Pan matches the drag | Pass |
| Paste in another tab with fresh names | HTML clip written, two pastes give two names, one selected | Pass |
| Canvas menu pastes from the system clipboard | One more shape | Pass |
| Plain text pastes as a selected text shape | One selected text with both lines | Pass |
| Empty paste says so | Paste on, toast "Nothing to paste", no new shape | Pass |
| A clip that does not decode never pastes its names | A broken clip and a version 3 clip each show their notice, no new shape | Pass |
| Camera comes back after a reload | Same zoom and the same world point under the pointer | Pass |
| Pointer follows a wheel pan | Readout moves with the wheel, and a text paste centres on the new point | Pass |
| Hover clears when a wheel pan moves the shape away | Hover outline hidden after the wheel | Pass |
| Huge text paste is cut and starts at the pointer, on the canvas | Toast shown, left edge at the pointer, top on the canvas | Pass |
| A new project gets a numbered name | `Untitled 2` | Pass |
| All projects lists and searches | Both projects listed with a shape count, search leaves one and reads `1 of 2 projects`, Rename shows the pencil | Pass |
| Rename a closed project from the list | New name listed, old name gone | Pass |
| Delete a project from the list | Confirm names it, row gone | Pass |
| Delete the open project and open another | Confirm warns, another project opens and can be edited | Pass |
| List drag moves a locked row | Drop line shown, the row lands on top | Pass |
| One undo puts a dragged row back | Order as before | Pass |
| List drag keeps the order of several rows | Two selected rows land at the bottom in order and stay selected | Pass |
| Escape cancels a list drag | Order as before | Pass |
| List drag dims the moving rows until drop or Escape | Only the pressed row, or every selected row, below 60% opacity, none after | Pass |
| Layer names use the sans font | Row font is `--sans` | Pass |
| Tooltips sit in the top layer, inside the window, at full strength | Disabled chip and rail tips open as popovers, inside the window, opacity 1, hidden after the pointer leaves | Pass |
| A right-click opens the layer menu inside the window | Menu inside the window, first item focused, one row selected, Escape gives focus back to the row | Pass |
| Shift F10 opens the menu and Delete removes the row | One fewer element | Pass |
| Escape on a mouse-opened layer menu | Row has focus with no focus ring | Pass |
| A tooltip hides when its control goes away | Eye tip shown, then gone after Delete | Pass |
| The text editor near the right canvas edge | Lines match the committed text within 1 px, the box ends at the edge and its height is the text height | Pass |
| A reopened text fits its editor box | Box height within 1 px of the text | Pass |
| Double-click renames a layer | Live "spaces" tip, new name listed, one undo restores it | Pass |
| List drag scrolls by itself and drops at 50k | Scrolls over 200 px, drop shows ≤ 1 s | 480 px, 137 ms |
| Click then move leaves a shape in place | Move, resize handle and marquee, each 5 of 5 | Pass |
| Shift drag moves the whole selection on one axis | Both stay selected, moved 120, 0 | Pass |
| Shift click without a drag toggles a shape | Off, then on again | Pass |
| A drag across the shell selects no text | Empty page selection, also after a stage press | Pass |
| Open from all projects closes the dialog | Dialog closed both ways | Pass |
| A project switch drops the pen draft | Old project count unchanged, undo empty in both | Pass |
| Rename the open project in the list | Row shows the new name within 500 ms, dialog still open | Pass |
| Same tick as a release | Delete, Arrow, lock and duplicate right after a click, and undo right after a drag, each 10 of 10 | Pass |
| Pen drag makes a curve | Three knots on one line give a selected path with height over 1 | Pass, H 161.84 |
| Point mode moves an anchor | One point selected, X and W grow, one undo restores W | Pass |
| Continue path | Pen pressed, no new element, W grows | Pass |
| Escape leaves point mode | Points section shown, then gone | Pass |
| Pen hides the resize handles | No resize handle while the pen is the tool | Pass |
| Keys right after a point drag | Arrow and Delete in the same tick as the release act on the points | Pass |
| Fit preview reads as its own state | Chip text, Done hidden in chip and panel, panel buttons Apply and Cancel, point fields hidden | Pass |
| Focused handle | Ring shown, arrows move the handle | Pass |
| Keys from a Points panel button | Arrow, Delete and Ctrl A stay point commands | Pass |
| Empty clicks in point mode | First clears the points, second leaves point mode | Pass |
| Keys after Edit points and from a list row | Canvas takes focus, Arrow and Delete act on points | Pass |
| Taps on empty space in point mode | First clears the points, second leaves point mode | Pass |
| Drag from empty space with no points selected | Stays in point mode with 1 point, then 2 clicks leave | Pass |
| Double click on another path while editing points | Point mode on that path | Pass |
| Dark theme glyphs | White unselected fill, accent selected fill | Pass |
| Right-click in point mode | Point menu with Done on empty space and on another path, still in point mode | Pass |
| Tab focus is spoken | "Point 1 of 3, Corner", "Segment 1", then Shift+Enter gives "Segment 1, selected" | Pass |
| Enter on a locked or hidden path | Notice "Unlock the path to edit points" or "Show the path to edit points", point mode stays off | Pass |
| Point entry gates clean up | No new shapes | Pass |
| N opens Names with the grid focused | Names tab selected, grid has focus, stage `inert` | Pass |
| A typed key makes a missing row and gives focus back | Row with the typed key and a missing status, grid has focus | Pass |
| Copy and paste in the name grid | Copy gives the key, a two-row TSV paste grows the grid | Pass |
| Undo walks the grid back | Three undos give the first row count | Pass |
| Pasted rows import in one undo step | Two rows and a new header, one undo restores the row count | Pass |
| Download mapping writes a CSV | BOM, header ends with Status and Elements | Pass |
| The Canvas tab brings the canvas back | Names panel gone, stage not `inert` | Pass |
| Names opens at 50k | ≤ 500 ms | 85 ms |
| Add 50k elements as rows | ≤ 1.5 s | 339 ms for 47,556 rows |
| Sort the name grid at 50k | ≤ 500 ms | 270 ms |

`src/queries/views.test.ts` checks every panel view on a 50k document: counts, row pages, filters, select all, a fill edit, align and the read-only rules.

The Names view has a story, a scene and a play test in `src/components/names`. `gridOps.test.ts` runs copy, cut, paste, clear, row deletes and inserts against a real engine, in plain, sorted and filtered views. `gridKeys.test.ts` covers the cursor moves, and `src/domain/delimited.test.ts` covers the delimited text reader and writer. `src/domain/gridImport.test.ts` covers the guesses, the stats and the merge, and `gridImport.timing.test.ts` reads, guesses and merges 100k rows. `src/transfer/ingest/ingest.test.ts` covers the decode, the delimiter pick and the Excel reader. `src/engine/keyAssign.test.ts` covers the key rank, free keys, Assign keys with too few keys, one undo step and reading order for grids, ragged rows and rotated shapes.
