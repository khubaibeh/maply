# mappd-names

Pure name and name grid logic for the native app. It holds no state, opens no window and does no IO.

## Modules

| Module | Holds |
|---|---|
| `names` | name rules, issues and levels, `clean_name`, `sanitize_name`, free names, `NamePass`, default names |
| `grid` | `NameGrid`, grid limits, `normalize`, `coerce_grid`, `GridNotice` with its toast text |
| `reading` | `reading_order` over boxes |
| `delimited` | CSV and TSV read and write, delimiter detection, pasted text |
| `import` | header and key guesses, incoming grid, key stats, merge by key, `ImportPlan`, import messages |

## Public API

- `names`: `NAME_LIMIT`, `RESERVED_PREFIX`, `ElementKind` (`prefix`, `default_name`), `NameIssue` (`level`, `key`), `IssueLevel`, `NameIssues` (`of`, `with_duplicate`, `has_error`, `contains`, `iter`, `is_empty`), `clean_name`, `sanitize_name`, `TakenNames`, `next_free_name`, `NamePass` (`new`, `take`, `hold`, `has`).
- `grid`: `MAX_COLUMNS`, `MAX_CELLS`, `CELL_LIMIT`, `KEY_HEADER`, `clean_cell`, `NameGrid` (`default`, `cells`, `normalize`), `NormalGrid`, `GridNotice` (`text`), `coerce_grid`.
- `reading`: `Rect`, `reading_order`.
- `delimited`: `Delimiter`, `DelimitedProblem`, `FormulaGuard`, `LineEnd`, `TableLimits`, `Table`, `detect_delimiter`, `parse_delimited`, `read_table`, `square_rows`, `encode_cell`, `encode_rows`, `to_tsv`, `from_tsv`, `csv_file`.
- `ingest`: `IngestLimits` (`table`), `INGEST_LIMITS`, `IngestFailure` (`key`), `TextEncoding` (`key`), `Decoding`, `IngestSheet`, `IngestTable` (`finish`), `ingest_text`.
- `import`: `HEADER_WORDS`, `PREVIEW_ROWS`, `ImportMode` (`label`), `FirstRow`, `guess_first_row`, `guess_key_column`, `generated_header`, `incoming_grid`, `KeyStats`, `key_stats`, `MergeResult`, `merge_grid`, `ImportChoice`, `ImportPlan` (`new`, `mode`, `result`, `into_result`, `preview_rows`, `applied`, `report`), `ImportReport` (`lines`), `StatLine`, `Mark`, `ImportApplied` (`text`), `ImportFailure` (`text`), `preview_footer`, `applying_text`.

## Web to Rust

| Web (`apps/web/src`) | Rust |
|---|---|
| `domain/names.ts` `namePrefix` | `names::ElementKind::prefix` |
| `nameLimit` | `names::NAME_LIMIT` |
| `reservedPrefix` | `names::RESERVED_PREFIX` |
| `issueLevel` | `names::NameIssue::level` |
| `hasNameError` | `names::NameIssues::has_error` |
| `nameIssues` | `names::NameIssues::of` |
| `withDuplicate` | `names::NameIssues::with_duplicate` |
| `cleanName` | `names::clean_name` |
| `sanitizeName` | `names::sanitize_name` |
| `TakenNames` | `names::TakenNames` |
| `nextFreeName(base, taken)` | `names::next_free_name` |
| `nextFreeName(base, taken, counters)` | inside `names::NamePass::take` |
| `defaultName` | `names::ElementKind::default_name` |
| `NamePass` | `names::NamePass` |
| `model.ts` `NameIssue` | `names::NameIssue` |
| `model.ts` `NameGrid` | `grid::NameGrid` |
| `domain/grid.ts` `gridLimits` | `grid::MAX_COLUMNS`, `grid::MAX_CELLS` |
| `keyHeader` | `grid::KEY_HEADER` |
| `cellLimit` | `grid::CELL_LIMIT` |
| `cleanCell` | `grid::clean_cell` |
| `emptyNameGrid` | `grid::NameGrid::default` |
| `GridNotice` | `grid::GridNotice` |
| `normalizeGrid` | `grid::NameGrid::normalize` |
| `coerceGrid` | `grid::coerce_grid` |
| `gridCells` | `grid::NameGrid::cells` |
| `ui/text.ts` `gridNoticeText` | `grid::GridNotice::text` |
| `domain/reading.ts` `readingOrder` | `reading::reading_order` |
| `domain/delimited.ts` `Delimiter`, `delimiters` | `delimited::Delimiter`, `Delimiter::ALL` |
| `DelimitedProblem` | `delimited::DelimitedProblem` |
| `detectDelimiter` | `delimited::detect_delimiter` |
| `parseDelimited` | `delimited::parse_delimited` |
| `readTable` | `delimited::read_table` |
| `squareRows` | `delimited::square_rows`. It squares the rows in place. |
| `encodeCell` | `delimited::encode_cell` |
| `encodeRows` | `delimited::encode_rows` |
| `toTsv` | `delimited::to_tsv` |
| `fromTsv` | `delimited::from_tsv` |
| `csvFile` | `delimited::csv_file` |
| `transfer/ingest/ingest.ts` `ingestText` | `ingest::ingest_text`. It returns `Err(IngestFailure::Empty)` when the text has no rows and no cut cells. |
| `ingestLimits` | `ingest::INGEST_LIMITS`. `IngestLimits::table` gives the rows and columns. |
| `IngestFailure` | `ingest::IngestFailure` with `key` |
| `IngestTable`, `IngestSheet` | `ingest::IngestTable`, `ingest::IngestSheet` |
| `done` | `IngestTable::finish` |
| `decode.ts` `TextEncoding` | `ingest::TextEncoding` with `key` |
| `ingestText` `encoding` and `fallback` arguments | `Option<ingest::Decoding>`. Pass `None` for pasted text. |
| `domain/gridImport.ts` `headerWords` | `import::HEADER_WORDS` |
| `ImportMode` | `import::ImportMode` |
| `previewRows` | `import::PREVIEW_ROWS` |
| `guessHeader` | `import::guess_first_row` |
| `guessKeyColumn` | `import::guess_key_column` |
| `generatedHeader` | `import::generated_header` |
| `incomingGrid` | `import::incoming_grid` |
| `ImportStats`, `importStats` | `import::KeyStats`, `import::key_stats` |
| `MergeResult`, `mergeGrid` | `import::MergeResult`, `import::merge_grid` |
| `components/names/importCommands.ts` `plan` | `import::ImportPlan::new` |
| `importLabel` | `import::ImportMode::label` |
| `droppedOf` and the preview stats | `import::ImportPlan::report` |
| `ImportApplied` | `import::ImportApplied` |
| `components/names/ImportDialog.ts` `failureText` | `import::ImportFailure::text` |
| `appliedText` | `import::ImportApplied::text` |
| `statLines` | `import::ImportReport::lines` |
| "Showing the first N of M rows." | `import::preview_footer` |
| "Replacing N rows…" / "Merging N rows…" | `import::applying_text` |

## What the model must supply

- Element type: map the model's element type onto `names::ElementKind`.
- Taken names: implement `names::TakenNames` for the name index, or pass a `HashSet<String>` or `BTreeSet<String>`.
- Name issues: use `names::NameIssue` and `names::NameIssues` as the model's issue type. `NameIssue::key` gives the web string.
- Name grid: use `grid::NameGrid` as the model's grid.
- Reading order: pairs of an id and a `reading::Rect` (x, y, width, height) with finite numbers. Any id type works.
- Bound names: a closure `Fn(&str) -> bool` that is true when a key matches an element name (`bindCount > 0` in the web).
- Stored grid: a `serde_json::Value` for `coerce_grid`.
- Import sheet: square rows and the count of cut cells, from `ingest::ingest_text` or from the spreadsheet decoder through `IngestTable::finish`.
- Stale imports, the file cap check, file types, workbook reading and text decoding stay with the import service. The cap value is `INGEST_LIMITS.file_bytes`.

## Differences from the web code

- `nameIssues` keeps a cache of up to 100,000 entries in the web. The Rust check needs no cache, so it has none.
- `withDuplicate` appends a second `duplicate` when one is already there. `NameIssues` is a set, so it holds one.
- The timing test keeps the web input size. Bounds are 200, 100 and 300 ms in a release build, and eight times that in a debug build.
