# mappd-formats

Pure byte and text formats for the native app. The crate matches the web app's output and errors. It has no UI, storage or model code.

## Public API

| Module | Items |
| --- | --- |
| `zip` | `write_zip`, `open_zip`, `ZipArchive::{entries, entry, read}`, `ZipInput`, `ZipMethod`, `ZipLimits`, `ZipEntry`, `ZipError`, `ZipFailure` |
| `xml` | `parse_xml`, `XmlElement`, `XmlNode`, `XmlError`, `XmlFailure`, `attribute`, `content`, `has_forbidden`, `drop_forbidden`, `escape_data`, `unescape_data` |
| `csv` | `encode_cell`, `encode_rows`, `to_tsv`, `csv_file`, `mapping_csv`, `names_csv`, `FormulaGuard`, `MappingStatus`, `MappingRow` |
| `ingest` | `ingest_bytes`, `read_workbook`, `decode_text`, `is_ingest_name`, `general_number`, `Ingested`, `IngestFailure`, `Sheet`, `TableLimits`, `DecodedText`, `TextEncoding`, `Fallback`, `WorkbookError`, `INGEST_FILE_BYTES`, `INGEST_TABLE_LIMITS`, `INGEST_TYPES` |
| `image_header` | `read_image_header`, `ImageHeader`, `ImageType::{ALL, mime, parse}`, `IMAGE_PIXEL_LIMIT` |

Every failure is a value. `ZipFailure`, `XmlFailure` and `IngestFailure` give the web reason strings through `as_str`.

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
| `domain/delimited.ts` `encodeCell` | `csv::encode_cell` |
| `domain/delimited.ts` `encodeRows` | `csv::encode_rows` |
| `domain/delimited.ts` `toTsv` | `csv::to_tsv` |
| `domain/delimited.ts` `csvFile` | `csv::csv_file` |
| `transfer/csvExport.ts` `mappingCsv` | `csv::mapping_csv` |
| `transfer/csvExport.ts` `namesCsv` | `csv::names_csv` |
| `transfer/csvExport.ts` `statusWords` | `csv::MappingStatus::word` |
| `transfer/ingest/decode.ts` `decodeText` | `ingest::decode_text` |
| `transfer/ingest/workbook.ts` `readWorkbook` | `ingest::read_workbook` |
| `transfer/ingest/ingest.ts` `ingestBytes` | `ingest::ingest_bytes` |
| `transfer/ingest/ingest.ts` `isIngestName` | `ingest::is_ingest_name` |
| `transfer/ingest/ingest.ts` `ingestLimits` | `ingest::INGEST_FILE_BYTES`, `ingest::INGEST_TABLE_LIMITS` |
| `transfer/ingest/ingest.ts` `ingestTypes` | `ingest::INGEST_TYPES` |
| `transfer/imageHeader.ts` `readImageHeader` | `image_header::read_image_header` |
| `transfer/imageHeader.ts` `imageTypes`, `isImageType` | `image_header::ImageType::{ALL, parse}` |
| `transfer/imageHeader.ts` `imagePixelLimit` | `image_header::IMAGE_PIXEL_LIMIT` |

Not ported:

- `transfer/measure.ts` needs canvas text measure.
- `csvExport.ts` `mappingFileName` needs `fileStem` from the project file code.
- `csvExport.ts` `csvBlob` belongs to the UI.
- `ingest.ts` `ingestText` parses delimited text. The delimited package owns it.

## What the caller must supply

- `mapping_csv` takes the grid headers, the grid rows, and a function from a key to a `MappingRow`. The row holds the key's status and the names of the elements that hold the key. The key is the first cell of each row.
- `names_csv` takes the element names in output order.
- The caller builds the CSV file name. The web app uses `fileStem(project) + "-names.csv"`.
- `write_zip` takes one byte slice per entry. The caller joins the parts the web app passes.
- `open_zip` takes the limits. The web app uses `projectLimits` in `transfer/projectFile.ts`.
- `parse_xml` takes the node limit. The web app uses `svgLimits.nodes`, which is 2,000,000.
- `ingest_bytes` returns `Ingested::Text` for text files. The caller hands the text to the delimited parser with `INGEST_TABLE_LIMITS`. That parser decides the "empty" outcome for text.
- `IngestFailure` has no "type" variant. The web app never returns it.

## Differences from the web app

- Deflate output can differ byte for byte. The web app uses the browser's raw deflate stream. This crate uses `flate2` at the default level. Both read each other's output. Headers, order, flags and timestamps match.
- The web XML parser throws a `TypeError` when content follows the root element. This crate returns the syntax error "content after the root" that the web code means to return.
- The web entity decoder accepts names such as `&constructor;` through the JavaScript `in` operator. This crate rejects them.
- Rust strings cannot hold lone surrogates. `unescape_data` turns an escaped lone surrogate into U+FFFD.
- Workbooks come through `calamine`, not SheetJS. Text, numbers, booleans, errors, merged cells, positions, limits and sheet order match SheetJS for xlsx and xls.
  - Number cells use the SheetJS General format, including its rounding.
  - Date cells use format 14, `m/d/yy`. Calamine does not expose number formats. Cells with custom number formats, percent, currency, fixed decimals or time formats show General or `m/d/yy` text instead of the formatted text.
  - Duration cells show the General number of days.
  - ODS cells other than text and booleans show General text or the ISO value. SheetJS shows the cell's display text.
  - Only worksheets count. Chart, dialog and macro sheets give no rows.
  - A sheet that calamine cannot read makes the whole workbook unreadable.
- The web image header sniff decodes the first 4096 bytes with `TextDecoder`. This crate uses lossy UTF-8, which gives the same text.

## Tests

`cargo test` runs the ported web cases plus extra cases. `tests/data/generate.cjs` builds the workbook fixtures and their expected rows with SheetJS 0.20.3 from the web app:

```sh
node tests/data/generate.cjs tests/data <path to apps/web/node_modules/xlsx>
```

The second argument points at the web app's SheetJS package. The script strips the spaces between tags in its ODS output, since calamine rejects them.
