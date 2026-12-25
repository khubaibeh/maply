use mappd_names::delimited::{Delimiter, TableLimits};
use mappd_names::ingest::{
    Decoding, INGEST_LIMITS, IngestFailure, IngestSheet, IngestTable, TextEncoding, ingest_text,
};

fn rows(values: &[&[&str]]) -> Vec<Vec<String>> {
    values
        .iter()
        .map(|row| row.iter().map(|value| (*value).to_owned()).collect())
        .collect()
}

#[test]
fn fails_on_empty_text() {
    assert_eq!(
        ingest_text("Pasted rows", "", None),
        Err(IngestFailure::Empty)
    );
    let utf8 = Decoding {
        encoding: TextEncoding::Utf8,
        fallback: false,
    };
    assert_eq!(
        ingest_text("a.csv", "\n\n", Some(utf8)),
        Err(IngestFailure::Empty)
    );
}

#[test]
fn reads_pasted_text_into_one_named_sheet() {
    let table = ingest_text("Pasted rows", "a\tb\nc\td\n", None).expect("rows");
    assert_eq!(
        table,
        IngestTable {
            name: "Pasted rows".to_owned(),
            sheets: vec![IngestSheet {
                name: "Pasted rows".to_owned(),
                rows: rows(&[&["a", "b"], &["c", "d"]]),
                cut: 0,
            }],
            encoding: None,
            fallback: false,
            delimiter: Some(Delimiter::Tab),
        }
    );
}

#[test]
fn keeps_the_decoding_of_a_file() {
    let decoding = Decoding {
        encoding: TextEncoding::Windows1252,
        fallback: true,
    };
    let table = ingest_text("a.csv", "key;name\n1;café\n", Some(decoding)).expect("rows");
    assert_eq!(table.encoding, Some(TextEncoding::Windows1252));
    assert!(table.fallback);
    assert_eq!(table.delimiter, Some(Delimiter::Semicolon));
    assert_eq!(
        table.sheets[0].rows,
        rows(&[&["key", "name"], &["1", "café"]])
    );
}

#[test]
fn counts_cells_past_the_column_limit() {
    let wide = vec!["x"; INGEST_LIMITS.columns + 2].join(",");
    let table = ingest_text("wide.csv", &wide, None).expect("rows");
    assert_eq!(table.sheets[0].rows[0].len(), INGEST_LIMITS.columns);
    assert_eq!(table.sheets[0].cut, 2);
}

#[test]
fn limits_match_the_web() {
    assert_eq!(INGEST_LIMITS.file_bytes, 20 * 1024 * 1024);
    assert_eq!(INGEST_LIMITS.rows, 1_000_001);
    assert_eq!(INGEST_LIMITS.columns, 50);
    assert_eq!(
        INGEST_LIMITS.table(),
        TableLimits {
            rows: 1_000_001,
            columns: 50
        }
    );
}

#[test]
fn an_empty_table_finishes_as_a_failure() {
    let table = IngestTable {
        name: "book.xlsx".to_owned(),
        sheets: Vec::new(),
        encoding: None,
        fallback: false,
        delimiter: None,
    };
    assert_eq!(table.finish(), Err(IngestFailure::Empty));
}

#[test]
fn failures_and_encodings_carry_web_keys() {
    assert_eq!(
        [
            IngestFailure::TooBig,
            IngestFailure::Type,
            IngestFailure::Unreadable,
            IngestFailure::Empty
        ]
        .map(IngestFailure::key),
        ["too-big", "type", "unreadable", "empty"]
    );
    assert_eq!(
        [
            TextEncoding::Utf8,
            TextEncoding::Utf16Le,
            TextEncoding::Utf16Be,
            TextEncoding::Windows1252
        ]
        .map(TextEncoding::key),
        ["utf-8", "utf-16le", "utf-16be", "windows-1252"]
    );
}
