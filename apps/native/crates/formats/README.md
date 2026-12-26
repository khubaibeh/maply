# mappd-formats

Pure byte and text formats for the native app. The crate matches the web app's output and errors. It has no UI, storage or model code.

It depends on `mappd-names` for delimited text, the ingest table and the ingest limits.

## Public API

| Module | Items |
| --- | --- |
| `zip` | `write_zip`, `open_zip`, `ZipArchive::{entries, entry, read}`, `ZipInput`, `ZipMethod`, `ZipLimits`, `ZipEntry`, `ZipError`, `ZipFailure` |
| `xml` | `parse_xml`, `XmlElement`, `XmlNode`, `XmlError`, `XmlFailure`, `attribute`, `content`, `has_forbidden`, `drop_forbidden`, `escape_data`, `unescape_data` |
| `csv` | `mapping_csv`, `names_csv`, `MappingStatus`, `MappingRow` |
| `ingest` | `ingest_bytes`, `read_workbook`, `decode_text`, `is_ingest_name`, `DecodedText`, `WorkbookError`, `INGEST_TYPES` |
| `image_header` | `read_image_header`, `ImageHeader`, `ImageType::{ALL, mime, parse}`, `IMAGE_PIXEL_LIMIT` |

Every failure is a value. `ZipFailure` and `XmlFailure` give the web reason strings through `as_str`. `IngestFailure` comes from `mappd-names` and gives them through `key`.

## Web to Rust

| Web (`apps/web/src`) | Rust |
| --- | --- |
| `transfer/zip.ts` `writeZip` | `zip::write_zip` |
| `transfer/zip.ts` `openZip` | `zip::open_zip` |
| `transfer/zip.ts` `readEntry` | `zip::ZipArchive::read` |
| `transfer/zip.ts` `crc32`, `Crc32` | `crc32fast::hash`, `crc32fast::Hasher` |
| `transfer/zip.ts` `ZipError` | `zip::ZipError` |
| `transfer/xml.ts` `parseXml` | `xml::parse_xml` |
| `transfer/xml.ts` `XmlError` | `xml::XmlError` |
| `transfer/svgFormat.ts` `attribute` | `xml::attribute` |
| `transfer/svgFormat.ts` `content` | `xml::content` |
| `transfer/svgFormat.ts` `hasForbidden` | `xml::has_forbidden` |
| `transfer/svgFormat.ts` `dropForbidden` | `xml::drop_forbidden` |
| `transfer/svgFormat.ts` `escapeData` | `xml::escape_data` |
| `transfer/svgFormat.ts` `unescapeData` | `xml::unescape_data` |
| `transfer/csvExport.ts` `mappingCsv` | `csv::mapping_csv` |
| `transfer/csvExport.ts` `namesCsv` | `csv::names_csv` |
| `transfer/csvExport.ts` `statusWords` | `csv::MappingStatus::word` |
| `transfer/ingest/decode.ts` `decodeText` | `ingest::decode_text` |
| `transfer/ingest/workbook.ts` `readWorkbook` | `ingest::read_workbook` |
| `transfer/ingest/ingest.ts` `ingestBytes` | `ingest::ingest_bytes` |
| `transfer/ingest/ingest.ts` `isIngestName` | `ingest::is_ingest_name` |
| `transfer/ingest/ingest.ts` `ingestLimits` | `mappd_names::ingest::INGEST_LIMITS` |
| `transfer/ingest/ingest.ts` `ingestTypes` | `ingest::INGEST_TYPES` |
| `transfer/imageHeader.ts` `readImageHeader` | `image_header::read_image_header` |
| `transfer/imageHeader.ts` `imageTypes`, `isImageType` | `image_header::ImageType::{ALL, parse}` |
| `transfer/imageHeader.ts` `imagePixelLimit` | `image_header::IMAGE_PIXEL_LIMIT` |

Not ported:

- `transfer/measure.ts` needs canvas text measure.
- `csvExport.ts` `mappingFileName` needs `fileStem` from the project file code.
- `csvExport.ts` `csvBlob` belongs to the UI.
- `ingest.ts` `ingestText` and `domain/delimited.ts` live in `mappd-names`. This crate calls them and keeps no copies.

## What the caller must supply

- `mapping_csv` takes the grid headers, the grid rows, and a function from a key to a `MappingRow`. The row holds the key's status and the names of the elements that hold the key. The key is the first cell of each row.
- `names_csv` takes the element names in output order.
- The caller builds the CSV file name. The web app uses `fileStem(project) + "-names.csv"`.
- `write_zip` takes one byte slice per entry. The caller joins the parts the web app passes.
- `open_zip` takes the limits. The web app uses `projectLimits` in `transfer/projectFile.ts`.
- `parse_xml` takes the node limit. The web app uses `svgLimits.nodes`, which is 2,000,000.
- `ingest_bytes` returns the `mappd-names` `IngestTable`. Text files go through `mappd_names::ingest::ingest_text` with the decoded encoding.

## Differences from the web app

- Deflate output can differ byte for byte. The web app uses the browser's raw deflate stream. This crate uses `flate2` at the default level. Both read each other's output. Headers, order, flags and timestamps match.
- The web XML parser throws a `TypeError` when content follows the root element. This crate returns the syntax error "content after the root" that the web code means to return.
- The web entity decoder accepts names such as `&constructor;` through the JavaScript `in` operator. This crate rejects them.
- Rust strings cannot hold lone surrogates. `unescape_data` turns an escaped lone surrogate into U+FFFD.
- Workbooks follow SheetJS 0.20.3 as the web app loads it. The crate ports the SheetJS readers for xlsx, xls and ODS, and its SSF number format engine. Cell text, number formats, both date systems, errors, positions, limits and sheet order match.
  - xlsx: the reader ports `parse_zip`. Number formats come from `numFmts`, `cellXfs` and each cell's `s` index. A sheet that fails drops only that sheet, as in SheetJS.
  - xls: the reader ports `parse_workbook` for BIFF5 and BIFF8. `FORMAT` and `XF` records give each cell its format.
  - ODS: the reader ports `parse_ods`. Cells show their `text:p` text, as SheetJS does.
  - xlsb files and other bytes still go through `calamine`. Their number cells show General text and their date cells show `m/d/yy`.
- SheetJS keeps xls number formats in one global table, so a format from one xls read can leak into the next. Each read in this crate starts from a fresh table.
- The web app loads SheetJS without its code page tables. BIFF5 text decodes as latin1, and this crate does the same. SheetJS under Node decodes it with the file's code page.
- Gaps against SheetJS:
  - BIFF2, BIFF3 and BIFF4 files fail. SheetJS reads them.
  - xlsb number formats.
  - Apple Numbers files fail.
  - Zip files that the crate's zip reader rejects, such as zip64, fail.
  - Lone UTF-16 surrogates in cell text become U+FFFD.
  - xlsx `t="d"` text outside ISO and the SheetJS date forms. V8 parses such text in local time.
  - The time zone that SheetJS uses for the `b2` Hijri weekday.
  - Errors that SheetJS throws while it parses formula tokens or ODS number styles.
  - A `numFmtId=""` attribute.
  - ODS repeat or row counts that are not whole numbers.
- `js_number` ports the fdlibm `log` from V8. See [NOTICE-fdlibm](NOTICE-fdlibm).
- The web image header sniff decodes the first 4096 bytes with `TextDecoder`. This crate uses lossy UTF-8, which gives the same text.

## Tests

`cargo test` runs the ported web cases plus extra cases. `tests/data/generate.cjs` builds the workbook fixtures and their expected rows with SheetJS 0.20.3 from the web app:

```sh
node tests/data/generate.cjs tests/data <path to apps/web/node_modules/xlsx>
```

The second argument points at the web app's SheetJS package. The script also writes hand-built `crafted` workbooks for xlsx and ODS edge cases, and the SSF and number goldens.
