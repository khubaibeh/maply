use mappd_theme::controls::{field, search as tok};
use mappd_theme::{Icon, Theme, border, radius, sp, typography};
use rune::{El, Shadow, TextEdit, row, text_input};

use crate::field::{FieldLook, field_box};
use crate::glyph::glyph;
use crate::ui::{has_focus_within, track_focus_within};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SearchSize {
    Base,
    Tall,
}

fn ring(t: &Theme) -> Shadow {
    Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: field::RING,
        color: t.colors.ff_ring,
        inset: false,
    }
}

pub fn search_box<S: 'static>(
    t: &Theme,
    key: &str,
    label: &str,
    edit: &TextEdit,
    access: fn(&mut S) -> &mut TextEdit,
    placeholder: &str,
    size: SearchSize,
) -> El {
    let c = &t.colors;
    let (height, font) = match size {
        SearchSize::Base => (tok::H, typography::size::SM),
        SearchSize::Tall => (tok::H_TALL, typography::size::BASE),
    };
    let input = text_input(edit, typography::style(font, typography::weight::NORMAL))
        .key(format!("{key}-input"))
        .label(label.to_owned())
        .single_line()
        .color(c.text)
        .placeholder(placeholder.to_owned(), c.muted)
        .on_edit(access)
        .grow(1.0)
        .min_w(0.0);
    let look = if has_focus_within(key) {
        FieldLook::Focus
    } else {
        FieldLook::Rest
    };
    let search = field_box(t, look)
        .key(key.to_owned())
        .role("search")
        .h(height)
        .pl(sp(2.0) + border::HAIRLINE)
        .pr(sp(1.0) + border::HAIRLINE)
        .child(glyph(Icon::Search).color(c.muted).inert())
        .child(input);
    track_focus_within(search, key)
}

pub fn project_input<S: 'static>(
    t: &Theme,
    key: &str,
    label: &str,
    edit: &TextEdit,
    access: fn(&mut S) -> &mut TextEdit,
) -> El {
    let c = &t.colors;
    let input = text_input(
        edit,
        typography::style(typography::size::BASE, typography::weight::MEDIUM),
    )
    .key(key.to_owned())
    .label(label.to_owned())
    .single_line()
    .color(c.text)
    .on_edit(access)
    .min_w(tok::PROJECT_MIN_W - 2.0 * (6.0 + border::HAIRLINE))
    .max_w(tok::PROJECT_MAX_W - 2.0 * (6.0 + border::HAIRLINE));
    row()
        .h(tok::PROJECT_H)
        .items_center()
        .px(6.0 + border::HAIRLINE)
        .radius(radius::MD)
        .fill(c.fface)
        .border(border::HAIRLINE, c.ff_line)
        .box_shadow(ring(t))
        .child(input)
}
