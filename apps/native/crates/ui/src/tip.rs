use mappd_theme::{Css, Theme, radius, sp, typography};
use rune::{Color, El, HelpLook, Shadow, Side};

pub const DELAY_SECS: f64 = 0.45;
pub const WARM_SECS: f64 = 0.3;
pub const GAP: f32 = 6.0;
pub const MARGIN: f32 = 8.0;
pub const MAX_WIDTH: f32 = 260.0;
pub const MIN_HEIGHT: f32 = 26.0;
pub const FADE_IN_SECS: f64 = 0.1;
const ARROW: f32 = 4.66;
const LINE_HEIGHT: f32 = 1.4;
const MAX_KEYS_LEN: usize = 14;
const MODIFIERS: [char; 4] = ['⌘', '⇧', '⌥', '⌃'];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TipSide {
    #[default]
    Down,
    DownStart,
    DownEnd,
    Up,
    UpStart,
    UpEnd,
    Left,
    Right,
}

impl TipSide {
    fn side(self) -> Side {
        match self {
            TipSide::Down | TipSide::DownStart | TipSide::DownEnd => Side::Bottom,
            TipSide::Up | TipSide::UpStart | TipSide::UpEnd => Side::Top,
            TipSide::Left => Side::Left,
            TipSide::Right => Side::Right,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TipParts {
    pub label: String,
    pub keys: Vec<String>,
}

pub fn tip_parts(text: &str) -> TipParts {
    let whole = || TipParts {
        label: text.to_owned(),
        keys: Vec::new(),
    };
    let Some(at) = text.rfind("  ") else {
        return whole();
    };
    let keys = text[at + 2..].trim();
    if keys.is_empty()
        || keys.chars().count() > MAX_KEYS_LEN
        || keys.chars().any(char::is_whitespace)
    {
        return whole();
    }
    TipParts {
        label: text[..at].to_owned(),
        keys: key_chips(keys),
    }
}

pub fn key_chips(keys: &str) -> Vec<String> {
    let chars: Vec<char> = keys.chars().collect();
    let lead = chars
        .iter()
        .take(chars.len().saturating_sub(1))
        .take_while(|c| MODIFIERS.contains(c))
        .count();
    let rest: String = chars[lead..].iter().collect();
    chars[..lead]
        .iter()
        .map(char::to_string)
        .chain(split_plus(&rest))
        .collect()
}

fn split_plus(text: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut part = String::new();
    for c in text.chars() {
        if c == '+' && !part.is_empty() {
            parts.push(std::mem::take(&mut part));
        } else {
            part.push(c);
        }
    }
    if !part.is_empty() {
        parts.push(part);
    }
    parts
}

pub fn tip_look(t: &Theme) -> HelpLook {
    let size = typography::size::SM;
    let line = size * LINE_HEIGHT;
    let key_font = typography::style(typography::size::XS, typography::weight::MEDIUM)
        .lh(typography::size::XS)
        .features(typography::NUMERIC_FEATURES);
    HelpLook::system(t.scheme == mappd_theme::Scheme::Dark)
        .fill(t.colors.tip)
        .ink(t.colors.tip_text)
        .ring(0.0, Color::TRANSPARENT)
        .radius(radius::MD)
        .padding(sp(2.0), (MIN_HEIGHT - line) / 2.0)
        .font(typography::style(size, typography::weight::MEDIUM).lh(line))
        .max_width(Some(MAX_WIDTH))
        .gap(GAP - ARROW)
        .arrow(ARROW)
        .margin(MARGIN)
        .delay(DELAY_SECS)
        .skip_delay(WARM_SECS)
        .on_focus(true)
        .fade(FADE_IN_SECS, 0.0, 1.0)
        .shadows([Shadow {
            x: 0.0,
            y: 4.0,
            blur: 12.0,
            spread: -2.0,
            color: Css::rgba(0, 0, 0, 0.25).color(),
            inset: false,
        }])
        .keycaps(Color::WHITE.alpha(0.05), t.colors.tip_text, key_font, false)
        .keycap_shape(18.0, 5.0, 4.0, 3.0, sp(2.0))
}

pub trait Tip {
    fn tip(self, text: &str) -> Self;
    fn tip_on(self, text: &str, side: TipSide) -> Self;
}

impl Tip for El {
    fn tip(self, text: &str) -> El {
        self.tip_on(text, TipSide::Down)
    }

    fn tip_on(self, text: &str, side: TipSide) -> El {
        if text.is_empty() {
            return self;
        }
        let parts = tip_parts(text);
        let el = self.help(parts.label).help_side(side.side());
        if parts.keys.is_empty() {
            el
        } else {
            el.help_keys(parts.keys)
        }
    }
}
