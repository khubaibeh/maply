use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bezier(pub f32, pub f32, pub f32, pub f32);

impl Bezier {
    pub fn easing(self) -> rune::Easing {
        rune::Easing::cubic(self.0, self.1, self.2, self.3)
    }
}

pub mod ease {
    use super::Bezier;

    pub const OUT_QUINT: Bezier = Bezier(0.23, 1.0, 0.32, 1.0);
    pub const IN_OUT: Bezier = Bezier(0.77, 0.0, 0.175, 1.0);
    pub const DRAWER: Bezier = Bezier(0.32, 0.72, 0.0, 1.0);
    pub const CSS_EASE: Bezier = Bezier(0.25, 0.1, 0.25, 1.0);
    pub const CSS_EASE_OUT: Bezier = Bezier(0.0, 0.0, 0.58, 1.0);
    pub const CSS_EASE_IN_OUT: Bezier = Bezier(0.42, 0.0, 0.58, 1.0);
    pub const LINEAR: Bezier = Bezier(0.0, 0.0, 1.0, 1.0);
    pub const TAILWIND_DEFAULT: Bezier = Bezier(0.4, 0.0, 0.2, 1.0);
}

pub mod dur {
    use std::time::Duration;

    pub const POP: Duration = Duration::from_millis(180);
    pub const POP_OUT: Duration = Duration::from_millis(125);
    pub const SLIDE: Duration = Duration::from_millis(180);
    pub const DRAWER: Duration = Duration::from_millis(300);
    pub const DRAWER_OUT: Duration = Duration::from_millis(200);
    pub const TOGGLE: Duration = Duration::from_millis(120);
    pub const TAILWIND_DEFAULT: Duration = Duration::from_millis(150);
    pub const RAIL_FADE: Duration = Duration::from_millis(150);
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Keyframes {
    FadeIn,
    TipIn,
    UpdatingIn,
    PopIn { from_scale: f32 },
    FloatIn { from_y: f32 },
    FloatUp { from_y: f32 },
    Spin,
    Pulse { low_opacity: f32 },
    Slide { from_x_frac: f32, to_x_frac: f32 },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Repeat {
    Once,
    Forever,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Animation {
    pub keyframes: Keyframes,
    pub duration: Duration,
    pub easing: Bezier,
    pub delay: Duration,
    pub repeat: Repeat,
}

const fn once(keyframes: Keyframes, ms: u64, easing: Bezier) -> Animation {
    Animation {
        keyframes,
        duration: Duration::from_millis(ms),
        easing,
        delay: Duration::ZERO,
        repeat: Repeat::Once,
    }
}

pub const TIP_IN: Animation = once(Keyframes::TipIn, 100, ease::OUT_QUINT);
pub const FADE_IN: Animation = once(Keyframes::FadeIn, 140, ease::OUT_QUINT);
pub const POP_IN: Animation = once(Keyframes::PopIn { from_scale: 0.97 }, 160, ease::OUT_QUINT);
pub const FLOAT_IN: Animation = once(Keyframes::FloatIn { from_y: -4.0 }, 160, ease::OUT_QUINT);
pub const FLOAT_UP: Animation = once(Keyframes::FloatUp { from_y: 4.0 }, 160, ease::OUT_QUINT);
pub const UPDATING_IN: Animation = Animation {
    keyframes: Keyframes::UpdatingIn,
    duration: Duration::from_millis(120),
    easing: ease::CSS_EASE_OUT,
    delay: Duration::from_millis(250),
    repeat: Repeat::Once,
};
pub const SPIN: Animation = Animation {
    repeat: Repeat::Forever,
    ..once(Keyframes::Spin, 800, ease::LINEAR)
};
pub const PULSE: Animation = Animation {
    repeat: Repeat::Forever,
    ..once(
        Keyframes::Pulse { low_opacity: 0.25 },
        900,
        ease::CSS_EASE_IN_OUT,
    )
};
pub const SLIDE: Animation = Animation {
    repeat: Repeat::Forever,
    ..once(
        Keyframes::Slide {
            from_x_frac: -1.0,
            to_x_frac: 2.5,
        },
        1100,
        ease::OUT_QUINT,
    )
};
