use mappd_theme::{Theme, motion, shell};
use rune::{Curve, Edge, El, PointerEvent, Shadow, Transition, Tx, col, el};

use crate::inspector;
use crate::state::App;

pub const LEFT: &str = "left-slot";
pub const CANVAS: &str = "canvas-slot";
pub const NAMES: &str = "names-slot";
pub const RIGHT: &str = "right-slot";

pub fn left(app: &App, t: &'static Theme) -> El {
    col()
        .key(LEFT)
        .w(shell::LEFT)
        .h_full()
        .ml(shell::GUTTER)
        .fill(t.colors.chrome)
        .child(mappd_elements::view(app, t).w_full().h_full())
}

pub fn canvas(_app: &App, _t: &Theme) -> El {
    el().key(CANVAS)
        .role("application")
        .label("Drawing canvas")
        .focusable(true)
        .on_secondary_press_local(|s: &mut App, p: PointerEvent, _: &mut Tx| {
            s.open_stage_menu([p.x, p.y])
        })
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
}

pub fn names(_app: &App, t: &Theme) -> El {
    el().key(NAMES)
        .role("tabpanel")
        .label("Names")
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .fill(t.colors.bg)
}

pub fn right(app: &App, t: &Theme) -> El {
    col()
        .key(RIGHT)
        .role("region")
        .label("Properties")
        .w(shell::RIGHT)
        .h_full()
        .mr(shell::GUTTER)
        .fill(t.colors.chrome)
        .box_shadow(Shadow {
            x: -shell::GUTTER,
            y: 0.0,
            blur: 0.0,
            spread: 0.0,
            color: t.colors.chrome,
            inset: false,
        })
        .transition(
            Transition::move_edge(Edge::Trailing)
                .combined(Transition::offset(shell::GUTTER, 0.0))
                .fade_last(0.01),
        )
        .transition_motion(
            Curve::tween(
                motion::dur::DRAWER.as_secs_f32(),
                motion::ease::DRAWER.easing(),
            ),
            Curve::tween(
                motion::dur::DRAWER_OUT.as_secs_f32(),
                motion::ease::DRAWER.easing(),
            ),
        )
        .child(inspector::view(app, t))
}
