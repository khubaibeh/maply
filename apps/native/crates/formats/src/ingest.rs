mod cell_text;
mod js_number;

use std::fmt;
use std::io::Cursor;

use calamine::{Reader, SheetType, open_workbook_auto_from_rs};
use encoding_rs::{UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1252};

pub use cell_text::general_number;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextEncoding {
    Utf8,
    Utf16Le,
    Utf16Be,
    Windows1252,
}

impl TextEncoding {
    pub fn as_str(self) -> &'static str {
        match self {
            TextEncoding::Utf8 => "utf-8",
            TextEncoding::Utf16Le => "utf-16le",
            TextEncoding::Utf16Be => "utf-16be",
            TextEncoding::Windows1252 => "windows-1252",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fallback {
    No,
    Yes,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodedText {
    pub text: String,
    pub encoding: TextEncoding,
    pub fallback: Fallback,
}

pub fn decode_text(bytes: &[u8]) -> DecodedText {
    let found = |text: String, encoding| DecodedText {
        text,
        encoding,
        fallback: Fallback::No,
    };
    if let Some(rest) = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]) {
        return found(
            UTF_8.decode_without_bom_handling(rest).0.into_owned(),
            TextEncoding::Utf8,
        );
    }
    if let Some(rest) = bytes.strip_prefix(&[0xff, 0xfe]) {
        return found(
            UTF_16LE.decode_without_bom_handling(rest).0.into_owned(),
            TextEncoding::Utf16Le,
        );
    }
    if let Some(rest) = bytes.strip_prefix(&[0xfe, 0xff]) {
        return found(
            UTF_16BE.decode_without_bom_handling(rest).0.into_owned(),
            TextEncoding::Utf16Be,
        );
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => found(text.to_string(), TextEncoding::Utf8),
        Err(_) => DecodedText {
            text: WINDOWS_1252
                .decode_without_bom_handling(bytes)
                .0
                .into_owned(),
            encoding: TextEncoding::Windows1252,
            fallback: Fallback::Yes,
        },
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TableLimits {
    pub rows: usize,
    pub columns: usize,
}

pub const INGEST_FILE_BYTES: usize = 20 * 1024 * 1024;

pub const INGEST_TABLE_LIMITS: TableLimits = TableLimits {
    rows: 1_000_001,
    columns: 50,
};

pub const INGEST_TYPES: [&str; 5] = [".csv", ".tsv", ".txt", ".xlsx", ".xls"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub cut: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkbookError(String);

impl fmt::Display for WorkbookError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "unreadable workbook: {}", self.0)
    }
}

impl std::error::Error for WorkbookError {}

fn sheet_rows(
    range: &calamine::Range<calamine::Data>,
    limits: TableLimits,
) -> (Vec<Vec<String>>, u64) {
    let (top, left) = range
        .start()
        .map_or((0, 0), |(row, col)| (row as usize, col as usize));
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut cut = 0u64;
    for (row, col, cell) in range.used_cells() {
        let text = cell_text::cell_text(cell);
        if text.is_empty() {
            continue;
        }
        let (row, col) = (top + row, left + col);
        if row >= limits.rows || col >= limits.columns {
            cut += 1;
            continue;
        }
        if rows.len() <= row {
            rows.resize_with(row + 1, Vec::new);
        }
        let line = &mut rows[row];
        if line.len() <= col {
            line.resize(col + 1, String::new());
        }
        line[col] = text;
    }
    let width = rows.iter().map(Vec::len).max().unwrap_or(0);
    for line in &mut rows {
        line.resize(width, String::new());
    }
    (rows, cut)
}

pub fn read_workbook(bytes: &[u8], limits: TableLimits) -> Result<Vec<Sheet>, WorkbookError> {
    let failed = |error: calamine::Error| WorkbookError(error.to_string());
    let mut book = open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(failed)?;
    let names: Vec<String> = book
        .sheets_metadata()
        .iter()
        .filter(|sheet| sheet.typ == SheetType::WorkSheet)
        .map(|sheet| sheet.name.clone())
        .collect();
    let mut sheets = Vec::new();
    for name in names {
        let range = book.worksheet_range(&name).map_err(failed)?;
        let (rows, cut) = sheet_rows(&range, limits);
        if !rows.is_empty() || cut > 0 {
            sheets.push(Sheet { name, rows, cut });
        }
    }
    Ok(sheets)
}

fn extension_of(name: &str) -> String {
    name.rfind('.')
        .map_or(String::new(), |dot| name[dot..].to_lowercase())
}

pub fn is_ingest_name(name: &str) -> bool {
    let extension = extension_of(name);
    extension.is_empty() || INGEST_TYPES.contains(&extension.as_str())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IngestFailure {
    TooBig,
    Unreadable,
    Empty,
}

impl IngestFailure {
    pub fn as_str(self) -> &'static str {
        match self {
            IngestFailure::TooBig => "too-big",
            IngestFailure::Unreadable => "unreadable",
            IngestFailure::Empty => "empty",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ingested {
    Workbook(Vec<Sheet>),
    Text(DecodedText),
}

fn is_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x50, 0x4b, 0x03, 0x04])
}

fn is_ole(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0])
}

pub fn ingest_bytes(name: &str, bytes: &[u8]) -> Result<Ingested, IngestFailure> {
    if bytes.len() > INGEST_FILE_BYTES {
        return Err(IngestFailure::TooBig);
    }
    if extension_of(name) == ".xlsx" && !is_zip(bytes) {
        return Err(IngestFailure::Unreadable);
    }
    if !is_zip(bytes) && !is_ole(bytes) {
        return Ok(Ingested::Text(decode_text(bytes)));
    }
    match read_workbook(bytes, INGEST_TABLE_LIMITS) {
        Err(_) => Err(IngestFailure::Unreadable),
        Ok(sheets) if sheets.is_empty() => Err(IngestFailure::Empty),
        Ok(sheets) => Ok(Ingested::Workbook(sheets)),
    }
}
