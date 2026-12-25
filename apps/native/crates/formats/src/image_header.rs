use std::collections::HashSet;

use crate::xml::is_js_space;

pub const IMAGE_PIXEL_LIMIT: u64 = 268_435_456;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImageType {
    Png,
    Jpeg,
    Gif,
    Webp,
    Svg,
}

impl ImageType {
    pub const ALL: [ImageType; 5] = [
        ImageType::Png,
        ImageType::Jpeg,
        ImageType::Gif,
        ImageType::Webp,
        ImageType::Svg,
    ];

    pub fn mime(self) -> &'static str {
        match self {
            ImageType::Png => "image/png",
            ImageType::Jpeg => "image/jpeg",
            ImageType::Gif => "image/gif",
            ImageType::Webp => "image/webp",
            ImageType::Svg => "image/svg+xml",
        }
    }

    pub fn parse(mime: &str) -> Option<ImageType> {
        ImageType::ALL.into_iter().find(|kind| kind.mime() == mime)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ImageHeader {
    pub kind: ImageType,
    pub width: f64,
    pub height: f64,
}

fn ascii(bytes: &[u8], at: usize, text: &[u8]) -> bool {
    bytes.get(at..at + text.len()) == Some(text)
}

fn u16be(bytes: &[u8], at: usize) -> u32 {
    u32::from(bytes[at]) << 8 | u32::from(bytes[at + 1])
}

fn u16le(bytes: &[u8], at: usize) -> u32 {
    u32::from(bytes[at]) | u32::from(bytes[at + 1]) << 8
}

fn u24le(bytes: &[u8], at: usize) -> u32 {
    u32::from(bytes[at]) | u32::from(bytes[at + 1]) << 8 | u32::from(bytes[at + 2]) << 16
}

fn u32be(bytes: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

fn sized(kind: ImageType, width: f64, height: f64) -> Option<ImageHeader> {
    (width > 0.0 && height > 0.0).then_some(ImageHeader {
        kind,
        width,
        height,
    })
}

fn sized_int(kind: ImageType, width: u32, height: u32) -> Option<ImageHeader> {
    sized(kind, f64::from(width), f64::from(height))
}

fn png(bytes: &[u8]) -> Option<ImageHeader> {
    if bytes.len() >= 24 && ascii(bytes, 12, b"IHDR") {
        sized_int(ImageType::Png, u32be(bytes, 16), u32be(bytes, 20))
    } else {
        None
    }
}

fn gif(bytes: &[u8]) -> Option<ImageHeader> {
    if bytes.len() >= 10 {
        sized_int(ImageType::Gif, u16le(bytes, 6), u16le(bytes, 8))
    } else {
        None
    }
}

fn is_frame_marker(marker: u8) -> bool {
    (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc
}

fn jpeg(bytes: &[u8]) -> Option<ImageHeader> {
    let mut at = 2;
    while at + 4 <= bytes.len() {
        if bytes[at] != 0xff {
            return None;
        }
        let marker = bytes[at + 1];
        if marker == 0xff {
            at += 1;
            continue;
        }
        if marker == 0xd8 || (0xd0..=0xd7).contains(&marker) || marker == 0x01 {
            at += 2;
            continue;
        }
        if marker == 0xd9 || marker == 0xda {
            return None;
        }
        let length = u16be(bytes, at + 2) as usize;
        if length < 2 {
            return None;
        }
        if is_frame_marker(marker) {
            return if at + 9 <= bytes.len() {
                sized_int(ImageType::Jpeg, u16be(bytes, at + 7), u16be(bytes, at + 5))
            } else {
                None
            };
        }
        at += 2 + length;
    }
    None
}

fn webp(bytes: &[u8]) -> Option<ImageHeader> {
    if bytes.len() < 30 {
        return None;
    }
    if ascii(bytes, 12, b"VP8 ") {
        if bytes[23..26] != [0x9d, 0x01, 0x2a] {
            return None;
        }
        return sized_int(
            ImageType::Webp,
            u16le(bytes, 26) & 0x3fff,
            u16le(bytes, 28) & 0x3fff,
        );
    }
    if ascii(bytes, 12, b"VP8L") {
        if bytes[20] != 0x2f {
            return None;
        }
        let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
        return sized_int(
            ImageType::Webp,
            (bits & 0x3fff) + 1,
            ((bits >> 14) & 0x3fff) + 1,
        );
    }
    if ascii(bytes, 12, b"VP8X") {
        return sized_int(ImageType::Webp, u24le(bytes, 24) + 1, u24le(bytes, 27) + 1);
    }
    None
}

fn skip_spaces(text: &str) -> &str {
    text.trim_start_matches(is_js_space)
}

fn prolog_items(text: &str, failed: &mut HashSet<usize>) -> bool {
    if text.is_empty() {
        return true;
    }
    if failed.contains(&text.len()) {
        return false;
    }
    let mut nexts: Vec<&str> = Vec::new();
    if let Some(body) = text.strip_prefix("<?xml")
        && let Some(end) = body.find('>')
        && body[..end].ends_with('?')
    {
        nexts.push(&body[end + 1..]);
    }
    if let Some(body) = text.strip_prefix("<!--") {
        nexts.extend(body.match_indices("-->").map(|(at, _)| &body[at + 3..]));
    }
    if let Some(body) = text.strip_prefix("<!DOCTYPE")
        && let Some(end) = body.find('>')
    {
        nexts.push(&body[end + 1..]);
    }
    let found = nexts
        .into_iter()
        .any(|next| prolog_items(skip_spaces(next), failed));
    if !found {
        failed.insert(text.len());
    }
    found
}

fn svg_start(head: &str) -> Option<usize> {
    head.match_indices("<svg").map(|(at, _)| at).find(|&at| {
        head[at + 4..]
            .chars()
            .next()
            .is_some_and(|c| c == '>' || is_js_space(c))
    })
}

fn number_length(text: &str) -> usize {
    let bytes = text.as_bytes();
    let digits = |from: usize| {
        bytes
            .get(from..)
            .unwrap_or_default()
            .iter()
            .take_while(|b| b.is_ascii_digit())
            .count()
    };
    let whole = digits(0);
    let mut at = whole;
    if bytes.get(at) == Some(&b'.') && digits(at + 1) > 0 {
        at += 1 + digits(at + 1);
    } else if whole == 0 {
        return 0;
    }
    if matches!(bytes.get(at), Some(b'e' | b'E')) {
        let sign = usize::from(matches!(bytes.get(at + 1), Some(b'-' | b'+')));
        let exponent = digits(at + 1 + sign);
        if exponent > 0 {
            at += 1 + sign + exponent;
        }
    }
    at
}

fn strip_quote(text: &str) -> Option<&str> {
    text.strip_prefix(['"', '\''])
}

fn length_at(rest: &str, name: &str) -> Option<f64> {
    let rest = skip_spaces(rest.strip_prefix(name)?);
    let rest = skip_spaces(strip_quote(skip_spaces(rest.strip_prefix('=')?))?);
    let length = number_length(rest);
    if length == 0 {
        return None;
    }
    let value = rest[..length].parse::<f64>().ok()?;
    let after = skip_spaces(&rest[length..]);
    let after = skip_spaces(after.strip_prefix("px").unwrap_or(after));
    strip_quote(after).map(|_| value)
}

fn after_spaces(tag: &str) -> impl Iterator<Item = &str> {
    tag.char_indices()
        .filter(|&(_, c)| is_js_space(c))
        .map(move |(at, c)| &tag[at + c.len_utf8()..])
}

fn svg_length(tag: &str, name: &str) -> Option<f64> {
    after_spaces(tag).find_map(|rest| length_at(rest, name))
}

fn view_box_at(rest: &str) -> Option<&str> {
    let rest = skip_spaces(rest.strip_prefix("viewBox")?);
    let rest = skip_spaces(strip_quote(skip_spaces(rest.strip_prefix('=')?))?);
    rest.find(['"', '\'']).map(|end| &rest[..end])
}

fn radix_number(text: &str) -> Option<f64> {
    let (radix, digits) = match text.get(..2)? {
        "0x" | "0X" => (16, &text[2..]),
        "0o" | "0O" => (8, &text[2..]),
        "0b" | "0B" => (2, &text[2..]),
        _ => return None,
    };
    let values: Option<Vec<u32>> = digits.chars().map(|c| c.to_digit(radix)).collect();
    match values {
        Some(values) if !values.is_empty() => Some(values.into_iter().fold(0.0, |total, value| {
            total * f64::from(radix) + f64::from(value)
        })),
        _ => Some(f64::NAN),
    }
}

fn js_number(text: &str) -> f64 {
    let text = text.trim_matches(is_js_space);
    if text.is_empty() {
        return 0.0;
    }
    if let Some(value) = radix_number(text) {
        return value;
    }
    let plain = text.strip_prefix(['+', '-']).unwrap_or(text);
    if plain == "Infinity" {
        return if text.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let numeric = plain
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_digit() || c == '.');
    if numeric {
        text.parse::<f64>().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

fn split_runs(text: &str) -> Vec<&str> {
    let pieces: Vec<&str> = text.split(|c: char| c == ',' || is_js_space(c)).collect();
    let last = pieces.len() - 1;
    pieces
        .into_iter()
        .enumerate()
        .filter(|&(at, piece)| !piece.is_empty() || at == 0 || at == last)
        .map(|(_, piece)| piece)
        .collect()
}

fn svg(bytes: &[u8]) -> Option<ImageHeader> {
    let decoded = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]);
    let head = decoded.strip_prefix('\u{feff}').unwrap_or(&decoded);
    let start = svg_start(head)?;
    if !prolog_items(skip_spaces(&head[..start]), &mut HashSet::new()) {
        return None;
    }
    let end = start + head[start..].find('>')?;
    let tag = &head[start..end];
    if let (Some(width), Some(height)) = (svg_length(tag, "width"), svg_length(tag, "height")) {
        return sized(ImageType::Svg, width, height);
    }
    let parts: Vec<f64> = match after_spaces(tag).find_map(view_box_at) {
        Some(found) => split_runs(found.trim_matches(is_js_space))
            .into_iter()
            .map(js_number)
            .collect(),
        None => Vec::new(),
    };
    if parts.len() == 4 && parts.iter().all(|part| part.is_finite()) {
        return sized(ImageType::Svg, parts[2], parts[3]);
    }
    Some(ImageHeader {
        kind: ImageType::Svg,
        width: 300.0,
        height: 150.0,
    })
}

pub fn read_image_header(bytes: &[u8]) -> Option<ImageHeader> {
    if ascii(bytes, 0, b"\x89PNG\r\n\x1a\n") {
        return png(bytes);
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return jpeg(bytes);
    }
    if ascii(bytes, 0, b"GIF87a") || ascii(bytes, 0, b"GIF89a") {
        return gif(bytes);
    }
    if ascii(bytes, 0, b"RIFF") && ascii(bytes, 8, b"WEBP") {
        return webp(bytes);
    }
    svg(bytes)
}
