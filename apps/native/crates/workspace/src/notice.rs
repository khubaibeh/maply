use mappd_transfer::grid::GridNotice;

pub use mappd_store::error::DEMO_FAILED_TEXT;

pub fn grouped(count: usize) -> String {
    let digits = count.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (at, digit) in digits.chars().enumerate() {
        if at > 0 && (digits.len() - at).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

fn many(count: usize, one: &str, more: &str) -> String {
    if count == 1 {
        format!("1 {one}")
    } else {
        format!("{} {more}", grouped(count))
    }
}

pub fn repair_notice(count: usize) -> String {
    if count == 1 {
        "Fixed 1 point type that did not match its handles".to_owned()
    } else {
        format!(
            "Fixed {} point types that did not match their handles",
            grouped(count)
        )
    }
}

pub fn named_notice(count: usize) -> String {
    format!(
        "Named {}.",
        many(count, "shape that had no name", "shapes that had no name")
    )
}

pub fn grid_notice_text(notice: GridNotice) -> String {
    match notice {
        GridNotice::Unreadable => "The name grid could not be read, so it was reset.".to_owned(),
        GridNotice::RowsCut(count) => {
            format!("Cut {} past the grid limit.", many(count, "row", "rows"))
        }
        GridNotice::ColumnsCut(count) => format!(
            "Cut {} past the grid limit.",
            many(count, "column", "columns")
        ),
        GridNotice::CellsCut(count) => format!(
            "Dropped {} outside the grid columns.",
            many(count, "cell", "cells")
        ),
        GridNotice::KeysCleaned(count) => {
            format!("Trimmed {} in the name grid.", many(count, "key", "keys"))
        }
    }
}

pub fn load_notes(named: usize, notices: &[GridNotice]) -> Vec<String> {
    (named > 0)
        .then(|| named_notice(named))
        .into_iter()
        .chain(notices.iter().copied().map(grid_notice_text))
        .collect()
}

pub fn load_notice(repaired: usize, notes: &[String]) -> Option<String> {
    let all: Vec<String> = (repaired > 0)
        .then(|| repair_notice(repaired))
        .into_iter()
        .chain(notes.iter().cloned())
        .collect();
    (!all.is_empty()).then(|| all.join(" "))
}
