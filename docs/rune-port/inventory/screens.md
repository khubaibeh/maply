# Screens, views and shell

Paths are relative to `apps/web/src/`. Sizes resolve Tailwind (1 unit = 4px, see tokens.md TOK-120).

## SCR-01 App root and boot (`main.ts`, `root.ts`, `App.ts`)

- `main.ts:13-26`: mounts `App` into `#app` with props `initialTheme` (from `html[data-theme]`, `App.ts:303-306`), `initialPanel` (`localStorage["mappd:panel"] !== "closed"`, `App.ts:295-301`), `demo` (`?demo=starry-night` link, see `demos/starryNight.ts`). Also starts `watchKeyCodes` (`ui/keys.ts:22-26`), `watchInputKind` (TOK-02) and `recordVisit` (NET-02, deferred by user). DevTools only in dev builds.
- `root.ts:41-67`: builds the service graph (see services.md SVC list). Setup failure maps to `FailedOpenWorkspace` with `setupText.locks` ("This page needs a secure (https) connection to save.") when Web Locks are missing, else `setupText.storage` ("Storage is not available in this browser.") (`root.ts:69-77`, `ui/text.ts:640-643`).
- Blocked IndexedDB upgrade: a boot toast `#blocked-notice` with text "An older tab of this app holds the storage. Close or reload it to continue." (`root.ts:30-39`). Uses `toastClass({ boot: true })`: `fixed z-40`, padding 8/12/8/12.

## SCR-02 App model (`App.ts:383-422`)

Fields: `phase` (`opening` | `ready` | `failed`), `booting`, `project`, `tool` (StageTool), `theme` (`system` | `light` | `dark`), `help`, `helpQuery`, `projects` (`null` | `all` | `delete`), `view`, `replace`, `paste`, `pen`, `drop`, `pick`, `file` (one-shot requests to the stage, each carries an `id` from `seq`), `importing` `{token,name}`, `exporting` `{area, transparent, warn}`, `issues`, `assign` `{run, open}`, `panel`, `reveal`, `seq`, `toast` `{id,text,tone,undo}`, `error`, `menu` `{x,y,width,height}`, `screen` (`canvas` | `names`), `locate` `{index,id}`.

- `seq` is a counter. Each request bumps it so the stage sees a new id and acts once.
- Queries read: `DocView`, `SelectionView`, `ProjectView`, `PointsView` (see services.md SVC-04).
- Derived in view (`App.ts:684-728`): `readOnly = info === null || info.mode !== "ready"`; effective tool is `select` when read only unless the tool is `hand`; `emptyHint` when ready, zero elements, select tool, not read only, no toast.

## SCR-03 Shell grid (`App.ts:730`)

- CSS grid: rows `44px minmax(0,1fr) 34px`; columns `256px minmax(0,1fr) 274px` (`--left + 6px`, `--right + 6px`); areas `top top top / left stage right / bottom bottom bottom`. Background `--chrome`. `user-select: none` except inputs, textareas, contenteditable.
- Right panel hidden (`.no-right`): columns `256px minmax(0,1fr) 6px`. Closing snaps the column at once; opening waits `--dur-drawer` (300ms) before the column widens (transition with `delay`, `duration-0`, `transition-discrete`). No delay under keyboard input.
- Minimum window: see TOK-144. Too-small screen (`App.ts:1076-1083`): empty icon `maximize`, h1 "Your window is too small" (15px semibold), "mappd needs room for its panels and canvas. Make the window bigger or zoom the page out.", "It needs at least 1100 × 660 pixels." (numbers in tnum, `--text`). Max width 320px, gap 8px, centered.

## SCR-04 Stage card (`App.ts:761-930`)

- `<main class="stage-wrap">` in grid area `stage`, `mx-1.5` (6px side margin), 1px `--border`, radius 10px (`rounded-xl`), background `--stage`, overflow hidden, `isolation: isolate`. `aria-label` "Names" or "Canvas".
- Inner `.stage#canvas-panel` absolute fill, `role=application`, `aria-roledescription=canvas`, `aria-describedby=stage-help`. Inert and hidden while Names screen shows.
- Focus ring: `::before` inset 0, z 4, radius 9px, `inset 0 0 0 2px var(--accent)` on `:focus-visible` (not while dropping).
- Cursors by `data-tool`, `data-pen` and classes (use CSS vars set by `stage/cursors/cursors.ts`, fallbacks in brackets): default `--cursor-default` (default); hand `--cursor-hand` (grab); rect, circle, image `--cursor-plus` (crosshair); path `--cursor-pen` (crosshair); path close `--cursor-pen-close` (pointer); path continue `--cursor-pen-continue` (pointer); path last `--cursor-pen-last` (move); text `--cursor-text` (text); `.space` hand; `.panning` and `.grabbing` force `--cursor-grabbing` (grabbing) on all children.
- Drop overlay (`.dropping`): `::after` inset 10px, z 5, 1.5px dashed `--accent` border, radius 10px, background `--drop-icon` centered at `calc(50% - 22px)` sized 20×20 over `--accent-soft`, text "Drop to import" in `--accent` 500 weight, padding-top 4px. `::before` text "SVG, PNG, JPG or a names sheet" at `calc(50% + 15px)`, 10px sides, z 6, `--muted`, 12px, line height 1.45, centered.
- Screen reader text `#stage-help`: "Pick shapes from the element list. Arrow keys move the selection. Press question mark to see every shortcut."

### SCR-05 Image bar (`App.ts:788-807`)

Shows when exactly one image is selected, not read only, canvas screen. Toolbar "Image" at top 12px, centered; padding 4px, gap 2px, radius 10px, raised gradient border (`--pop-top` to `--pop-bot`), `--sh-pop`, `float-in 160ms`. Hidden while crop bar shows. Contents: label "Image" (muted 12px, 0 8px padding), separator, small buttons "Replace" (icon `replace`), "Crop" (`crop`), "Zoom to" (`fit`).

### SCR-06 Selection bar (`App.ts:808-835`)

Shows on canvas when selection non empty, not single image, not point editing, not read only, select tool, no toast, no Assign Keys, phase ready. Bottom 14px, centered, `float-up 160ms`. Label: kind name for one element (`components/panels/kinds.ts`) or "N elements". Buttons: "Duplicate" (`copy`), "Rotate" (`rotate`, tip "Rotate 90° right", hidden when every selected element is a circle), icon button "More actions" (`more`, opens stage menu anchored to the button via `TrackMenuAnchor`; toggles).

### SCR-07 Point bar (`App.ts:836-848`)

Shows on canvas when point editing with ≥1 selected anchor, not `fit.open`, not read only, no toast, ready. Label "Point" or "N points". Buttons "Smooth" (`path`), "Corner" (`cornerDownRight`), both small with `aria-pressed`/`.on` when current mode; disabled with `data-tip` reason. Danger icon button "Delete" (`trash`).

### SCR-08 Other tab updating pill (`App.ts:849-853`)

- Status: deferred by user. The native app stays single instance for now. A multi-tab or multi-window flow comes later.

When `ProjectView.updating`: top 12px centered, z 3, h 24px, px 10px, 1px border, full radius, `--surface`, `--text-2`, 12px, small pulse ring + "Other tab is updating". Fades in after 250ms (TOK-175).

### SCR-09 Loading and error covers (`App.ts:854-879`, `1084-1088`)

- Common: absolute fill, z 5, column, centered, gap 8px, padding 24px, `--stage` bg, muted text. Title 15px semibold `--text`. Spinner TOK-170.
- "Opening project…" while `phase = opening` after boot.
- Import: "Importing NAME…" for `.svg` files, else "Opening NAME…", progress bar TOK-171, small outline "Cancel" button (interrupts OpenFile).
- Failed (`.fatal`, z 6, `role=alert`): empty icon `fileX` in bad color, "This project failed to open", reason text (max 300px), buttons outline "All projects" (`folder`) and solid "Try again" (`refresh`).
- Boot cover (`.boot-cover`): fixed, z 90, `--chrome` bg, "Opening mappd…". Stays at least 500ms after first open success (`HoldBoot`, `App.ts:223-227`).

### SCR-10 Tool rail (`App.ts:881-899`)

- Canvas screen only. Absolute, vertically centered, right 10px, z 6, column, gap 2px, padding 4px, radius 12px, background `color-mix(in srgb, var(--raised) 72%, transparent)`, `backdrop-filter: blur(12px) saturate(1.4)`, `--sh-pop`, 1px gradient border via masked `::before` (`--pop-top` to `--pop-bot`). Opacity 0.6, 1 on hover or when a child has focus-visible, 150ms `--ease`.
- Buttons 30×30, radius 8px, icon only; pressed uses `--seg-on` background, `--seg-on-shadow`. Order: Select V, Hand H, separator (16×1px, `--border`, my 3px), Rectangle R, Circle O, Path P, Text T, Image I. Tip "Label  Key" on left side. Drawing tools disabled when read only. Double click Image opens the file picker (`RequestedImageFile`).

### SCR-11 Toast (`App.ts:351-358`, `921-929`)

- Absolute, z 20, bottom 16px (62px when Names banner shows), centered; padding 8/8/8/12; gap 10px; min width 320px; max `min(520px, 100% - 32px)`; radius 10px; raised gradient border; `--sh-pop`; `float-in 160ms` (fade under reduced motion).
- Tones: `ok` icon `circleCheck` in `--ok`; `info` icon `info` muted; `bad` icon `alert` in `--bad`, `role=alert`.
- Optional "Undo" small button when the toast carries an undo label equal to the current `DocView.undo` and not read only. Dismiss icon button (`close`).
- Auto dismiss after 4 seconds (`WaitBeforeDismissal`, `App.ts:213-221`); a newer toast replaces the timer by id.

### SCR-12 Export SVG dialog (`App.ts:960-1030`)

- Modal `<dialog>`, width `min(440px, 100% - 48px)`, `closedby=any` (click outside or Esc closes).
- Head: h2 "Export SVG", close icon button.
- Body (gap 14px, padding 4/18/16): label "Area"; segmented control (h 28px, 13px) "Canvas frame" | "Selection" (disabled with empty selection) | "All content"; toggle row "Transparent background" / "Leave the canvas color out." with switch (row: min h 28px, px 16, py 12, 1px border, radius 12px, `--surface`); hint "Hidden shapes stay out, except bindable ones. mappd can read this SVG back."
- Foot: outline "Cancel", solid "Export" (`download`, autofocus).
- Name problem warning (after `CheckExportNames`, see FLW-13): warn box (`--warn-soft`, radius 8px, padding 10/12) with text "N name(s) has/have problem(s). They go out as they are." plus up to 8 chips (name, "×count" when >1, italic muted "no name" for empty), and a muted "+N more" chip. Foot then: small "Fix names" (moves to canvas and opens issues filter), spacer, "Cancel", solid "Export anyway".

### SCR-13 Keyboard shortcuts dialog (`App.ts:1031-1075`)

- Width `min(600px, 100% - 48px)`, `closedby=any`. Head h2 "Keyboard shortcuts", search box 180px wide "Find a key" (autofocus; Esc clears query first), close button.
- Two column grid, column gap 28px, scroll. Group heading: 11px, 500, tracking 0.05em, uppercase, muted, padding 14/0/4 (first 0). Row: min h 30px, padding 4px 0, bottom border, `--text-2`, line height 1.3; label left, key chips right (gap 3px), "or" between alternates (muted 11px).
- Filter: case-insensitive substring of "label combo" text. Empty: "No shortcut matches “QUERY”."
- Content: `ui/keys.ts:77-208` (see shortcuts.md KEY list).

## SCR-14 Top strip (`components/TopStrip.ts`)

- `<header>` grid area `top`, flex, gap 10px, padding `0 10px 0 12px`, `--chrome` (`TopStrip.ts:232`).
- Brand sticker (CMP-19) 22×22, margin right -4px. Also sets document title (`"NAME · mappd"`, or `"mappd"` while opening) and favicon via `ShowTab` (`brand.ts:79-91`, `tabIcon`).
- Project name button (`TopStrip.ts:249-254`): plain button, h 24px, px 6px, min 48px, max 320px, ellipsis, weight 500, `cursor: text`. Shows "Opening…" while opening. Tip "Rename project" or the name. Click starts rename when mode is ready.
- Rename input (`projectInput`, `ui/styles.ts:468-475`): `field-sizing: content`, min 48px, max 320px, h 24px, px 6px, 1px `--ff-line` border, radius 6px, `--fface` bg, ring `0 0 0 3px var(--ff-ring)`, weight 500, `maxlength=120`. Autofocus. Enter commits (trimmed; empty or same name does nothing), Esc cancels, blur commits. Commit runs `RenameProject`.
- Project menu (`TopStrip.ts:255-335`): small icon trigger with chevron, margin left -2px, tip "Project menu". Popup opens bottom-start, offset 6px. Content:
  1. header row with project name (11px, 500, muted, padding 6/8/4)
  2. Rename (`pencil`, disabled unless editable), New project (`filePlus`), All projects (`folder`)
  3. separator (1px `--border`, my 4px, mx -4px)
  4. New 50k demo (`shapes`, hint "50,000"), Starry Night demo (`star`, hint "200,000")
  5. separator; Open file (`upload`, hint ".mappd, .svg", disabled while opening), Import SVG (`image`, disabled when not editable or read only), Download project (`download`, disabled with no doc), Export SVG (`download`, disabled with no doc)
  6. separator; Delete project (danger, `trash`, disabled with no doc or no project id)
  7. when recent projects exist: separator, header "Recent", up to 8 items (`map` icon, name, hint "N ago" via `components/projects/projects.ts` `ago`). Recent list excludes the open project.
- Recent list query `ProjectList` (`TopStrip.ts:39-54`): polls `persistence.list` every 2 s while the menu is open, sorted by `savedAt` desc, first 9; errors give []. Idle TTL 5 s.
- Separator, then screen tabs (`seg` + `screenTab`): "Canvas" (`rect`) and "Names" (`grid`), `role=tab`, ids `tab-canvas`/`tab-names`, roving tabindex, tip "Canvas  N"/"Names  N". Left or Right arrow toggles screen. Tab: h 24px, px 10px, 13px, 500, `--text-2`, selected and hover `--text`.
- Center lock notices (`TopStrip.ts:360-403`, `aria-live=polite`) (tab items, deferred by user), `notice` style (h 30px, pl 10px, pr 3px, 1px border, radius 8px, `--surface`, 12px); warn variant has `--warn-soft` bg and `--warn` icon:
  - `reader`: `lock` "Open in another tab. You can look but not edit." solid "Take over".
  - `waiting`: pulse "Asking the other tab to let go…" plain "Cancel".
  - `moved`: `tab` "Editing moved to another tab." solid "Take back".
  - `removed` (warn, alert): `trash` "Another tab deleted this project." solid "Save as new".
  - `behind` (warn): `tab` "Could not read the other tab's changes." solid "Reload".
  - `closed` (warn): `tab` "A newer mappd opened in another tab." solid "Reload".
  - Notice buttons: h 22px, px 9px, radius 5px, 12px.
- Right tools (gap 2px): Undo (`undo`, tip "Undo LABEL  ⌘Z"), Redo (`redo`, tip "Redo LABEL  ⇧⌘Z"), disabled when nothing to undo/redo or read only; separator mx 6px; Shortcuts (`keyboard`, tip "Shortcuts  ?"); Color scheme menu (icon of current scheme; bottom-end, offset 6px; header "Color scheme"; radio items System `monitor`, Light `sun`, Dark `moon` with check mark); Properties panel toggle (`panelRight`, tip "Hide panel"/"Show panel", `aria-expanded`).
- Read only for undo/redo = `lock` not `owner` and not `none`.

## SCR-15 Bottom strip (`components/BottomStrip.ts`)

- `<footer>` grid area `bottom`, flex, gap 2px, px 12px, `--chrome`, `--text-2`, 12px, no wrap (`BottomStrip.ts:583`).
- Zoom out (small icon `minus`, margin left -4px, tip "Zoom out  −"), zoom value button (h 24px, min 46px, px 4px, 12px, `--text`, 400, tnum; label from `zoomLabel` in `stage/camera/camera.ts`; click = actual size; tip "Actual size  ⇧0"), zoom in (`plus`), fit (`fit`, tip "Fit canvas  ⇧1").
- Separator; cursor position readout (`ShowCursor` mount, `stage/input/pointer.ts`), min width 12ch, tnum, hidden while `data-idle=true`, default "–".
- Spacer; counts: "Empty" or "N element(s)"; plus " · N selected" when selection exists. Numbers with `en` grouping.
- Separator; Snap toggle button (`magnet` + "Snap", h 24px, px 8px, `aria-pressed`, tip "Snapping on"/"Snapping off"); runs `Snap({on})`.
- Separator; save state (min w 64px, pl 4px, muted) with a 6px dot: `none` "Not saved" (muted dot), `saved` "Saved" (`--ok`), `saving` "Saving…" (`--accent`, `pulse 0.9s ease-in-out infinite`), `unsaved` "Unsaved changes" (`--warn`), `read-only` "Read only", `failed` "Save failed" (text and dot `--bad`).

## SCR-16 Tooltips (`components/Tips.ts`)

- One global layer (`TipLayer`, rendered last in `App.ts:1089`). Any element with `data-tip="TEXT"` gets a tip. `data-tip-side` picks `down` (default), `down-start`, `down-end`, `up`, `up-start`, `up-end`, `left`, `right`.
- Look (`Tips.ts:6`): fixed, top layer popover, inline-flex, gap 8px, min h 26px, max w 260px, px 8px, py 4px, radius 6px, `--tip` bg, shadow `0 4px 12px -2px rgba(0,0,0,0.25)`, `--tip-text`, 500, 12px, line height 1.4, `white-space: pre-line`, `tip-in 100ms var(--ease)`. Arrow: 8px square rotated 45°, radius 1px, offset -3px, placed at `--tip-arrow` (clamped 10px from ends).
- Key chips: text after the last double space ("Undo  ⌘Z") becomes kbd chips if ≤14 chars and no spaces. Leading modifier glyphs ⌘ ⇧ ⌥ ⌃ split into single chips; the rest splits on `+` (`Tips.ts:73-86`). Tip kbd look: faint white gradient border.
- Placement (`Tips.ts:41-69`): gap 6px to anchor, 8px viewport margin; flips to the other side if it does not fit; start/end align; clamp to viewport.
- Timing (`Tips.ts:8-11`, `99-231`): show after 450ms hover; "warm" within 300ms of the last hide shows at once. Keyboard focus (`:focus-visible`) shows at once. Ignores touch pointers and hovers with a button held. Hides on pointer out, blur, Esc, pointerdown (and resets warm), wheel, scroll, window blur, anchor removal. Live updates when `data-tip` changes.

## SCR-17 Stage context menu (`components/StageMenu.ts`)

- Opened by right click on stage (`OpenedStageMenu` from DrawStage), by the selection bar "More actions" button, or by keyboard (stage input). Absolute in the stage card, z 30, width 256px, menu popup look (CMP-20).
- Position (`StageMenu.ts:783-785`): estimated height `items*28 + (groups-1)*9 + 10 + (title ? 24 : 0)`; left clamps to `[8, width-256-8]`; flips above when it would overflow the bottom by 8px.
- Title: "Point" in point mode, "Canvas" with empty selection, none otherwise.
- Groups with selection (`StageMenu.ts:747-773`):
  1. "Edit points" ↵ (only one path; disabled with tip "Unlock the path first" / "Show the path first")
  2. Cut ⌘X, Copy ⌘C, Paste ⌘V, Duplicate ⌘D
  3. Bring to front ⌘], Bring forward ], Send backward [, Send to back ⌘[
  4. Rotate 90° right ⇧R, Rotate 90° left ⌥⇧R (only if any non circle), Reset rotation (only if any rect, text or image), Lock/Unlock ⇧⌘L, Hide ⇧⌘H
  5. Zoom to selection ⇧2, Select same type, Focus in sidebar
  6. Delete ⌫ (danger)
- Empty selection: Paste ⌘V, Select all ⌘A, Fit canvas ⇧1.
- Point mode (`StageMenu.ts:654-703`): radio group Make corner / Make smooth / Make symmetric (checked = current mode); then only enabled items of Add point, Curve, Straighten, Retract handles, Pull in-handle, Pull out-handle, Open path ("Break path" when `points.breaks`), Join, Close path, Continue path, Delete segment; then Copy path ⌘C, Cut path, Duplicate path; then Delete ⌫ and "Delete and fit…" ⇧⌫ (both danger); then Done Esc.
- Items marked `edits` disable in read only. Disabled items with a reason get `data-tip` on left.
- Item mapping to engine actions: `menuActions` (`StageMenu.ts:609-643`). Special items handled in `App.ts:592-609`: `paste` (paste at menu point), `pt-continue` (switch to path tool and continue), `zoom`, `reveal`, `fit`, `lock`, `hide`.
- Icons per item: `menuIcons.ts:5-55` (lock/unlock, eye/eyeOff, link/unlink switch by label).
- Keyboard (`mounts.ts:346-384`): first item focused on open; ArrowDown/ArrowUp wrap, Home, End; Esc closes (App `PressedEscape`). Pointer down outside (except elements with `data-menu-anchor`) closes. On close, focus returns quietly to `.stage` if focus was inside the menu.

## SCR-18 Popover placement helpers (`components/mounts.ts`)

- `placeMenu` (`mounts.ts:413-424`): gap 8; clamp left; if it fits below keep y else place above `above - height`.
- `RowMenu` (`mounts.ts:429-482`): list row menu at pointer, or (keyboard) at row left+24, row bottom. Sets `transform-origin` toward the anchor. Closes on outside pointer or window resize. Restores focus to the row's `.row-main`.
- `PlaceUnder` (`mounts.ts:506-537`): dropdown under element id; 2px gap; flips above; min width = anchor width; follows resize and scroll.
- `ResizeColumn` (`mounts.ts:539-586`): pointer drag on a column edge, width = start + dx, min `args.min`, emitted once per animation frame.
- `AwaitExit` (`mounts.ts:496-504`): waits one frame and all CSS transitions to end before unmounting a closing panel.
- `FocusInput` (focus + select all), `FocusElement`, `FocusEnd` (caret at end), `FocusGrid` (focus `.names-grid`).

## SCR-19 Projects dialog (`components/projects/ProjectsDialog.ts`)

- Modal `<dialog>`, width `min(440px, 100% - 48px)`, `closedby=any`. `open` prop: `all` (list) or `delete` (confirm delete of the open project).
- List view (`ProjectsDialog.ts:235-319`): head "All projects" + close. Search (h 30px, 13px, "Search projects", autofocus, clear button when non empty). Count line (12px muted tnum): "N project(s)" or "S of N projects" (`projects.ts:839-842`). List max h 360px, scroll, margin 0 -8px, gap 2px.
- Row: hover `--hover`, radius 8px, pl 10px pr 8px. Icon tile 30×30 radius 7px `--hover` (`--active` on hover) with `file` (current) or `map`. Open button (padding 8/10, column, left aligned) shows title (500, truncate) and meta (12px muted tnum): current → green dot + "Open now · N shapes"; other → "N shapes · AGO". Current row's open button is disabled. Rename (quiet small icon `pencil`, tip "Rename", disabled for current when read only) and Delete (small icon `trash` in `--bad`, tip "Delete"); both opacity 0 until row hover or focus-visible inside.
- `shapeCount` (`projects.ts:844-845`): null → "Shapes not counted yet", 1 → "1 shape", else "N shapes". `ago` (`projects.ts:847-855`): <60 s "just now", <60 min "N min ago", <24 h "N h ago", else "Mon D" (en short date). Rounds each step.
- Live name: the open project's row uses the live document name (`withLiveName`).
- Inline rename: `projectInput` (flex 1, ml 8px), maxlength 120, Enter commits, Esc cancels, blur commits; empty or unchanged does nothing. Current project renames through the engine (`RenameProject`), others through `persistence.rename`. Failure toast "The project could not be renamed." (bad).
- Empty: "No projects yet" or "No project matches “Q”" + outline "Clear search".
- Foot: small "Open a file" (`upload`, ml -8px), spacer, small solid "New project" (`plus`).
- Delete confirm (`ProjectsDialog.ts:213-234`, `role=alertdialog`): h2 "Delete “NAME”?"; text "This removes the project[ and all its shapes | and its N shapes] from this browser. You cannot undo it." (count null → "and all its shapes", 0 → nothing). Foot outline "Cancel" (autofocus), danger "Delete" (disabled while busy). Cancel in `delete` mode closes the dialog; in list mode returns to list.
- After delete: removes camera memory (`forgetCamera`). Deleting the open project → App `DeletedOpenProject` → reopen workspace (most recent or new) and toast "Deleted “NAME”." Other project → toast "Deleted “NAME”." Failure → "The project could not be deleted." (bad).
- Query `AllProjects` re-runs when `version` bumps after rename or delete.

## SCR-20 Left panel: Elements list (`components/panels/LeftPanel.ts`)

- `<aside class="panel panel-left">` grid area `left`, ml 6px, column, `--chrome` (`LeftPanel.ts:746`).
- Head (min h 43px, padding 13/10/8/14): h2 "Elements" (13px semibold); quiet small icon button `download` at the right (tip "Export names" or "Export the listed names" when filtering; disabled when empty). Exports CSV named `STEM-element-names.csv` of listed names in view order (`LeftPanel.ts:44-61`, IO-04).
- Search (`search` style: h 26px, mx 10px, mb 8px, field gradient border, inset shadow; focus ring `0 0 0 3px var(--ff-ring)`): icon, input "Search names", kbd hint "/" when empty, quiet clear button otherwise. Esc in a non empty search clears it. "/" anywhere focuses it (KEY-SEARCH).
- Filter chips (`chip` style: h 24px, min w 26px, px 8px, radius 6px, 12px, 500; icon only 26px square): "All" (pressed when no filter), one chip per element kind present (icon, tip "Kind · N"), click toggles a single kind filter; right side: issues chip (`warn` + short count, warn color) shown when issues >0 or filter on; unbound chip (`unlink` + short count) when unbound >0 or on. `shortCount` (`ui/text.ts:579-580`): <1000 exact, <10000 "1.2k" (floor to 0.1k), else "12k".
- Issues bar (when issues filter on): margin 0 10px 8px, padding 5/5/5/10, radius 8px, `--warn-soft`, 12px. Text "No names need a fix" / "N name(s) need(s) a fix", small button "Fix names" (tip "Fix every name with an error in one step") → `FixNames({scope:"all"})`.
- List area: top border, virtual list (`VirtualList` from `@effect/ui-kit`): item 28px, overscan 8, initial 40. Viewport pt 4px, scroll y. Pages of rows (`rowsPageSize` 64, services.md SVC-04e) are queried around the visible range plus page 0. Rows not loaded yet show skeleton bars (14px and `72 + (index*37 % 80)` px wide, 8px tall, `--hover`).
- Row (`LeftPanel.ts:586-672`): h 28px, mx 6px, pl 8px, pr 4px, radius 6px, `--text-2`; hover (unselected) `--hover`; selected `--active` + `--text`; focus ring inset 1.5px `--ff-line`. Hidden element row: icon and name at opacity 0.45.
  - Main button: kind icon (muted; `--text` when selected), name (ellipsis; "—" when empty; search match in bold `--text` 600), bind mark: `link` "Bound to a grid row", `unlink` "Not bindable", or empty.
  - Issue mark: error → warn icon button (`--warn`, tip lists issues, opens Fix menu); notes only → `info` icon muted with tip; none → hidden.
  - With unbound filter: quiet small "+ Row" button (tip "Add as row") → `AddElementRows`.
  - Row tools (22×22, radius 5px, muted; hover `--active` + `--text`): eye/eyeOff (Hide/Show), lock/unlock, more (`more`, opens row menu). Tools show on row hover or focus; eye stays when hidden, lock stays when locked. All tools `tabindex=-1`.
- Clicks: click → `SelectSet([id])`; Shift+click → `SelectRange` within the listed filter; Ctrl/Cmd+click → `SelectToggle`. Double click → rename (read only: just select). Right click or ContextMenu key or Shift+F10 → row menu. Ctrl/Cmd+A on a row → select all listed.
- Inline rename (`LeftPanel.ts:597-633`): input absolute inset 2px, padding `0 6px 0 27px`, field focus look; invalid → `--fe-line` border and `--fe-ring`. `maxlength = nameLimit`. Tip lists issues plus "Suggested: NAME" when a duplicate. Apply button (check) renames to the suggestion. Free key list (`KeyOptionList`, combobox, ArrowUp/Down to pick, Enter picks). Enter commits `Patch name` (label "Rename") after `cleanName`; Esc cancels; blur commits.
- Issue texts (`LeftPanel.ts:63-71`): empty "Name is empty"; spaces "Name has spaces"; reserved "Names that start with mappd- are kept for the app"; duplicate "Another element has this name"; starts-with-number "Tip: some tools skip ids that start with a number"; starts-with-hyphen "Tip: some tools skip ids that start with a hyphen"; invalid-symbols "Tip: symbols other than letters, digits, _ and - can trip up some tools". Errors vs notes by `issueLevel` (domain/names.ts).
- Row menu (`LeftPanel.ts:327-359`, popover, min w 232px, max 320px, placement SCR-18): Focus on canvas ⇧2, Rename, "Fix name"/"Fix N names" (if the selection has name errors), "Assign keys…" (if >1 selected and bindable), Select all ⌘A; [Make bindable / Make not bindable] (when bind ≠ none); Duplicate ⌘D, Delete ⌫; order group; rotate group (Rotate 90° right, left, Reset rotation); Hide/Show ⇧⌘H, Lock/Unlock ⇧⌘L. Esc or Tab closes. Edit items disabled when read only. Opening on an unselected row selects it first.
- Fix menu (`LeftPanel.ts:698-733`): popover at row; error lines (warn 500), note lines (muted); separator; "Rename to NAME" (`wand`, or "No suggestion" disabled) → `ApplySuggestion`; "Rename…" (`pencil`). Opens with `scale(0.96)` fade.
- Empty states: no filter: icon `shapes`, "No elements yet", "Draw with the tools on the right, or drop an SVG on the canvas."; search: "No match", "No element name holds “Q”.", outline "Clear search"; other filter: "No matches", "Try another type or filter."
- Reveal (`reveal` prop bump): clears filters if the selected row is filtered out, scrolls to it (`align: nearest`) and focuses it.
- Issues prop bump (from Export dialog "Fix names"): turns on the issues filter only.

## SCR-21 List row drag to restack (`components/panels/rowDrag.ts`)

- Pointer down on `.row-main` with button 0, not frozen (frozen when read only or searching). Drag starts after 4px vertical move (`dragStart`).
- Drags the selected group if the row is selected, else the single row; moving rows get opacity 0.45 by an injected style rule.
- Drop line: fixed, z 60, 2px tall, radius 1px, `--accent`, with an 8px ring dot at the left (2px `--accent` border, `--chrome` fill). Spans viewport width minus 8px, inset 4px.
- Drop spot: the gap nearest the pointer; target row + side `above`/`below`.
- Auto scroll within 28px of the viewport edge, speed up to 18px per frame scaled by depth.
- Esc cancels. After a drag, the next click is swallowed. Result → `Restack({id, target, side})`.
- Cursor `grabbing` and no text selection during drag.

## SCR-22 Free key list (`components/panels/keyOptions.ts`)

- Listbox popover under an input (`PlaceUnder`), min w 160px, max 320px. Option row h 28px, px 8px, radius 6px; hover or active `--hover`; `link` icon (14px muted) + key. Mouse down picks. ArrowDown/ArrowUp wrap (`stepOption`).

## SCR-23 Right panel: Properties (`components/panels/RightPanel.ts`)

- `<aside id="properties-panel">` row 2, columns 2-4, right aligned, width 268px, mr 6px, z 1, scroll y with hidden scrollbar, `--chrome`, shadow `-6px 0 0 var(--chrome)` (covers the stage gap) (`RightPanel.ts:293`).
- Drawer motion: hide → `translateX(calc(100% + 6px))` in 200ms `--ease-drawer`, then `visibility: hidden`; show → back in 300ms. Reduced motion uses opacity. None under keyboard input.
- Section (`RightPanel.ts:294`): padding 12/14/14, bottom border (none on last). Section head: min h 24px, mb 10px, h2 13px semibold, ellipsis.
- Every edit is blocked when the `readOnly` prop is set. `frozen` = read only or selection locked or lock mixed.

### SCR-23a No selection (`RightPanel.ts:486-525`)

- Section "Canvas": fields W and H (number, unit "px", "Canvas width"/"Canvas height", integer rounding on commit, must be >0) in 2 columns gap 6px; color row "Color" (`canvasColor`, picker allows "none").
- Hint when content exceeds: "Content needs at least W × H." (`DocView.minWidth/minHeight`).
- Section with empty state: icon `select`, "Nothing selected", "Click an element on the canvas or in the list to edit it."
- No doc yet: empty aside.

### SCR-23b Selection section (`RightPanel.ts:846-854`)

- Head: 24×24 tile radius 6px `--hover` with kind icon (or `layers` for many); title kind name or "N elements".
- Head side: many → "N bindable" note; single locked → lock button; single with name errors → warn badge "Name"; else Lock, Hide/Show, Delete (danger) small icon buttons. Lock/hide buttons use `.on` pressed look.
- Locked body: notice "Locked. Unlock to edit." with outline "Unlock" (min h 34px, padding 5/5/5/10, radius 8px).
- Single body: Name field (tag "Name", wide tag, placeholder "Unnamed", maxlength `nameLimit`, free key combobox `name-keys`, invalid style when errors). Error line (bad, 12px) joins texts: empty "A name is needed.", spaces "No spaces.", duplicate "Another element has this name.", reserved "Names that start with mappd- are kept for the app." plus " Try one of these:"; suggestion chips (h 22px, px 7px, `--border-strong` border, radius 5px, 12px 500). Bindable switch row (`role=checkbox`, mixed allowed, tip "Bindable elements take the grid row whose key equals their name"). Bound: link icon "Bound to row N", "Row N", icon button `grid` "Show row in Names" (→ Names screen, locate row). Unbound: small "+ Add as row" (disabled with tip "Fix the name first" when the name has errors). Image: outline "Replace" (`refresh`, "Pick another image file") and "Crop" (`crop`, "Crop the image"). Single path (not in point mode): outline full width "Edit points" (`path`; tip from `pointBlock` or "Edit points  Enter"; disabled when frozen or hidden).
- Multi body: outline "Make bindable"/"Make not bindable" (`link`/`unlink`) and "+ Add as rows" (tip "Add N row(s) named after them" or "No bindable element here lacks a row") when any rect, circle or path; Name field (tip "Type a base name to rename them base_1, base_2 and so on, in reading order", placeholder "Mixed" when mixed); outline full width "Assign keys…" when any bindable.

### SCR-23c Text section (`RightPanel.ts:855-874`)

- Shows when selection has text or fontSize. Text area field ("Text content", placeholder "Text" or "Mixed", 3 rows, Ctrl/Cmd+Enter commits). Size field (tag "Size", unit px, clamps 1–999). Text-only selection with fill and no stroke: Size and Fill side by side.

### SCR-23d Points section (`RightPanel.ts:573-686`)

- Head "Points", summary note, solid small "Done" (tip "Finish editing points  Esc").
- Fit mode (`fit.open`): box (padding 8/10, 1px border, radius 8px, `--surface`, 12px): "Approximate curve fit", "The curve refits through the points that stay." or "No fit found, so a plain delete shows.", optional delete note, solid "Apply" (tip "Apply  Enter"), outline "Cancel" (tip "Cancel  Esc").
- Normal: X/Y of the point or the points box ("Point X"/"Points box X"); handle X/Y with caption "In-handle"/"Out-handle" when a handle is focused; empty hint "Click a point or segment. Drag across empty space to pick several."; Point type segmented control Corner/Smooth/Symmetric (tips "Make corner" etc.); groups (caption 11px 500 uppercase tracking 0.05em muted): Handles (Retract, Pull in, Pull out; 3 columns), Segment (Add point, Curve, Straighten, Delete segment), Path (Open path or "Break path", Join, Close path, Continue path), Delete (Delete, "Delete and fit…"). Groups hide when every action is disabled; disabled buttons use `aria-disabled` and show the reason as tip. Point action button: small, px 6px, 1px border, `--raised`.
- Options: switch rows "Transform points" (tip "Show one box around the selected points"), "Independent" ("Move one handle on its own  Alt"), "Bend one span" ("Independent bend: bend only the grabbed segment  Alt"). Row: min h 28px, 12px; disabled opacity 0.45.

### SCR-23e Layout section (`RightPanel.ts:876-897`)

- Title "Layout" (or "Path" in point mode). X, Y, W, H fields (W/H use `selection.own` size for a single rotated element). Width/height must be >0.
- Rotation field R (unit °) + 28px reset icon button (`rotateBack`, disabled when 0) when `selection.angle` is not null and not in point mode.

### SCR-23f Arrange section (`RightPanel.ts:898-930`)

- Title "Arrange". Two trays (padding 2px, gap 2px, radius 8px, `--hover`): align (left, centers, right, top, middles, bottom; single element tips add " to the canvas") and order (Bring to front ⌘], Bring forward ], Send backward [, Send to back ⌘[). Tray buttons `btnArrow` (flex 1, h 26px; hover `--seg-on` look).

### SCR-23g Appearance section (`RightPanel.ts:931-951`)

- Shows when fill or stroke present (not for text-only without stroke). Fill color row, Stroke color row, Stroke width (tag "Width", step 0.5, unit px, min 0). Swatch grid: 8 columns, row gap 10px, 16 swatches (`color.ts:310-327`): `#000000 #111111 #3d3d3d #707070 #a3a3a3 #d4d4d4 #f0f0f0 #ffffff #b3261e #c2410c #a16207 #4d7c0f #0f766e #1d4ed8 #6d28d9 #be185d`. Click sets fill (or stroke when no fill); Shift or Alt click sets stroke (tip "COLOR · Shift-click for stroke").
- Swatch (`color.ts:308`): 22×22, radius 6px, inner edge `--sw-edge` and shine `--sw-shine`; hover outline 1.5px `--border-strong` offset 2px; pressed: lift shadow `--sw-lift` and a 1px gradient ring (`--sw-ring-top` to `--sw-ring-bot`) at inset -3px radius 9px.

### SCR-23h Color row (`RightPanel.ts:426-465`)

- Field with tag = label and a 16×16 chip button inside (absolute top 5px right 6px, radius 4px, checkerboard 8px `#d4d4d4`/`#ffffff` under `--chip`, inset ring rgba(127,127,127,0.35)). Mixed → checker of `--active`/`--raised`. None → `--raised` with a 1.5px `--bad` diagonal. Click toggles the color picker (SCR-24); row shows focus look while open.
- Text entry `parseColor` (`RightPanel.ts:134-142`): "none"/"transparent" → none; 3, 6 or 8 hex digits with or without "#"; 8 digits ending "ff" drop alpha. Invalid input is ignored.
- Field commit mapping (`RightPanel.ts:161-215`).

## CMP-40 Field (`components/panels/Field.ts`)

- Props: value, placeholder, tag, unit, kind (`text` | `number` | `area`), disabled, label, step (default 1), wideTag (tag min w 42px), maxLength, tip, options, listId, invalid.
- Look (`ui/styles.ts:359-385`): h 26px, px 8px, gap 8px, 12px, radius 6px, `--fface` with a 1px gradient border (`--f-top` → `--f-bot`), inset shadow `0 1px 1px var(--f-in)`. Focus: border `--ff-line`, ring `0 0 0 3px var(--ff-ring)`. Error: `--fe-line`, ring `--fe-ring`. Disabled: dashed `--border-strong`, transparent, `--text-2`, no pointer events. Tag and unit muted. Area: min h 48px, padding 7/10, 13px, resize vertical.
- Data tip = tip or label.
- Draft model: focus copies value to draft; blur commits if changed and valid; Enter commits (area needs Ctrl/Cmd+Enter); Esc reverts draft, second Esc emits `RequestedLeave` (focus moves to the stage); Ctrl/Cmd+Z/Y with a clean draft emit undo/redo (Shift+Z = redo).
- Number fields: `evalNumber` (`Field.ts:49-95`) accepts `+ - * /`, parentheses, unary signs, decimals, exponents; commas become dots; spaces removed. Result rounded to 2 decimals. ArrowUp/Down step ±step (×10 with Shift) and commit at once.
- Scrub: drag the tag left/right (`cursor: ew-resize`); every 2px (`scrubPixels`) is one step (×10 with Shift). Emits `Scrubbed` with a session id so the engine merges one drag into one undo step.
- Combobox list (when listId set and the draft differs): ArrowUp/Down, Enter picks.

## SCR-24 Color picker (`components/panels/ColorPicker.ts`)

- Popover dialog "LABEL color", 252px wide, padding 8px, radius 12px, raised gradient border, `--sh-pop`, 12px text, column gap 10px. Opens with opacity and `scale(0.96)` in `--dur-pop`.
- Placement (`ColorPicker.ts:85-128`): to the left of the right panel (`panel.left - width - 8`), top = chip top - 12 clamped to the viewport with 8px gap; transform origin at the right edge, chip center. Closes on outside pointer (not the chip), window resize; follows scroll. Esc anywhere (not in an editable) closes.
- Saturation/value pad: h 150px, radius 8px, `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, HUE)`, crosshair cursor. Dot: 14px, 2px white border, fill current color, shadows. Greyed out (`grayscale`, opacity 0.3) when no single color (mixed/none).
- Row: eyedropper icon button (`pipette`; tip "Pick from the screen" or "This browser can't pick from the screen"; disabled without `EyeDropper` API), then hue bar and alpha bar (h 10px, full radius). Hue bar rainbow `#ff0000, #ffff00 16.66%, #00ff00 33.33%, #00ffff 50%, #0000ff 66.66%, #ff00ff 83.33%, #ff0000`. Alpha bar: transparent → color over 8px checkerboard. Thumbs 14px (18px while dragging). While dragging hue, a tip bubble shows "N°".
- Sliders are `role=slider`, focusable; arrows nudge by 1 (Shift 10): pad Left/Right = saturation %, Up/Down = value %; hue degrees (max 359.99); alpha %.
- Drag (`TrackColorDrag`): pointer capture, normalized 0..1, rAF throttled; emits `Picked` with the same `session` during one drag (merges to one undo step), `session` -1 for single shot changes.
- Inputs row (grid `68px 1fr 64px`, gap 6px): mode select Hex/RGB/HSL (`MenuSelect`, CMP-11); color text field ("#" tag in hex mode; placeholder "None" or "Mixed"); alpha field with "%" unit. Enter or blur commits, Esc cancels the draft or closes when clean. Parse errors show a red bubble under the field: hex "Use 3 or 6 hex digits", rgb "Use three numbers from 0 to 255", hsl "Use a hue, then two numbers from 0 to 100" (`color.ts:425-429`).
- Formats (`color.ts:392-397`): hex without "#" and without alpha; rgb "R, G, B"; hsl "H, S%, L%". Output values are `#rrggbb` or `#rrggbbaa` (alpha byte only when < 255).
- Footer: "Swatches" label (11px 500 muted) and, when `allowNone`, chip "No color" (h 20px, tip "Clear the color"). Swatch grid 8 columns, same 16 swatches; swatch keeps current alpha.
- Hue memory: grey colors keep the last hue; default hue 220.
- Color math: `color.ts:333-390` (hex↔rgba, rgb↔hsv, hsl).

## SCR-25 Assign Keys panel (`components/panels/AssignKeys.ts`)

- Opened from list row menu, right panel ("Assign keys…") (`RequestedAssignKeys`). Switches to canvas screen and runs `PreviewKeys({order:"view", start:1})` (`App.ts:526-531`). Re-opening while open keeps the panel; after close, a new run key remounts it.
- Floating dialog at the stage bottom center: bottom 16px, z 7, width `min(300px, 100% - 32px)`, radius 12px, raised gradient border, `--sh-pop`. Enters by sliding up from `translateY(100% + 24px)` in 300ms `--ease-drawer`; leaves in 200ms; `AwaitExit` unmounts after the transition. Focused on mount; Esc = Cancel.
- Head: h2 with `link` icon "Assign keys", close icon button.
- Body (padding 4/14/14, gap 10px): segmented "Names view order" | "Grid order" (h 28px, 13px); field with tag "From row" (numeric; `parseInt`, values <1 → 1); summary (`aria-live`): "Reading the grid…" | "Select bindable shapes to give them keys." | "N shape(s) picked. Keys go from row R down." | "N shape(s) get(s) FIRST[ to LAST]."; warn notes (`--warn-soft`, radius 8px, padding 6/10): "N shape(s) get(s) no key. No keys are left." / "Only N free key(s) is/are left."; "N element(s) is/are not bindable and keep its/their name."; hint for view order: "Names view: sorted, FILTER only, search “Q”" (only parts that apply).
- Foot (padding 10/12, top border): outline "Cancel" (`ClearKeys`), solid "Assign" (disabled when read only, plan not ready or 0 assigned) → `ApplyKeys`; then toast "Assigned N key(s). [M shape(s) got no key.]" (ok, with Undo for label `assignLabel`).
- Each order or start change re-runs `PreviewKeys`; the stage shows the preview (see stage.md).

## SCR-26 Names screen (`components/names/NamesView.ts`)

Shown when App `screen` is `names` (toggle with N or the top strip). Section "Names", flex row: main column plus optional side panel. Whole section is a file drop target.

### SCR-26a Toolbar row (`NamesView.ts:775-843`)

- Search box (`role=search`, placeholder "Search rows", `/` kbd hint when empty, clear icon button "Clear search" when not empty; Esc in the box clears). Search looks in every column.
- Filter chips (`role=group` "Filter rows"), one per `gridFilters` (all, missing, bound, conflict, issues) with count; `aria-pressed`; conflict count turns `--bad` when > 0. Labels and tips: see the model notes below.
- Toolbar "Rows and columns" (small text buttons, tips in quotes):
  - `+ Row` "Add a row below the active cell"
  - `trash Rows` "Delete the selected rows" (disabled when 0 rows)
  - up / down icons "Move rows up/down" (disabled when read only, search or filter on, sort on, or at the edge)
  - divider
  - `+ Column` "Add a column at the end" (header `column_N`, `NamesView.ts:459-460`)
  - `trash Columns` "Delete the selected columns" or "The name column can't be deleted" when the range holds col 0
  - divider
  - `upload Import` "Import rows from a CSV, TSV or Excel file"
  - `download Download mapping` "Download the rows with their status as CSV" (disabled when 0 rows and no filter)
  - spacer, then toggle `tab Without a row N` "Bindable elements whose name has no row" (`aria-pressed`).
- All edit buttons disabled when the project is read only.

### SCR-26b Grid (`NamesView.ts:585-724, 844-910`)

- `role=grid` "Name rows", focusable, multi select, `aria-activedescendant` = `nc-ROW-COL`. CSS var `--names-cols` = `44px 36px <key minmax(W,1fr)> <cols W px> 96px`.
- Columns: `#` (row number, 44px, click selects whole row, Shift extends, drag over headers selects rows), status (36px), data columns (key default 180px, others 160px, min 60px), Elements count (96px).
- Header cell: button (sort; tip "Sort. Double-click to rename", read only "Sort"); click cycles asc → desc → none; mark arrowUp/arrowDown 12px. Double click opens an inline input (max `nameLimit`; Enter commits, Esc cancels, blur commits). Edge handle: drag to resize (`ResizeColumn` mount), double click resets ("Drag to resize. Double-click to reset").
- Rows: virtual list, item height 30px, overscan 10, initial 40; pages of `gridPageSize` rows load by query; a missing page shows a skeleton row (`aria-busy`). Area below rows (`names-rest`) press = collapse selection.
- Status cell: issue button (warn icon, opens fix menu) or `link` icon (bound) or `copy` icon (conflict) or a 6px muted dot (missing). Tip lists status and issues joined by ". ".
- Data cell: shows value, or italic muted "empty". Active cell: inset 1.5px `--cell-line` ring. Range cells: `--cell-rng` fill. Double click edits. Edit input: max `nameLimit` on key column, focus at end when started by typing.
- Elements cell: count button "Show N element(s) named K on the canvas" (tip "Show on canvas") → selects those elements and switches to the canvas; 0 as plain text.
- Live region: "Row N, HEADER, STATUS".

### SCR-26c Empty states (`NamesView.ts:866-888`)

- No rows at all: grid icon, "No rows yet", "Import a CSV or XLSX, or add rows by hand. Rows bind to elements by name.", solid "Import sheet" and outline "Add row".
- Filter or search with no hits: "No rows match “Q”" + "The search looks in every column." + "Clear search"; or "No FILTER rows" + "Other filters may hold rows." + "Show all".

### SCR-26d Banners (`NamesView.ts:911-926`)

- Problem banner (`role=alert`, bad): text from `problemText` (50 columns max, 1,000,000 cells max, name column stays first, row or column gone) and Dismiss icon.
- Issue banner (`role=status`, warn), when issue rows > 0 and filter is not issues: "N row(s) has/have a name problem. Export keeps it/them as it is/they are." + outline "Show" (sets filter issues).

### SCR-26e Fix menu (`NamesView.ts:725-751`)

- Opens from the status issue button at pointer x/y (`RowMenu` mount, popover manual). Lists issue texts (note in muted, the rest warn 500). Items: check "Rename to SUGGESTION" (or "No suggestion", disabled), pencil "Edit name…", trash "Delete row". Esc or Tab closes and refocuses the grid.
- Apply runs `SetCells` label "Fix name"; delete runs `RemoveRows`.

### SCR-26f Side panel "Without a row" (`NamesView.ts:928-964`)

- Aside 280px, slides in and out (`AwaitExit`, inert while closing). Head h3 "Without a row" + close. Text "Bindable elements whose name matches no row. Names with errors stay out." Solid full width "Add as rows" (disabled when 0). List: kind icon, name or "Unnamed", hover tools "Add as row" (+) and "Show on canvas" (crosshair). Footer "and N more" when the page is cut.

### SCR-26g Drop overlay (`NamesView.ts:965-970`)

- While dragging files over: sheet icon, "Drop to import names", "CSV, TSV, TXT, XLSX or XLS · up to 20 MB". Drop reads the first file and opens the import dialog with a preread result.

### SCR-26h Grid keys (`NamesView.ts:858-863`, `gridKeys.ts`)

| ID | Key | Action |
| --- | --- | --- |
| KEY-N01 | Arrows | move active cell; Shift extends range; Mod jumps to edge |
| KEY-N02 | Home / End | row start / end; Mod = grid start / end |
| KEY-N03 | PageUp / PageDown | move 20 rows (`gridKeys.ts:16`) |
| KEY-N04 | Tab / Shift+Tab | next / previous cell, wraps to next / previous row |
| KEY-N05 | Enter / F2 | edit active cell |
| KEY-N06 | printable char (no Mod/Alt) | start edit with that char (`typedKey`) |
| KEY-N07 | Delete / Backspace | clear range ("Clear cell" / "Clear cells") |
| KEY-N08 | Mod+C / Mod+X | copy / cut range as TSV to clipboard ("Cut cells") |
| KEY-N09 | Mod+V (paste event) | paste TSV; one value fills a range; else block write from active cell |
| KEY-N10 | Mod+A | select all cells |
| KEY-N11 | Shift+Space | select row |
| KEY-N12 | Esc | collapse range to active cell |
| KEY-N13 | edit: Enter / Shift+Enter | commit, move down / up |
| KEY-N14 | edit: Tab / Shift+Tab | commit, move right / left |
| KEY-N15 | edit: arrows (typed edit only) | commit and move |
| KEY-N16 | edit: Esc | cancel edit |

- Ignored when an editable has focus or during IME composition. Mod combos other than C, X, A, arrows, Home, End pass through to the App.

### SCR-26i Grid operations (`components/names/gridOps.ts`)

- `planGridOp(core, args)` maps view rows (search/filter/sort order) to grid rows, then builds engine actions:
  - clear → `SetCells` blanks, label "Clear cell(s)"
  - copy / cut → TSV text (`toTsv`); cut also blanks ("Cut cells")
  - write / edit → `SetCells` "Edit cell"; in a sorted view the cursor follows the edited row (`followedRow`)
  - paste → single value fills the range; plain view uses `WriteBlock` (may grow rows/cols); sorted or filtered view writes only within visible rows and columns ("Paste cells")
  - deleteRows → `RemoveRows`; insertRow → `InsertRows` one row after the active view row.
- Ops run in a queue (`RunGridOp`, mode queue) and return `FinishedGridOp{row}` to move the cursor.

### SCR-26j Import dialog (`components/names/ImportDialog.ts`, `importCommands.ts`)

- Modal dialog `w-[min(560px,100%-48px)]`, title "Import names" or "Import FILE". Phases: choose, reading, preview, applying. Close disabled while applying.
- Choose: drop zone (h 150px, dashed 1.5px `--border-strong`, radius 10px): upload icon, "Drop a file here", ".csv, .tsv, .txt, .xlsx or .xls · up to 20 MB", solid "Choose file" (file input, `accept` = `ingestTypes`). Textarea "Or paste rows from a sheet here" (paste reads as "Pasted rows").
- Errors (`failureText`): too-big "That file is over 20 MB."; type "Pick a .csv, .tsv, .txt, .xlsx or .xls file."; unreadable "That file could not be read."; empty "That file has no rows."; stale "The import is out of date. Pick the file again."
- Note when decoded with fallback: "This file is not UTF-8. It was read as Windows-1252, so check accented letters."
- Busy states (spinner + indeterminate bar): "Reading FILE…", "Building the preview…", "Replacing/Merging N row(s)…" + "Keep this tab open."
- Options card: Sheet select (only when > 1 sheet; "NAME (N rows)"), switch "First row is a header", Key column select ("Rows match elements by this column."; labels "HEAD (column N)" or "Column N"), Mode segment Replace ("Drop the current rows") / Merge by key ("Update rows with the same key and add new keys"). Default mode merge when the grid has rows, else replace.
- Stats (`statLines`): Rows, Keys that match elements, Duplicate keys*, Blank keys*, Keys with errors*, Cells cut by the limits*; merge adds Rows updated, Rows added, Columns added (* red when > 0).
- Preview table: max h 240px, first `previewRows` rows, key cells with an error get a warn icon; "Showing the first N of M rows."
- Footer: "Pick another" (start over), outline Cancel, solid "Replace rows" / "Merge rows".
- Commands: `ReadImport` (switch; worker read via `ingestFile`), `PreviewImport` (switch; `guessHeader`, `guessKeyColumn`, `incomingGrid`, `mergeGrid`, `importStats`, `droppedOf` from normalize notices), `ApplyImport` (queue; stale check by stage id; `core.settle()` then `replaceGrid(result, "Import names" | "Merge names")`). Result toast "Imported/Merged N row(s)." with Undo.

### SCR-26k Names model notes

- Filter labels: All, Missing, Bound, Conflict, Issues; tips: "Every row", "Rows with no element of that name", "Rows bound to one element", "Rows that match more than one element", "Rows with a blank, repeated or broken key".
- Status texts: "No element", "Bound", "More than one element". Issue texts: "Blank name", "Name used on more than one row", "Name has an error", "Name has a note".
- Mapping CSV download: `mappingCsv` + `mappingFileName` (see persistence.md, transfer section).
- `RequestedLocate{index}` (from the canvas "Find in names") clears search, filter and sort, then jumps to the row.
