use mappd_theme::{Icon, Theme, border, radius, sp, typography};
use rune::{El, Shadow, TextEdit, row, text_input};

use crate::field::RING;
use crate::glyph::glyph;

pub const HEIGHT: f32 = 26.0;
pub const TALL: f32 = 30.0;
pub const PROJECT_HEIGHT: f32 = 24.0;
pub const PROJECT_MIN: f32 = 48.0;
pub const PROJECT_MAX: f32 = 320.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SearchSize {
    Base,
    Tall,
}

fn inset(t: &Theme) -> Shadow {
    Shadow {
        x: 0.0,
        y: 1.0,
        blur: 1.0,
        spread: 0.0,
        color: t.colors.f_in,
        inset: true,
    }
}

fn ring(t: &Theme) -> Shadow {
    Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: RING,
        color: t.colors.ff_ring,
        inset: false,
    }
}

pub fn search_box(
    t: &Theme,
    key: &str,
    label: &str,
    edit: &TextEdit,
    placeholder: &str,
    size: SearchSize,
) -> El {
    let c = &t.colors;
    let (height, font) = match size {
        SearchSize::Base => (HEIGHT, typography::size::SM),
        SearchSize::Tall => (TALL, typography::size::BASE),
    };
    let input = text_input(edit, typography::style(font, typography::weight::NORMAL))
        .key(format!("{key}-input"))
        .label(label.to_owned())
        .single_line()
        .color(c.text)
        .placeholder(placeholder.to_owned(), c.muted)
        .grow(1.0)
        .min_w(0.0);
    row()
        .key(key.to_owned())
        .role("search")
        .h(height)
        .pl(sp(2.0) + border::HAIRLINE)
        .pr(sp(1.0) + border::HAIRLINE)
        .gap(sp(2.0))
        .items_center()
        .radius(radius::MD)
        .fill(c.fface)
        .border_gradient(border::HAIRLINE, c.f_top, c.f_bot)
        .box_shadow(inset(t))
        .focus_within_ring(RING + border::HAIRLINE, -border::HAIRLINE, c.ff_ring)
        .child(glyph(Icon::Search).color(c.muted).inert())
        .child(input)
}

pub fn project_input(t: &Theme, key: &str, label: &str, edit: &TextEdit) -> El {
    let c = &t.colors;
    let input = text_input(
        edit,
        typography::style(typography::size::BASE, typography::weight::MEDIUM),
    )
    .key(key.to_owned())
    .label(label.to_owned())
    .single_line()
    .color(c.text)
    .min_w(PROJECT_MIN - 2.0 * (6.0 + border::HAIRLINE))
    .max_w(PROJECT_MAX - 2.0 * (6.0 + border::HAIRLINE));
    row()
        .h(PROJECT_HEIGHT)
        .items_center()
        .px(6.0 + border::HAIRLINE)
        .radius(radius::MD)
        .fill(c.fface)
        .border(border::HAIRLINE, c.ff_line)
        .box_shadow(ring(t))
        .child(input)
}
