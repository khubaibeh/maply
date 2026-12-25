# User flows

Paths are under `apps/web/src/`. Each flow lists the happy path, then edge and error paths. UI texts come from `ui/text.ts` unless noted.

## FLW-01 Boot

1. `index.html` sets `data-theme` from `mappd:theme` before paint (NET-04).
2. `main.ts` mounts the app. `init` runs `OpenWorkspace(fresh = demo link or null, project = null)` (`App.ts:475`).
3. The workspace opens the last project from `mappd:project`, else the newest, else a new blank or demo project (PER-11).
4. `SucceededOpenWorkspace` sets phase `ready` and requests the `open` view (fit). A boot cover holds 500 ms more (`HoldBoot`).

Edge and error paths:

- Load notes (repairs, unnamed shapes, grid notices) show as an info toast. Text is `loadNotice` (TXT-03).
- `unsaved` or `not-created` keeps the old project open with a bad toast (`KeptOpenProject`).
- Other storage errors set phase `failed` and show the error cover with Retry (`ClickedRetryOpen`) (SCR-09).
- An older tab blocks the IndexedDB upgrade: boot toast "An older tab of this app holds the storage. Close or reload it to continue." (`root.ts:30`).
- No Web Locks: "This page needs a secure (https) connection to save.". No storage: "Storage is not available in this browser.".
- `?demo=starry-night` opens the Starry Night demo (IO-07). Failure gives "Could not load the Starry Night demo.".

## FLW-02 Draw a shape

1. Pick a tool (rail button or key KEY-01..07). Point edit exits.
2. Drag on the canvas, or click for a 100×100 default (STG-06).
3. The engine adds the shape with a unique name and selects it. The tool returns to Select (`FinishedTool`).

Edge paths: read-only blocks create tools. Drag clamps to the canvas. Esc during drag cancels.

## FLW-03 Select, move, resize, rotate

See GES-01..08 and ENG-07.

- Locked shapes refuse move, rotate and align; the engine returns `locked{ids}`.
- Snapping guides show in `#e5484d`. Mod turns snapping off.
- Arrow nudges coalesce into one undo step (key "nudge").

## FLW-04 Edit text

1. Text tool click or drag, or double-click a text shape, or Enter on it.
2. Type in the textarea. Esc, Mod+Enter or blur commits.
3. Undo label "Add text" or "Edit text". Empty text deletes the shape.

## FLW-05 Draw a path with the pen

See STG-07. Finishing adds "Draw path". Continuing an open end gives "Continue path" or "Close path". If the base path changed meanwhile: "The path changed, so the new points were not added".

## FLW-06 Edit points

1. Double-click a path, or Enter, or the bar button.
2. Select anchors, handles or segments; drag, nudge, convert or delete (STG-08, ENG-10).
3. Shift+Delete opens a curve fit preview; Enter applies, Esc cancels.
4. Esc or Enter exits.

Errors: each action shows `editProblemText` in the chip or as a disabled reason (TXT-01). Locked path: "Unlock the path to edit points". Hidden path: "Show the path to edit points".

## FLW-07 Images

1. Image tool or "Add image" opens the picker (png, jpeg, webp, gif). Drop or paste also inserts.
2. Bytes go to the blob store by SHA-256 (PER-10). Images place by STG-06 rules. Label "Add image" or "Add images".
3. Double-click crops (STG-10). The image bar has Replace and Crop (SCR-05). Replace keeps the box: "Replace image".

Errors: "This image could not be read.". Missing blobs draw grey boxes; export warns with `missingImagesText`.

## FLW-08 Copy, cut, paste

See STG-14. Order: in-app clip, image file, plain text, stored clip. Context menu paste uses the pointer spot.

## FLW-09 Save

- Saves run in the background after edits (PER-03). Status shows in the top strip (SaveState).
- Mod+S forces a flush. Toast: "Saved." or "This tab cannot save. Take over first." or "Save failed. Your work is still here.".
- Page hide flushes.

## FLW-10 Two tabs

- Status: deferred by user. The native app stays single instance for now. A multi-tab or multi-window flow comes later.

1. The first tab owns the project. A second tab opens it read-only and follows changes (PER-07, PER-08).
2. The read-only tab shows a banner with Take over (SCR-08, SCR-14).
3. Take over asks the owner to flush and hand off. Results:
   - granted: "You can edit here now."
   - handoff failed: "The other tab could not save, so it kept editing."
   - other failure: "Take over did not finish. Try again."
   - cancelled or removed: no toast
4. "Save a copy" opens a fresh copy as a new project (`RequestedSaveCopy`).
5. A tab whose project was taken shows `fenced`: "Another tab took over this project.".

## FLW-11 Projects

- New project, New 50k demo, Starry Night demo and recent projects sit in the top strip project menu (SCR-14).
- All projects dialog: list, rename, delete (SCR-19). Deleting the open project reopens another one with toast `Deleted “NAME”.`.

## FLW-12 Open and import files

1. File menu Open picks `.mappd` or `.svg`. Dropping a `.mappd` on the stage also opens it.
2. A `.mappd` file reads as a zip (IO-01) and becomes a new project. A cover shows the file name with Cancel (`ClickedCancelOpenFile`).
3. SVG import accepts mappd SVG only (IO-03) and pastes shapes with label "Import SVG".

Errors (TXT-04): not a project, newer version, damaged, too big; SVG foreign, changed, newer, too big; one shape too big. A storage loss after reading sets phase `failed` (`LostOpenProject`).

## FLW-13 Export

- Download project: `.mappd` through the save picker or a download. Toast `Saved “NAME”.` or "Download started.".
- Export SVG dialog (SCR-12): area Canvas frame, Selection, All content; transparent background toggle.
- When names would break SVG ids, a warning lists up to 8 names with "Export anyway" and "Fix names" (opens the issues filter).
- Zip too big: "Export failed. The project is too big for one file.".
- CSV export of listed names from the Elements panel (IO-04).

## FLW-14 Names and keys

- Fix names: per row, per selection or all. Suggestions come from free names.
- Rename inline in the list (SCR-20).
- Assign keys panel: preview pairs in view order, apply in one step with label "Assign keys". The toast has Undo.
- Names screen grid: edit cells, add rows, import CSV, TSV, XLSX, XLS or ODS (SCR-26, IO-05). Grid notices show as toasts (TXT-02).
- Bindable toggle per shape decides if a shape needs a row.

## FLW-15 View

- Zoom keys, wheel, fit and selection zoom (KEY-11..13, KEY-29..33, STG-03).
- The bottom strip has zoom out, zoom value (click for 100%), zoom in and fit buttons (SCR-15).
- Camera saves per project.

## FLW-16 Theme and panel

- Color scheme menu in the top strip: System, Light, Dark. It writes `mappd:theme`; System removes it.
- Right panel toggle writes `mappd:panel`.

## TXT-01 Point edit problems

`ui/text.ts:12`:

| Key | Text |
|---|---|
| point-gone | That point is gone |
| no-handle | That side has no handle |
| no-segment | That side has no segment |
| no-direction | No usable direction here |
| segment-gone | That segment is gone |
| near-end | Too close to an end to bend |
| outside-segment | Pick a spot inside the segment |
| needs-two-sides | This point needs a segment on each side |
| two-ends | Select exactly two open ends |
| contour-closed | This contour is closed |
| contour-empty | This contour has no segment |
| point-no-segment | That point has no segment |
| not-editing | Not editing points |
| select-two-points | Select 2 or more points |
| locked | Unlock the path to edit points |
| hidden | Show the path to edit points |
| select-point | Select a point first |
| select-one-point | Select one point first |
| select-one-segment | Select one segment first |
| select-segment | Select a segment first |
| already-curve | Already a curve. Drag it to bend. |
| already-curves | Already curves. Drag one to bend it. |
| already-straight | These segments are straight |
| select-point-or-segment | Select a point or segment first |
| one-open-contour | Select points on one open contour |
| one-open-end | Select one open end |
| not-a-number | Enter a number |
| select-handle | Select a handle first |
| no-incoming | This point has no incoming segment |
| no-outgoing | This point has no outgoing segment |
| not-path | Only paths have points |

## TXT-02 Load and grid notices

- Repair: "Fixed 1 point type that did not match its handles" or "Fixed N point types that did not match their handles".
- Named: "Named N shape(s) that had no name." (`namedNotice`).
- Grid: unreadable "The name grid could not be read, so it was reset."; rows-cut "Cut N rows past the grid limit."; columns-cut "Cut N columns past the grid limit."; cells-cut "Dropped N cells outside the grid columns."; keys-cleaned "Trimmed N keys in the name grid.".
- `shortCount`: under 1000 exact; under 10,000 "1.2k" (floor to 0.1k); else "12k".

## TXT-03 Storage, save and take over

| Key | Text |
|---|---|
| io | Storage failed. Reload the page to try again. |
| busy | Storage is busy. Reload the page to try again. |
| corrupt | The saved data could not be read. Your other projects are safe. |
| install-rejected | This project could not be loaded. |
| not-owner | Another tab is editing this project. (deferred by user) |
| fenced | Another tab took over this project. (deferred by user) |
| unsaved | Could not save this project. It stays open. |
| not-created | Could not save the new project. The last one stays open. |

## TXT-04 Transfer errors

| Source | Key | Text |
|---|---|---|
| project file | not-project | This file is not a mappd project. |
| project file | newer | This file comes from a newer version of mappd. Update mappd to open it. |
| project file | broken | This file is damaged, so mappd can't open it. |
| project file | too-big | This file is too big to open. |
| SVG | foreign | This SVG was not exported from mappd. |
| SVG | changed | This SVG changed after export, so mappd can't read it. |
| SVG | newer | This SVG comes from a newer version of mappd. Update mappd to open it. |
| SVG | too-big | This SVG is too big to open. |
| shape | ShapeTooBig | “NAME” holds X MB. The limit for one shape is Y MB. |
| zip | ZipError | Export failed. The project is too big for one file. |
| images | missing | No image data for “A”, “B”, “C” and N more. They show as grey boxes. |
| save | picker / download | Saved “NAME”. / Download started. |
