# mappd-transfer

This crate moves a mappd document in and out of the app. It reads and writes the same bytes as the web app for:

- the `.mappd` project file (inventory IO-01, PER-13)
- the mappd SVG export and import (IO-03)
- the clipboard payload (STG-14, data part only)

It does no file dialogs, no OS clipboard calls, no drag and drop and no CSV mapping. The app owns those.

## API

### Project file (`project`)

| Item | Use |
| --- | --- |
| `write_project(&Document, Option<Camera>, read_image) -> Result<WrittenProject, ZipError>` | Build the zip. `WrittenProject { bytes, missing }` lists the names of image shapes whose bytes `read_image` could not give. |
| `parse_project(bytes, has_image, &dyn ModeRepair) -> Result<ParsedProject, ProjectReadError>` | Read the zip. |
| `ParsedProject { document, camera, images, repaired, named, grid_notices }` | `named` counts the nameless shapes that got a default name. |
| `ProjectReadError::{File(ProjectFileError), ShapeTooBig(ShapeTooBig)}` | `ProjectFileError { reason, detail }` with `ProjectFailure::{NotProject, Newer, Broken, TooBig}`. `reason.as_str()` gives the web word. |
| `encode_lines(shapes) -> String` | The `elements.jsonl` text. |
| `PROJECT_LIMITS` | 1 GiB file, 100,000 entries, 512 MiB per entry, 2 GiB in total. |

### Save a project (`save`)

| Item | Use |
| --- | --- |
| `project_file_name(name)` | `file_stem(name)` plus `.mappd`. |
| `PROJECT_FILTER` | The save dialog filter: `mappd project`, `application/zip`, `.mappd`. |
| `save_project(&Document, Option<Camera>, file_name, read_image, write) -> Result<String, String>` | Writes the zip through `write`. `Ok` holds the saved notice with the missing images text. `Err` holds the notice for a failed save. |
| `saved_text(file_name)`, `saved_notice(file_name, missing)` | `Saved “name”.`, then the missing images text (`ui/text.ts` `savedText`, `fileActions.ts` `report`). |
| `SAVE_FAILED` | `Save failed. Your work is still here.` for a failed write. |

The web falls back to a download when the picker write fails. The desktop app has no download, so a failed write shows `SAVE_FAILED`. A project too big for one zip shows the web export text. A cancelled dialog shows nothing, as in the web.

### Open a file (`open`)

| Item | Use |
| --- | --- |
| `open_file(&OpenedFile { name, mime, bytes }, has_image, &dyn ModeRepair) -> Result<ParsedProject, OpenError>` | Picks SVG or project by name and type, checks the size first, then parses. An SVG gets the grid `{ headers: ["name"], rows: [] }` and no camera. |
| `is_project_name(name)`, `is_svg_file(name, mime)` | Same tests as the web. |

### SVG (`svg_export`, `svg_import`)

| Item | Use |
| --- | --- |
| `write_svg(&SvgInput, &[StoredImage], &dyn TextMeasure) -> String` | The SVG text. |
| `export_svg(&SvgInput, read_image, &dyn TextMeasure) -> ExportedSvg { text, missing }` | Collects the images, then writes. |
| `SvgInput { name, canvas, shapes, area, background }` | `SvgBackground::{Canvas, Transparent}`. |
| `id_problem_names(&[Shape]) -> Vec<IdProblemName { name, count }>` | Bindable shapes whose name cannot become an SVG id. |
| `is_exported(&Shape)` | Visible, or bindable. |
| `parse_svg(bytes, has_image, &dyn ModeRepair) -> Result<ParsedSvg, SvgReadError>` | `ParsedSvg { name, canvas, shapes, images, repaired }`. |
| `SvgReadError::{Svg(SvgImportError), ShapeTooBig(ShapeTooBig)}` | `SvgFailure::{Foreign, Changed, Newer, TooBig}`. |
| `SVG_FILE_BYTES`, `SVG_NODES` | 256 MiB, 2,000,000 nodes. |

### User text (`text`)

| Item | Use |
| --- | --- |
| `transfer_text(&TransferError) -> String` | The web sentence for a failed open, import or export (`ui/text.ts` `transferText`). |
| `TransferError::{Project, Svg, ShapeTooBig, Export}` | Built with `.into()` from `OpenError`, `ProjectReadError`, `SvgReadError`, `ProjectFileError`, `SvgImportError`, `ShapeTooBig` or `ZipError`. |
| `missing_images_text(names) -> Option<String>` | The notice for images with no data. It names three images and counts the rest (`ui/text.ts` `missingImagesText`). |

Shape sizes show in MB, which is bytes / 1,048,576. They show at most one fraction digit, rounded half up, with comma groups, as `toLocaleString("en")` does. The web storage errors stay with the storage package.

### Clipboard payload (`clip`)

| Item | Use |
| --- | --- |
| `AssetCache::new()`, `remember(id, bytes, mime)` | The 48 MiB image cache the web keeps beside the clipboard. Oldest entries go first. |
| `AssetCache::encode_clip(token, &[Element], bounds, text) -> ClipOut { json, html, text }` | Carries images up to 12 MiB, in element order. Version 3 when a shape is turned, else 2. |
| `AssetCache::import_assets(&ClipPayload, put) -> Vec<Element>` | Stores the carried images through `put` and points the image shapes at the new ids. |
| `decode_clip(json, &dyn ModeRepair) -> Option<ClipPayload>` | Reads versions 1, 2 and 3. Ids become `clip_N`, order keys become empty. |
| `read_clip_json(json, ..)`, `read_clip_html(html, ..) -> ClipRead::{None, Clip, Bad(notice)}` | `Bad` holds `UNREADABLE_NOTICE` or the model's `NEWER_NOTICE`. |
| `plain_text(&[Element])` | Texts joined by a blank line, else names joined by a newline. |

The MIME type, versions and asset budget live in `mappd_model::wire::clip`.

### Shared pieces

| Item | Use |
| --- | --- |
| `shape::parse_shape(&Value, MetaRule)`, `encode_shape(&Shape)`, `normalized(&Shape)` | Web `parseShape` / `parseLegacyShape` / `encodeShape`. |
| `shape::ModeRepair`, `KeepModes` | Port for path mode repair. `KeepModes` changes nothing. |
| `shape::ShapeTooBig`, `PAYLOAD_LIMIT` | One shape over 32 MiB. |
| `images::{StoredImage, sha256, is_hash, check_image}` | Image checks shared by project and SVG. |
| `grid::{coerce_grid, normalize_grid, GridNotice, NormalGrid}` | Grid repair with notices. |
| `names::{clean_name, has_name_error}` | Name rules. |

## Web to Rust

| Web | Rust |
| --- | --- |
| `projectFile.ts` `writeProjectFile` | `project::write_project` |
| `projectFile.ts` `parseProjectFile` | `project::parse_project` |
| `projectFile.ts` `ProjectFileError` | `project::ProjectFileError`, `ProjectFailure` |
| `projectFile.ts` `projectLimits` | `project::PROJECT_LIMITS` |
| `projectFile.ts` `withIds`, `relink`, `collectImages` | inside `project`, `images` |
| `projectFile.ts` `checkImage`, `isHash`, `sha256` | `images::check_image`, `is_hash`, `sha256` |
| `projectFile.ts` `fileStem`, `projectFormat`, `plainProjectFormat` | `mappd_model::wire::project::{file_stem, FORMAT, PLAIN_FORMAT}` |
| `openFile.ts` `readProjectFile` | `open::open_file` |
| `openFile.ts` `isProjectName`, `isSvgFile` | `open::is_project_name`, `is_svg_file` |
| `fileActions.ts` `downloadProject`, `report` | `save::save_project`, `saved_notice`; the app owns the dialog and the engine snapshot |
| `ui/text.ts` `savedText` | `save::saved_text` (the `picker` case only) |
| `svgExport.ts` `writeSvg`, `exportSvg` | `svg_export::write_svg`, `export_svg` |
| `svgExport.ts` `TextMeasure`, `SvgInput`, `SvgBackground` | same names in `svg_export` |
| `svgExport.ts` `idProblemNames`, `isExported` | `svg_export::id_problem_names`, `is_exported` |
| `svgExport.ts` `takesId`, `turnText`, `exportedShapes` | inside `svg_export` |
| `svgExport.ts` `contentArea` | not ported; the app passes `area` |
| `svgImport.ts` `parseSvg`, `SvgImportError`, `svgLimits` | `svg_import::parse_svg`, `SvgImportError`, `SVG_FILE_BYTES`, `SVG_NODES` |
| `svgFormat.ts` | `svg_format` (private) and `mappd_formats::xml` escapes |
| `shape.ts` `parseShape`, `parseLegacyShape`, `encodeShape`, `repairShape`, `oversized` | `shape` |
| `clipboard.ts` `encodeClip`, `Clipboard.remember`, `Clipboard.importAssets` | `clip::AssetCache` |
| `clipboard.ts` `decodeClip`, `readClipJson`, `readClipHtml`, `plainText` | `clip::decode_clip`, `read_clip_json`, `read_clip_html`, `plain_text` |
| `clipboard.ts` `assetLimits` | `clip::ASSET_CACHE_BYTES`, `mappd_model::wire::clip::ASSET_BUDGET` |
| `domain/names.ts` `cleanName`, `hasNameError`, `NamePass` | `names` |
| `domain/order.ts` `sequentialKeys` | inside `keys` |
| `domain/grid.ts` `normalizeGrid`, `coerceGrid` | `grid` |
| `domain/path/path.ts` `normalizePath`, `pathFault` | inside `path` |

## What the app must supply

- `read_image(hash) -> Option<Vec<u8>>`: the stored bytes of an image, for project write and SVG export.
- `has_image(hash) -> bool`: whether the store already holds an image the file does not carry. The answer decides if an image shape keeps its asset id.
- `&dyn ModeRepair`: the engine's path mode repair (`repairModes`). Pass `KeepModes` until the engine has one.
- `&dyn TextMeasure`: line breaks and ascent for SVG text. This replaces `measure.ts`.
- `area` for SVG export: the web uses `contentArea` (paint bounds) or the canvas frame.
- The clip token, the clip `bounds` and the plain text for `encode_clip`.
- `put(bytes, mime) -> Option<String>` for `import_assets`: store an image and return its id.
- The OS side: file dialogs, file reads, clipboard reads and writes under `MIME`, `text/html` and `text/plain`.

## Known differences from the web

- Deflate output may differ byte for byte from the browser's. The unpacked entries match, and the tests compare those.
- Rust strings cannot hold lone surrogates. The web keeps them in text and names. `unescape_data` turns an escaped lone surrogate into U+FFFD.
- serde_json rejects numbers past the f64 range (such as `1e400`) and lone surrogate escapes. The web reads them as `Infinity` or as lone surrogates, so those files fail here as broken JSON.
- The 49-byte legacy path payload size is not modeled. All path sizes use 50 bytes per segment.
- `ShapeTooBig.name` is empty for a nameless shape.
- `mappd_model::wire::project::Manifest::parse` and `mappd_model::wire::clip::Clip::parse` are looser older readers. This crate does the web-exact read; prefer it.

## Tests

`tests/data/generate.mts` makes the fixtures from the web sources:

```
node tests/data/generate.mts tests/data <path to apps/web>
```

The tests compare SVG text, clip JSON and HTML, and project entries byte for byte with the web output. The starry-night test checks SHA-256 digests of the 200,000-shape lines, SVG and project entries. It takes about a minute in a debug build.
