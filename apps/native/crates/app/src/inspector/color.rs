use mappd_model::doc::Paint;
use mappd_model::wire::json::js_number;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hsva {
    pub h: f64,
    pub s: f64,
    pub v: f64,
    pub a: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum ColorMode {
    #[default]
    Hex,
    Rgb,
    Hsl,
}

impl ColorMode {
    pub const ALL: [ColorMode; 3] = [ColorMode::Hex, ColorMode::Rgb, ColorMode::Hsl];

    pub fn key(self) -> &'static str {
        match self {
            ColorMode::Hex => "hex",
            ColorMode::Rgb => "rgb",
            ColorMode::Hsl => "hsl",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ColorMode::Hex => "Hex",
            ColorMode::Rgb => "RGB",
            ColorMode::Hsl => "HSL",
        }
    }

    pub fn error(self) -> &'static str {
        match self {
            ColorMode::Hex => "Use 3 or 6 hex digits",
            ColorMode::Rgb => "Use three numbers from 0 to 255",
            ColorMode::Hsl => "Use a hue, then two numbers from 0 to 100",
        }
    }

    pub fn from_key(key: &str) -> Option<ColorMode> {
        ColorMode::ALL.into_iter().find(|mode| mode.key() == key)
    }
}

pub const SWATCHES: [&str; 16] = [
    "#000000", "#111111", "#3d3d3d", "#707070", "#a3a3a3", "#d4d4d4", "#f0f0f0", "#ffffff",
    "#b3261e", "#c2410c", "#a16207", "#4d7c0f", "#0f766e", "#1d4ed8", "#6d28d9", "#be185d",
];

pub fn js_round(value: f64) -> f64 {
    let low = value.floor();
    let rounded = if value - low >= 0.5 { low + 1.0 } else { low };
    if rounded == 0.0 { 0.0 } else { rounded }
}

pub fn shown(value: f64) -> String {
    js_number(js_round(value * 100.0) / 100.0)
}

fn clamp(value: f64, low: f64, high: f64) -> f64 {
    high.min(low.max(value))
}

fn byte(value: f64) -> String {
    format!("{:02x}", clamp(js_round(value), 0.0, 255.0) as u8)
}

fn is_js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn hex_digits(text: &str, count: usize) -> bool {
    text.len() == count && text.bytes().all(|b| b.is_ascii_hexdigit())
}

fn lower_hex_digits(text: &str, count: usize) -> bool {
    text.len() == count
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn pair(text: &str, at: usize) -> f64 {
    f64::from(u8::from_str_radix(&text[at..at + 2], 16).unwrap_or_default())
}

pub fn hex_to_rgba(value: &str) -> Option<Rgba> {
    let digits = value.trim_matches(is_js_space).strip_prefix('#')?;
    let alpha = if hex_digits(digits, 6) {
        None
    } else if hex_digits(digits, 8) {
        Some(pair(digits, 6) / 255.0)
    } else {
        return None;
    };
    Some(Rgba {
        r: pair(digits, 0),
        g: pair(digits, 2),
        b: pair(digits, 4),
        a: alpha.unwrap_or(1.0),
    })
}

pub fn rgba_to_hex(color: Rgba) -> String {
    let base = format!("#{}{}{}", byte(color.r), byte(color.g), byte(color.b));
    let alpha = clamp(js_round(color.a * 255.0), 0.0, 255.0);
    if alpha == 255.0 {
        base
    } else {
        format!("{base}{}", byte(alpha))
    }
}

pub fn rgb_to_hsv(color: Rgba) -> Hsva {
    let r = color.r / 255.0;
    let g = color.g / 255.0;
    let b = color.b / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let d = max - min;
    let mut h = 0.0;
    if d > 0.0 {
        h = if max == r {
            ((g - b) / d) % 6.0
        } else if max == g {
            (b - r) / d + 2.0
        } else {
            (r - g) / d + 4.0
        };
        h *= 60.0;
        if h < 0.0 {
            h += 360.0;
        }
    }
    Hsva {
        h,
        s: if max == 0.0 { 0.0 } else { d / max },
        v: max,
        a: color.a,
    }
}

pub fn hsv_to_rgb(color: Hsva) -> Rgba {
    let h = ((color.h % 360.0) + 360.0) % 360.0;
    let c = color.v * color.s;
    let x = c * (1.0 - (((h / 60.0) % 2.0) - 1.0).abs());
    let m = color.v - c;
    let (r, g, b) = if h < 60.0 {
        (c, x, 0.0)
    } else if h < 120.0 {
        (x, c, 0.0)
    } else if h < 180.0 {
        (0.0, c, x)
    } else if h < 240.0 {
        (0.0, x, c)
    } else if h < 300.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };
    Rgba {
        r: (r + m) * 255.0,
        g: (g + m) * 255.0,
        b: (b + m) * 255.0,
        a: color.a,
    }
}

pub fn hsv_to_hex(color: Hsva) -> String {
    rgba_to_hex(hsv_to_rgb(color))
}

struct Hsl {
    h: f64,
    s: f64,
    l: f64,
}

fn rgb_to_hsl(color: Rgba) -> Hsl {
    let hsv = rgb_to_hsv(color);
    let l = hsv.v * (1.0 - hsv.s / 2.0);
    let s = if l == 0.0 || l == 1.0 {
        0.0
    } else {
        (hsv.v - l) / l.min(1.0 - l)
    };
    Hsl { h: hsv.h, s, l }
}

fn hsl_to_rgb(h: f64, s: f64, l: f64, a: f64) -> Rgba {
    let v = l + s * l.min(1.0 - l);
    hsv_to_rgb(Hsva {
        h,
        s: if v == 0.0 { 0.0 } else { 2.0 * (1.0 - l / v) },
        v,
        a,
    })
}

fn whole(value: f64) -> String {
    js_number(js_round(value))
}

pub fn format_color(mode: ColorMode, color: Rgba) -> String {
    match mode {
        ColorMode::Hex => rgba_to_hex(Rgba { a: 1.0, ..color })[1..].to_owned(),
        ColorMode::Rgb => format!("{}, {}, {}", whole(color.r), whole(color.g), whole(color.b)),
        ColorMode::Hsl => {
            let hsl = rgb_to_hsl(color);
            format!(
                "{}, {}%, {}%",
                whole(hsl.h),
                whole(hsl.s * 100.0),
                whole(hsl.l * 100.0)
            )
        }
    }
}

pub fn js_number_of(text: &str) -> Option<f64> {
    if text.is_empty() {
        return Some(0.0);
    }
    let radix = match text.get(..2) {
        Some("0x" | "0X") => Some(16),
        Some("0o" | "0O") => Some(8),
        Some("0b" | "0B") => Some(2),
        _ => None,
    };
    if let Some(radix) = radix {
        let digits = &text[2..];
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
            return None;
        }
        return Some(digits.chars().fold(0.0, |total, c| {
            total * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or_default())
        }));
    }
    let plain = text
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'));
    if !plain {
        return None;
    }
    text.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn numbers(text: &str) -> Option<[f64; 3]> {
    let parts: Vec<&str> = text
        .split(|c: char| is_js_space(c) || c == ',')
        .filter(|part| !part.is_empty())
        .map(|part| part.strip_suffix('%').unwrap_or(part))
        .collect();
    let [first, second, third] = parts.as_slice() else {
        return None;
    };
    Some([
        js_number_of(first)?,
        js_number_of(second)?,
        js_number_of(third)?,
    ])
}

pub fn parse_color_text(mode: ColorMode, text: &str, alpha: f64) -> Option<Rgba> {
    let raw = text.trim_matches(is_js_space).to_lowercase();
    match mode {
        ColorMode::Hex => {
            let short = raw.strip_prefix('#').unwrap_or(&raw);
            let hex = if lower_hex_digits(short, 3) {
                short.chars().flat_map(|digit| [digit, digit]).collect()
            } else {
                short.to_owned()
            };
            if !lower_hex_digits(&hex, 6) {
                return None;
            }
            hex_to_rgba(&format!("#{hex}")).map(|color| Rgba { a: alpha, ..color })
        }
        ColorMode::Rgb => {
            let [r, g, b] = numbers(&raw)?;
            if [r, g, b].iter().any(|v| *v < 0.0 || *v > 255.0) {
                return None;
            }
            Some(Rgba { r, g, b, a: alpha })
        }
        ColorMode::Hsl => {
            let [h, s, l] = numbers(&raw)?;
            if !(0.0..=100.0).contains(&s) || !(0.0..=100.0).contains(&l) {
                return None;
            }
            Some(hsl_to_rgb(h, s / 100.0, l / 100.0, alpha))
        }
    }
}

pub fn parse_color(raw: &str) -> Option<Paint> {
    let value = raw.trim_matches(is_js_space).to_lowercase();
    if value == "none" || value == "transparent" {
        return Some(Paint::None);
    }
    let hex = value.strip_prefix('#').unwrap_or(&value);
    let full = if lower_hex_digits(hex, 3) {
        hex.chars().flat_map(|digit| [digit, digit]).collect()
    } else if lower_hex_digits(hex, 6) {
        hex.to_owned()
    } else if lower_hex_digits(hex, 8) {
        match hex.strip_suffix("ff") {
            Some(solid) => solid.to_owned(),
            None => hex.to_owned(),
        }
    } else {
        return None;
    };
    format!("#{full}").parse().ok()
}

pub fn paint_of(hex: &str) -> Option<Paint> {
    hex.parse().ok()
}
