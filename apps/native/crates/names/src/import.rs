use std::collections::HashMap;

use crate::grid::{KEY_HEADER, NameGrid};
use crate::names::{NameIssues, clean_name};
use crate::text::{en_count, js_trim, many};

pub const HEADER_WORDS: [&str; 5] = ["name", "id", "key", "code", "label"];

pub const PREVIEW_ROWS: usize = 50;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ImportMode {
    Replace,
    Merge,
}

impl ImportMode {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Replace => "Import names",
            Self::Merge => "Merge names",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FirstRow {
    Header,
    Data,
}

fn header_key(value: &str) -> String {
    js_trim(value).to_lowercase()
}

fn is_header_word(value: &str) -> bool {
    HEADER_WORDS.contains(&header_key(value).as_str())
}

fn digits(text: &str) -> usize {
    text.bytes().take_while(u8::is_ascii_digit).count()
}

fn is_number(value: &str) -> bool {
    let text = js_trim(value);
    let text = text.strip_prefix(['-', '+']).unwrap_or(text);
    let whole = digits(text);
    let mut rest = &text[whole..];
    if let Some(after) = rest.strip_prefix(['.', ',']) {
        let fraction = digits(after);
        if fraction > 0 {
            rest = &after[fraction..];
        } else if whole == 0 {
            return false;
        }
    } else if whole == 0 {
        return false;
    }
    if let Some(after) = rest.strip_prefix(['e', 'E']) {
        let after = after.strip_prefix(['-', '+']).unwrap_or(after);
        let power = digits(after);
        return power > 0 && power == after.len();
    }
    rest.is_empty()
}

fn cell(row: &[String], col: usize) -> &str {
    row.get(col).map_or("", String::as_str)
}

pub fn guess_first_row(rows: &[Vec<String>]) -> FirstRow {
    let Some(first) = rows.first() else {
        return FirstRow::Data;
    };
    if first.iter().any(|value| is_header_word(value)) {
        return FirstRow::Header;
    }
    let sample = &rows[1..rows.len().min(1 + PREVIEW_ROWS)];
    let typed_column = first.iter().enumerate().any(|(col, head)| {
        let head = js_trim(head);
        if head.is_empty() || is_number(head) {
            return false;
        }
        let values = sample
            .iter()
            .map(|row| js_trim(cell(row, col)))
            .filter(|value| !value.is_empty());
        let (numbers, texts) = values.fold((0, 0), |(numbers, texts), value| {
            if is_number(value) {
                (numbers + 1, texts)
            } else {
                (numbers, texts + 1)
            }
        });
        numbers > 0 && texts == 0
    });
    if typed_column {
        FirstRow::Header
    } else {
        FirstRow::Data
    }
}

pub fn guess_key_column(
    rows: &[Vec<String>],
    first_row: FirstRow,
    is_name: impl Fn(&str) -> bool,
) -> usize {
    let Some(first) = rows.first() else { return 0 };
    if first_row == FirstRow::Header {
        let named = HEADER_WORDS
            .iter()
            .find_map(|word| first.iter().position(|value| header_key(value) == *word));
        if let Some(col) = named {
            return col;
        }
    }
    let body = if first_row == FirstRow::Header {
        &rows[1..]
    } else {
        rows
    };
    let mut best = 0;
    let mut best_hits = 0;
    for col in 0..first.len() {
        let hits = body
            .iter()
            .filter(|row| {
                row.get(col)
                    .is_some_and(|value| is_name(&clean_name(value)))
            })
            .count();
        if hits > best_hits {
            best = col;
            best_hits = hits;
        }
    }
    best
}

pub fn generated_header(col: usize) -> String {
    if col == 0 {
        KEY_HEADER.to_owned()
    } else {
        format!("column_{}", col + 1)
    }
}

fn key_first(row: &[String], key_col: usize) -> Vec<String> {
    if key_col == 0 || key_col >= row.len() {
        return row.to_vec();
    }
    let mut out = Vec::with_capacity(row.len());
    out.push(row[key_col].clone());
    out.extend(
        row.iter()
            .enumerate()
            .filter(|(col, _)| *col != key_col)
            .map(|(_, value)| value.clone()),
    );
    out
}

pub fn incoming_grid(rows: &[Vec<String>], first_row: FirstRow, key_col: usize) -> NameGrid {
    let width = rows.first().map_or(1, Vec::len);
    let (headers, body) = match (first_row, rows.split_first()) {
        (FirstRow::Header, Some((head, body))) => {
            let named: Vec<String> = head
                .iter()
                .enumerate()
                .map(|(col, value)| {
                    if js_trim(value).is_empty() {
                        generated_header(col)
                    } else {
                        value.clone()
                    }
                })
                .collect();
            (key_first(&named, key_col), body)
        }
        (FirstRow::Header, None) => (vec![generated_header(0)], rows),
        (FirstRow::Data, _) => ((0..width).map(generated_header).collect(), rows),
    };
    let rows = body
        .iter()
        .map(|row| {
            let mut out = key_first(row, key_col);
            match out.first_mut() {
                Some(key) => *key = clean_name(key),
                None => out.push(String::new()),
            }
            out
        })
        .collect();
    NameGrid { headers, rows }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct KeyStats {
    pub rows: usize,
    pub matched: usize,
    pub duplicates: usize,
    pub blank: usize,
    pub key_errors: usize,
}

pub fn key_stats(grid: &NameGrid, is_name: impl Fn(&str) -> bool) -> KeyStats {
    let mut seen: HashMap<&str, usize> = HashMap::new();
    let mut stats = KeyStats {
        rows: grid.rows.len(),
        ..KeyStats::default()
    };
    for row in &grid.rows {
        let key = cell(row, 0);
        if key.is_empty() {
            stats.blank += 1;
            continue;
        }
        *seen.entry(key).or_default() += 1;
        if is_name(key) {
            stats.matched += 1;
        }
        if NameIssues::of(key).has_error() {
            stats.key_errors += 1;
        }
    }
    stats.duplicates = seen.values().filter(|count| **count > 1).sum();
    stats
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MergeResult {
    pub grid: NameGrid,
    pub updated: usize,
    pub added: usize,
    pub new_columns: usize,
}

pub fn merge_grid(current: &NameGrid, incoming: &NameGrid) -> MergeResult {
    let mut headers = current.headers.clone();
    let mut by_header: HashMap<String, usize> = HashMap::new();
    for (col, header) in headers.iter().enumerate().skip(1) {
        by_header.entry(header_key(header)).or_insert(col);
    }
    let mut target = vec![0];
    for header in incoming.headers.iter().skip(1) {
        let at = *by_header.entry(header_key(header)).or_insert_with(|| {
            headers.push(header.clone());
            headers.len() - 1
        });
        target.push(at);
    }
    let width = headers.len();
    let mut rows: Vec<Vec<String>> = current
        .rows
        .iter()
        .map(|row| {
            let mut out = row.clone();
            out.resize(width, String::new());
            out
        })
        .collect();
    let mut row_of: HashMap<&str, usize> =
        HashMap::with_capacity(current.rows.len() + incoming.rows.len());
    for (at, row) in current.rows.iter().enumerate() {
        let key = cell(row, 0);
        if !key.is_empty() {
            row_of.entry(key).or_insert(at);
        }
    }
    let mut used = vec![false; current.rows.len() + incoming.rows.len()];
    let (mut updated, mut added) = (0, 0);
    for row in &incoming.rows {
        let key = cell(row, 0);
        let at = if key.is_empty() {
            None
        } else {
            row_of.get(key).copied()
        };
        if let Some(at) = at.filter(|at| !used[*at]) {
            used[at] = true;
            for (col, to) in target.iter().enumerate().skip(1) {
                cell(row, col).clone_into(&mut rows[at][*to]);
            }
            updated += 1;
            continue;
        }
        let mut next = vec![String::new(); width];
        for (col, to) in target.iter().enumerate() {
            next[*to] = cell(row, col).to_owned();
        }
        if !key.is_empty() && at.is_none() {
            row_of.insert(key, rows.len());
        }
        used[rows.len()] = true;
        rows.push(next);
        added += 1;
    }
    let new_columns = width - current.headers.len();
    MergeResult {
        grid: NameGrid { headers, rows },
        updated,
        added,
        new_columns,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImportChoice {
    pub first_row: Option<FirstRow>,
    pub key_col: Option<usize>,
    pub mode: ImportMode,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportPlan {
    pub first_row: FirstRow,
    pub key_col: usize,
    pub columns: Vec<String>,
    pub incoming: NameGrid,
    pub cut: usize,
    merged: Option<MergeResult>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Mark {
    Plain,
    Bad,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StatLine {
    pub label: &'static str,
    pub value: usize,
    pub mark: Mark,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImportReport {
    pub mode: ImportMode,
    pub keys: KeyStats,
    pub cut: usize,
    pub dropped: usize,
    pub updated: usize,
    pub added: usize,
    pub new_columns: usize,
}

fn column_label(rows: &[Vec<String>], first_row: FirstRow, col: usize) -> String {
    let head = match first_row {
        FirstRow::Header => rows.first().map_or("", |row| js_trim(cell(row, col))),
        FirstRow::Data => "",
    };
    if head.is_empty() {
        format!("Column {}", col + 1)
    } else {
        format!("{head} (column {})", col + 1)
    }
}

impl ImportPlan {
    pub fn new(
        rows: &[Vec<String>],
        cut: usize,
        current: &NameGrid,
        is_name: impl Fn(&str) -> bool,
        choice: ImportChoice,
    ) -> Self {
        let width = rows.first().map_or(1, Vec::len);
        let first_row = choice.first_row.unwrap_or_else(|| guess_first_row(rows));
        let key_col = match choice.key_col {
            Some(col) if col < width => col,
            _ => guess_key_column(rows, first_row, is_name),
        };
        let incoming = incoming_grid(rows, first_row, key_col);
        let columns = (0..width)
            .map(|col| column_label(rows, first_row, col))
            .collect();
        let merged = match choice.mode {
            ImportMode::Replace => None,
            ImportMode::Merge => Some(merge_grid(current, &incoming)),
        };
        Self {
            first_row,
            key_col,
            columns,
            incoming,
            cut,
            merged,
        }
    }

    pub const fn mode(&self) -> ImportMode {
        if self.merged.is_some() {
            ImportMode::Merge
        } else {
            ImportMode::Replace
        }
    }

    pub fn result(&self) -> &NameGrid {
        self.merged
            .as_ref()
            .map_or(&self.incoming, |merged| &merged.grid)
    }

    pub fn into_result(self) -> NameGrid {
        self.merged.map_or(self.incoming, |merged| merged.grid)
    }

    pub fn preview_rows(&self) -> &[Vec<String>] {
        &self.incoming.rows[..self.incoming.rows.len().min(PREVIEW_ROWS)]
    }

    pub fn applied(&self) -> ImportApplied {
        ImportApplied::Applied {
            rows: self.incoming.rows.len(),
            mode: self.mode(),
        }
    }

    pub fn report(&self, is_name: impl Fn(&str) -> bool) -> ImportReport {
        let (updated, added, new_columns) = match &self.merged {
            Some(merged) => (merged.updated, merged.added, merged.new_columns),
            None => (0, self.incoming.rows.len(), 0),
        };
        ImportReport {
            mode: self.mode(),
            keys: key_stats(&self.incoming, is_name),
            cut: self.cut,
            dropped: self.result().dropped_by_limits(),
            updated,
            added,
            new_columns,
        }
    }
}

fn line(label: &'static str, value: usize, mark: Mark) -> StatLine {
    StatLine { label, value, mark }
}

fn bad_if_any(value: usize) -> Mark {
    if value > 0 { Mark::Bad } else { Mark::Plain }
}

impl ImportReport {
    pub fn lines(&self) -> Vec<StatLine> {
        let keys = self.keys;
        let lost = self.cut + self.dropped;
        let mut lines = vec![
            line("Rows", keys.rows, Mark::Plain),
            line("Keys that match elements", keys.matched, Mark::Plain),
            line(
                "Duplicate keys",
                keys.duplicates,
                bad_if_any(keys.duplicates),
            ),
            line("Blank keys", keys.blank, bad_if_any(keys.blank)),
            line(
                "Keys with errors",
                keys.key_errors,
                bad_if_any(keys.key_errors),
            ),
            line("Cells cut by the limits", lost, bad_if_any(lost)),
        ];
        if self.mode == ImportMode::Merge {
            lines.extend([
                line("Rows updated", self.updated, Mark::Plain),
                line("Rows added", self.added, Mark::Plain),
                line("Columns added", self.new_columns, Mark::Plain),
            ]);
        }
        lines
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ImportApplied {
    Applied { rows: usize, mode: ImportMode },
    Stale,
}

impl ImportApplied {
    pub fn text(self) -> String {
        match self {
            Self::Stale => "The import is out of date. Pick the file again.".to_owned(),
            Self::Applied { rows, mode } => {
                let verb = match mode {
                    ImportMode::Replace => "Imported",
                    ImportMode::Merge => "Merged",
                };
                format!(
                    "{verb} {} {}.",
                    en_count(rows),
                    if rows == 1 { "row" } else { "rows" }
                )
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ImportFailure {
    TooBig,
    Type,
    Unreadable,
    Empty,
}

impl ImportFailure {
    pub const fn text(self) -> &'static str {
        match self {
            Self::TooBig => "That file is over 20 MB.",
            Self::Type => "Pick a .csv, .tsv, .txt, .xlsx or .xls file.",
            Self::Unreadable => "That file could not be read.",
            Self::Empty => "That file has no rows.",
        }
    }
}

pub fn preview_footer(shown: usize, rows: usize) -> String {
    format!("Showing the first {shown} of {} rows.", en_count(rows))
}

pub fn applying_text(mode: ImportMode, rows: usize) -> String {
    let verb = match mode {
        ImportMode::Replace => "Replacing",
        ImportMode::Merge => "Merging",
    };
    format!("{verb} {}…", many(rows, "row", "rows"))
}
