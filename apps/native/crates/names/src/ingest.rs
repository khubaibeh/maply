use crate::delimited::{Delimiter, TableLimits, detect_delimiter, read_table};
use crate::grid::{MAX_CELLS, MAX_COLUMNS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IngestLimits {
    pub file_bytes: usize,
    pub rows: usize,
    pub columns: usize,
}

impl IngestLimits {
    pub const fn table(self) -> TableLimits {
        TableLimits {
            rows: self.rows,
            columns: self.columns,
        }
    }
}

pub const INGEST_LIMITS: IngestLimits = IngestLimits {
    file_bytes: 20 * 1024 * 1024,
    rows: MAX_CELLS + 1,
    columns: MAX_COLUMNS,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum IngestFailure {
    TooBig,
    Type,
    Unreadable,
    Empty,
}

impl IngestFailure {
    pub const fn key(self) -> &'static str {
        match self {
            Self::TooBig => "too-big",
            Self::Type => "type",
            Self::Unreadable => "unreadable",
            Self::Empty => "empty",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TextEncoding {
    Utf8,
    Utf16Le,
    Utf16Be,
    Windows1252,
}

impl TextEncoding {
    pub const fn key(self) -> &'static str {
        match self {
            Self::Utf8 => "utf-8",
            Self::Utf16Le => "utf-16le",
            Self::Utf16Be => "utf-16be",
            Self::Windows1252 => "windows-1252",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Decoding {
    pub encoding: TextEncoding,
    pub fallback: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IngestSheet {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub cut: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IngestTable {
    pub name: String,
    pub sheets: Vec<IngestSheet>,
    pub encoding: Option<TextEncoding>,
    pub fallback: bool,
    pub delimiter: Option<Delimiter>,
}

impl IngestTable {
    pub fn finish(self) -> Result<Self, IngestFailure> {
        if self.sheets.is_empty() {
            Err(IngestFailure::Empty)
        } else {
            Ok(self)
        }
    }
}

pub fn ingest_text(
    name: &str,
    text: &str,
    decoding: Option<Decoding>,
) -> Result<IngestTable, IngestFailure> {
    let delimiter = detect_delimiter(text);
    let table = read_table(text, delimiter, INGEST_LIMITS.table());
    let sheets = if table.rows.is_empty() && table.cut == 0 {
        Vec::new()
    } else {
        vec![IngestSheet {
            name: name.to_owned(),
            rows: table.rows,
            cut: table.cut,
        }]
    };
    IngestTable {
        name: name.to_owned(),
        sheets,
        encoding: decoding.map(|decoding| decoding.encoding),
        fallback: decoding.is_some_and(|decoding| decoding.fallback),
        delimiter: Some(delimiter),
    }
    .finish()
}
