# mappd-tools

Create tools and the text editor on the stage (A-06). Port of the web `stage/tools/tools.ts`,
`textEditor.ts` and `imagePlace.ts`.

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
- `view`: `draft_view` draws the draft box and guides; `text_box` draws the text field with the
  label "Text on the canvas". Esc, Mod+Enter and focus loss commit.

## Gaps

- The text box does not turn with turned text, and does not hide the shape text under it.
- The pen tool is A-07.
