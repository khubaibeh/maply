use std::f32::consts::FRAC_PI_4;

use mappd_theme::{Icon, Theme, border, layout::CssLayout, motion, radius, sp, typography};
use rune::{
    AnimExt, Color, Curve, El, LoopSpec, Path, Shape, StrokeStyle, Transition, Tx, TxHandler,
    canvas, col, el, row, text,
};

use crate::focus::FocusRing;
use crate::glyph::{glyph, glyph_sized};

pub const SPINNER: f32 = 18.0;
pub const PULSE: f32 = 14.0;
pub const PULSE_SMALL: f32 = 12.0;
pub const BAR_WIDTH: f32 = 220.0;
pub const BAR_HEIGHT: f32 = 4.0;
const SPIN_SECS: f64 = 0.8;
const SLIDE_SECS: f64 = 1.1;
const NOTICE_HEIGHT: f32 = 30.0;
const NOTICE_BUTTON_HEIGHT: f32 = 22.0;
const BADGE_HEIGHT: f32 = 18.0;
const UPDATING_DELAY_SECS: f32 = 0.25;
const UPDATING_FADE_SECS: f32 = 0.12;
const EMPTY_ICON: f32 = 36.0;
const EMPTY_ICON_RADIUS: f32 = 9.0;
const EMPTY_TEXT_WIDTH: f32 = 240.0;
const SUGGEST_HEIGHT: f32 = 22.0;

fn sm(
    t: &Theme,
    color: fn(&mappd_theme::Palette<Color>) -> Color,
    content: impl Into<String>,
) -> El {
    text(content.into())
        .font(typography::style(
            typography::size::SM,
            typography::weight::NORMAL,
        ))
        .color(color(&t.colors))
}

pub fn sep(t: &Theme) -> El {
    el().w(border::HAIRLINE)
        .h(sp(4.0))
        .mx(sp(1.0))
        .fill(t.colors.border)
}

pub fn hint_text(t: &Theme, content: impl Into<String>) -> El {
    sm(t, |c| c.muted, content).paragraph().mt(sp(2.0))
}

pub fn field_error(t: &Theme, content: impl Into<String>) -> El {
    sm(t, |c| c.bad, content).paragraph().mt(-2.0)
}

pub fn suggest_chip<S: 'static>(
    t: &Theme,
    key: &str,
    label: impl Into<String>,
    pick: impl Fn(&mut S, &mut Tx) + 'static,
) -> El {
    let c = &t.colors;
    row()
        .key(key.to_owned())
        .role("button")
        .h(SUGGEST_HEIGHT)
        .px(7.0)
        .items_center()
        .radius(radius::SM)
        .border(border::HAIRLINE, c.border_strong)
        .hover_fill(c.hover)
        .hover_group_pointer()
        .focusable(true)
        .press_on_return()
        .focus_ring_web(t)
        .child(
            text(label.into())
                .font(typography::style(
                    typography::size::SM,
                    typography::weight::MEDIUM,
                ))
                .color(c.text_2)
                .group_color(c.text),
        )
        .on_press(TxHandler::new(pick))
}

pub fn suggestions(chips: impl IntoIterator<Item = El>) -> El {
    chips
        .into_iter()
        .fold(row().flex_wrap().gap(sp(1.0)), El::child)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tone {
    #[default]
    Plain,
    Warn,
}

pub fn notice(t: &Theme, icon: Option<Icon>, message: impl Into<String>, tone: Tone) -> El {
    let c = &t.colors;
    let box_ = row()
        .h(NOTICE_HEIGHT)
        .pl(sp(2.5))
        .pr(3.0)
        .gap(sp(2.0))
        .items_center()
        .radius(radius::LG);
    let box_ = match tone {
        Tone::Plain => box_.fill(c.surface).css_border(border::HAIRLINE, c.border),
        Tone::Warn => box_.fill(c.warn_soft),
    };
    let box_ = match icon {
        Some(icon) => box_.child(glyph(icon).color(match tone {
            Tone::Plain => c.text_2,
            Tone::Warn => c.warn,
        })),
        None => box_,
    };
    box_.child(sm(t, |c| c.text_2, message).color(match tone {
        Tone::Plain => c.text_2,
        Tone::Warn => c.text,
    }))
}

pub fn notice_button_size(button: El) -> El {
    button
        .h(NOTICE_BUTTON_HEIGHT)
        .min_w(0.0)
        .px(9.0)
        .radius(radius::SM)
}

pub fn badge(t: &Theme, icon: Option<Icon>, label: impl Into<String>, tone: Tone) -> El {
    let c = &t.colors;
    let (fill, ink) = match tone {
        Tone::Plain => (c.hover, c.text_2),
        Tone::Warn => (c.warn_soft, c.warn),
    };
    let badge = row()
        .h(BADGE_HEIGHT)
        .px(sp(1.5))
        .gap(sp(1.0))
        .items_center()
        .radius(radius::FULL)
        .fill(fill);
    let badge = match icon {
        Some(icon) => badge.child(glyph(icon).color(ink)),
        None => badge,
    };
    badge.child(
        text(label.into())
            .font(typography::style(
                typography::size::XS,
                typography::weight::MEDIUM,
            ))
            .color(ink),
    )
}

pub fn updating_pill(t: &Theme, key: &str, label: impl Into<String>) -> El {
    let c = &t.colors;
    row()
        .key(key.to_owned())
        .h(sp(6.0))
        .px(sp(2.5))
        .gap(sp(1.5))
        .items_center()
        .radius(radius::FULL)
        .fill(c.surface)
        .css_border(border::HAIRLINE, c.border)
        .inert()
        .transition(Transition::opacity())
        .transition_motion(
            Curve::tween(UPDATING_FADE_SECS, motion::ease::CSS_EASE_OUT.easing())
                .delay(UPDATING_DELAY_SECS),
            Curve::tween(0.0, motion::ease::LINEAR.easing()),
        )
        .child(sm(t, |c| c.text_2, label))
}

fn ring(size: f32, width: f32, rest: Color, lead: Color) -> El {
    let r = (size - width) / 2.0;
    let center = [size / 2.0, size / 2.0];
    let style = StrokeStyle::new();
    let shape = Shape::new()
        .stroke_path_styled(
            &Path::arc(center, r, 0.0, std::f32::consts::TAU),
            width,
            &style,
            rest,
        )
        .stroke_path_styled(
            &Path::arc(center, r, -3.0 * FRAC_PI_4, -FRAC_PI_4),
            width,
            &style,
            lead,
        )
        .view_box(size, size);
    canvas(shape)
        .size(size, size)
        .looping(LoopSpec::rotation(SPIN_SECS))
}

pub fn spinner(t: &Theme) -> El {
    ring(
        SPINNER,
        border::THICK,
        t.colors.border_strong,
        t.colors.text,
    )
    .a11y_hidden()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PulseSize {
    #[default]
    Base,
    Small,
}

pub fn pulse(t: &Theme, size: PulseSize) -> El {
    let size = match size {
        PulseSize::Base => PULSE,
        PulseSize::Small => PULSE_SMALL,
    };
    ring(size, border::FOCUS, t.colors.border_strong, t.colors.text).a11y_hidden()
}

pub fn progress_bar(t: &Theme) -> El {
    el().w(BAR_WIDTH)
        .h(BAR_HEIGHT)
        .radius(radius::FULL)
        .fill(t.colors.hover)
        .clip_rounded(BAR_HEIGHT / 2.0)
        .role("progressbar")
        .child(
            el().w_frac(0.4)
                .h_full()
                .radius(radius::FULL)
                .fill(t.colors.ink)
                .looping(
                    LoopSpec::slide(SLIDE_SECS, [-1.0, 0.0], [2.5, 0.0])
                        .easing(motion::ease::OUT_QUINT.easing()),
                ),
        )
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum EmptyTone {
    #[default]
    Plain,
    Bad,
}

pub fn empty_icon(t: &Theme, icon: Icon, tone: EmptyTone) -> El {
    let c = &t.colors;
    row()
        .size(EMPTY_ICON, EMPTY_ICON)
        .mb(sp(1.5))
        .center()
        .radius(EMPTY_ICON_RADIUS)
        .fill(c.surface)
        .css_border(border::HAIRLINE, c.border)
        .child(glyph_sized(icon, sp(4.0)).color(match tone {
            EmptyTone::Plain => c.text_2,
            EmptyTone::Bad => c.bad,
        }))
}

pub fn list_empty(t: &Theme, title: impl Into<String>, detail: Option<String>) -> El {
    let c = &t.colors;
    let block = col()
        .items_center()
        .gap(sp(1.5))
        .px(sp(5.0))
        .py(sp(7.0))
        .child(
            text(title.into())
                .font(typography::style(
                    typography::size::BASE,
                    typography::weight::MEDIUM,
                ))
                .color(c.text),
        );
    match detail {
        Some(detail) => block.child(
            sm(t, |c| c.muted, detail)
                .wrap()
                .align(rune::Align::Center)
                .max_w(EMPTY_TEXT_WIDTH),
        ),
        None => block,
    }
}

pub fn num(content: impl Into<String>, size: f32, color: Color) -> El {
    text(content.into())
        .font(typography::numeric(size, typography::weight::NORMAL))
        .color(color)
}
