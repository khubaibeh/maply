use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt;
use std::hash::BuildHasher;

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::text::{cut_utf16, is_js_space, js_trim, utf16_len};

pub const NAME_LIMIT: usize = 256;

pub const RESERVED_PREFIX: &str = "mappd-";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ElementKind {
    Rect,
    Circle,
    Path,
    Text,
    Image,
}

impl ElementKind {
    pub const fn prefix(self) -> &'static str {
        match self {
            Self::Rect => "rect",
            Self::Circle => "circle",
            Self::Path => "path",
            Self::Text => "txt",
            Self::Image => "img",
        }
    }

    pub fn default_name(self) -> String {
        format!("{}_1", self.prefix())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum IssueLevel {
    Error,
    Note,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum NameIssue {
    Empty,
    Spaces,
    Reserved,
    StartsWithNumber,
    StartsWithHyphen,
    InvalidSymbols,
    Duplicate,
}

impl NameIssue {
    const ALL: [Self; 7] = [
        Self::Empty,
        Self::Spaces,
        Self::Reserved,
        Self::StartsWithNumber,
        Self::StartsWithHyphen,
        Self::InvalidSymbols,
        Self::Duplicate,
    ];

    pub const fn level(self) -> IssueLevel {
        match self {
            Self::Empty | Self::Spaces | Self::Duplicate | Self::Reserved => IssueLevel::Error,
            Self::StartsWithNumber | Self::StartsWithHyphen | Self::InvalidSymbols => {
                IssueLevel::Note
            }
        }
    }

    pub const fn key(self) -> &'static str {
        match self {
            Self::Empty => "empty",
            Self::Spaces => "spaces",
            Self::Reserved => "reserved",
            Self::StartsWithNumber => "starts-with-number",
            Self::StartsWithHyphen => "starts-with-hyphen",
            Self::InvalidSymbols => "invalid-symbols",
            Self::Duplicate => "duplicate",
        }
    }

    const fn bit(self) -> u8 {
        1 << self as u8
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
pub struct NameIssues(u8);

impl NameIssues {
    pub const NONE: Self = Self(0);

    pub fn of(name: &str) -> Self {
        if name.is_empty() {
            return Self::NONE.with(NameIssue::Empty);
        }
        let mut issues = Self::NONE;
        if name.chars().any(is_js_space) {
            issues = issues.with(NameIssue::Spaces);
        }
        if name.starts_with(RESERVED_PREFIX) {
            issues = issues.with(NameIssue::Reserved);
        }
        if name.as_bytes()[0].is_ascii_digit() {
            issues = issues.with(NameIssue::StartsWithNumber);
        }
        if name.starts_with('-') {
            issues = issues.with(NameIssue::StartsWithHyphen);
        }
        if name
            .chars()
            .any(|c| !(c.is_ascii_alphanumeric() || c == '_' || c == '-' || is_js_space(c)))
        {
            issues = issues.with(NameIssue::InvalidSymbols);
        }
        issues
    }

    pub const fn with_duplicate(self) -> Self {
        self.with(NameIssue::Duplicate)
    }

    pub fn has_error(self) -> bool {
        self.iter().any(|issue| issue.level() == IssueLevel::Error)
    }

    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub const fn contains(self, issue: NameIssue) -> bool {
        self.0 & issue.bit() != 0
    }

    pub fn iter(self) -> impl Iterator<Item = NameIssue> {
        NameIssue::ALL
            .into_iter()
            .filter(move |issue| self.contains(*issue))
    }

    const fn with(self, issue: NameIssue) -> Self {
        Self(self.0 | issue.bit())
    }
}

impl fmt::Debug for NameIssues {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_list().entries(self.iter()).finish()
    }
}

fn is_control(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}')
}

pub fn clean_name(raw: &str) -> String {
    let kept: String = raw.chars().filter(|c| !is_control(*c)).collect();
    let kept = js_trim(&kept);
    if utf16_len(kept) <= NAME_LIMIT {
        kept.to_owned()
    } else {
        cut_utf16(kept, NAME_LIMIT)
            .trim_end_matches(is_js_space)
            .to_owned()
    }
}

fn is_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

pub fn sanitize_name(raw: &str, fallback: &str) -> String {
    let mut joined = String::new();
    let mut in_run = false;
    for c in clean_name(raw).nfkd().filter(|c| !is_combining_mark(*c)) {
        if is_name_char(c) {
            joined.push(c);
            in_run = false;
        } else if !in_run {
            joined.push('-');
            in_run = true;
        }
    }
    let trimmed = joined.trim_matches('-');
    let mut name = if trimmed.starts_with(|c: char| c.is_ascii_digit())
        || trimmed.starts_with(RESERVED_PREFIX)
    {
        format!("_{trimmed}")
    } else {
        trimmed.to_owned()
    };
    name.truncate(NAME_LIMIT);
    if name.is_empty() {
        fallback.to_owned()
    } else {
        name
    }
}

pub trait TakenNames {
    fn has(&self, name: &str) -> bool;
}

impl<S: BuildHasher> TakenNames for HashSet<String, S> {
    fn has(&self, name: &str) -> bool {
        self.contains(name)
    }
}

impl TakenNames for BTreeSet<String> {
    fn has(&self, name: &str) -> bool {
        self.contains(name)
    }
}

impl<T: TakenNames + ?Sized> TakenNames for &T {
    fn has(&self, name: &str) -> bool {
        (**self).has(name)
    }
}

fn stem_of(name: &str) -> &str {
    if name.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        return name;
    }
    let without_digits = name.trim_end_matches(|c: char| c.is_ascii_digit());
    if without_digits.len() == name.len() {
        return name;
    }
    match without_digits.strip_suffix('_') {
        Some(stem) if !stem.is_empty() => stem,
        _ => name,
    }
}

fn free_name(
    base: &str,
    has: impl Fn(&str) -> bool,
    counters: Option<&mut HashMap<String, usize>>,
) -> String {
    if !has(base) {
        return base.to_owned();
    }
    let stem = cut_utf16(stem_of(base), NAME_LIMIT - 8);
    let mut n = counters
        .as_ref()
        .and_then(|seen| seen.get(stem).copied())
        .unwrap_or(1);
    while has(&format!("{stem}_{n}")) {
        n += 1;
    }
    if let Some(seen) = counters {
        seen.insert(stem.to_owned(), n + 1);
    }
    format!("{stem}_{n}")
}

pub fn next_free_name(base: &str, taken: &impl TakenNames) -> String {
    free_name(base, |name| taken.has(name), None)
}

pub struct NamePass<T> {
    base: T,
    added: HashSet<String>,
    counters: HashMap<String, usize>,
}

impl<T: TakenNames> NamePass<T> {
    pub fn new(base: T) -> Self {
        Self {
            base,
            added: HashSet::new(),
            counters: HashMap::new(),
        }
    }

    pub fn take(&mut self, base: &str) -> String {
        let added = &self.added;
        let taken = &self.base;
        let name = free_name(
            base,
            |name| added.contains(name) || taken.has(name),
            Some(&mut self.counters),
        );
        self.added.insert(name.clone());
        name
    }

    pub fn hold(&mut self, name: &str) {
        self.added.insert(name.to_owned());
    }
}

impl<T: TakenNames> TakenNames for NamePass<T> {
    fn has(&self, name: &str) -> bool {
        self.added.contains(name) || self.base.has(name)
    }
}
