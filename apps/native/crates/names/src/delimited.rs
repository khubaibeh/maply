use std::ops::ControlFlow;

use crate::grid::{MAX_CELLS, MAX_COLUMNS};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Delimiter {
    Comma,
    Tab,
    Semicolon,
}

impl Delimiter {
    pub const ALL: [Self; 3] = [Self::Comma, Self::Tab, Self::Semicolon];

    pub const fn as_char(self) -> char {
        match self {
            Self::Comma => ',',
            Self::Tab => '\t',
            Self::Semicolon => ';',
        }
    }

    const fn byte(self) -> u8 {
        self.as_char() as u8
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum DelimitedProblem {
    Columns,
    Cells,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FormulaGuard {
    Off,
    On,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum LineEnd {
    Lf,
    CrLf,
}

impl LineEnd {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Lf => "\n",
            Self::CrLf => "\r\n",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TableLimits {
    pub rows: usize,
    pub columns: usize,
}

pub const TEXT_LIMITS: TableLimits = TableLimits {
    rows: MAX_CELLS + 1,
    columns: MAX_COLUMNS,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Table {
    pub rows: Vec<Vec<String>>,
    pub cut: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextTable {
    pub delimiter: Delimiter,
    pub table: Table,
}

const SAMPLE_RECORDS: usize = 10;

fn strip_bom(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

fn record_counts(text: &str) -> Vec<[usize; 3]> {
    let bytes = text.as_bytes();
    let mut counts = Vec::new();
    let mut current = [0; 3];
    let mut quoted = false;
    let mut start = true;
    let mut blank = true;
    let mut i = 0;
    while i < bytes.len() && counts.len() < SAMPLE_RECORDS {
        let byte = bytes[i];
        i += 1;
        if quoted {
            if byte == b'"' {
                if bytes.get(i) == Some(&b'"') {
                    i += 1;
                } else {
                    quoted = false;
                }
            }
            continue;
        }
        if byte == b'\r' || byte == b'\n' {
            if byte == b'\r' && bytes.get(i) == Some(&b'\n') {
                i += 1;
            }
            if !blank {
                counts.push(current);
            }
            current = [0; 3];
            start = true;
            blank = true;
            continue;
        }
        blank = false;
        if byte == b'"' && start {
            quoted = true;
            start = false;
            continue;
        }
        match Delimiter::ALL.iter().position(|d| d.byte() == byte) {
            Some(at) => {
                current[at] += 1;
                start = true;
            }
            None => start = false,
        }
    }
    if !blank && counts.len() < SAMPLE_RECORDS {
        counts.push(current);
    }
    counts
}

fn mode_of(values: impl Iterator<Item = usize>) -> (usize, usize) {
    let mut seen: Vec<(usize, usize)> = Vec::new();
    let (mut value, mut hits) = (0, 0);
    for n in values {
        let next = match seen.iter_mut().find(|(seen_value, _)| *seen_value == n) {
            Some((_, count)) => {
                *count += 1;
                *count
            }
            None => {
                seen.push((n, 1));
                1
            }
        };
        if next > hits || (next == hits && n > value) {
            value = n;
            hits = next;
        }
    }
    (value, hits)
}

pub fn detect_delimiter(text: &str) -> Delimiter {
    let counts = record_counts(strip_bom(text));
    let mut best = Delimiter::Comma;
    let (mut best_hits, mut best_value) = (0, 0);
    for (at, delimiter) in Delimiter::ALL.into_iter().enumerate() {
        let (value, hits) = mode_of(counts.iter().map(|record| record[at]));
        if value == 0 {
            continue;
        }
        if hits > best_hits || (hits == best_hits && value > best_value) {
            best = delimiter;
            best_hits = hits;
            best_value = value;
        }
    }
    best
}

fn run_end(bytes: &[u8], from: usize, stop: impl Fn(u8) -> bool) -> usize {
    bytes[from..]
        .iter()
        .position(|byte| stop(*byte))
        .map_or(bytes.len(), |at| from + at)
}

fn scan_records(
    raw: &str,
    delimiter: Delimiter,
    mut visit: impl FnMut(Vec<String>) -> ControlFlow<()>,
) {
    let text = strip_bom(raw);
    let bytes = text.as_bytes();
    let split = delimiter.byte();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut closed = false;
    let mut open_at = 0;
    let mut i = 0;
    loop {
        if i == bytes.len() {
            if !quoted {
                break;
            }
            quoted = false;
            cell = "\"".to_owned();
            i = open_at + 1;
            continue;
        }
        let byte = bytes[i];
        if quoted {
            match byte {
                b'"' if bytes.get(i + 1) == Some(&b'"') => {
                    cell.push('"');
                    i += 2;
                }
                b'"' => {
                    quoted = false;
                    closed = true;
                    i += 1;
                }
                b'\r' => {
                    cell.push('\n');
                    i += if bytes.get(i + 1) == Some(&b'\n') {
                        2
                    } else {
                        1
                    };
                }
                _ => {
                    let end = run_end(bytes, i, |b| b == b'"' || b == b'\r');
                    cell.push_str(&text[i..end]);
                    i = end;
                }
            }
            continue;
        }
        if byte == split {
            row.push(std::mem::take(&mut cell));
            closed = false;
            i += 1;
            continue;
        }
        if byte == b'\n' || byte == b'\r' {
            row.push(std::mem::take(&mut cell));
            closed = false;
            if visit(std::mem::take(&mut row)).is_break() {
                return;
            }
            i += if byte == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
                2
            } else {
                1
            };
            continue;
        }
        if byte == b'"' && cell.is_empty() && !closed {
            quoted = true;
            open_at = i;
            i += 1;
            continue;
        }
        let end = run_end(bytes, i + 1, |b| {
            b == split || b == b'\n' || b == b'\r' || b == b'"'
        });
        cell.push_str(&text[i..end]);
        i = end;
    }
    if !cell.is_empty() || closed || !row.is_empty() {
        row.push(cell);
        let _ = visit(row);
    }
}

pub fn parse_delimited(
    raw: &str,
    delimiter: Delimiter,
) -> Result<Vec<Vec<String>>, DelimitedProblem> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut cells = 0;
    let mut width = 0;
    let mut problem = None;
    scan_records(raw, delimiter, |row| {
        if row.len() > MAX_COLUMNS {
            problem = Some(DelimitedProblem::Columns);
        } else {
            cells += row.len();
            if cells > MAX_CELLS {
                problem = Some(DelimitedProblem::Cells);
            }
        }
        if problem.is_some() {
            return ControlFlow::Break(());
        }
        width = width.max(row.len());
        rows.push(row);
        ControlFlow::Continue(())
    });
    if let Some(problem) = problem {
        return Err(problem);
    }
    if rows.len() * width > MAX_CELLS {
        return Err(DelimitedProblem::Cells);
    }
    for row in &mut rows {
        row.resize(width, String::new());
    }
    Ok(rows)
}

fn filled(cells: &[String]) -> usize {
    cells.iter().filter(|cell| !cell.is_empty()).count()
}

pub fn read_table(raw: &str, delimiter: Delimiter, limits: TableLimits) -> Table {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut cut = 0;
    scan_records(raw, delimiter, |mut row| {
        if rows.len() >= limits.rows {
            cut += filled(&row);
            return ControlFlow::Continue(());
        }
        if row.len() > limits.columns {
            cut += filled(&row[limits.columns..]);
            row.truncate(limits.columns);
        }
        rows.push(row);
        ControlFlow::Continue(())
    });
    square_rows(&mut rows);
    Table { rows, cut }
}

fn square_rows(rows: &mut Vec<Vec<String>>) {
    let width = rows
        .iter()
        .map(|row| {
            row.iter()
                .rposition(|cell| !cell.is_empty())
                .map_or(0, |last| last + 1)
        })
        .max()
        .unwrap_or(0);
    let end = rows
        .iter()
        .rposition(|row| filled(row) > 0)
        .map_or(0, |last| last + 1);
    rows.truncate(end);
    for row in rows {
        row.resize(width, String::new());
    }
}

pub fn read_text(text: &str) -> Option<TextTable> {
    let delimiter = detect_delimiter(text);
    let table = read_table(text, delimiter, TEXT_LIMITS);
    if table.rows.is_empty() && table.cut == 0 {
        None
    } else {
        Some(TextTable { delimiter, table })
    }
}

pub fn encode_cell(value: &str, delimiter: Delimiter, guard: FormulaGuard) -> String {
    let guarded = guard == FormulaGuard::On && value.starts_with(['=', '+', '-', '@', '\t', '\r']);
    let safe = if guarded {
        format!("'{value}")
    } else {
        value.to_owned()
    };
    if safe.contains(delimiter.as_char()) || safe.contains(['"', '\n', '\r']) {
        format!("\"{}\"", safe.replace('"', "\"\""))
    } else {
        safe
    }
}

pub fn encode_rows<R, S>(
    rows: &[R],
    delimiter: Delimiter,
    guard: FormulaGuard,
    end: LineEnd,
) -> String
where
    R: AsRef<[S]>,
    S: AsRef<str>,
{
    let split = delimiter.as_char().to_string();
    rows.iter()
        .map(|row| {
            row.as_ref()
                .iter()
                .map(|value| encode_cell(value.as_ref(), delimiter, guard))
                .collect::<Vec<_>>()
                .join(&split)
        })
        .collect::<Vec<_>>()
        .join(end.as_str())
}

pub fn to_tsv<R, S>(rows: &[R]) -> String
where
    R: AsRef<[S]>,
    S: AsRef<str>,
{
    encode_rows(rows, Delimiter::Tab, FormulaGuard::Off, LineEnd::Lf)
}

fn split_lines(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut lines = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\r' => {
                lines.push(&text[start..i]);
                i += if bytes.get(i + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                start = i;
            }
            b'\n' => {
                lines.push(&text[start..i]);
                i += 1;
                start = i;
            }
            _ => i += 1,
        }
    }
    lines.push(&text[start..]);
    lines
}

pub fn from_tsv(text: &str) -> Vec<Vec<String>> {
    let trimmed = text
        .strip_suffix("\r\n")
        .or_else(|| text.strip_suffix('\n'))
        .unwrap_or(text);
    parse_delimited(trimmed, Delimiter::Tab).unwrap_or_else(|_| {
        split_lines(trimmed)
            .into_iter()
            .map(|line| line.split('\t').map(str::to_owned).collect())
            .collect()
    })
}

pub fn csv_file<R, S>(rows: &[R]) -> String
where
    R: AsRef<[S]>,
    S: AsRef<str>,
{
    format!(
        "\u{feff}{}\r\n",
        encode_rows(rows, Delimiter::Comma, FormulaGuard::On, LineEnd::CrLf)
    )
}
