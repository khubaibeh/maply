use mappd_theme::controls::tip as tok;
use mappd_theme::{Theme, motion, radius, typography};
use rune::{Align, AnimExt, Curve, El, Side, Transition, el, memo, row, text};

use crate::kbd::tip_kbd;
use crate::ui::{OpenTip, with_tip};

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
    fn place(self) -> (Side, Align) {
        match self {
            TipSide::Down => (Side::Bottom, Align::Center),
            TipSide::DownStart => (Side::Bottom, Align::Start),
            TipSide::DownEnd => (Side::Bottom, Align::End),
            TipSide::Up => (Side::Top, Align::Center),
            TipSide::UpStart => (Side::Top, Align::Start),
            TipSide::UpEnd => (Side::Top, Align::End),
            TipSide::Left => (Side::Left, Align::Center),
            TipSide::Right => (Side::Right, Align::Center),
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

pub fn tip_key(anchor: &str) -> String {
    format!("mappd-tip-{anchor}")
}

fn arrow_at(anchor: &str, tip: &str, side: Side) -> Option<(f32, f32)> {
    let [ax, ay, aw, ah] = memo::layout(anchor)?;
    let [tx, ty, tw, th] = memo::layout(tip)?;
    let side = memo::anchor_placement(tip).map_or(side, |(side, _)| side);
    let half = tok::ARROW / 2.0;
    let along = |centre: f32, start: f32, size: f32| {
        (centre - start).clamp(
            tok::ARROW_EDGE,
            (size - tok::ARROW_EDGE).max(tok::ARROW_EDGE),
        ) - half
    };
    let x = along(ax + aw / 2.0, tx, tw);
    let y = along(ay + ah / 2.0, ty, th);
    let far = |size: f32| size - tok::ARROW + tok::ARROW_OUT;
    Some(match side {
        Side::Bottom => (x, -tok::ARROW_OUT),
        Side::Top => (x, far(th)),
        Side::Left => (far(tw), y),
        Side::Right => (-tok::ARROW_OUT, y),
    })
}

pub(crate) fn tip_layer(t: &Theme, open: Option<OpenTip>) -> Option<El> {
    let open = open?;
    let c = &t.colors;
    let key = tip_key(&open.key);
    let (side, align) = open.side.place();
    let parts = tip_parts(&open.text);
    let size = typography::size::SM;
    let label = text(parts.label)
        .font(typography::style(size, typography::weight::MEDIUM).lh(size * tok::LEADING))
        .color(c.tip_text)
        .wrap();
    let keys = (!parts.keys.is_empty()).then(|| {
        parts
            .keys
            .iter()
            .enumerate()
            .fold(row().gap(tok::KEYS_GAP).items_center(), |keys, (i, cap)| {
                keys.child(tip_kbd(t, cap).key(format!("{key}-key-{i}")))
            })
    });
    let arrow = arrow_at(&open.key, &key, side).map(|(x, y)| {
        el().key(format!("{key}-arrow"))
            .absolute(x, y)
            .size(tok::ARROW, tok::ARROW)
            .radius(tok::ARROW_RADIUS)
            .fill(c.tip)
            .rotate(std::f32::consts::FRAC_PI_4)
    });
    Some(
        row()
            .key(key)
            .items_center()
            .gap(tok::GAP_INNER)
            .px(tok::PX)
            .py(tok::PY)
            .min_h(tok::MIN_H)
            .max_w(tok::MAX_W)
            .radius(radius::MD)
            .fill(c.tip)
            .box_shadow(tok::SHADOW.shadow())
            .anchored(open.key.clone(), side, align, tok::GAP)
            .anchored_margin(tok::MARGIN)
            .anchored_flip_align(false)
            .inert()
            .a11y_hidden()
            .transition(Transition::opacity())
            .transition_motion(
                Curve::tween(
                    motion::TIP_IN.duration.as_secs_f32(),
                    motion::TIP_IN.easing.easing(),
                )
                .delay(open.delay as f32),
                Curve::tween(0.0, motion::ease::LINEAR.easing()),
            )
            .children(arrow)
            .child(label)
            .children(keys),
    )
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
        match self.key_ref().map(str::to_owned) {
            Some(key) if !text.is_empty() => with_tip(self, &key, text, side),
            _ => self,
        }
    }
}
