use mappd_theme::layout::CssLayout;
use mappd_theme::{Icon, Theme, border, motion, radius, typography};
use mappd_ui::button::{Button, Size};
use mappd_ui::glyph::glyph;
use rune::{Curve, El, Transition, Tx, row, text};

use crate::state::{App, Toast, ToastTone};

pub const BOTTOM: f32 = 16.0;
pub const EDGE: f32 = 16.0;
pub const GAP: f32 = 10.0;
pub const PAD: f32 = 8.0;
pub const PAD_LEFT: f32 = 12.0;
pub const MIN_WIDTH: f32 = 320.0;
pub const MAX_WIDTH: f32 = 520.0;
const FLOAT_FROM: f32 = -4.0;

pub fn icon(tone: ToastTone) -> Icon {
    match tone {
        ToastTone::Ok => Icon::CircleCheck,
        ToastTone::Info => Icon::Info,
        ToastTone::Bad => Icon::Alert,
    }
}

pub fn view(t: &Theme, toast: &Toast, can_undo: bool) -> El {
    let c = &t.colors;
    let ink = match toast.tone {
        ToastTone::Ok => c.ok,
        ToastTone::Info => c.muted,
        ToastTone::Bad => c.bad,
    };
    let mut body = row()
        .key("toast")
        .role(if toast.tone == ToastTone::Bad {
            "alert"
        } else {
            "status"
        })
        .items_center()
        .gap(GAP)
        .pt(PAD)
        .pr(PAD)
        .pb(PAD)
        .pl(PAD_LEFT)
        .min_w(MIN_WIDTH)
        .max_w(MAX_WIDTH)
        .max_w_full()
        .radius(radius::XL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .transition(Transition::offset(0.0, FLOAT_FROM).combined(Transition::opacity()))
        .transition_motion(
            Curve::tween(
                motion::FLOAT_IN.duration.as_secs_f32(),
                motion::FLOAT_IN.easing.easing(),
            ),
            Curve::Instant,
        )
        .child(glyph(icon(toast.tone)).color(ink).key("toast-icon"))
        .child(
            text(toast.text.clone())
                .key("toast-text")
                .font(typography::BASE)
                .color(c.text)
                .wrap()
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        );
    if can_undo {
        body = body.child(
            Button::text("toast-undo", "Undo")
                .size(Size::Small)
                .on_press(|s: &mut App, _: &mut Tx| s.toast_undo())
                .build(t),
        );
    }
    body.child(
        Button::icon("toast-close", Icon::Close, "Dismiss")
            .size(Size::Small)
            .on_press(|s: &mut App, _: &mut Tx| s.dismiss_toast())
            .build(t),
    )
}

pub fn layer(t: &Theme, toast: &Toast, can_undo: bool) -> El {
    row()
        .key("toast-layer")
        .pin(Some(EDGE), None, Some(EDGE), Some(BOTTOM))
        .justify_center()
        .child(view(t, toast, can_undo))
}
