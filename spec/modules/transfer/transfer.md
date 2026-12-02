# Transfer

This module moves projects in and out of the app as files. A `.mappd` file keeps the whole project. An SVG export gives a file that other tools can show. The app reads back only SVGs that it wrote.

## Files

Paths are under `src/transfer`, except where a row says otherwise.

| File | Holds |
| --- | --- |
| `shape.ts` | The per-shape codec. The clipboard and the project file share it. It also holds `ShapeTooBig` and the repair step |
| `zip.ts` | The zip writer and reader, with CRC32 and the size caps |
| `imageHeader.ts` | Image type and pixel size from the first bytes |
| `projectFile.ts` | The `.mappd` writer and reader, the snapshot and the file name rule |
| `svgFormat.ts` | Names, ids and escapes that the SVG writer and reader share |
| `svgExport.ts` | The SVG writer |
| `xml.ts` | A small strict XML reader |
| `svgImport.ts` | The SVG reader |
| `measure.ts` | Text wrap and ascent from the browser, for the SVG writer |
| `openFile.ts` | Picks the reader for a picked or dropped file |
| `src/stage/fileActions.ts` | Download project, export SVG and import SVG on the stage |
| `src/persistence/workspace.ts` | `adoptProject` stores the images and creates the project |

## The shape codec

- Both formats leave out ids and order keys. Import makes fresh ones.
- Each shape lists every field of its type. Colours are `#rrggbb` or `none`.
- The reader rejects sizes below 0, a font size of 0 or less, crop parts outside 0 to 1, and bad paths.
- Rect, text and image may carry `rotation`, the angle in degrees about the centre of the box. A shape without an angle leaves it out. The reader rejects an angle that is not a finite number, and an angle on a circle or a path. It keeps the angle in (−180, 180], rounds it to 0.01° and drops 0.
- The clip writes version 3 only when it holds a turned shape, else version 2. The reader takes versions 1, 2 and 3. An older build shows "newer version" for a version 3 clip.
- The reader repairs point types that do not match their handles. The app then shows "Fixed N point types".
- A shape over 32 MB stops the import with a notice. The notice names the shape, its size and the limit.
- The reader passes the grid through `coerceGrid` and `normalizeGrid` in `src/domain/grid.ts`. A grid that is not an object of arrays resets to the empty grid. Cells that are not text become text. The grid then keeps the limits: 50 columns, 100,000 rows and 1,000,000 cells. Rows pad or cut to the header count, keys go through `cleanName`, and a blank first header reads `name`. Each change adds a note to the open toast.
- The reader runs every name through `cleanName`. A shape with no name, or a name that is not text, still loads. `nameMissing` gives it the next free default name, such as `rect_1`, and the app shows "Named N shapes that had no name.".

## Project file

A `.mappd` file is a zip:

| Entry | Holds | Stored as |
| --- | --- | --- |
| `mappd.json` | `kind: "mappd-project"`, `format: 1`, or `format: 2` when a shape has an angle, the app name, the project name, the canvas, the grid, the camera if known, the shape count and the image list (hash, type, bytes) | Deflated |
| `elements.jsonl` | One shape per line, in stacking order | Deflated |
| `assets/<sha256>` | The raw image bytes | Stored |

### Download

1. The save picker opens first, while the click still counts. Without a picker, the app uses a download link.
2. A crop in progress finishes. A pen draft stays out.
3. The snapshot reads `document.order` and `byId`.
4. The writer encodes 2,000 shapes per slice and yields between slices.
5. The writer reads each image from storage. A shape without image data still goes out. The notice names it.
6. The notice says "Download started." or names the saved file.

The file name keeps `A-Z`, `a-z`, `0-9`, `_` and `-`. Other runs become `_`. A name with nothing left becomes `mappd-project`.

### Open

1. Open file and a dropped `.mappd` both run `OpenFile`. It also works in a read-only tab.
2. The reader checks the whole file before it writes anything.
3. It reads `mappd.json` first. It takes formats 1 and 2. A newer format stops with "This file comes from a newer version of mappd".
4. It hashes each image again, checks the type from the first bytes, and checks width × height before any decode.
5. An image that the file does not hold keeps its link only when this browser holds that hash.
6. Then the app stores the images and calls `create`. This step cannot be cut short.
7. If `create` fails, the last project opens again. The toast says "Could not save the new project. The last one stays open."
8. The loading card shows a Cancel button. Cancel stops the read. Each open carries a token, so the app drops a late result.

### Zip rules

- The reader accepts stored and deflated entries, data descriptors and extra fields.
- It rejects zip64, split archives, encryption and other methods.
- It rejects two entries with one name.
- It skips folders, `__MACOSX/` and unknown entries.
- Caps: 1 GB per file, 100,000 entries, 512 MB per entry and 2 GB in all.
- Inflate stops once an entry passes its stated size.

## SVG

### Layout

- The root `<svg>` has `viewBox` and the size of the export area. It also has `data-mappd-format="1"`, `data-mappd-name` and `data-mappd-canvas="x y w h colour"`.
- `<defs>` holds one `<image>` per image hash at its pixel size, as a `data:` URL. It also holds one `<clipPath>` per text box.
- A `<rect data-mappd-role="background">` paints the canvas colour. It is left out when the user asks for a transparent background or the canvas has no colour.
- Shapes follow in stacking order. Hidden shapes stay out, except hidden bindable shapes. Those go out with `display="none"`, so a tool that binds data by id still finds them.
- A bindable rect, circle or path whose name has no error gets `id="<name>"`. `takesId` in `svgExport.ts` checks it: the name is not empty, has no spaces, does not start with `mappd-`, has no character XML forbids, and no other exported shape holds it. A name with only notes, such as `1st` or `a.b`, still becomes the id.
- Every other shape gets `data-name` and no `id`. The app's own ids, for images and text clips, start with `mappd-`, so they never meet a name.
- The name grid does not go into the SVG.
- Every paint field is written. Numbers use `String(n)`.

| Shape | Element |
| --- | --- |
| Rect | `<rect>` with the box and paint. A stroked rect with one zero side also gets a `stroke-line` helper |
| Circle | `<circle>` with centre, radius and paint |
| Path | `<path>` with one command per record (M L C Q Z), `translate(x y)`, `evenodd`, round caps and joins. `data-mappd-meta` holds point types and seam flags |
| Text | `<text>` with one `<tspan>` per wrapped line, clipped to the box. Lines step by 1.25 × the font size and drop by the font ascent. `data-mappd-box` and `data-mappd-text` keep the box and the raw text |
| Image | A nested `<svg>` whose `viewBox` is the crop in pixels, around a `<use>` of the image. A crop uses at least 1 source pixel |
| Image without data | A `<g data-mappd-role="missing-image">` with a grey box and a cross |

A turned rect, its `stroke-line`, a text, an image and a missing image add `transform="rotate(a cx cy)"`: the angle and the centre of the plain box. The box attributes stay the plain box, and the text clip turns with its text. The reader takes that exact form, with the centre that the box gives, on those elements only. Any other transform stays an error. The export area uses the turned paint boxes.

Data attributes escape `\` and the characters that XML forbids as `\uXXXX`. Attributes write newline, tab and return as `&#10;`, `&#9;` and `&#13;`.

### Export

Export SVG opens a dialog:

- Area: the canvas frame (default), the selection, or all content.
- A switch for a transparent background.

The download follows the project download steps.

### Import

- Import SVG and a dropped SVG add the shapes to the open project. They follow the paste rules and make one undo step, "Import SVG". Both need edit mode.
- Open file with an SVG makes a new project from it.
- The reader never puts the parsed tree in the page and never fetches. Only `data:` images in `<defs>` count.
- The XML reader rejects a doctype, CDATA, processing instructions and unknown entities.
- A shape needs exactly one of `id` and `data-name`. An `id` must be a name with no error. `display="none"` on a rect, circle or path loads the shape hidden. An older export with `id="mappd-shape-N"` next to `data-name` still reads.
- The reader rejects any element or attribute that the writer does not write. It also rejects numbers that `String(n)` would not write. There is no partial import.
- Caps: 256 MB per file and 2,000,000 elements.

| Case | Message |
| --- | --- |
| No mappd header | "This SVG was not exported from mappd." |
| Header found, body differs | "This SVG changed after export, so mappd can't read it." |
| Newer format | "This SVG comes from a newer version of mappd. Update mappd to open it." |

## Measured

`pnpm gates` runs the transfer gates last. Set `GATE_TRANSFER=0` to skip them. In a sandbox without system fonts, set `FONTCONFIG_FILE` to a fonts file, or the browser stops on its first font lookup.

| Gate | Limit | Measured |
| --- | --- | --- |
| SVG export matches the canvas drawing | < 1 % of pixels off | 0.00 % |
| 50k `.mappd` size | — | 3.5 MB |
| 50k `.mappd` write | ≤ 3 s | 0.92 s |
| 50k `.mappd` read | ≤ 3 s | 0.62 s |
| 50k SVG size | — | 14.2 MB |
| 50k SVG write | ≤ 3 s | 0.70 s |
| 50k SVG read | ≤ 3 s | 1.26 s |
| Menu: download, open, import SVG | Same count, then twice the count | Pass |
| Foreign SVG message | Shown | Pass |
