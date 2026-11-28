# App shell

`spec/app.ts` lists the shell modules. The code lives in `src/App.ts` and `src/components`.

## Layout

The shell is one CSS grid with five areas:

| Area | Size | Module |
| --- | --- | --- |
| Top | 40 px | `TopStrip` |
| Left | 280 px | `LeftPanel` |
| Middle | Rest | Stage, image toolbar, hints and toasts |
| Right | 40 px rail and 264 px panel | Tool rail and `RightPanel` |
| Bottom | 32 px | `BottomStrip` |

The app needs a window of at least 1100 × 660 px. A smaller window shows a notice in place of the shell. The app has no phone layout.

## Data flow

Panels never hold engine state. Each panel reads one of the views in `src/queries/views.ts`:

| View | Topics | Used by |
| --- | --- | --- |
| `DocView` | doc, access, grid | Top strip, left panel head, right panel canvas, bottom strip |
| `SelectionView` | selection, summary, doc, access | Right panel, bottom strip |
| `CameraView` | camera | Bottom strip zoom |
| `ElementRows` | rows for one filter and page | Left panel list |
| `SaveView` | persistence status | Bottom strip |

`ElementRows` reads pages of 64 rows. The list asks only for the pages that cover the visible rows. A page key is its page number, because the last page clamps its start.

Panels send edits as `EngineAction` values to `applyAction`. Edits do nothing unless the engine mode is `ready`. Selection and snap still work in read-only mode.

## Lock notices

`ProjectView` turns the persistence status into one lock state. The top strip shows a notice for each state:

| State | Notice | Action |
| --- | --- | --- |
| `reader` | Open in another tab | Take over |
| `waiting` | Asking the other tab to let go | Cancel |
| `moved` | Editing moved to another tab | Take back |
| `removed` | Another tab deleted this project | Save as new |
| `closed` | A newer mappd opened in another tab | Reload |

While a reader catches up, the stage shows "Updating from the other tab". It appears only after 250 ms, so short catch-ups do not flash. In any state but `owner`, the draw tools turn off and fields turn read-only.

## Stage tools

`src/stage/tools.ts` drafts new elements:

- Rect, circle and text take a drag or a click. Shift keeps the ratio. Alt draws from the centre.
- Path takes one point per click. Enter or a double click ends it. A click near the first point closes it.
- Image opens a file picker. A drop on the stage also adds an image.
- Escape cancels a draft. After a draft, the tool goes back to Select.

New names come from `uniqueName`, which adds `_N` to the base until the name is free.

## Theme

Colours live as CSS tokens on `:root`. The app reads `--stage`, `--fr` and `--rule` for the canvas, so the stage follows the theme. The choice is kept in `localStorage` under `mappd:theme`. An inline script in `index.html` sets it before the first paint.

## Measured

`src/queries/views.test.ts` checks every panel view on a 50k document: counts, row pages, filters, select all, a fill edit, align and the read-only rules.
