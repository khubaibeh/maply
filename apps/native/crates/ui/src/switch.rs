use mappd_theme::controls::switch as tok;
use mappd_theme::{Theme, motion, radius};
use rune::{Curve, El, el};

use crate::ui::{InputKind, InputWatch};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SwitchState {
    #[default]
    Off,
    On,
    Mixed,
}

pub fn switch(t: &Theme, key: &str, state: SwitchState) -> El {
    let c = &t.colors;
    let on = state == SwitchState::On;
    let keys = InputWatch::now().kind() == InputKind::Key;
    let curve = |ease: mappd_theme::motion::Bezier| match keys {
        true => Curve::tween(0.0, motion::ease::LINEAR.easing()),
        false => Curve::tween(motion::dur::TOGGLE.as_secs_f32(), ease.easing()),
    };
    let lit = if on { 1.0 } else { 0.0 };
    let ink = el()
        .key(format!("{key}-ink"))
        .absolute(0.0, 0.0)
        .size(tok::W, tok::H)
        .radius(radius::FULL)
        .radial_gradient(
            [0.5, -0.15],
            [tok::W * 1.2, tok::H * 1.5],
            [(0.0, c.ink_top), (0.72, c.ink_bot)],
        )
        .opacity(lit)
        .opacity_motion(curve(motion::ease::CSS_EASE));
    let offset = match state {
        SwitchState::Off => 0.0,
        SwitchState::On => tok::TRAVEL,
        SwitchState::Mixed => tok::TRAVEL / 2.0,
    };
    let face = |a, b| {
        el().size(tok::KNOB, tok::KNOB)
            .radius(radius::FULL)
            .radial_gradient([0.35, 0.3], tok::KNOB * 0.955, [(0.0, a), (1.0, b)])
    };
    let knob = face(c.knob_a, c.knob_b)
        .key(format!("{key}-knob"))
        .absolute(tok::INSET + offset, tok::INSET)
        .box_shadow(tok::KNOB_SHADOW.shadow())
        .frame_motion(curve(motion::ease::IN_OUT))
        .child(
            face(c.knob_on_a, c.knob_on_b)
                .key(format!("{key}-knob-on"))
                .absolute(0.0, 0.0)
                .opacity(lit)
                .opacity_motion(curve(motion::ease::CSS_EASE)),
        );
    el().key(key.to_owned())
        .size(tok::W, tok::H)
        .radius(radius::FULL)
        .fill(c.border_strong)
        .a11y_hidden()
        .child(ink)
        .child(knob)
}
