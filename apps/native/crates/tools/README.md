# mappd-tools

Create tools, the text editor and the pen on the stage (A-06, A-07). Port of the web
`stage/tools/tools.ts`, `textEditor.ts`, `imagePlace.ts`, `pen.ts` and `penBar.ts`.

## Parts

- `tool`: the `Tool` list with the web keys. `creating()` is true for every tool except Select
  and Hand.
- `create`: one press, drag and release of a create tool.
  - A click adds a 100×100 rect or circle at the press point.
  - A drag counts after 3 screen px. Shift draws a square, Alt draws from the center.
  - The box stays on the canvas, rounds to whole units and is at least 1 px.
  - Start and end snap through `Board::snap` unless Mod is held. Snapped edges give `Guide`s.
  - `release` gives a `Made`: a shape to add with the label "Add", an image box for the file
    picker, or a text start (a drag of 8 px or more sets a wrap width).
- `names`: `Namer` gives unique default names (`rect_1`, `txt_1` and so on) for new shapes.
- `place`: `place_images` puts one image inside a drawn box, or lines up many images in a row,
  scaled to fit the visible canvas (`IMAGE_GAP` 16, `VIEW_MARGIN` 32).
- `text`: `Writing` holds one text edit.
  - Width grows with the text up to the canvas edge, then wraps. The box moves up to fit the
    canvas bottom.
  - `commit` gives a `TextDone`: "Add text" for new text, "Edit text" for an existing shape.
    Empty new text adds nothing; empty text on a shape sends an empty edit, which removes it.
  - `Measure` sizes text; the app passes the raster text measure.
- `engine`: `snap_with` snaps through `Engine::snap_point`; `Made::action` and
  `TextDone::action` give the engine `Action` ("Add", "Add text", `EditText`); the raster
  `Typesetter` is the `Measure`.
- `tools`: `Tools` holds the tool, the drag and the open text edit for the stage host.
  - `down`, `moved`, `up` and `cancel` drive one drag; read-only blocks create tools.
  - `up` dispatches new shapes and keeps the tool, as the web does; the image tool hands its
    box back as `Out::PlaceImage`.
  - `edit_text` opens a text shape (not a locked one) with all text selected; turned text pins
    its turned top-left corner.
  - `commit_text` dispatches the result.
- `pen`: `PenDraft` is one pen draft, as the web `pen.ts`.
  - A click adds a corner knot; a drag of 3 screen px pulls a curve handle. Alt moves one handle
    alone, Shift keeps 45° steps.
  - A press on the first knot (8 px) closes the path; a press on the last knot pulls its handle.
  - Knots snap like the create tools and give red guides.
  - Undo, redo and Backspace step through the draft, not the document.
- `pen_tool`: `PenTool` runs drafts against the engine.
  - Enter, Finish or a double click add the path ("Draw path"). Esc drops a press, then the
    draft. A closed path gets the content fill.
  - With one open path selected, its ends show rings. A press on a ring continues that path;
    the result goes through `Action::ReplacePath` ("Continue path" or "Close path").
  - If the path changed since the draft started, a notice says so and nothing is added.
  - Leaving the tool finishes a draft that can finish.
- `pen_view`: draws the draft path, rubber band, handles, anchors, rings and guides as one
  vector layer.
- `pen_bar`: the bar with Independent, Close, New path and Finish, and the hints. `spoken` gives
  the hint to announce; `Tools::pen_spoken` returns it when it changes.
- `tools`: the Path tool routes presses, double clicks, hover and keys to the pen.
  `set_tool` finishes a draft on leaving and arms the rings on entering. `Key::Modifier`
  events update Shift and Alt during a draft.
  - Views read through `&Tools` and treat a stale draft or stale rings as absent. `Tools::sync`
    drops them; tool events and `set_tool` call it, and the app calls it from poll.
- `view`: `draft_view` draws the draft box and guides; `text_box` draws the text field with the
  label "Text on the canvas". Esc, Mod+Enter and focus loss commit.

## Gaps

- The text box does not turn with turned text, and does not hide the shape text under it.
- The pen cursors (close, continue, last) are A-11; the Path tool shows the crosshair.
- The app must switch on modifier key events and route the stage `tool_hover` and `tool_key`
  hooks to `Tools::stage_hover` and `Tools::key`.
