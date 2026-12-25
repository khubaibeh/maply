# State model

Paths are under `apps/web/src/`.

## STA-01 Layers of state

| Layer | Owner | Stored or derived | Detail |
|---|---|---|---|
| App UI model | `App.ts` AppNoDeps | stored in memory | SCR-02 |
| Panel UI models | each component (`LeftPanel`, `RightPanel`, `NamesView`, `TopStrip`, `BottomStrip`, dialogs) | stored in memory | screens.md |
| Document | EngineCore `document` (`engine/document.ts`) | stored, saved to IndexedDB | DOM-01, PER-03 |
| History | `engine/history.ts` | memory only, lost on reload | ENG-09 |
| Session | `engine/session.ts` | memory only | ENG-06 |
| Camera | engine camera | localStorage per project | STG-03 |
| Slices, rows, indexes | engine projections and indexes | derived | ENG-05, ENG-11 |
| Persistence status | Persistence client | derived from storage and locks | SVC-04m, SVC-04n |
| Prefs | localStorage | stored | STA-05 |

## STA-02 Message loop

- The UI uses model, update and view from `@effect/ui` `Html.component`.
- Messages are TaggedEnum values (`App.ts:45`). Commands run effects and send messages back (SVC-03).
- One-shot stage requests (`view`, `replace`, `paste`, `pen`, `drop`, `pick`, `file`) carry `id = seq + 1`. The stage acts when the id changes.
- Toasts carry an id. `WaitBeforeDismissal` clears the toast after 4 s only if the id still matches.
- Engine edits go through `EngineAction` (ENG-08). The engine publishes topic masks once per frame (ENG-04). Queries re-read their slice (SVC-04).

## STA-03 Undo and redo

- Global, per open document, in memory (ENG-09).
- Labels show in the top strip as "Undo <label>" and "Redo <label>" (DocInfo `undo`, `redo`).
- Toasts with an undo label get an Undo button (`ClickedToastUndo` runs Undo).
- Undo restores the selection of that step.
- Text editor, pen draft and point fit have their own local undo or cancel. The pen draft has its own undo stack (STG-07).
- History clears on project open, new project and take over.

## STA-04 Selection

- Stored: ids, primary, anchor (ENG-06).
- Derived: box, frame, locked, types, summary fields (`same` or `mixed`).
- The list shows selection; Shift click ranges use the listed filter order.
- Point edit has its own marks (ENG-10). Entering point edit sets the shape selection to the target path.

## STA-05 Preferences in localStorage

| Key | Value | Source |
|---|---|---|
| `mappd:theme` | `light` or `dark`; absent means system | `App.ts:192` |
| `mappd:panel` | `closed` when the right panel is hidden | `App.ts:205` |
| `mappd:last-visit` | `YYYY-MM-DD` of the last visit ping (NET-02, deferred by user) | `visit.ts:3` |
| `mappd:project` | last open project id | `persistence/workspace.ts` (PER-11) |
| `mappd:demo:starry-night` | Starry Night demo project id | `demos/starryNight.ts` |
| `mappd:camera:<project>` | saved view | `stage/camera/cameraStore.ts` |

## STA-06 Tabs and multi-tab state

- Status: deferred by user. The native app stays single instance for now. A multi-tab or multi-window flow comes later.

- One tab owns a project at a time (Web Lock `mappd:project:<id>`). Others follow in read-only mode and poll changes (PER-07, PER-08).
- BroadcastChannel `mappd` sends hints between tabs (PER-09).
- Lock states show in the top strip and the read-only banner (SCR-14, SCR-08).

## STA-07 Screens

- `screen`: `canvas` or `names`. `N` toggles (KEY-34).
- Names screen hides the stage with `inert`. Tool shortcuts do not run there (KEY-00).
- `locate` jumps the grid to a row. `reveal` scrolls the list to the selected row.

## STA-08 Read-only rules

- `readOnly` is true when no doc or mode is not `ready` (`App.ts:697`).
- Read-only forces the Select tool unless Hand is on. Edit menus disable. The empty hint hides.
- Engine refuses edits with `read-only`, `loading` or `closed` (ENG-02).
