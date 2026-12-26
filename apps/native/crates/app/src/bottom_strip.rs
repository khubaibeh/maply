use mappd_model::engine::SaveState;
use mappd_theme::layout::spacer;
use mappd_theme::{Icon, Theme, border, radius, shell, typography};
use mappd_ui::bits::sep;
use mappd_ui::button::{Button, Look, Size};
use mappd_ui::focus::FocusRing;
use mappd_ui::tip::{Tip, TipSide};
use rune::{Color, El, Tx, el, row, text};

use crate::state::{App, ViewKind};
use crate::text::{combo, grouped, save_state_text, shift_key, zoom_label};

pub const ZOOM_HEIGHT: f32 = 24.0;
pub const ZOOM_MIN: f32 = 46.0;
pub const ZOOM_PAD_X: f32 = 4.0;
pub const FIRST_PULL: f32 = -4.0;
pub const SEP_X: f32 = 6.0;
pub const CURSOR_CH: f32 = 12.0;
pub const COUNTS_PAD_X: f32 = 4.0;
pub const SAVE_MIN: f32 = 64.0;
pub const SAVE_PAD_LEFT: f32 = 4.0;
pub const SAVE_GAP: f32 = 6.0;
pub const SAVE_DOT: f32 = 6.0;
pub const IDLE_CURSOR: &str = "–";

pub fn counts_text(total: usize, selected: usize) -> String {
    let mut out = match total {
        0 => "Empty".to_owned(),
        1 => "1 element".to_owned(),
        n => format!("{} elements", grouped(n)),
    };
    if selected > 0 {
        out.push_str(&format!(" · {} selected", grouped(selected)));
    }
    out
}

fn small(
    t: &Theme,
    key: &str,
    icon: Icon,
    label: &str,
    tip: String,
    kind: ViewKind,
    side: TipSide,
) -> El {
    Button::icon(key, icon, label)
        .size(Size::Small)
        .on_press(move |s: &mut App, _: &mut Tx| s.request_view(kind))
        .build(t)
        .tip_on(&tip, side)
}

fn zoom_value(t: &Theme, zoom: f64) -> El {
    let c = &t.colors;
    let percent = zoom_label(zoom);
    row()
        .key("zoom-value")
        .role("button")
        .label(format!("Zoom {percent}, reset to 100%"))
        .h(ZOOM_HEIGHT)
        .min_w(ZOOM_MIN)
        .px(ZOOM_PAD_X + border::HAIRLINE)
        .items_center()
        .justify_center()
        .radius(radius::MD)
        .fill(Color::TRANSPARENT)
        .hover_fill(c.hover)
        .press_fill(c.active)
        .focus_ring_web(t)
        .focusable(true)
        .press_on_return()
        .on_press(|s: &mut App, _: &mut Tx| s.request_view(ViewKind::Actual))
        .child(
            text(percent)
                .font(typography::numeric(
                    typography::size::SM,
                    typography::weight::NORMAL,
                ))
                .color(c.text),
        )
        .tip_on(
            &format!("Actual size  {}", combo(&[shift_key(), "0"])),
            TipSide::Up,
        )
}

fn save_state(t: &Theme, state: SaveState) -> El {
    let c = &t.colors;
    let dot = match state {
        SaveState::Saved => c.ok,
        SaveState::Saving => c.accent,
        SaveState::Unsaved => c.warn,
        SaveState::Failed => c.bad,
        SaveState::None | SaveState::ReadOnly => c.muted,
    };
    let ink = if state == SaveState::Failed {
        c.bad
    } else {
        c.muted
    };
    let mark = el().size(SAVE_DOT, SAVE_DOT).radius(radius::FULL).fill(dot);
    row()
        .key("save-state")
        .role("status")
        .items_center()
        .gap(SAVE_GAP)
        .min_w(SAVE_MIN)
        .pl(SAVE_PAD_LEFT)
        .child(mark.key("save-dot"))
        .child(text(save_state_text(state)).font(typography::SM).color(ink))
}

pub fn view(app: &App, t: &Theme) -> El {
    let c = &t.colors;
    let doc = app.engine.doc();
    let selected = app.engine.selection().size;
    let zoom = app.engine.camera().zoom;
    let snap = app.engine.snap();
    let shift = shift_key();
    let cursor_width = CURSOR_CH * typography::size::SM * 0.6;
    row()
        .key("bottom-strip")
        .role("status")
        .label("Status")
        .h_full()
        .items_center()
        .gap(shell::BOTTOM_GAP)
        .px(shell::BOTTOM_PAD_X)
        .fill(c.chrome)
        .child(
            small(
                t,
                "zoom-out",
                Icon::Minus,
                "Zoom out",
                "Zoom out  −".to_owned(),
                ViewKind::Out,
                TipSide::UpStart,
            )
            .ml(FIRST_PULL),
        )
        .child(zoom_value(t, zoom))
        .child(small(
            t,
            "zoom-in",
            Icon::Plus,
            "Zoom in",
            "Zoom in  +".to_owned(),
            ViewKind::In,
            TipSide::Up,
        ))
        .child(small(
            t,
            "zoom-fit",
            Icon::Fit,
            "Zoom to fit",
            format!("Fit canvas  {}", combo(&[shift, "1"])),
            ViewKind::Fit,
            TipSide::Up,
        ))
        .child(sep(t).mx(SEP_X))
        .child(
            text(IDLE_CURSOR)
                .key("cursor")
                .font(typography::numeric(
                    typography::size::SM,
                    typography::weight::NORMAL,
                ))
                .color(c.text_2)
                .min_w(cursor_width)
                .opacity(0.0)
                .a11y_hidden(),
        )
        .child(spacer())
        .child(
            text(counts_text(doc.total, selected))
                .key("counts")
                .font(typography::numeric(
                    typography::size::SM,
                    typography::weight::NORMAL,
                ))
                .color(c.text_2)
                .px(COUNTS_PAD_X),
        )
        .child(sep(t).mx(SEP_X))
        .child(
            Button::text("snap", "Snap")
                .lead(Icon::Magnet)
                .size(Size::Small)
                .look(Look::Quiet)
                .pressed(snap)
                .on_press(|s: &mut App, _: &mut Tx| s.toggle_snap())
                .build(t)
                .tip_on(
                    if snap { "Snapping on" } else { "Snapping off" },
                    TipSide::Up,
                ),
        )
        .child(sep(t).mx(SEP_X))
        .child(save_state(t, app.save))
}
