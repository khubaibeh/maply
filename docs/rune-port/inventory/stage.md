# Stage

The stage draws the canvas, routes pointer and key input, and owns the tools, overlays and clipboard. All paths are under `apps/web/src/stage/` unless noted.

## STG-01 Parts

| Part | Source | Role |
|---|---|---|
| Stage | `stage.ts:109` | frame loop, backdrop, paper, compose, camera clamp, fit |
| DrawStage | `DrawStage.ts:128` | Effect UI mount; wires engine, persistence, clipboard, drop, paste, file pickers; emits StageReport |
| StageInput | `input/stageInput.ts` | pointer, wheel, key routing |
| Tools | `tools/tools.ts` | rect, circle, image, text, path tools |
| PenDraft | `tools/pen.ts` | pen state machine |
| PenBar | `tools/penBar.ts` | pen buttons and hints |
| TextEditor | `tools/textEditor.ts` | textarea over the canvas |
| Cropper | `tools/cropper.ts` | image crop mode and bar |
| Overlay | `overlays/overlay.ts:136` | SVG selection, handles, guides, marquee, pill, key labels |
| PointOverlay | `points/pointOverlay.ts:220` | point edit glyphs |
| PointChip | `points/pointChip.ts` | point edit status bar with live region |
| EmptyHint | `overlays/emptyHint.ts` | empty canvas hint |
| FrameLabel | `overlays/frameLabel.ts` | canvas size button over top left |
| Raster | `raster/*` | tile renderer, worker or main thread |
| Compose | `compose/*` | layer plans, painter, tile cache |
| Camera | `camera/camera.ts`, `camera/cameraStore.ts`, `camera/contentBounds.ts` | zoom math, saved views, content box |
| Cursors | `cursors/cursors.ts`, `cursors/*.svg` | custom cursors |
| PointerFeed | `input/pointer.ts:25` | service feeding the `(x, y)` status readout |
| ClipboardStore | `input/clipboard.ts` | in-app clip and asset cache |
| fileActions | `fileActions.ts` | save, export and import SVG |

## STG-02 StageReport events

`DrawStage.ts:62`: `tool-done`, `notice{text, tone info|bad}`, `menu{x, y, width, height}` (context menu), `open-file{file}`.

DrawStage args (`DrawStage.ts:131`): tool, hint, view, replace, paste, pen, drop, pick, file. Each request carries an `id` so a repeat fires again.

## STG-03 Camera

`camera/camera.ts`:

| ID | Name | Value |
|---|---|---|
| STG-03a | zoomMin / zoomMax | 0.02 / 64 |
| STG-03b | zoom ladder | 0.02, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8, 16, 32, 64 |
| STG-03c | lineHeightPx | 20, for wheel deltaMode 1; mode 2 uses page size |
| STG-03d | wheel zoom factor | `exp(-delta * 0.01)` clamped to [1/1.2, 1.2] |
| STG-03e | keepVisible | 96 px of world stays on screen (`clampView`) |
| STG-03f | edgePanZone / edgePanSpeed | 24 px / up to 18 px per frame |
| STG-03g | doubleClickMs / doubleClickPx | 400 ms / 5 px, same tool context |
| STG-03h | fit all | world = canvas ∪ content, pad 1.1, max zoom 64 (`stage.ts:1411`) |
| STG-03i | fit selection | pad 1.6, max zoom 8 (`stage.ts:1415`) |
| STG-03j | zoom label | under 10% one decimal, else whole percent |
| STG-03k | sameView | zoom within 1e-6 relative, x and y within 0.5 screen px |

- `zoomAt` keeps the world point under the cursor fixed.
- Camera per project saves to localStorage `mappd:camera:<project>` 500 ms after the last move (`camera/cameraStore.ts`).

## STG-04 Pointer gestures

Pointer down order (`input/stageInput.ts:310`):

1. Ignore presses on the text editor, frame label, point chip, pen bar or crop bar.
2. Clear any page text selection. If a field elsewhere has focus, blur it and replay the press after 16 ms.
3. Middle button, or left with Space held or the Hand tool: pan (`panning` class).
4. Crop open: grab a crop handle or pan the image; a press outside applies the crop.
5. Create tool (rect, circle, image, text, path): pass to Tools.
6. Point edit active: pick point parts (STG-08).
7. Select tool, in order: selection handle → resize; rotate zone → rotate; canvas edge band → canvas resize; shape hit → move; inside selection box → move; else marquee.

| ID | Gesture | Input | Result |
|---|---|---|---|
| GES-01 | click shape | left | select it alone |
| GES-02 | Shift+click shape | left | toggle in selection |
| GES-03 | click selected shape in multi | left, no drag | narrow to that shape on release |
| GES-04 | drag shape | left | move; Shift axis lock; Alt copy; Mod no snap |
| GES-05 | drag inside selection box over empty area | left | move whole selection; click without drag clears |
| GES-06 | drag empty | left | marquee; Shift adds; Alt touch mode |
| GES-07 | drag handle | left | resize; Alt from center; Shift keep ratio |
| GES-08 | drag near corner outside box | left | rotate; Shift 15° steps |
| GES-09 | drag canvas edge | left, Select tool, band 8/zoom outside edge, corners 20/zoom | resize canvas; min 1 px; coalesce per drag |
| GES-10 | double click text | left | open text editor |
| GES-11 | double click path | left | enter point edit; locked or hidden path shows notice |
| GES-12 | double click image | left | open cropper |
| GES-13 | Enter on single selection | key | same as double click |
| GES-14 | wheel | wheel | pan; Shift turns vertical into horizontal |
| GES-15 | Ctrl/Cmd+wheel or pinch | wheel | zoom at cursor |
| GES-16 | middle drag, Space+drag, Hand tool drag | pointer | pan |
| GES-17 | drag near view edge | pointer | auto pan during a moved gesture or busy tool |
| GES-18 | Esc during drag | key | cancel the gesture, tool draft or canvas drag |
| GES-19 | right click | contextmenu | opens canvas menu via StageReport `menu` |
| GES-20 | pointer cancel | system | cancel gesture, tool, crop drag, canvas drag |

- Hover picks with tolerance 3/zoom; press picks with 4/zoom.
- Modifier changes during a drag update the preview at once (`input/stageInput.ts:266`).
- Space holds pan only when the stage or pointer is over it, no field has focus and no dialog is open.

## STG-05 Cursors

All cursors are SVGs at 24 px, drawn 3× for sharpness, set as CSS vars on the root (`cursors/cursors.ts:34`).

| ID | Key | Hotspot | Fallback | Used for |
|---|---|---|---|---|
| CUR-01 | default (`cursor.svg`) | 5,1 | default | select tool |
| CUR-02 | plus (`cursor-plus.svg`) | 10,10 | crosshair | rect, circle, image tools |
| CUR-03 | pen (`pen-nib.svg`) | 0,0 | crosshair | path tool |
| CUR-04 | penClose (nib + ring) | 0,0 | pointer | path tool over first node |
| CUR-05 | penContinue (nib + slash) | 0,0 | pointer | path tool over an open end ring |
| CUR-06 | penLast (nib + caret) | 0,0 | move | path tool over last node |
| CUR-07 | text (`cursor-text.svg`) | 10,10 | text | text tool |
| CUR-08 | hand (`hand.svg`) | 10,8 | grab | hand tool, Space held |
| CUR-09 | grabbing (`hand-grabbing.svg`) | 10,10 | grabbing | panning |
| CUR-10 | allScroll (`all-scroll.svg`) | 10,10 | all-scroll | move drag, crop pan, point drag |
| CUR-11 | resizeHorizontal (`arrow-hor.svg`) | 10,10 | ew-resize | e, w handles |
| CUR-12 | resizeVertical (`arrow-vert.svg`) | 10,10 | ns-resize | n, s handles |
| CUR-13 | resizeDiagonalDown (`arrow-out-1.svg`) | 10,10 | nwse-resize | nw, se |
| CUR-14 | resizeDiagonalUp (`arrow-out-2.svg`) | 10,10 | nesw-resize | ne, sw |
| CUR-15..18 | turnNw/Ne/Sw/Se (`turn.svg`, mirrored) | 10,10 | alias | rotate zones by quadrant from center |

- Resize cursors turn with the shape: handle is rotated by angle in 45° steps first (`stage.ts:848`).
- Tool cursors come from `data-tool` and `data-pen` on the stage node (`App.ts:763`).
- A bend on a segment that cannot bend shows `not-allowed` (`points/pointInput.ts:79`).

## STG-06 Tools

`tools/tools.ts`:

- Content style (`tools/tools.ts:36`): fill `#d4d4d4`, stroke `#111111`, stroke width 1, text `#111111`.
- Click without drag: rect or circle 100×100 at the press point.
- Drag: box from press; Shift square; Alt from center. Clamped to the canvas and rounded. Min 1 px.
- Drag counts after 3 screen px.
- Tool start and end snap to canvas and shapes unless Mod is held; snapped edges draw guides.
- Image tool: release opens the file picker (png, jpeg, webp, gif) and places images in the drawn box or at the press (`tools/imagePlace.ts`):
  - imageGap 16, viewMargin 32.
  - One image in a drawn box fits inside it.
  - Many images line up in a row, scaled down to fit the visible canvas area, centered on the press point.
- Text tool: drag of 8+ px sets a wrap width; a click starts auto width.
- New names come from `NamePass` per type.
- Undo labels: "Add text", "Draw path", "Close path", "Continue path", "Add image(s)", "Crop", "Edit text", "Replace image".

## STG-07 Pen tool

`tools/pen.ts`, `tools/penBar.ts`:

| ID | Constant | Value |
|---|---|---|
| STG-07a | dragPx | 3 px before a press becomes a curve drag |
| STG-07b | closePx | 8 px to the first node closes the path |
| STG-07c | snapPx | 6 px snap reach |
| STG-07d | mouse knot / touch knot | 7 / 12 px ring hit radius (`tools/tools.ts:90`) |

Flow:

1. Click adds a corner node. Drag adds a symmetric curve node.
2. Alt or the Independent toggle breaks handles (corner mode).
3. Shift locks to 45° from the previous node.
4. Mod skips snapping and skips the continue rings.
5. Clicking the first node closes the path. A double click finishes.
6. With no draft, rings show on open ends of paths; a click on one continues that path.

Keys while drawing: Enter finishes. Esc drops the press, then the draft. Backspace or Delete removes the last node. Mod+Z undoes and Mod+Shift+Z or Mod+Y redoes inside the draft.

Pen bar buttons: Finish, Close, Independent, New path. Hints:

- "Enter to finish · Esc to discard"
- "Click a ring to continue the path"
- "Click for a corner · drag for a curve"

Notice: "The path changed, so the new points were not added".

## STG-08 Point edit input

`points/pointInput.ts`, `points/pointOverlay.ts`, `points/pointChip.ts`:

- Hit radius: mouse 7, touch 12; segment slack 5 (`points/pointInput.ts:15`).
- Point box pad 10 (`points/pointOverlay.ts:105`). Box handles: nw n ne e se s sw w.
- Glyph sizes: anchor half 3.5, handle radius 3.5, glyph margin 16, outline limit 4000 records, handle limit 400.
- Over the density limit, the chip shows "Zoom in to see points" (`stage.ts:107`).

Press rules:

- Anchor: select it. Shift toggles. Alt drags out new handles ("pull"). A double click with Alt or Shift does nothing.
- Handle: focus that handle and drag it.
- Segment: select it, or bend it by drag when allowed. A double click adds a point.
- Inside the point box: move all marked points. On a box handle: scale them.
- Another shape: leave point edit and pass the press on.
- Empty: point marquee. An empty press with no marks leaves point edit.
- Touch presses wait until movement to decide.

Keys (`points/pointInput.ts:212`):

| Key | Action |
|---|---|
| Esc | cancel fit, else leave point edit |
| Enter | apply fit; Shift+Enter toggle focus; else leave |
| Delete / Backspace | delete points; Shift opens fit delete preview |
| Arrows | nudge 1, Shift 10 |
| Tab / Shift+Tab | move focus along the path |
| Mod+A | select all points |
| Mod+X | hint "Use Cut path in the menu to cut the whole path" |
| Mod+D | hint "Use Duplicate path in the menu to copy the whole path" |

Keys pressed on toolbar buttons route to point edit when they match (`input/stageInput.ts:944`).

Chip texts: "Editing points · Esc to finish", "Editing points · <hint>", "Approximate curve fit · Enter to apply · Esc to cancel", "No fit found, plain delete shown". A polite live region speaks the focus or summary.

## STG-09 Text editor

`tools/textEditor.ts`:

- Textarea with aria-label "Text on the canvas", spellcheck off.
- Font `<size>px system-ui, sans-serif`, line step 1.25, new text size 24.
- Esc or Mod+Enter commits. Blur commits.
- Empty text on a new box adds nothing. Empty text on an existing box deletes it.
- Width grows with the text up to the room left on the canvas, then wraps.

## STG-10 Cropper

`tools/cropper.ts`:

- cropMin 4 world px; grab reach 6 px.
- Crop is stored as fractions `{x, y, width, height}` of the image.
- Bar "Crop" with buttons Reset (icon rotateBack), Cancel, Apply (solid, icon check).
- Keys: Esc cancels, Enter applies. Arrows, Delete and Backspace do nothing while open.

## STG-11 Overlay

`overlays/overlay.ts`:

| Element | Style |
|---|---|
| outlines of selected shapes (up to 200) | accent stroke 1, opacity 0.7 |
| hover outline | accent stroke 1.5 |
| selection box | accent stroke 1 |
| gesture box | accent stroke 1, dash 4 3 |
| marquee | accent fill 7%, accent stroke 1 |
| guides | `#e5484d` stroke 1 |
| handles | 8 px white squares, accent stroke 1.25, ring and drop shadows |
| key labels (up to 400) | 600 11px sans, accent fill, raised halo 3 px |
| pill | 20 px high, accent bg, on-accent text, xs tabular numerals |

- Pill text: move `x, y`; size `w × h`; rotate `<angle>°`.
- Pill sits 8 px below the box, or above when there is no room; margin 4.
- Frame label: "Canvas · W × H", 6 px above the canvas, tip "Show canvas settings", click opens canvas settings.
- Empty hint: "Start drawing" and "Pick a tool, or press R for a rectangle." It is centered on the canvas.

## STG-12 Backdrop and paper

`stage.ts`:

- Default theme (`stage.ts:66`): background `#f7f7f7`, dot `#e3e3e3`, marks `#8a8a8a`, edge `rgba(0,0,0,0.08)`, shadow `rgba(0,0,0,0.06)`. Live values come from CSS vars `--stage`, `--stage-dot`, `--muted`, `--paper-edge`, `--paper-shadow` (`DrawStage.ts:68`).
- Dot grid: 16 px screen cell, dot radius 1 device px.
- Transparent paper (`color: "none"`) draws a 6 px checker of background and edge.
- Paper shadow blur 3, offset y 1 device px; edge line 1 device px.
- Outside the canvas, content dims to 55% (`outsideDim`).

## STG-13 Rendering

- Draw rules (`raster/draw.ts:217`):
  - Hidden shapes do not draw.
  - Rect: fill, then stroke with miter joins.
  - Circle: arc fill and stroke.
  - Path: even-odd fill, round joins and caps.
  - Text: clipped to its box, top baseline, word wrap by spaces, line step 1.25. Below 3 screen px font, a gray bar draws at alpha 0.18.
  - Image: drawn by crop with high smoothing when turned. Missing image: `#d8dbe2` box with an `#9aa0ac` X.
- Tiles (`compose/tiles.ts:22`):
  - tile 512 px, budget 134,217,728 bytes, 2 jobs in flight, 4 tiles per job
  - zoom wait 150 ms, exact within 1000 ms, box limit 1500
  - Scale buckets step by √2.
- Layers (`compose/layers.ts`): the selection lifts to its own layer while moving.
  - Plans: none, all, lift.
  - Layer side 4096, pad 64.
  - Compositions: alone, live, moved, lift-live, lift-layer, layer, lift-edited, lift-tiles.
- Raster worker (`raster/port.ts:8`, `raster/protocol.ts`):
  - It runs in a module worker when OffscreenCanvas exists, else on the main thread.
  - Messages to the worker: reset, apply, tiles, lift, split, layer, overview, index, snap, asset.
  - Messages back: tiles, layer, overview, index, snap, resync, asset, failed.
  - Overview 1024 px. Max layer 4096 px. Scene cell 512, big cells 64.
  - Mirror chunks: put 2000, ids 20,000.
- Main thread image cache keeps 12 (`raster/mainImages.ts:12`). Asset retry 5000 ms (`raster/assetFeed.ts:13`).
- Candidate cap 40,000; aboveReach 0.5 (`stage.ts:95`).

## STG-14 Clipboard

`input/clipboard.ts`:

- MIME `application/x-mappd+json`. HTML fallback `<pre data-mappd-clip="<json>">text</pre>`. Plain text holds the text content, or shape names.
- Payload `{kind: "mappd-clip", version, token, box, elements, assets, repaired}`. Version 3 when any shape turns, else 2; version 1 reads legacy shapes.
- Asset limits: cache 48 MiB, clip 12 MiB. Assets ride along as base64.
- Paste places at the same spot when the source box is on screen, else centers in view. Context menu paste places at the pointer. Pasted shapes clamp to the canvas, get new names and unlock.
- Text paste over 50,000 chars cuts with "Pasted the first 50,000 characters.". New text goes 24 px below the view top when too tall.
- Notices:
  - "This clip could not be read."
  - "This clip comes from a newer version of mappd. Reload to paste it."
  - "This paste could not be read."
  - "Nothing to paste"
  - "Copied path"
  - "Select one open end to continue the path"
- Paste order: in-app clip, image file, plain text, then the stored clip.
- Cut label: "Cut". Paste label: "Paste"; SVG import label "Import SVG".

## STG-15 Drop and files

- Drop on stage (`DrawStage.ts:274`): a `.mappd` file opens. SVG files import. Images insert at the drop point. Others give "Drop images, mappd SVGs or .mappd files".
- While dragging, the node gets the `dropping` class. The window blocks the default drop.
- Save and export (`fileActions.ts:48`): use `showSaveFilePicker` when present; AbortError means cancelled; else download.
- Export areas: canvas, selection, content; option transparent.
- Image read failure: "This image could not be read.".
