use mappd_theme::layout::CssLayout;
use mappd_theme::{Theme, border, shell, z};
use mappd_ui::bits::updating_pill;
use rune::{El, el, row};

use crate::state::{App, Phase, Screen};
use crate::{covers, slots, toast};

pub const UPDATING_TOP: f32 = 12.0;
pub const UPDATING_TEXT: &str = "Other tab is updating";

pub fn over(layer: El) -> El {
    layer.pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
}

pub fn view(app: &App, t: &Theme) -> El {
    let c = &t.colors;
    let mut wrap = el()
        .key("stage")
        .role("main")
        .label(match app.screen {
            Screen::Canvas => "Canvas",
            Screen::Names => "Names",
        })
        .h_full()
        .min_w(0.0)
        .mx(shell::GUTTER)
        .css_border(border::HAIRLINE, c.border)
        .radius(shell::STAGE_RADIUS)
        .clip_rounded(shell::STAGE_RADIUS)
        .fill(c.stage)
        .child(slots::canvas(app, t));
    if app.project.updating {
        wrap = wrap.child(
            row()
                .key("updating-layer")
                .pin(Some(0.0), Some(UPDATING_TOP), Some(0.0), None)
                .justify_center()
                .paint_order(z::Z3)
                .child(updating_pill(t, "updating", UPDATING_TEXT)),
        );
    }
    if app.phase == Phase::Opening && !app.booting {
        wrap = wrap.child(over(covers::opening(t)).paint_order(z::Z5));
    }
    if let Some(import) = &app.importing {
        wrap = wrap.child(over(covers::importing(t, import)).paint_order(z::Z5));
    }
    if let Phase::Failed(reason) = &app.phase {
        wrap = wrap.child(over(covers::failed(t, Some(reason))).paint_order(z::Z6));
    }
    if app.screen == Screen::Names && app.phase == Phase::Ready {
        wrap = wrap.child(slots::names(app, t).paint_order(z::Z7));
    }
    if let Some(note) = &app.toast {
        wrap = wrap.child(toast::layer(t, note, app.toast_can_undo()).paint_order(z::Z20));
    }
    wrap
}
