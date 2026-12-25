use std::fs;
use std::path::PathBuf;

use mappd_formats::ingest::{
    DecodedText, Fallback, INGEST_FILE_BYTES, INGEST_TABLE_LIMITS, IngestFailure, Ingested, Sheet,
    TableLimits, TextEncoding, decode_text, general_number, ingest_bytes, is_ingest_name,
    read_workbook,
};
use serde_json::Value;

fn data(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("data")
        .join(name)
}

fn bytes(name: &str) -> Vec<u8> {
    fs::read(data(name)).unwrap()
}

fn json(name: &str) -> Value {
    serde_json::from_slice(&bytes(name)).unwrap()
}

fn decoded(text: &str, encoding: TextEncoding, fallback: Fallback) -> DecodedText {
    DecodedText {
        text: text.into(),
        encoding,
        fallback,
    }
}

fn sheets_of(value: &Value) -> Vec<Sheet> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|sheet| Sheet {
            name: sheet["name"].as_str().unwrap().into(),
            rows: sheet["rows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|row| {
                    row.as_array()
                        .unwrap()
                        .iter()
                        .map(|cell| cell.as_str().unwrap().into())
                        .collect()
                })
                .collect(),
            cut: sheet["cut"].as_u64().unwrap(),
        })
        .collect()
}

const SMALL: TableLimits = TableLimits {
    rows: 3,
    columns: 2,
};

#[test]
fn follows_a_byte_order_mark() {
    assert_eq!(
        decode_text(&[0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xa9]),
        decoded("aé", TextEncoding::Utf8, Fallback::No)
    );
    assert_eq!(
        decode_text(&[0xff, 0xfe, 0x61, 0x00, 0xe9, 0x00]),
        decoded("aé", TextEncoding::Utf16Le, Fallback::No)
    );
    assert_eq!(
        decode_text(&[0xfe, 0xff, 0x00, 0x61, 0x00, 0xe9]),
        decoded("aé", TextEncoding::Utf16Be, Fallback::No)
    );
}

#[test]
fn reads_strict_utf8_and_falls_back_to_windows_1252() {
    assert_eq!(
        decode_text("café".as_bytes()),
        decoded("café", TextEncoding::Utf8, Fallback::No)
    );
    assert_eq!(
        decode_text(&[0x63, 0x61, 0x66, 0xe9, 0x80]),
        decoded("café€", TextEncoding::Windows1252, Fallback::Yes)
    );
    assert_eq!(TextEncoding::Windows1252.as_str(), "windows-1252");
}

#[test]
fn fails_on_a_file_over_the_cap() {
    assert_eq!(
        ingest_bytes("a.csv", &vec![0u8; INGEST_FILE_BYTES + 1]),
        Err(IngestFailure::TooBig)
    );
    assert_eq!(IngestFailure::TooBig.as_str(), "too-big");
}

#[test]
fn hands_text_files_to_the_table_reader() {
    assert_eq!(
        ingest_bytes("a.csv", b"\n\n"),
        Ok(Ingested::Text(decoded(
            "\n\n",
            TextEncoding::Utf8,
            Fallback::No
        )))
    );
}

#[test]
fn reads_an_xls_workbook_and_a_workbook_named_csv_by_its_bytes() {
    let rows = vec![vec!["key".to_string()], vec!["a".to_string()]];
    let expected = Ok(Ingested::Workbook(vec![Sheet {
        name: "One".into(),
        rows,
        cut: 0,
    }]));
    assert_eq!(ingest_bytes("book.xls", &bytes("key.xls")), expected);
    assert_eq!(ingest_bytes("book.csv", &bytes("key.xlsx")), expected);
    assert_eq!(ingest_bytes("book", &bytes("key.ods")), expected);
}

#[test]
fn fails_on_a_broken_or_empty_workbook() {
    assert_eq!(
        ingest_bytes("book.xlsx", b"not a workbook"),
        Err(IngestFailure::Unreadable)
    );
    assert_eq!(
        ingest_bytes("book.csv", b"PK\x03\x04 not a workbook"),
        Err(IngestFailure::Unreadable)
    );
    assert_eq!(
        ingest_bytes("book.xls", b"\xd0\xcf\x11\xe0 not a workbook"),
        Err(IngestFailure::Unreadable)
    );
    assert_eq!(
        ingest_bytes("book.xlsx", &bytes("blank.xlsx")),
        Err(IngestFailure::Empty)
    );
    assert_eq!(
        ingest_bytes("book.xls", &bytes("blank.xls")),
        Err(IngestFailure::Empty)
    );
}

#[test]
fn accepts_the_ingest_names() {
    for name in ["a.csv", "a.TSV", "a.txt", "b.c.xlsx", "a.xls", "noext"] {
        assert!(is_ingest_name(name), "{name}");
    }
    for name in ["a.ods", "a.json", "a.", "x.csv.zip"] {
        assert!(!is_ingest_name(name), "{name}");
    }
    assert_eq!(
        INGEST_TABLE_LIMITS,
        TableLimits {
            rows: 1_000_001,
            columns: 50
        }
    );
}

#[test]
fn matches_sheetjs_on_xlsx_and_xls_workbooks() {
    let expected = json("workbooks.json");
    for book in ["key", "mixed", "dates", "blank"] {
        for kind in ["xlsx", "xls"] {
            let file = format!("{book}.{kind}");
            let found = bytes(&file);
            assert_eq!(
                read_workbook(&found, INGEST_TABLE_LIMITS).unwrap(),
                sheets_of(&expected[&file]["big"]),
                "{file}"
            );
            assert_eq!(
                read_workbook(&found, SMALL).unwrap(),
                sheets_of(&expected[&file]["small"]),
                "{file} small"
            );
        }
    }
}

#[test]
fn matches_sheetjs_on_ods_text_cells() {
    let expected = json("workbooks.json");
    let file = "mixed.ods";
    let found = read_workbook(&bytes(file), INGEST_TABLE_LIMITS).unwrap();
    let wanted = sheets_of(&expected[file]["big"]);
    assert_eq!(
        found.iter().map(|sheet| &sheet.name).collect::<Vec<_>>(),
        wanted.iter().map(|sheet| &sheet.name).collect::<Vec<_>>()
    );
    for (sheet, want) in found.iter().zip(&wanted) {
        assert_eq!(sheet.rows.len(), want.rows.len());
        for (row, want_row) in sheet.rows.iter().zip(&want.rows) {
            for (cell, want_cell) in row.iter().zip(want_row) {
                if want_cell.parse::<f64>().is_err() && !want_cell.is_empty() {
                    assert_eq!(cell, want_cell);
                }
            }
        }
    }
}

#[test]
fn formats_numbers_like_the_sheetjs_general_format() {
    for pair in json("numbers.json").as_array().unwrap() {
        let value: f64 = pair[0].as_str().unwrap().parse().unwrap();
        assert_eq!(
            general_number(value),
            pair[1].as_str().unwrap(),
            "{value:e}"
        );
    }
    assert_eq!(general_number(-0.0), "0");
    assert_eq!(general_number(f64::NAN), "#NUM!");
    assert_eq!(general_number(f64::INFINITY), "#DIV/0!");
}
