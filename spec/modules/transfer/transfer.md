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
| `csvExport.ts` | The mapping CSV and the names CSV |
| `ingest/decode.ts` | Text decode with the BOM check and the windows-1252 fallback |
| `ingest/workbook.ts` | The Excel reader, loaded on first use |
| `ingest/ingest.ts` | Picks the reader for a grid file and keeps the caps |
| `ingest/ingest.worker.ts` | Runs the grid file reader off the main thread |
| `ingest/port.ts` | Sends a file to the worker, or reads it on the main thread without one |
| `src/domain/delimited.ts` | The delimiter pick, the CSV and TSV reader and the CSV writer |
| `src/domain/gridImport.ts` | Header and key guesses, import stats and the merge by key |
| `src/stage/fileActions.ts` | Download project, export SVG and import SVG on the stage |
| `src/persistence/workspace.ts` | `adoptProject` stores the images and creates the project |

## The shape codec

- Both formats leave out ids and order keys. Import makes fresh ones.
- Each shape lists every field of its type. Colours are `#rrggbb`, `#rrggbbaa` or `none`.
- The reader rejects sizes below 0, a font size of 0 or less, crop parts outside 0 to 1, and bad paths.
- Rect, text and image may carry `rotation`, the angle in degrees about the centre of the box. A shape without an angle leaves it out. The reader rejects an angle that is not a finite number, and an angle on a circle or a path. It keeps the angle in (−180, 180], rounds it to 0.01° and drops 0.
- The clip writes version 3 only when it holds a turned shape, else version 2. The reader takes versions 1, 2 and 3. An older build shows "newer version" for a version 3 clip.
- The reader repairs point types that do not match their handles. The app then shows "Fixed N point types".
- A shape over 32 MB stops the import with a notice. The notice names the shape, its size and the limit.
- The reader passes the grid through `coerceGrid` and `normalizeGrid` in `src/domain/grid.ts`. A grid that is not an object of arrays resets to the empty grid. Cells that are not text become text. The grid then keeps the limits: 50 columns and 1,000,000 cells. Rows pad or cut to the header count, keys go through `cleanName`, and a blank first header reads `name`. Each change adds a note to the open toast.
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

The Export button first runs `idProblemNames` from `svgExport.ts`. It collects the names of exported bindable shapes that `takesId` turns down, with a count per name. With any name, the dialog shows a warning:

- The text reads "N names have problems. They go out as they are."
- Chips list up to 8 names. A shared name shows "×N". An empty name shows "no name". Extra names fold into a "+N more" chip.
- "Export anyway" writes the file. Those shapes go out with `data-name` and no `id`.
- "Fix names" closes the dialog, goes to the canvas and turns on the Issues filter in the element list.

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

## Grid files

The name grid comes in from a CSV, TSV, text or Excel file, or from pasted rows. It goes out as CSV.

### Read

1. Drop a file on the Names view, pick one in the import dialog, or paste rows into it.
2. The app takes `.csv`, `.tsv`, `.txt`, `.xlsx` and `.xls`, and names with no extension. Other names show "Pick a .csv, .tsv, .txt, .xlsx or .xls file.".
3. A file over 20 MB stops with "That file is over 20 MB.". The app checks the size before it reads the bytes.
4. `ingestFile` in `ingest/port.ts` reads the file in a Web Worker. Without workers, or when the worker fails, it reads on the main thread.
5. `ingestBytes` looks at the first bytes, not the name. Zip or OLE bytes go to the Excel reader. Anything else goes to the text reader.
6. A `.xlsx` name without zip bytes, or an Excel file the reader can't open, shows "That file could not be read.".
7. A file with no rows shows "That file has no rows.".

| Topic | Rule |
| --- | --- |
| Text decode | A UTF-8, UTF-16 LE or UTF-16 BE BOM picks the decoder. Without one, strict UTF-8 runs first. If it fails, windows-1252 reads the file, and the dialog shows a note |
| Delimiter | `detectDelimiter` tries `,`, tab and `;` over the first 10 records with data. It counts each delimiter outside quotes in each record and takes the most common count. The delimiter whose common count shows up most wins, then the one with the higher count. A common count of 0 never wins. The default is `,` |
| Quotes | RFC 4180 with slack. A quote that never closes reads as text from that point. CRLF, LF and CR all end a row |
| Trim | Cells keep their spaces. Only keys go through `cleanName`. Blank rows and blank columns at the end drop |
| Excel | `xlsx` (SheetJS) loads through `import()` on the first Excel file. Each cell gives its shown text, so `1.5` with two decimals reads `1.50`. Formulas, styles and macros stay unread |
| Used cells | The reader walks the cells that hold data. It ignores the `!ref` box, so a sheet that claims a huge range still reads fast |
| Sheets | Empty sheets drop. With more than one sheet left, the dialog shows a sheet pick |
| Caps | 1,000,001 rows with the header and 50 columns. The grid's cell cap still applies to the result. Cells past the caps drop, and the dialog counts the filled ones as cut |

### Preview

The import dialog shows the first 50 rows of the incoming grid, after the header and key picks.

| Topic | Rule |
| --- | --- |
| Header | `guessHeader` turns the toggle on when row 1 holds `name`, `id`, `key`, `code` or `label` in any case. It also turns it on when row 1 has text over a column whose next 50 values are all numbers |
| Key column | With a header, the first of those words in that order wins. Else the column with the most cells that match an element name wins. Else column 1 |
| Incoming grid | The key column moves first. Keys go through `cleanName`. A blank header becomes `name` for the key column and `column_N` for the rest. With the toggle off, every header is generated |
| Stats | Rows, keys that match an element, repeated keys, blank keys, keys with an error, cut cells and cells the grid limits drop. Merge also shows rows updated, rows added and new columns |
| Replace | The incoming grid takes the place of the old one |
| Merge by key | Headers match by trimmed lower-case text. New headers go at the end. The first incoming row with a key updates the first old row with that key, in the incoming columns only. New keys, blank keys and repeated keys go at the end |
| Apply | The result runs through `normalizeGrid` and makes one undo step, "Import names" or "Merge names" |

Merge is the default when the grid has rows. A file read or a preview that comes back late drops. An apply after a newer read shows "The import is out of date. Pick the file again.".

### Write

| Button | File | Columns |
| --- | --- | --- |
| Download mapping, Names view | `<project>-names.csv` | The grid headers, then Status (Missing, Bound or Conflict), then Elements: the names that match the key, joined by `;` |
| Export names, element list | `<project>-element-names.csv` | `name`, one row per listed element, in list order. A search or filter limits the rows |

`csvFile` in `src/domain/delimited.ts` writes both. It starts with a UTF-8 BOM, ends rows with CRLF and quotes cells that need it. A cell that starts with `=`, `+`, `-`, `@`, tab or return gets a leading `'`, so a spreadsheet does not run it. The project part of the name follows the project file name rule.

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
