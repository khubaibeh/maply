use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use mappd_formats::ingest::{
    DecodedText, decode_text, ingest_bytes, is_ingest_name, read_workbook,
};
use mappd_names::delimited::{Delimiter, TableLimits};
use mappd_names::ingest::{
    Decoding, INGEST_LIMITS, IngestFailure, IngestSheet, IngestTable, TextEncoding,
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

fn decoded(text: &str, encoding: TextEncoding, fallback: bool) -> DecodedText {
    DecodedText {
        text: text.into(),
        decoding: Decoding { encoding, fallback },
    }
}

fn sheets_of(value: &Value) -> Vec<IngestSheet> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|sheet| IngestSheet {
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
            cut: usize::try_from(sheet["cut"].as_u64().unwrap()).unwrap(),
        })
        .collect()
}

const SMALL: TableLimits = TableLimits {
    rows: 3,
    columns: 2,
};

fn rows(cells: &[&[&str]]) -> Vec<Vec<String>> {
    cells
        .iter()
        .map(|row| row.iter().map(|cell| (*cell).to_owned()).collect())
        .collect()
}

#[test]
fn follows_a_byte_order_mark() {
    assert_eq!(
        decode_text(&[0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xa9]),
        decoded("aé", TextEncoding::Utf8, false)
    );
    assert_eq!(
        decode_text(&[0xff, 0xfe, 0x61, 0x00, 0xe9, 0x00]),
        decoded("aé", TextEncoding::Utf16Le, false)
    );
    assert_eq!(
        decode_text(&[0xfe, 0xff, 0x00, 0x61, 0x00, 0xe9]),
        decoded("aé", TextEncoding::Utf16Be, false)
    );
}

#[test]
fn reads_strict_utf8_and_falls_back_to_windows_1252() {
    assert_eq!(
        decode_text("café".as_bytes()),
        decoded("café", TextEncoding::Utf8, false)
    );
    assert_eq!(
        decode_text(&[0x63, 0x61, 0x66, 0xe9, 0x80]),
        decoded("café€", TextEncoding::Windows1252, true)
    );
}

#[test]
fn fails_on_a_file_over_the_cap() {
    assert_eq!(
        ingest_bytes("a.csv", &vec![0u8; INGEST_LIMITS.file_bytes + 1]),
        Err(IngestFailure::TooBig)
    );
}

#[test]
fn hands_text_files_to_the_names_ingest() {
    assert_eq!(ingest_bytes("a.csv", b"\n\n"), Err(IngestFailure::Empty));
    assert_eq!(
        ingest_bytes("a.csv", b"key;name\n1;caf\xe9\n"),
        Ok(IngestTable {
            name: "a.csv".into(),
            sheets: vec![IngestSheet {
                name: "a.csv".into(),
                rows: rows(&[&["key", "name"], &["1", "café"]]),
                cut: 0,
            }],
            encoding: Some(TextEncoding::Windows1252),
            fallback: true,
            delimiter: Some(Delimiter::Semicolon),
        })
    );
}

#[test]
fn reads_an_xls_workbook_and_a_workbook_named_csv_by_its_bytes() {
    let table = |name: &str| {
        Ok(IngestTable {
            name: name.into(),
            sheets: vec![IngestSheet {
                name: "One".into(),
                rows: rows(&[&["key"], &["a"]]),
                cut: 0,
            }],
            encoding: None,
            fallback: false,
            delimiter: None,
        })
    };
    assert_eq!(
        ingest_bytes("book.xls", &bytes("key.xls")),
        table("book.xls")
    );
    assert_eq!(
        ingest_bytes("book.csv", &bytes("key.xlsx")),
        table("book.csv")
    );
    assert_eq!(ingest_bytes("book", &bytes("key.ods")), table("book"));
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

fn looped_compound() -> Vec<u8> {
    let sector = 1usize << 16;
    let mut file = vec![0u8; 2 * sector];
    file[..8].copy_from_slice(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    file[0x1a..0x1c].copy_from_slice(&4u16.to_le_bytes());
    file[0x1c..0x1e].copy_from_slice(&0xfffeu16.to_le_bytes());
    file[0x1e..0x20].copy_from_slice(&16u16.to_le_bytes());
    file[0x20..0x22].copy_from_slice(&6u16.to_le_bytes());
    file[0x2c..0x30].copy_from_slice(&109u32.to_le_bytes());
    file[0x38..0x3c].copy_from_slice(&4096u32.to_le_bytes());
    file[0x3c..0x40].copy_from_slice(&0xffff_fffeu32.to_le_bytes());
    file[0x44..0x48].copy_from_slice(&0xffff_fffeu32.to_le_bytes());
    file
}

#[test]
fn stops_on_a_sector_chain_that_loops() {
    let started = Instant::now();
    assert_eq!(
        ingest_bytes("loop.xls", &looped_compound()),
        Err(IngestFailure::Unreadable)
    );
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn reads_markup_and_sylk_bytes_as_text_like_the_web() {
    for (bytes, first) in [
        (
            &b"<table>\n<tr><td>key</td></tr>\n<tr><td>a</td></tr>\n</table>\n"[..],
            "<table>",
        ),
        (&b"ID;P\nC;Y1;X1;K\"key\"\nE\n"[..], "ID"),
    ] {
        let table = ingest_bytes("sheet.xls", bytes).expect("text table");
        assert!(table.encoding.is_some());
        assert!(table.sheets[0].rows[0][0].starts_with(first));
    }
}

#[test]
fn accepts_the_ingest_names() {
    for name in ["a.csv", "a.TSV", "a.txt", "b.c.xlsx", "a.xls", "noext"] {
        assert!(is_ingest_name(name), "{name}");
    }
    for name in ["a.ods", "a.json", "a.", "x.csv.zip"] {
        assert!(!is_ingest_name(name), "{name}");
    }
}

#[test]
fn matches_sheetjs_on_every_workbook() {
    let expected = json("workbooks.json");
    for (file, wanted) in expected.as_object().unwrap() {
        let found = bytes(file);
        assert_eq!(
            read_workbook(&found, INGEST_LIMITS.table()).unwrap(),
            sheets_of(&wanted["big"]),
            "{file}"
        );
        assert_eq!(
            read_workbook(&found, SMALL).unwrap(),
            sheets_of(&wanted["small"]),
            "{file} small"
        );
    }
}
