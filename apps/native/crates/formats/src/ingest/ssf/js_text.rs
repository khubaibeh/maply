pub(super) fn len(text: &str) -> i64 {
    text.chars().count() as i64
}

pub(super) fn substr(text: &str, start: i64, count: Option<i64>) -> String {
    let size = len(text);
    let from = if start < 0 {
        (size + start).max(0)
    } else {
        start.min(size)
    };
    let to = count.map_or(size, |count| (from + count.max(0)).min(size));
    text.chars()
        .skip(from as usize)
        .take((to - from).max(0) as usize)
        .collect()
}

pub(super) fn tail(text: &str, start: i64) -> String {
    substr(text, start, None)
}

pub(super) fn head(text: &str, count: i64) -> String {
    substr(text, 0, Some(count))
}

pub(super) fn char_at(text: &str, at: i64) -> Option<char> {
    usize::try_from(at).ok().and_then(|at| text.chars().nth(at))
}

pub(super) fn index_of(text: &str, needle: &str) -> i64 {
    text.find(needle)
        .map_or(-1, |at| text[..at].chars().count() as i64)
}

pub(super) fn last_index_of(text: &str, needle: char) -> i64 {
    text.rfind(needle)
        .map_or(-1, |at| text[..at].chars().count() as i64)
}

pub(super) fn fill(mark: char, count: i64) -> String {
    std::iter::repeat_n(mark, count.max(0) as usize).collect()
}

pub(super) fn reverse(text: &str) -> String {
    text.chars().rev().collect()
}
