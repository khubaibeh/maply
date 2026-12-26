use mappd_stage_menu::entries::{self, Item};
use mappd_stage_menu::view::{
    BAR_BOTTOM, Open, StageMenu, point_bar, selection_bar, shows_point_bar, shows_selection_bar,
};
use mappd_theme::layout::CssLayout;
use mappd_theme::{Theme, border, shell, z};
use mappd_ui::bits::updating_pill;
use mappd_ui::keys::Platform;
use rune::{El, Tx, el, row};

use crate::engine::UNBUILT;
use crate::state::{App, Phase, Screen};
use crate::{assign, covers, rail, slots, toast};

pub const UPDATING_TOP: f32 = 12.0;
pub const UPDATING_TEXT: &str = "Other tab is updating";
pub const BAR_LAYER: &str = "stage-bar-layer";

pub fn over(layer: El) -> El {
    layer.pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
}

pub fn view(app: &App, t: &'static Theme, window: (f32, f32)) -> El {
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
        .child(slots::canvas(app, t, window));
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
    if let Some(bar) = bar(app, t) {
        wrap = wrap.child(
            row()
                .key(BAR_LAYER)
                .pin(Some(0.0), None, Some(0.0), Some(BAR_BOTTOM))
                .justify_center()
                .paint_order(z::Z10)
                .child(bar),
        );
    }
    if app.screen == Screen::Canvas {
        wrap = wrap.child(rail::layer(app, t).paint_order(z::Z6));
    }
    if app.phase == Phase::Opening && !app.booting {
        wrap = wrap.child(over(covers::opening(t)).paint_order(z::Z5));
    }
    if let Some(import) = &app.importing {
        wrap = wrap.child(over(covers::importing(t, import)).paint_order(z::Z5));
    }
    if let Phase::Failed(reason) = &app.phase {
        wrap =
            wrap.child(over(covers::failed(t, Some(reason), app.has_session())).paint_order(z::Z6));
    }
    if app.screen == Screen::Canvas && app.phase == Phase::Ready {
        wrap = wrap.child(assign::layer(app, t).paint_order(z::Z7));
    }
    if app.screen == Screen::Names && app.phase == Phase::Ready {
        wrap = wrap.child(slots::names(app, t).paint_order(z::Z7));
    }
    if let Some(note) = &app.toast {
        wrap = wrap.child(toast::layer(t, note, app.toast_can_undo()).paint_order(z::Z20));
    }
    wrap
}

fn bar(app: &App, t: &Theme) -> Option<El> {
    let shown = app.shown();
    let points = app.stage_points();
    if shows_point_bar(&shown, points.as_ref()) {
        return points
            .as_ref()
            .map(|points| point_bar(t, points, |s: &mut App, what, _: &mut Tx| s.stage_bar(what)));
    }
    let selection = app.engine.selection();
    shows_selection_bar(&shown, Some(&selection), points.as_ref()).then(|| {
        selection_bar(
            t,
            &selection,
            app.stage_menu.is_some(),
            |s: &mut App, what, _: &mut Tx| s.stage_bar(what),
        )
    })
}

pub fn menu(app: &App, t: &Theme, open: Open) -> El {
    let selection = app.engine.selection();
    let points = app.stage_points();
    let mut layout = entries::layout(Some(&selection), points.as_ref(), Platform::current());
    for entry in layout.groups.iter_mut().flatten() {
        if matches!(
            entry.item,
            Item::EditPoints | Item::Cut | Item::Copy | Item::Paste
        ) {
            entry.reason.get_or_insert_with(|| UNBUILT.to_owned());
        }
    }
    StageMenu {
        layout: &layout,
        read_only: app.read_only(),
        open,
        stage: slots::CANVAS,
        back: slots::STAGE_VIEW,
    }
    .build(
        t,
        |s: &mut App, pick, tx: &mut Tx| s.stage_pick(pick, tx),
        |s: &mut App, _: &mut Tx| s.close_stage_menu(),
    )
}
