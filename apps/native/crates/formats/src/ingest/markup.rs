use std::collections::HashMap;
use std::sync::LazyLock;

use regex::bytes::Regex;

const SPACE: &str = r"\t\n\x0B\x0C\r \xA0";

fn pattern(text: &str) -> Regex {
    Regex::new(&format!("(?-u){}", text.replace("SPACE", SPACE))).expect("valid pattern")
}

static TAG: LazyLock<Regex> = LazyLock::new(|| {
    pattern(
        r#"<[/?]?[a-zA-Z0-9:_-]+(?:[SPACE]+[^"SPACE?<>/]+[SPACE]*=[SPACE]*(?:"[^"]*"|'[^']*'|[^'"<>SPACE=]+))*[SPACE]*[/?]?>"#,
    )
});
static ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r#"[SPACE]([^"SPACE?>/]+)[SPACE]*=[SPACE]*(?:"[^"]*"|'[^']*'|[^'">SPACE]+)"#)
});
static NAMESPACE: LazyLock<Regex> = LazyLock::new(|| pattern(r"<(/?)[A-Za-z0-9_]+:"));

pub(super) fn is_space(byte: u8) -> bool {
    matches!(byte, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ' | 0xa0)
}

pub(super) fn trim(bytes: &[u8]) -> &[u8] {
    let start = bytes
        .iter()
        .position(|&b| !is_space(b))
        .unwrap_or(bytes.len());
    let end = bytes
        .iter()
        .rposition(|&b| !is_space(b))
        .map_or(start, |at| at + 1);
    &bytes[start..end]
}

pub(super) fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if from > hay.len() {
        return None;
    }
    hay[from..]
        .windows(needle.len())
        .position(|window| window == needle)
        .map(|at| at + from)
}

pub(super) fn binary(bytes: &[u8]) -> Vec<u8> {
    let wide = |rest: &[u8], unit: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = rest
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| unit(*pair))
            .collect();
        String::from_utf16_lossy(&units).into_bytes()
    };
    match bytes {
        [0xff, 0xfe, rest @ ..] => wide(rest, u16::from_le_bytes),
        [0xfe, 0xff, rest @ ..] => wide(rest, u16::from_be_bytes),
        _ => bytes.to_vec(),
    }
}

pub(super) fn latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| char::from(b)).collect()
}

pub(super) fn utf8_read(units: &[u16]) -> String {
    let at = |i: usize| units.get(i).map_or(0, |&unit| u32::from(unit));
    let mut out: Vec<u16> = Vec::with_capacity(units.len());
    let mut i = 0;
    while i < units.len() {
        let c = at(i);
        i += 1;
        if c < 128 {
            out.push(c as u16);
            continue;
        }
        let d = at(i);
        i += 1;
        if c > 191 && c < 224 {
            out.push((((c & 31) << 6) | (d & 63)) as u16);
            continue;
        }
        let e = at(i);
        i += 1;
        if c < 240 {
            out.push((((c & 15) << 12) | ((d & 63) << 6) | (e & 63)) as u16);
            continue;
        }
        let f = at(i);
        i += 1;
        let code = (((c & 7) << 18) | ((d & 63) << 12) | ((e & 63) << 6) | (f & 63)) as i32;
        let w = (code - 65_536) as u32;
        out.push(0xd800 + ((w >> 10) & 1023) as u16);
        out.push(0xdc00 + (w & 1023) as u16);
    }
    String::from_utf16_lossy(&out)
}

pub(super) fn utf8_read_bytes(bytes: &[u8]) -> String {
    utf8_read(&bytes.iter().map(|&b| u16::from(b)).collect::<Vec<_>>())
}

pub(super) fn utf8_read_text(text: &str) -> String {
    utf8_read(&text.encode_utf16().collect::<Vec<_>>())
}

fn starts_with_units(units: &[u16], at: usize, text: &str) -> bool {
    let wanted: Vec<u16> = text.encode_utf16().collect();
    units.len() >= at + wanted.len() && units[at..at + wanted.len()] == wanted[..]
}

fn find_units(units: &[u16], text: &str) -> Option<usize> {
    (0..units.len()).find(|&at| starts_with_units(units, at, text))
}

fn is_hex(unit: u16) -> bool {
    char::from_u32(u32::from(unit)).is_some_and(|c| c.is_ascii_hexdigit())
}

pub(super) fn char_code(value: f64) -> u16 {
    if value.is_finite() {
        value.trunc().rem_euclid(65_536.0) as u16
    } else {
        0
    }
}

fn digits_value(units: &[u16], radix: u32) -> f64 {
    let mut value = 0.0;
    let mut any = false;
    for &unit in units {
        match char::from_u32(u32::from(unit)).and_then(|c| c.to_digit(radix)) {
            Some(digit) => {
                value = value * f64::from(radix) + f64::from(digit);
                any = true;
            }
            None => break,
        }
    }
    if any { value } else { f64::NAN }
}

fn entity(units: &[u16], at: usize) -> Option<(usize, u16)> {
    let lower = |i: usize| {
        units
            .get(i)
            .and_then(|&unit| char::from_u32(u32::from(unit)))
            .map(|c| c.to_ascii_lowercase())
    };
    let named = [
        ("quot", b'"'),
        ("apos", b'\''),
        ("gt", b'>'),
        ("lt", b'<'),
        ("amp", b'&'),
    ];
    for (name, value) in named {
        let end = at + 1 + name.len();
        if name
            .chars()
            .enumerate()
            .all(|(k, c)| lower(at + 1 + k) == Some(c))
            && lower(end) == Some(';')
        {
            let exact = starts_with_units(units, at + 1, name);
            return Some((end + 1, if exact { u16::from(value) } else { 0 }));
        }
    }
    if lower(at + 1) != Some('#') {
        return None;
    }
    let tries = if lower(at + 2) == Some('x') {
        vec![at + 3, at + 2]
    } else {
        vec![at + 2]
    };
    for start in tries {
        let end = start
            + units[start.min(units.len())..]
                .iter()
                .take_while(|&&u| is_hex(u))
                .count();
        if end > start && lower(end) == Some(';') {
            let radix = if units[at..end].contains(&u16::from(b'x')) {
                16
            } else {
                10
            };
            return Some((end + 1, char_code(digits_value(&units[start..end], radix))));
        }
    }
    None
}

fn decode_entities(units: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(units.len());
    let mut at = 0;
    while at < units.len() {
        if units[at] == u16::from(b'&')
            && let Some((next, unit)) = entity(units, at)
        {
            out.push(unit);
            at = next;
            continue;
        }
        out.push(units[at]);
        at += 1;
    }
    out
}

fn decode_codes(units: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(units.len());
    let mut at = 0;
    while at < units.len() {
        let code = units.get(at..at + 7).filter(|w| {
            w[0] == u16::from(b'_')
                && (w[1] == u16::from(b'x') || w[1] == u16::from(b'X'))
                && w[2..6].iter().all(|&u| is_hex(u))
                && w[6] == u16::from(b'_')
        });
        if let Some(window) = code {
            out.push(char_code(digits_value(&window[2..6], 16)));
            at += 7;
            continue;
        }
        out.push(units[at]);
        at += 1;
    }
    out
}

fn raw_unescape(units: &[u16]) -> Vec<u16> {
    let Some(open) = find_units(units, "<![CDATA[") else {
        return decode_codes(&decode_entities(units));
    };
    let close = find_units(units, "]]>");
    let slice = |start: usize, end: usize| units.get(start..end.max(start)).unwrap_or(&[]);
    let (middle, tail) = match close {
        Some(close) => (slice(open + 9, close), slice(close + 3, units.len())),
        None => (
            slice(open + 9, units.len().saturating_sub(1)),
            slice(2.min(units.len()), units.len()),
        ),
    };
    let mut out = raw_unescape(&units[..open]);
    out.extend_from_slice(middle);
    out.extend(raw_unescape(tail));
    out
}

pub(super) fn unescape(text: &str) -> String {
    String::from_utf16_lossy(&raw_unescape(&text.encode_utf16().collect::<Vec<_>>()))
}

pub(super) fn unescape_lines(text: &str) -> String {
    unescape(text).replace("\r\n", "\n")
}

pub(super) fn parse_bool(value: Option<&[u8]>) -> bool {
    matches!(value, Some(b"1" | b"true"))
}

pub(super) fn tags(text: &[u8]) -> impl Iterator<Item = &[u8]> {
    TAG.find_iter(text).map(|found| found.as_bytes())
}

pub(super) fn strip_tags(text: &[u8]) -> Vec<u8> {
    TAG.replace_all(text, &b""[..]).into_owned()
}

fn js_lower(bytes: &[u8]) -> Vec<u8> {
    bytes
        .iter()
        .map(|&b| match b {
            b'A'..=b'Z' | 0xc0..=0xd6 | 0xd8..=0xde => b + 0x20,
            other => other,
        })
        .collect()
}

#[derive(Debug, Default)]
pub(super) struct Tag {
    pub(super) name: Vec<u8>,
    attributes: HashMap<Vec<u8>, Vec<u8>>,
}

impl Tag {
    pub(super) fn get(&self, key: &str) -> Option<&[u8]> {
        self.attributes.get(key.as_bytes()).map(Vec::as_slice)
    }

    fn set(&mut self, key: &[u8], value: &[u8]) {
        self.attributes.insert(key.to_vec(), value.to_vec());
        self.attributes.insert(js_lower(key), value.to_vec());
    }
}

fn name_end(tag: &[u8]) -> usize {
    tag.iter()
        .position(|&b| matches!(b, b' ' | b'\n' | b'\r'))
        .unwrap_or(tag.len())
}

fn attributes(tag: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    let bare = name_end(tag) == tag.len();
    ATTRIBUTE
        .find_iter(tag)
        .filter(move |_| !bare)
        .map(|found| {
            let cc = &found.as_bytes()[1..];
            let mut c = cc.iter().position(|&b| b == b'=').unwrap_or(cc.len());
            let q = trim(&cc[..c]);
            while cc.get(c + 1) == Some(&b' ') {
                c += 1;
            }
            let quot = usize::from(matches!(cc.get(c + 1), Some(b'"' | b'\'')));
            let start = (c + 1 + quot).min(cc.len());
            (q, cc.get(start..cc.len() - quot).unwrap_or(&[]))
        })
}

pub(super) fn raw_attribute<'a>(tag: &'a [u8], wanted: &[u8]) -> Option<&'a [u8]> {
    attributes(tag)
        .filter(|(key, _)| {
            let key = match key.iter().position(|&b| b == b'_') {
                Some(cut) if cut > 0 => &key[..cut],
                _ => key,
            };
            key == wanted
        })
        .map(|(_, value)| value)
        .last()
}

pub(super) fn parse_tag(tag: &[u8]) -> Tag {
    let mut out = Tag {
        name: tag[..name_end(tag)].to_vec(),
        attributes: HashMap::new(),
    };
    for (q, value) in attributes(tag) {
        match q.iter().position(|&b| b == b':') {
            None => {
                let key = match q.iter().position(|&b| b == b'_') {
                    Some(cut) if cut > 0 => &q[..cut],
                    _ => q,
                };
                out.set(key, value);
            }
            Some(j) => {
                let mut key = if j == 5 && q.starts_with(b"xmlns") {
                    b"xmlns".to_vec()
                } else {
                    Vec::new()
                };
                key.extend_from_slice(&q[j + 1..]);
                let filled = out.attributes.get(&key).is_some_and(|v| !v.is_empty());
                if filled && j >= 3 && &q[j - 3..j] == b"ext" {
                    continue;
                }
                out.set(&key, value);
            }
        }
    }
    out
}

pub(super) fn strip_ns(name: &[u8]) -> Vec<u8> {
    NAMESPACE.replace(name, &b"<$1"[..]).into_owned()
}

pub(super) struct Element {
    open: Regex,
    close: Regex,
}

impl Element {
    pub(super) fn new(name: &str) -> Self {
        Self {
            open: pattern(&format!(
                r"<(?:[A-Za-z0-9_]+:)?{name}(?:[^A-Za-z0-9_<>][^<>]*)?>"
            )),
            close: pattern(&format!(r"</(?:[A-Za-z0-9_]+:)?{name}>")),
        }
    }

    pub(super) fn find<'a>(&self, text: &'a [u8]) -> Option<(&'a [u8], &'a [u8])> {
        let open = self.open.find(text)?;
        let close = self.close.find_at(text, open.end())?;
        Some((
            &text[open.start()..close.end()],
            &text[open.end()..close.start()],
        ))
    }

    pub(super) fn remove_all(&self, text: &[u8]) -> Option<Vec<u8>> {
        let mut out = Vec::with_capacity(text.len());
        let mut from = 0;
        let mut kept = 0;
        while let Some(open) = self.open.find_at(text, from) {
            out.extend_from_slice(&text[kept..open.start()]);
            let close = self.close.find_at(text, open.end())?;
            kept = close.end();
            from = close.end();
        }
        out.extend_from_slice(&text[kept..]);
        Some(out)
    }
}

pub(super) fn remove_between(text: &[u8], start: &[u8], end: &[u8]) -> Vec<u8> {
    let Some(mut open) = find(text, start, 0) else {
        return text.to_vec();
    };
    let mut out = Vec::with_capacity(text.len());
    let mut last = 0;
    loop {
        out.extend_from_slice(&text[last..open]);
        let Some(close) = find(text, end, open + start.len()) else {
            break;
        };
        last = close + end.len();
        match find(text, start, last) {
            Some(next) => open = next,
            None => {
                out.extend_from_slice(&text[last..]);
                break;
            }
        }
    }
    out
}

pub(super) fn remove_doctype(text: &[u8]) -> Vec<u8> {
    let preamble = &text[..text.len().min(1024)];
    let Some(at) = find(preamble, b"<!DOCTYPE", 0) else {
        return text.to_vec();
    };
    let Some(element) = text
        .windows(2)
        .position(|w| w[0] == b'<' && (w[1].is_ascii_alphanumeric() || w[1] == b'_'))
    else {
        return text.to_vec();
    };
    let mut out = text[..at].to_vec();
    out.extend_from_slice(&text[element..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unescapes_like_sheetjs() {
        assert_eq!(unescape("a&amp;b&lt;&#65;&#x42;_x0043_"), "a&b<ABC");
        assert_eq!(unescape("&AMP;"), "\0");
        assert_eq!(unescape("&#XA;"), "\0");
        assert_eq!(unescape("&#1a;"), "\u{1}");
        assert_eq!(unescape("x<![CDATA[&amp;]]>&gt;"), "x&amp;>");
        assert_eq!(unescape_lines("a\r\nb"), "a\nb");
    }

    #[test]
    fn reads_utf8_byte_strings() {
        assert_eq!(utf8_read_bytes("é😀".as_bytes()), "é😀");
    }

    #[test]
    fn parses_tags_like_sheetjs() {
        let tag = parse_tag(br#"<c r="A1" s = '2' x:T="n" foo_bar="z">"#);
        assert_eq!(tag.name, b"<c");
        assert_eq!(tag.get("r"), Some(&b"A1"[..]));
        assert_eq!(tag.get("s"), Some(&b"2"[..]));
        assert_eq!(tag.get("t"), Some(&b"n"[..]));
        assert_eq!(tag.get("foo"), Some(&b"z"[..]));
        assert_eq!(strip_ns(b"</x:row>"), b"</row>");
    }

    #[test]
    fn finds_elements_with_prefixes() {
        let v = Element::new("v");
        assert_eq!(
            v.find(b"<f>1</f><x:v>12</x:v>").map(|f| f.1),
            Some(&b"12"[..])
        );
        assert_eq!(v.find(b"<vx>1</vx>"), None);
        assert_eq!(remove_between(b"a<!--b-->c<!--d", b"<!--", b"-->"), b"ac");
    }
}
