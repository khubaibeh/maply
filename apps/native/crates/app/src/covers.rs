use mappd_theme::{Icon, Theme, sp, typography};
use mappd_ui::bits::{EmptyTone, empty_icon, progress_bar, spinner};
use mappd_ui::button::{Button, Look, Size};
use rune::{Align, Color, El, Tx, col, row, text};

use crate::state::{App, Import, Request};
use crate::text::FAILED_FALLBACK;

pub const GAP: f32 = 8.0;
pub const PAD: f32 = 24.0;
pub const REASON_WIDTH: f32 = 300.0;
pub const BUTTON_SHIFT: f32 = 4.0;
pub const ACTIONS_SHIFT: f32 = 6.0;

fn cover(key: &str, role: &'static str, fill: Color) -> El {
    col()
        .key(key.to_owned())
        .role(role)
        .w_full()
        .h_full()
        .items_center()
        .justify_center()
        .gap(GAP)
        .padding(PAD)
        .fill(fill)
}

fn heading(t: &Theme, content: impl Into<String>) -> El {
    text(content.into())
        .font(typography::style(
            typography::size::LG,
            typography::weight::SEMIBOLD,
        ))
        .color(t.colors.text)
        .wrap()
        .align(Align::Center)
}

pub fn opening(t: &Theme) -> El {
    cover("opening-cover", "status", t.colors.stage)
        .child(spinner(t))
        .child(heading(t, "Opening project…"))
}

pub fn importing(t: &Theme, import: &Import) -> El {
    cover("import-cover", "status", t.colors.stage)
        .child(spinner(t))
        .child(heading(t, import.label()))
        .child(progress_bar(t))
        .child(
            Button::text("import-cancel", "Cancel")
                .size(Size::Small)
                .look(Look::Outline)
                .on_press(|s: &mut App, _: &mut Tx| s.cancel_import())
                .build(t)
                .mt(BUTTON_SHIFT),
        )
}

pub fn failed(t: &Theme, error: Option<&str>, stored: bool) -> El {
    let c = &t.colors;
    cover("failed-cover", "alert", c.stage)
        .child(empty_icon(t, Icon::FileX, EmptyTone::Bad))
        .child(heading(t, "This project failed to open"))
        .child(
            text(error.unwrap_or(FAILED_FALLBACK).to_owned())
                .key("failed-reason")
                .font(typography::BASE)
                .color(c.muted)
                .wrap()
                .align(Align::Center)
                .max_w(REASON_WIDTH),
        )
        .child(
            row()
                .gap(sp(2.0))
                .mt(ACTIONS_SHIFT)
                .child(
                    Button::text("failed-all", "All projects")
                        .lead(Icon::Folder)
                        .size(Size::Small)
                        .look(Look::Outline)
                        .disabled(!stored || !Request::AllProjects.ready())
                        .on_press(|s: &mut App, tx: &mut Tx| s.request(Request::AllProjects, tx))
                        .build(t)
                        .mt(BUTTON_SHIFT),
                )
                .child(
                    Button::text("failed-retry", "Try again")
                        .lead(Icon::Refresh)
                        .size(Size::Small)
                        .look(Look::Solid)
                        .on_press(|s: &mut App, _: &mut Tx| s.open())
                        .build(t)
                        .mt(BUTTON_SHIFT),
                ),
        )
}

pub fn boot(t: &Theme) -> El {
    cover("boot-cover", "status", t.colors.chrome)
        .label("Opening mappd")
        .child(spinner(t))
        .child(heading(t, "Opening mappd…"))
}
