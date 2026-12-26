use mappd_theme::{Theme, shell};
use rune::{El, Shadow, col, el};

use crate::inspector;
use crate::state::App;

pub const LEFT: &str = "left-slot";
pub const CANVAS: &str = "canvas-slot";
pub const NAMES: &str = "names-slot";
pub const RIGHT: &str = "right-slot";

pub fn left(app: &App, t: &Theme) -> El {
    col()
        .key(LEFT)
        .w(shell::LEFT)
        .h_full()
        .ml(shell::GUTTER)
        .fill(t.colors.chrome)
        .child(mappd_elements::view(app).w_full().h_full())
}

pub fn canvas(_app: &App, _t: &Theme) -> El {
    el().key(CANVAS)
        .role("application")
        .label("Drawing canvas")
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
        .child(inspector::view(app, t))
}
