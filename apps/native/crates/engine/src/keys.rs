use std::cmp::Ordering;
use std::collections::HashSet;

use mappd_model::doc::{ElementId, NameGrid};
use mappd_model::engine::{GridFilter, GridQuery, KeyPair, RowStatus, SortDir};
use mappd_names::names::{NameIssues, TakenNames, clean_name};
use mappd_names::reading::{Rect as Placed, reading_order};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::document::Document;
use crate::names::{Names, bindable};
use crate::shape::shape_rect;

pub const KEY_OPTIONS: usize = 8;
pub const ASSIGN_LABEL: &str = "Assign keys";

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KeyList {
    pub keys: Vec<String>,
    pub lower: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KeyPlan {
    pub pairs: Vec<KeyPair>,
    pub shapes: usize,
    pub skipped: usize,
    pub left: usize,
    pub keys: usize,
}

pub fn is_free_key(names: &Names, key: &str) -> bool {
    !key.is_empty() && names.bound(key) == 0 && !NameIssues::of(key).has_error()
}

fn key_of(row: &[String]) -> &str {
    row.first().map_or("", String::as_str)
}

pub fn free_keys_in(
    grid: &NameGrid,
    names: &Names,
    order: Option<&[usize]>,
    start: usize,
) -> KeyList {
    let count = order.map_or(grid.rows.len(), <[usize]>::len);
    let mut seen = HashSet::new();
    let mut list = KeyList::default();
    for i in start..count {
        let row = order.map_or(i, |order| order[i]);
        let key = key_of(&grid.rows[row]);
        if seen.contains(key) || !is_free_key(names, key) {
            continue;
        }
        seen.insert(key);
        list.keys.push(key.to_owned());
        list.lower.push(key.to_lowercase());
    }
    list
}

#[derive(Clone, Copy)]
struct Ranked {
    score: u8,
    length: usize,
    at: usize,
}

fn before(a: Ranked, b: Ranked) -> bool {
    if a.score != b.score {
        a.score < b.score
    } else if a.length != b.length {
        a.length < b.length
    } else {
        a.at < b.at
    }
}

pub fn rank_keys(
    list: &KeyList,
    draft: &str,
    taken: impl Fn(&str) -> bool,
    limit: usize,
) -> Vec<String> {
    let query = clean_name(draft).to_lowercase();
    let mut top: Vec<Ranked> = Vec::new();
    for (at, text) in list.lower.iter().enumerate() {
        let score = if query.is_empty() {
            2
        } else if *text == query {
            0
        } else if text.starts_with(&query) {
            1
        } else if text.contains(&query) {
            2
        } else {
            continue;
        };
        let length = if query.is_empty() {
            0
        } else {
            text.encode_utf16().count()
        };
        let item = Ranked { score, length, at };
        if top.len() == limit && top.last().is_none_or(|last| !before(item, *last)) {
            continue;
        }
        if taken(&list.keys[at]) {
            continue;
        }
        let spot = top.partition_point(|other| !before(item, *other));
        top.insert(spot, item);
        top.truncate(limit);
    }
    top.into_iter()
        .map(|item| list.keys[item.at].clone())
        .collect()
}

pub fn plan_keys(document: &Document, ids: &[ElementId], list: &KeyList) -> KeyPlan {
    let bindable_ids: Vec<&ElementId> = ids
        .iter()
        .filter(|id| document.get(id).is_some_and(|e| bindable(e)))
        .collect();
    let own: HashSet<ElementId> = bindable_ids.iter().map(|id| (*id).clone()).collect();
    let taken = document.names().besides(&own);
    let usable: Vec<&String> = list.keys.iter().filter(|key| !taken.has(key)).collect();
    let ordered = reading_order(bindable_ids.iter().filter_map(|id| {
        let rect = shape_rect(&document.get(id)?.shape);
        Some((
            *id,
            Placed {
                x: rect.x0,
                y: rect.y0,
                width: rect.width(),
                height: rect.height(),
            },
        ))
    }));
    let pairs = ordered
        .iter()
        .zip(&usable)
        .map(|(id, name)| KeyPair {
            id: (*id).clone(),
            name: (*name).clone(),
        })
        .collect();
    KeyPlan {
        pairs,
        shapes: bindable_ids.len(),
        skipped: ids.len() - bindable_ids.len(),
        left: ordered.len().saturating_sub(usable.len()),
        keys: usable.len(),
    }
}

fn plain(query: &GridQuery) -> bool {
    query.search.is_empty() && query.filter == GridFilter::All && query.sort.is_none()
}

fn status_filter(filter: GridFilter) -> Option<RowStatus> {
    match filter {
        GridFilter::Missing => Some(RowStatus::Missing),
        GridFilter::Bound => Some(RowStatus::Bound),
        GridFilter::Conflict => Some(RowStatus::Conflict),
        GridFilter::All | GridFilter::Issues => None,
    }
}

fn digits(chars: &[char], from: usize) -> usize {
    chars[from..]
        .iter()
        .take_while(|c| c.is_ascii_digit())
        .count()
}

fn folded(text: &str) -> Vec<char> {
    text.to_lowercase()
        .nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect()
}

pub fn natural(a: &str, b: &str) -> Ordering {
    let a = folded(a);
    let b = folded(b);
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        let (da, db) = (digits(&a, i), digits(&b, j));
        if da > 0 && db > 0 {
            let left: String = a[i..i + da].iter().collect();
            let right: String = b[j..j + db].iter().collect();
            let left = left.trim_start_matches('0');
            let right = right.trim_start_matches('0');
            let order = left.len().cmp(&right.len()).then_with(|| left.cmp(right));
            if order != Ordering::Equal {
                return order;
            }
            i += da;
            j += db;
            continue;
        }
        let order = a[i].cmp(&b[j]);
        if order != Ordering::Equal {
            return order;
        }
        i += 1;
        j += 1;
    }
    (a.len() - i).cmp(&(b.len() - j))
}

pub fn grid_order(grid: &NameGrid, names: &Names, query: &GridQuery) -> Option<Vec<usize>> {
    if plain(query) {
        return None;
    }
    let search = query.search.to_lowercase();
    let status = status_filter(query.filter);
    let mut order: Vec<usize> = grid
        .rows
        .iter()
        .enumerate()
        .filter(|(_, row)| {
            let key = key_of(row);
            if query.filter == GridFilter::Issues && !names.row_has_error(key) {
                return false;
            }
            if status.is_some_and(|status| names.row_status(key) != status) {
                return false;
            }
            search.is_empty() || row.iter().any(|cell| cell.to_lowercase().contains(&search))
        })
        .map(|(r, _)| r)
        .collect();
    let Some((col, dir)) = query.sort else {
        return Some(order);
    };
    if col >= grid.headers.len() {
        return Some(order);
    }
    let cell = |r: usize| grid.rows[r].get(col).map_or("", String::as_str);
    order.sort_by(|&a, &b| {
        let (left, right) = (cell(a), cell(b));
        if left.is_empty() || right.is_empty() {
            return match (left.is_empty(), right.is_empty()) {
                (true, true) => a.cmp(&b),
                (true, false) => Ordering::Greater,
                _ => Ordering::Less,
            };
        }
        let order = natural(left, right);
        let order = if dir == SortDir::Asc {
            order
        } else {
            order.reverse()
        };
        order.then_with(|| a.cmp(&b))
    });
    Some(order)
}
