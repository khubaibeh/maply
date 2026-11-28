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

## Keymap

`src/components/keys.ts` lists every shortcut. The help dialog and the tooltips read from it. `?` opens the dialog, and Escape closes it.

The App keymap listens on the document. It skips keys typed in a field, keys during IME input and keys while a dialog is open. Only Ctrl or ⌘ S still works in a field. The stage keeps Space for panning and Escape for a draft.

| Group | Keys |
| --- | --- |
| Tools | V, H, R, O, P, T, I. E is a second key for the circle |
| Edit | Undo, redo, select all, duplicate, delete, nudge by 1 or 10, lock, hide, clear selection |
| Order | `]` and `[` move one step. With Ctrl or ⌘ they move to the front or back |
| View | `+` and `-` zoom. Shift 0, 1 and 2 show actual size, fit the canvas and fit the selection |
| App | Ctrl or ⌘ S saves now. `?` shows the shortcuts |

On a Mac the keys show ⌘ and ⌥. Elsewhere they show Ctrl and Alt.

## Accessibility

- The shell uses `header`, `nav`, `main`, `aside` and `footer` landmarks, each with a label.
- Every icon button has an `aria-label`. Every icon has `aria-hidden`.
- The stage is focusable, and a hidden note describes how to use it with keys.
- Toasts use `role="alert"`. Lock notices, save state and counts are live regions.
- The help dialog is a native modal. It keeps focus inside and gives it back on close.
- Muted text meets 4.5:1 contrast on both panel colours in both themes.
- `prefers-reduced-motion` cuts every animation to 1 ms.

## Theme

Colours live as CSS tokens on `:root`. The app reads `--stage`, `--fr` and `--rule` for the canvas, so the stage follows the theme. The choice is kept in `localStorage` under `mappd:theme`. An inline script in `index.html` sets it before the first paint.

## Measured

`pnpm gates` runs app gates after the stage gates. Set `GATE_APP=0` to skip them. These numbers come from headless Chromium on 2 cores with a software canvas, at 1280 × 800:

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

`src/queries/views.test.ts` checks every panel view on a 50k document: counts, row pages, filters, select all, a fill edit, align and the read-only rules.
