use mappd_theme::{Css, Theme, motion, radius};
use rune::{Curve, El, Shadow, el};

pub const WIDTH: f32 = 30.0;
pub const HEIGHT: f32 = 18.0;
pub const KNOB: f32 = 14.0;
const INSET: f32 = 2.0;
const TRAVEL: f32 = 12.0;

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
        .size(WIDTH, HEIGHT)
        .radius(radius::FULL)
        .radial_gradient(
            [0.5, -0.15],
            [WIDTH * 1.2, HEIGHT * 1.5],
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
        SwitchState::On => TRAVEL,
        SwitchState::Mixed => TRAVEL / 2.0,
    };
    let knob = el()
        .key(format!("{key}-knob"))
        .absolute(INSET + offset, INSET)
        .size(KNOB, KNOB)
        .radius(radius::FULL)
        .radial_gradient([0.35, 0.3], KNOB * 0.955, [(0.0, a), (1.0, b)])
        .box_shadow(Shadow {
            x: 0.0,
            y: 1.0,
            blur: 2.0,
            spread: 0.0,
            color: Css::rgba(0, 0, 0, 0.25).color(),
            inset: false,
        })
        .frame_motion(curve(motion::ease::IN_OUT));
    el().key(key.to_owned())
        .size(WIDTH, HEIGHT)
        .radius(radius::FULL)
        .fill(c.border_strong)
        .a11y_hidden()
        .child(ink)
        .child(knob)
}
