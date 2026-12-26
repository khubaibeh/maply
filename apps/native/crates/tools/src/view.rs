use kurbo::Point;
use mappd_model::doc::Paint;
use mappd_stage::camera::View;
use mappd_theme::layout::CssLayout;
use mappd_theme::{Css, Theme};
use rune::{Color, El, Key, KeyEvent, Shadow, TextEdit, TextStyle, Tx, el, text_input};

use crate::create::{Axis, Draft};
use crate::text::{TEXT_LABEL, TextLayout, Writing};

pub const DRAFT_KEY: &str = "tool-draft";
pub const GUIDE_KEY: &str = "tool-guide";
pub const TEXT_KEY: &str = "stage-text";
pub const GUIDE_LINE: Css = Css::hex(0xe5484d);
pub const DRAFT_TINT: f32 = 0.07;
pub const TEXT_LIFT: f64 = 0.125;
pub const AUTO_ROOM: f64 = 4.0;

fn screen(view: View, x: f64, y: f64) -> (f32, f32) {
    let p = view.to_screen(Point::new(x, y));
    (p.x as f32, p.y as f32)
}

pub fn draft_view(t: &Theme, draft: &Draft, view: View) -> Vec<El> {
    let accent = t.colors.accent;
    let (x0, y0) = screen(view, draft.rect.x0, draft.rect.y0);
    let (x1, y1) = screen(view, draft.rect.x1, draft.rect.y1);
    let (w, h) = (x1 - x0, y1 - y0);
    let mut shape = el()
        .key(DRAFT_KEY)
        .absolute(x0, y0)
        .size(w, h)
        .fill(accent.alpha(DRAFT_TINT))
        .css_border(1.0, accent);
    if draft.round {
        shape = shape.radius(w.min(h) / 2.0);
    }
    let line = GUIDE_LINE.color();
    let mut out = vec![shape];
    out.extend(draft.guides.iter().enumerate().map(|(i, g)| {
        let key = format!("{GUIDE_KEY}-{i}");
        match g.axis {
            Axis::X => {
                let (x, a) = screen(view, g.at, g.from);
                let (_, b) = screen(view, g.at, g.to);
                el().key(key)
                    .absolute(x - 0.5, a.min(b))
                    .size(1.0, (b - a).abs())
                    .fill(line)
            }
            Axis::Y => {
                let (a, y) = screen(view, g.from, g.at);
                let (b, _) = screen(view, g.to, g.at);
                el().key(key)
                    .absolute(a.min(b), y - 0.5)
                    .size((b - a).abs(), 1.0)
                    .fill(line)
            }
        }
    }));
    out
}

pub(crate) fn paint(paint: Paint) -> Color {
    match paint {
        Paint::None => Color::TRANSPARENT,
        Paint::Color(c) => Color::srgb(c.rgb).alpha(f32::from(c.alpha.unwrap_or(255)) / 255.0),
    }
}

pub type FieldOf<S> = fn(&mut S) -> &mut TextEdit;
pub type Commit<S> = fn(&mut S, &mut Tx);

pub fn text_box<S: 'static>(
    t: &Theme,
    writing: &Writing,
    layout: TextLayout,
    view: View,
    field: FieldOf<S>,
    commit: Commit<S>,
) -> El {
    let target = writing.target();
    let zoom = view.zoom;
    let (left, top) = screen(view, target.at.x, layout.top);
    let lift = (target.font_size * TEXT_LIFT * zoom) as f32;
    let width = match layout.wrap {
        None => layout.size.width * zoom + AUTO_ROOM,
        Some(wrap) => wrap * zoom,
    };
    let color = paint(target.fill);
    text_input(
        &writing.field,
        TextStyle::new((target.font_size * zoom) as f32, 400.0),
    )
    .key(TEXT_KEY)
    .label(TEXT_LABEL)
    .spellcheck(false)
    .return_inserts_newline(true)
    .color(color)
    .caret_color(color)
    .absolute(left, top - lift)
    .size(width as f32, (layout.size.height * zoom) as f32)
    .box_shadow(Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: 1.0,
        color: t.colors.accent,
        inset: false,
    })
    .on_mount(|_: &mut S, tx: &mut Tx| tx.focus(TEXT_KEY, false))
    .on_edit(field)
    .on_submit(move |s: &mut S, tx: &mut Tx| commit(s, tx))
    .on_input_key(move |s: &mut S, ev: &KeyEvent, tx: &mut Tx| {
        if ev.key != Key::Escape {
            return false;
        }
        commit(s, tx);
        true
    })
    .on_focus_change(move |s: &mut S, focused: bool, tx: &mut Tx| {
        if !focused {
            commit(s, tx);
        }
    })
}
