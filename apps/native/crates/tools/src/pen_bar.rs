use mappd_theme::layout::CssLayout;
use mappd_theme::{Theme, border, radius, typography};
use mappd_ui::button::{Button, Look, Size};
use mappd_ui::keys::Platform;
use rune::{El, Tx, el, row, text};

use crate::pen_tool::PenStatus;

pub const PEN_BAR_KEY: &str = "stage-pen";
pub const PEN_BAR_LABEL: &str = "Pen";
pub const PEN_BAR_TOP: f32 = 12.0;
pub const PEN_HINT: &str = "Enter to finish · Esc to discard";
pub const RING_HINT: &str = "Click a ring to continue the path";
pub const IDLE_HINT: &str = "Click for a corner · drag for a curve";
pub const FINISH_KEY: &str = "pen-finish";
pub const CLOSE_KEY: &str = "pen-close";
pub const FREE_KEY: &str = "pen-free";
pub const FRESH_KEY: &str = "pen-fresh";
const BAR_PAD: f32 = 4.0;
const BAR_GAP: f32 = 2.0;
const LABEL_PL: f32 = 8.0;
const SEP_H: f32 = 16.0;
const SEP_ML: f32 = 8.0;
const SEP_MR: f32 = 4.0;

pub fn press_hint(platform: Platform) -> String {
    format!(
        "{}: independent handle · {}: 45°",
        platform.alt_key(),
        platform.shift_key()
    )
}

pub fn spoken(status: &PenStatus) -> &'static str {
    if status.drafting {
        PEN_HINT
    } else if status.armed {
        RING_HINT
    } else {
        IDLE_HINT
    }
}

pub fn hint(status: &PenStatus, pressing: bool, platform: Platform) -> String {
    if pressing {
        press_hint(platform)
    } else {
        spoken(status).to_owned()
    }
}

pub type PenAct<S> = fn(&mut S, &mut Tx);

#[derive(Clone, Copy)]
pub struct PenActs<S> {
    pub finish: PenAct<S>,
    pub close: PenAct<S>,
    pub independent: PenAct<S>,
    pub fresh: PenAct<S>,
}

pub fn pen_bar<S: 'static>(
    t: &Theme,
    status: &PenStatus,
    pressing: bool,
    platform: Platform,
    acts: PenActs<S>,
) -> El {
    let c = &t.colors;
    let label = text(hint(status, pressing, platform))
        .font(typography::style(
            typography::size::SM,
            typography::weight::NORMAL,
        ))
        .color(c.muted)
        .pl(LABEL_PL);
    let sep = el()
        .w(border::HAIRLINE)
        .h(SEP_H)
        .ml(SEP_ML)
        .mr(SEP_MR)
        .fill(c.border)
        .a11y_hidden();
    let mut bar = row()
        .key(PEN_BAR_KEY)
        .role("toolbar")
        .label(PEN_BAR_LABEL)
        .items_center()
        .gap(BAR_GAP)
        .padding(BAR_PAD)
        .radius(radius::XXL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .child(label)
        .child(sep)
        .child(
            Button::text(FREE_KEY, "Independent")
                .size(Size::Small)
                .pressed(status.independent)
                .on_press(acts.independent)
                .build(t),
        );
    if status.drafting {
        bar = bar.child(
            Button::text(CLOSE_KEY, "Close")
                .size(Size::Small)
                .disabled(!status.can_close)
                .on_press(acts.close)
                .build(t),
        );
    }
    if status.armed {
        bar = bar.child(
            Button::text(FRESH_KEY, "New path")
                .size(Size::Small)
                .on_press(acts.fresh)
                .build(t),
        );
    }
    if status.drafting {
        bar = bar.child(
            Button::text(FINISH_KEY, "Finish")
                .size(Size::Small)
                .look(Look::Solid)
                .disabled(!status.can_finish)
                .on_press(acts.finish)
                .build(t),
        );
    }
    bar
}
