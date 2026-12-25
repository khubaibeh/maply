use std::collections::{HashMap, HashSet};

use mappd_model::doc::ShapeKind;

const NAME_LIMIT: usize = 256;

const RESERVED_PREFIX: &str = "mappd-";

pub(crate) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

pub(crate) fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

fn cut(text: &str, limit: usize) -> &str {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        units += c.len_utf16();
        if units > limit {
            return &text[..at];
        }
    }
    text
}

fn is_control(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}')
}

pub fn clean_name(raw: &str) -> String {
    let kept: String = raw.chars().filter(|c| !is_control(*c)).collect();
    let kept = kept.trim_matches(is_js_space);
    if utf16_len(kept) <= NAME_LIMIT {
        kept.to_owned()
    } else {
        cut(kept, NAME_LIMIT)
            .trim_end_matches(is_js_space)
            .to_owned()
    }
}

pub fn has_name_error(name: &str) -> bool {
    name.is_empty() || name.contains(is_js_space) || name.starts_with(RESERVED_PREFIX)
}

pub(crate) fn default_name(kind: ShapeKind) -> String {
    let prefix = match kind {
        ShapeKind::Rect => "rect",
        ShapeKind::Circle => "circle",
        ShapeKind::Path => "path",
        ShapeKind::Text => "txt",
        ShapeKind::Image => "img",
    };
    format!("{prefix}_1")
}

fn name_stem(name: &str) -> &str {
    match name.rsplit_once('_') {
        Some((stem, digits))
            if !stem.is_empty()
                && !digits.is_empty()
                && digits.bytes().all(|b| b.is_ascii_digit()) =>
        {
            stem
        }
        _ => name,
    }
}

pub(crate) struct NamePass {
    taken: HashSet<String>,
    counters: HashMap<String, usize>,
}

impl NamePass {
    pub(crate) fn new(taken: HashSet<String>) -> NamePass {
        NamePass {
            taken,
            counters: HashMap::new(),
        }
    }

    pub(crate) fn take(&mut self, base: String) -> String {
        if !self.taken.contains(&base) {
            self.taken.insert(base.clone());
            return base;
        }
        let stem = cut(name_stem(&base), NAME_LIMIT - 8).to_owned();
        let mut n = self.counters.get(&stem).copied().unwrap_or(1);
        while self.taken.contains(&format!("{stem}_{n}")) {
            n += 1;
        }
        self.counters.insert(stem.clone(), n + 1);
        let name = format!("{stem}_{n}");
        self.taken.insert(name.clone());
        name
    }
}
