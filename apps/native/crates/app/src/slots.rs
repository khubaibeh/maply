use mappd_stage::look::Look;
use mappd_theme::{Scheme, Theme, motion, shell};
use rune::{Curve, Edge, El, PointerEvent, Shadow, TextEdit, Transition, Tx, col, el};

use crate::state::App;
use crate::{assign, inspector};

pub const LEFT: &str = "left-slot";
pub const CANVAS: &str = "canvas-slot";
pub const NAMES: &str = "names-slot";
pub const RIGHT: &str = "right-slot";
pub const STAGE_VIEW: &str = "stage-view";

pub fn left(app: &App, t: &'static Theme) -> El {
    col()
        .key(LEFT)
        .w(shell::LEFT)
        .h_full()
        .ml(shell::GUTTER)
        .fill(t.colors.chrome)
        .child(mappd_elements::view(app, t).w_full().h_full())
}

fn text_field(s: &mut App) -> &mut TextEdit {
    s.text_field()
}

fn commit_text(s: &mut App, tx: &mut Tx) {
    let _ = s.commit_text();
    tx.request_poll();
}

fn overlays(app: &App, t: &'static Theme) -> Vec<El> {
    let view = app.stage.view(app.engine.as_ref());
    let mut out = app.tools.overlays(
        t,
        app.engine.as_ref(),
        view,
        &mut *app.measure(),
        text_field,
        commit_text,
    );
    out.extend(assign::key_labels(app, t));
    out
}

pub fn canvas(app: &App, t: &'static Theme, window: (f32, f32)) -> El {
    let scheme = match t.scheme {
        Scheme::Light => "light",
        Scheme::Dark => "dark",
    };
    el().key(CANVAS)
        .role("application")
        .label("Drawing canvas")
        .on_secondary_press_local(|s: &mut App, p: PointerEvent, _: &mut Tx| {
            s.context_click([p.x, p.y])
        })
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .child(mappd_stage::view::view(app, window, overlays(app, t)))
        .child(
            el().key(format!("stage-look-{scheme}"))
                .absolute(0.0, 0.0)
                .w(0.0)
                .h(0.0)
                .a11y_hidden()
                .on_layout(move |s: &mut App, _: [f32; 4]| {
                    s.scheme = t.scheme;
                    s.stage.set_look(Look::of(t));
                }),
        )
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
