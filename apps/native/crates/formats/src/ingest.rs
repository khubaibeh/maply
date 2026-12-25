mod cell_text;
mod compound;
mod js_date;
mod js_number;
mod markup;
mod ods;
mod package;
mod ssf;
mod xls;
mod xlsx;

use std::collections::BTreeMap;
use std::fmt;
use std::io::Cursor;

use calamine::{Reader, SheetType, open_workbook_auto_from_rs};
use encoding_rs::{UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1252};
use mappd_names::delimited::TableLimits;
use mappd_names::ingest::{
    Decoding, INGEST_LIMITS, IngestFailure, IngestSheet, IngestTable, TextEncoding, ingest_text,
};

use self::package::Package;
use self::xls::read_xls;
use self::xlsx::{Xlsx, read_xlsx};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodedText {
    pub text: String,
    pub decoding: Decoding,
}

pub fn decode_text(bytes: &[u8]) -> DecodedText {
    let found = |text: String, encoding| DecodedText {
        text,
        decoding: Decoding {
            encoding,
            fallback: false,
        },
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
            decoding: Decoding {
                encoding: TextEncoding::Windows1252,
                fallback: true,
            },
        },
    }
}

pub const INGEST_TYPES: [&str; 5] = [".csv", ".tsv", ".txt", ".xlsx", ".xls"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkbookError(String);

type Cells = BTreeMap<(usize, usize), String>;

struct BookSheet {
    name: String,
    cells: Cells,
}

impl fmt::Display for WorkbookError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "unreadable workbook: {}", self.0)
    }
}

impl std::error::Error for WorkbookError {}

fn sheet_rows(cells: &Cells, limits: TableLimits) -> (Vec<Vec<String>>, usize) {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut cut = 0usize;
    for (&(row, col), text) in cells {
        if text.is_empty() {
            continue;
        }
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
        line[col].clone_from(text);
    }
    let width = rows.iter().map(Vec::len).max().unwrap_or(0);
    for line in &mut rows {
        line.resize(width, String::new());
    }
    (rows, cut)
}

fn calamine_sheets(bytes: &[u8]) -> Result<Vec<BookSheet>, WorkbookError> {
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
        let (top, left) = range
            .start()
            .map_or((0, 0), |(row, col)| (row as usize, col as usize));
        let cells = range
            .used_cells()
            .map(|(row, col, cell)| ((top + row, left + col), cell_text::cell_text(cell)))
            .collect();
        sheets.push(BookSheet { name, cells });
    }
    Ok(sheets)
}

fn zip_sheets(bytes: &[u8]) -> Result<Vec<BookSheet>, WorkbookError> {
    let package = Package::open(bytes)?;
    if package.has("META-INF/manifest.xml") || package.has("objectdata.xml") {
        return ods::read_ods(&package);
    }
    if !package.has("[Content_Types].xml") {
        return Err(WorkbookError("unsupported zip file".into()));
    }
    match read_xlsx(&package)? {
        Xlsx::Read(sheets) => Ok(sheets),
        Xlsx::Binary => calamine_sheets(bytes),
    }
}

pub fn read_workbook(bytes: &[u8], limits: TableLimits) -> Result<Vec<IngestSheet>, WorkbookError> {
    let book = if is_zip(bytes) {
        zip_sheets(bytes)?
    } else if is_ole(bytes) {
        read_xls(bytes)?
    } else {
        calamine_sheets(bytes)?
    };
    Ok(book
        .into_iter()
        .filter_map(|sheet| {
            let (rows, cut) = sheet_rows(&sheet.cells, limits);
            (!rows.is_empty() || cut > 0).then_some(IngestSheet {
                name: sheet.name,
                rows,
                cut,
            })
        })
        .collect())
}
fn extension_of(name: &str) -> String {
    name.rfind('.')
        .map_or(String::new(), |dot| name[dot..].to_lowercase())
}

pub fn is_ingest_name(name: &str) -> bool {
    let extension = extension_of(name);
    extension.is_empty() || INGEST_TYPES.contains(&extension.as_str())
}

fn is_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x50, 0x4b, 0x03, 0x04])
}

fn is_ole(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0])
}

pub fn ingest_bytes(name: &str, bytes: &[u8]) -> Result<IngestTable, IngestFailure> {
    if bytes.len() > INGEST_LIMITS.file_bytes {
        return Err(IngestFailure::TooBig);
    }
    if extension_of(name) == ".xlsx" && !is_zip(bytes) {
        return Err(IngestFailure::Unreadable);
    }
    if !is_zip(bytes) && !is_ole(bytes) {
        let decoded = decode_text(bytes);
        return ingest_text(name, &decoded.text, Some(decoded.decoding));
    }
    let sheets =
        read_workbook(bytes, INGEST_LIMITS.table()).map_err(|_| IngestFailure::Unreadable)?;
    IngestTable {
        name: name.to_owned(),
        sheets,
        encoding: None,
        fallback: false,
        delimiter: None,
    }
    .finish()
}
