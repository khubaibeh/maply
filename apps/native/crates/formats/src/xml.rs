use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct XmlElement {
    pub name: String,
    pub attributes: Vec<(String, String)>,
    pub children: Vec<XmlNode>,
}

impl XmlElement {
    pub fn attribute(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum XmlNode {
    Element(XmlElement),
    Text(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum XmlFailure {
    Syntax,
    TooMany,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct XmlError {
    pub reason: XmlFailure,
    pub detail: String,
}

impl fmt::Display for XmlError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let reason = match self.reason {
            XmlFailure::Syntax => "syntax",
            XmlFailure::TooMany => "too-many",
        };
        write!(f, "xml {reason}: {}", self.detail)
    }
}

impl std::error::Error for XmlError {}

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

fn is_name_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

fn is_name_part(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':')
}

fn is_text_char(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r') || ('\u{20}'..='\u{fffd}').contains(&c) || c >= '\u{10000}'
}

fn is_allowed_code(code: u32) -> bool {
    matches!(code, 0x9 | 0xa | 0xd | 0x20..=0xd7ff | 0xe000..=0xfffd | 0x1_0000..=0x10_ffff)
}

fn named_entity(body: &str) -> Option<char> {
    match body {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ => None,
    }
}

fn numeric_entity(body: &str) -> Option<char> {
    let rest = body.strip_prefix('#')?;
    let code = match rest.strip_prefix('x') {
        Some(hex) if !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit()) => {
            u32::from_str_radix(hex, 16).ok()?
        }
        _ if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) => {
            rest.parse::<u32>().ok()?
        }
        _ => return None,
    };
    if is_allowed_code(code) {
        char::from_u32(code)
    } else {
        None
    }
}

fn decode_entities(raw: &str) -> Option<String> {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        let stop = after.find([';', '&'])?;
        if after.as_bytes()[stop] != b';' {
            return None;
        }
        let body = &after[..stop];
        out.push(named_entity(body).or_else(|| numeric_entity(body))?);
        rest = &after[stop + 1..];
    }
    out.push_str(rest);
    Some(out)
}

fn normalize_attribute(raw: &str) -> String {
    raw.replace("\r\n", " ").replace(['\t', '\n', '\r'], " ")
}

fn normalize_newlines(raw: &str) -> String {
    raw.replace("\r\n", "\n").replace('\r', "\n")
}

struct Scanner<'a> {
    text: &'a str,
    at: usize,
}

impl<'a> Scanner<'a> {
    fn rest(&self) -> &'a str {
        &self.text[self.at..]
    }

    fn eat(&mut self, prefix: &str) -> bool {
        if self.rest().starts_with(prefix) {
            self.at += prefix.len();
            true
        } else {
            false
        }
    }

    fn spaces(&mut self) -> usize {
        let start = self.at;
        while let Some(c) = self.rest().chars().next().filter(|&c| is_js_space(c)) {
            self.at += c.len_utf8();
        }
        self.at - start
    }

    fn name(&mut self) -> Option<&'a str> {
        let bytes = self.rest().as_bytes();
        if !bytes.first().is_some_and(|&b| is_name_start(b)) {
            return None;
        }
        let length = 1 + bytes[1..].iter().take_while(|&&b| is_name_part(b)).count();
        let name = &self.rest()[..length];
        self.at += length;
        Some(name)
    }

    fn comment(&mut self) -> bool {
        if !self.rest().starts_with("<!--") {
            return false;
        }
        let body = &self.rest()[4..];
        match body.find("--") {
            Some(dash) if body[dash + 2..].starts_with('>') => {
                self.at += 4 + dash + 3;
                true
            }
            _ => false,
        }
    }

    fn misc(&mut self) {
        while self.spaces() > 0 || self.comment() {}
    }

    fn quoted(&mut self) -> Option<&'a str> {
        let quote = self
            .rest()
            .chars()
            .next()
            .filter(|&c| c == '"' || c == '\'')?;
        let body = &self.rest()[1..];
        let close = body.find([quote, '<'])?;
        if !body[close..].starts_with(quote) {
            return None;
        }
        self.at += close + 2;
        Some(&body[..close])
    }

    fn declaration(&mut self) {
        let start = self.at;
        if !self.eat("<?xml") {
            return;
        }
        loop {
            let before = self.at;
            if self.spaces() == 0 {
                break;
            }
            let letters = self
                .rest()
                .bytes()
                .take_while(u8::is_ascii_alphabetic)
                .count();
            if letters == 0 {
                self.at = before;
                break;
            }
            self.at += letters;
            self.spaces();
            if !self.eat("=") {
                self.at = before;
                break;
            }
            self.spaces();
            let ok = self.quoted().is_some_and(|value| !value.contains('>'));
            if !ok {
                self.at = before;
                break;
            }
        }
        self.spaces();
        if !self.eat("?>") {
            self.at = start;
        }
    }

    fn attribute(&mut self) -> Option<(&'a str, &'a str)> {
        let start = self.at;
        let found = (|| {
            if self.spaces() == 0 {
                return None;
            }
            let name = self.name()?;
            self.spaces();
            if !self.eat("=") {
                return None;
            }
            self.spaces();
            Some((name, self.quoted()?))
        })();
        if found.is_none() {
            self.at = start;
        }
        found
    }

    fn position(&self, at: usize) -> usize {
        self.text[..at].encode_utf16().count()
    }
}

fn syntax<T>(detail: String) -> Result<T, XmlError> {
    Err(XmlError {
        reason: XmlFailure::Syntax,
        detail,
    })
}

pub fn parse_xml(text: &str, node_limit: usize) -> Result<XmlElement, XmlError> {
    if !text.chars().all(is_text_char) {
        return syntax("forbidden character".into());
    }
    let mut scan = Scanner { text, at: 0 };
    scan.eat("\u{feff}");
    scan.declaration();
    scan.misc();
    let mut stack: Vec<XmlElement> = Vec::new();
    let mut root: Option<XmlElement> = None;
    let mut nodes = 0usize;
    while scan.at < text.len() {
        if stack.is_empty() && root.is_some() {
            break;
        }
        if scan.rest().starts_with("<!--") {
            let at = scan.at;
            if !scan.comment() {
                return syntax(format!("bad comment at {}", scan.position(at)));
            }
            continue;
        }
        if scan.rest().starts_with("</") {
            let at = scan.at;
            scan.at += 2;
            let name = scan.name();
            scan.spaces();
            let closes = name.is_some()
                && scan.eat(">")
                && stack
                    .last()
                    .is_some_and(|open| Some(open.name.as_str()) == name);
            if !closes {
                return syntax(format!("bad close tag at {}", scan.position(at)));
            }
            let done = stack.pop().expect("close tag matched an open element");
            match stack.last_mut() {
                Some(parent) => parent.children.push(XmlNode::Element(done)),
                None => root = Some(done),
            }
            continue;
        }
        if scan.rest().starts_with('<') {
            let at = scan.at;
            scan.at += 1;
            let Some(name) = scan.name() else {
                return syntax(format!("bad tag at {}", scan.position(at)));
            };
            nodes += 1;
            if nodes > node_limit {
                return Err(XmlError {
                    reason: XmlFailure::TooMany,
                    detail: format!("over {node_limit} elements"),
                });
            }
            let mut attributes: Vec<(String, String)> = Vec::new();
            loop {
                let at = scan.at;
                let Some((key, raw)) = scan.attribute() else {
                    break;
                };
                let value = decode_entities(&normalize_attribute(raw));
                let taken = attributes.iter().any(|(existing, _)| existing == key);
                match value {
                    Some(value) if !taken => attributes.push((key.to_string(), value)),
                    _ => return syntax(format!("bad attribute {key} at {}", scan.position(at))),
                }
            }
            let at = scan.at;
            scan.spaces();
            let closed = scan.eat("/");
            if !scan.eat(">") {
                return syntax(format!("bad tag end at {}", scan.position(at)));
            }
            let element = XmlElement {
                name: name.to_string(),
                attributes,
                children: Vec::new(),
            };
            if closed {
                match stack.last_mut() {
                    Some(parent) => parent.children.push(XmlNode::Element(element)),
                    None => root = Some(element),
                }
            } else {
                stack.push(element);
            }
            continue;
        }
        let at = scan.at;
        let length = scan.rest().find('<').unwrap_or(scan.rest().len());
        let raw = &scan.rest()[..length];
        let Some(parent) = stack.last_mut() else {
            return syntax(format!("text outside the root at {}", scan.position(at)));
        };
        let Some(value) = decode_entities(&normalize_newlines(raw)) else {
            return syntax(format!("bad text at {}", scan.position(at)));
        };
        parent.children.push(XmlNode::Text(value));
        scan.at += length;
    }
    let Some(root) = root.filter(|_| stack.is_empty()) else {
        return syntax("unclosed root".into());
    };
    scan.misc();
    if scan.at != text.len() {
        return syntax("content after the root".into());
    }
    Ok(root)
}

fn is_forbidden(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}')
}

pub fn has_forbidden(text: &str) -> bool {
    text.chars().any(is_forbidden)
}

pub fn drop_forbidden(text: &str) -> String {
    text.chars().filter(|&c| !is_forbidden(c)).collect()
}

pub fn escape_data(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            c if is_forbidden(c) => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn escaped_unit(chars: &mut std::str::Chars<'_>) -> Option<u16> {
    let hex: String = chars.by_ref().take(4).collect();
    let lower_hex = hex.len() == 4
        && hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if lower_hex {
        u16::from_str_radix(&hex, 16).ok()
    } else {
        None
    }
}

pub fn unescape_data(text: &str) -> Option<String> {
    let mut units: Vec<u16> = Vec::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            let mut buffer = [0u16; 2];
            units.extend_from_slice(c.encode_utf16(&mut buffer));
            continue;
        }
        match chars.next() {
            Some('\\') => units.push(u16::from(b'\\')),
            Some('u') => units.push(escaped_unit(&mut chars)?),
            _ => return None,
        }
    }
    Some(String::from_utf16_lossy(&units))
}

pub fn attribute(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\n' | '\t' | '\r' => out.push_str(&format!("&#{};", c as u32)),
            c => out.push(c),
        }
    }
    out
}

pub fn content(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars().filter(|&c| !is_forbidden(c)) {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\r' => out.push_str("&#13;"),
            c => out.push(c),
        }
    }
    out
}
