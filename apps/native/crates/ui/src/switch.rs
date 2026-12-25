use mappd_theme::controls::switch as tok;
use mappd_theme::{Theme, motion, radius};
use rune::{Curve, El, el};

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
    let curve = |ease: mappd_theme::motion::Bezier| {
        Curve::tween(motion::dur::TOGGLE.as_secs_f32(), ease.easing())
    };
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
        .opacity(if on { 1.0 } else { 0.0 })
        .opacity_motion(curve(motion::ease::CSS_EASE));
    let (a, b) = if on {
        (c.knob_on_a, c.knob_on_b)
    } else {
        (c.knob_a, c.knob_b)
    };
    let offset = match state {
        SwitchState::Off => 0.0,
        SwitchState::On => tok::TRAVEL,
        SwitchState::Mixed => tok::TRAVEL / 2.0,
    };
    let knob = el()
        .key(format!("{key}-knob"))
        .absolute(tok::INSET + offset, tok::INSET)
        .size(tok::KNOB, tok::KNOB)
        .radius(radius::FULL)
        .radial_gradient([0.35, 0.3], tok::KNOB * 0.955, [(0.0, a), (1.0, b)])
        .box_shadow(tok::KNOB_SHADOW.shadow())
        .frame_motion(curve(motion::ease::IN_OUT));
    el().key(key.to_owned())
        .size(tok::W, tok::H)
        .radius(radius::FULL)
        .fill(c.border_strong)
        .a11y_hidden()
        .child(ink)
        .child(knob)
}
