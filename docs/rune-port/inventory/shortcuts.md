# Keyboard shortcuts

The global map lives in `apps/web/src/components/shortcuts.ts:59`. App routing lives in `apps/web/src/App.ts:669`. The help dialog list lives in `apps/web/src/ui/keys.ts:76` (`shortcutGroups`). Stage, pen, point edit and grid keys are in `stage.md` and `screens.md` (KEY-N01..N16).

## KEY-00 Routing rules

1. A document `keydown` handler runs only when phase is `ready` and boot is done (`App.ts:669`). It skips events already handled or in IME composition.
2. Esc gives `PressedEscape` unless focus is in a field or a modal is open.
3. While a menu is open, no other shortcut runs.
4. Mod+S saves now, even inside fields.
5. Other shortcuts skip fields and modals.
6. On the Names screen only `N`, `?`, `/`, undo and redo run (`App.ts:337`).
7. Matching shortcuts call `preventDefault`.
8. Letters match by layout: `key` when it is a letter, else from `code` (`ui/keys.ts:30`). The last `code` is kept by a capture listener (`ui/keys.ts:22`).
9. Mod is Ctrl, or Cmd on Mac. Key labels on Mac: ⌘ ⇧ ⌫ ⌥, else Ctrl Shift Del Alt. Combos join with "" on Mac, "+" elsewhere (`ui/keys.ts:4`).
10. `data-input` on the root flips to `key` on a non-modifier keydown and to `pointer` on pointerdown (`ui/inputKind.ts`). Focus rings show only in key mode.

## KEY-01..KEY-40 Global map

| ID | Keys | Action | Source |
|---|---|---|---|
| KEY-01 | V | Select tool | `shortcuts.ts:9` |
| KEY-02 | H | Hand tool | `shortcuts.ts:9` |
| KEY-03 | R | Rectangle tool | `shortcuts.ts:9` |
| KEY-04 | O or E | Circle tool | `shortcuts.ts:9` |
| KEY-05 | P | Path tool | `shortcuts.ts:9` |
| KEY-06 | T | Text tool | `shortcuts.ts:9` |
| KEY-07 | I | Image tool | `shortcuts.ts:9` |
| KEY-08 | Space (held) | pan | `stage/input/stageInput.ts:242` |
| KEY-09 | Shift+R | rotate 90° right | `shortcuts.ts:62` |
| KEY-10 | Alt+Shift+R | rotate 90° left | `shortcuts.ts:62` |
| KEY-11 | Mod+= / Mod++ / Mod+NumpadAdd | zoom in | `shortcuts.ts:33` |
| KEY-12 | Mod+- / Mod+NumpadSubtract | zoom out | `shortcuts.ts:33` |
| KEY-13 | Mod+0 / Mod+Numpad0 | actual size | `shortcuts.ts:33` |
| KEY-14 | Mod+Z | undo | `shortcuts.ts:68` |
| KEY-15 | Mod+Shift+Z, Mod+Y | redo | `shortcuts.ts:68` |
| KEY-16 | Mod+A | select all | `shortcuts.ts:70` |
| KEY-17 | Mod+D | duplicate (offset 10, 10) | `shortcuts.ts:71` |
| KEY-18 | Mod+Shift+L | lock or unlock | `shortcuts.ts:72` |
| KEY-19 | Mod+Shift+H | hide or show | `shortcuts.ts:73` |
| KEY-20 | Mod+] | bring to front | `shortcuts.ts:74` |
| KEY-21 | Mod+[ | send to back | `shortcuts.ts:75` |
| KEY-22 | ? | shortcuts dialog | `shortcuts.ts:78` |
| KEY-23 | / | focus list search | `shortcuts.ts:79` |
| KEY-24 | Delete, Backspace | delete selection | `shortcuts.ts:80` |
| KEY-25 | ] | bring forward | `shortcuts.ts:81` |
| KEY-26 | [ | send backward | `shortcuts.ts:82` |
| KEY-27 | Arrows | nudge 1 (coalesce "nudge") | `shortcuts.ts:83` |
| KEY-28 | Shift+Arrows | nudge 10 | `shortcuts.ts:84` |
| KEY-29 | + or = | zoom in by ladder | `shortcuts.ts:20` |
| KEY-30 | - or _ | zoom out by ladder | `shortcuts.ts:20` |
| KEY-31 | Shift+0 | actual size 100% | `shortcuts.ts:30` |
| KEY-32 | Shift+1 | fit canvas | `shortcuts.ts:30` |
| KEY-33 | Shift+2 | zoom to selection | `shortcuts.ts:30` |
| KEY-34 | N | switch Canvas and Names | `shortcuts.ts:92` |
| KEY-35 | Mod+S | save now | `App.ts:675` |
| KEY-36 | Mod+X / Mod+C / Mod+V | cut, copy, paste via document clipboard events | `stage/input/clipboard.ts`, `stage/DrawStage.ts:384` |
| KEY-37 | Enter | edit text, points or crop of the single selection | `stage/input/stageInput.ts:906` |
| KEY-38 | Esc | see KEY-41 | `App.ts:657` |
| KEY-39 | ContextMenu or Shift+F10 on a list row | row menu | `components/panels/LeftPanel.ts:550` |
| KEY-40 | Alt plus any key except Shift+R | ignored | `shortcuts.ts:63` |

Mod with Shift and a zoom key gives no zoom when the target is "actual". `!`, `@`, `)` map to fit, selection and actual for layouts that send the shifted char (`shortcuts.ts:20`).

## KEY-41 Esc order

`App.ts:657`. The first match wins:

1. Close the open menu.
2. Close the help dialog.
3. On the Names screen, do nothing more.
4. Switch a non-select tool back to Select.
5. Clear the selection.

The stage handles Esc first when it has focus. It cancels a drag, a pen draft, a crop or point edit (`stage.md` STG-07, STG-08, STG-10).

## KEY-42 Help dialog groups

`ui/keys.ts:76`. Groups and rows show in the shortcuts dialog (SCR-13). It has a filter input; Esc clears a non-empty filter (`App.ts:1047`).

- Tools: Select V, Hand H, Rectangle R, Circle O, Path P, Text T, Image I, Pan while held Space.
- Edit: Undo, Redo, Select all, Cut, Copy, Paste, Duplicate, Copy while dragging (Alt drag), Lock to one axis while moving (Shift drag), Edit text, points or crop (↵ or Double-click), Delete, Nudge, Nudge by 10, Rotate 90° right/left, Rotate (drag just outside a corner), Rotate in 15° steps (Shift), Rotate without the 90° pull (Mod), Lock or unlock, Hide or show, Clear selection (Esc), Rename a layer (double-click a list row), Layer menu (right-click a list row or Shift F10).
- Order: ] forward, [ backward, Mod ] front, Mod [ back, drag a list row.
- View: + in, − out, Mod scroll, Shift 0 actual, Shift 1 fit canvas, Shift 2 selection, N switch screens.
- Names: arrows or Tab move, Shift arrows or Shift click range, ↵ or F2 edit, Delete clear, Mod C/X/V, click a column head to sort, double-click a column head to rename.
- Drawing: Shift drag keep ratio, Alt drag from centre, Mod drag snap off, pen rows (click corner, drag curve, Alt drag independent, Shift click 45°, ↵ or double-click finish, Esc discard, Delete remove last, Mod Z / Shift Mod Z, Mod click skip rings).
- Points: ↵ or double-click a path to edit, Esc or ↵ to finish, Shift click add, Mod A all, Tab / Shift Tab parts, Shift ↵ toggle focused point, arrows nudge, Delete, Shift Delete delete and fit, double-click a segment adds, drag a segment curves, held rows from `pointHints`.
- Selection box: drag inside only, Alt drag touches, Shift drag adds.
- App: Mod S save now, ? shortcuts.

`pointHints` (`ui/keys.ts:58`): Alt independent handle; Shift 45°; Alt this segment only; Shift one axis; Mod no snap; Shift keep ratio; Alt from centre; Alt pull handles. `hintText` joins them as `Key: text · Key: text`.
