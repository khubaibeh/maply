use crate::Css;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Face {
    pub fill: (Css, Css),
    pub edge: (Css, Css),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Raised {
    pub rest: Face,
    pub hover: Face,
    pub text: Option<Css>,
    pub shadow: Css,
}

const fn face(fill: (u32, u32), edge: (u32, u32)) -> Face {
    Face {
        fill: (Css::hex(fill.0), Css::hex(fill.1)),
        edge: (Css::hex(edge.0), Css::hex(edge.1)),
    }
}

pub mod btn {
    use super::{Raised, face};
    use crate::Css;

    pub const H: f32 = 28.0;
    pub const H_SM: f32 = 24.0;
    pub const ICON_SM: f32 = 22.0;
    pub const BORDER: f32 = 1.0;
    pub const GAP: f32 = 6.0;
    pub const GAP_SM: f32 = 5.0;
    pub const PX: f32 = 10.0;
    pub const PX_SM: f32 = 8.0;

    pub const SOLID_LIGHT: Raised = Raised {
        rest: face((0x262626, 0x1a1a1a), (0x5a5a5a, 0x1a1a1a)),
        hover: face((0x333333, 0x262626), (0x666666, 0x262626)),
        text: Some(Css::hex(0xffffff)),
        shadow: Css::rgba(0, 0, 0, 0.14),
    };
    pub const SOLID_DARK: Raised = Raised {
        rest: face((0xf7f7f7, 0xe8e8e8), (0xffffff, 0xcfcfcf)),
        hover: face((0xe6e6e6, 0xd6d6d6), (0xf2f2f2, 0xbdbdbd)),
        text: Some(Css::hex(0x111111)),
        shadow: Css::rgba(0, 0, 0, 0.45),
    };
    pub const OUTLINE_LIGHT: Raised = Raised {
        rest: face((0xffffff, 0xfafafa), (0xe6e6e6, 0xcdcdcd)),
        hover: face((0xf7f7f7, 0xf2f2f2), (0xe0e0e0, 0xc6c6c6)),
        text: None,
        shadow: Css::rgba(0, 0, 0, 0.06),
    };
    pub const OUTLINE_DARK: Raised = Raised {
        rest: face((0x2b2b2b, 0x242424), (0x555555, 0x2a2a2a)),
        hover: face((0x333333, 0x2b2b2b), (0x5e5e5e, 0x303030)),
        text: None,
        shadow: Css::rgba(0, 0, 0, 0.45),
    };
    pub const DANGER_LIGHT: Raised = Raised {
        rest: face((0xe5484d, 0xdb3b40), (0xf3878a, 0xdb3b40)),
        hover: face((0xd63f44, 0xcc3237), (0xea7d80, 0xcc3237)),
        text: Some(Css::hex(0xffffff)),
        shadow: Css::rgba(0, 0, 0, 0.12),
    };
    pub const DANGER_DARK: Raised = Raised {
        rest: face((0xcf4348, 0xc23a3f), (0xe87a7e, 0xc23a3f)),
        hover: face((0xcf4348, 0xc23a3f), (0xe87a7e, 0xc23a3f)),
        text: Some(Css::hex(0xffffff)),
        shadow: Css::rgba(0, 0, 0, 0.45),
    };
}

pub mod tip {
    use crate::{Css, ShadowLayer};

    pub const GAP: f32 = 6.0;
    pub const MARGIN: f32 = 8.0;
    pub const MIN_H: f32 = 26.0;
    pub const MAX_W: f32 = 260.0;
    pub const PX: f32 = 8.0;
    pub const PY: f32 = 4.0;
    pub const GAP_INNER: f32 = 8.0;
    pub const KEYS_GAP: f32 = 3.0;
    pub const LEADING: f32 = 1.4;
    pub const ARROW: f32 = 8.0;
    pub const ARROW_RADIUS: f32 = 1.0;
    pub const ARROW_OUT: f32 = 3.0;
    pub const ARROW_EDGE: f32 = 10.0;
    pub const DELAY_SECS: f64 = 0.45;
    pub const WARM_SECS: f64 = 0.3;
    pub const SHADOW: ShadowLayer = ShadowLayer::drop(4.0, 12.0, -2.0, Css::rgba(0, 0, 0, 0.25));
    pub const KEY_FACE: Css = Css::rgba(255, 255, 255, 0.05);
    pub const KEY_TOP: Css = Css::rgba(255, 255, 255, 0.26);
    pub const KEY_BOT: Css = Css::rgba(255, 255, 255, 0.03);
}

pub mod kbd {
    pub const SIZE: f32 = 18.0;
    pub const PX: f32 = 5.0;
    pub const RADIUS: f32 = 4.0;
    pub const GAP: f32 = 3.0;
}

pub mod seg {
    pub const TRAY_PAD: f32 = 3.0;
    pub const TRAY_RADIUS: f32 = 9.0;
    pub const H: f32 = 24.0;
    pub const ARROW_H: f32 = 26.0;
}

pub mod chip {
    pub const H: f32 = 24.0;
    pub const MIN_W: f32 = 26.0;
}

pub mod switch {
    use crate::{Css, ShadowLayer};

    pub const W: f32 = 30.0;
    pub const H: f32 = 18.0;
    pub const KNOB: f32 = 14.0;
    pub const INSET: f32 = 2.0;
    pub const TRAVEL: f32 = 12.0;
    pub const KNOB_SHADOW: ShadowLayer = ShadowLayer::drop(1.0, 2.0, 0.0, Css::rgba(0, 0, 0, 0.25));
}

pub mod field {
    pub const H: f32 = 26.0;
    pub const RING: f32 = 3.0;
    pub const SCRUB_PX: f32 = 2.0;
    pub const TAG_WIDE: f32 = 42.0;
    pub const TAG_MIN: f32 = 10.0;
    pub const AREA_MIN_H: f32 = 48.0;
    pub const LIST_MIN_W: f32 = 160.0;
    pub const LIST_MAX_H: f32 = 320.0;
    pub const LIST_GAP: f32 = 2.0;
    pub const DASH: f32 = 3.0;
}

pub mod search {
    pub const H: f32 = 26.0;
    pub const H_TALL: f32 = 30.0;
    pub const PROJECT_H: f32 = 24.0;
    pub const PROJECT_MIN_W: f32 = 48.0;
    pub const PROJECT_MAX_W: f32 = 320.0;
}

pub mod menu {
    pub const MIN_W: f32 = 230.0;
    pub const SELECT_MAX_H: f32 = 320.0;
    pub const SELECT_MAX_W: f32 = 320.0;
    pub const MARGIN: f32 = 8.0;
    pub const ITEM_H: f32 = 28.0;
    pub const CHECK: f32 = 14.0;
    pub const SIDE_OFFSET: f32 = 6.0;
    pub const UNDER_GAP: f32 = 2.0;
    pub const SELECT_OFFSET: f32 = 4.0;
    pub const HEADER_PT: f32 = 6.0;
    pub const HEADER_PB: f32 = 4.0;
    pub const POP_SCALE: f32 = 0.96;
}

pub mod dialog {
    pub const W: f32 = 720.0;
    pub const RADIUS: f32 = 14.0;
    pub const PX: f32 = 24.0;
    pub const PY: f32 = 48.0;
    pub const POP_SCALE: f32 = 0.97;
}

pub mod status {
    pub const SPINNER: f32 = 18.0;
    pub const PULSE: f32 = 14.0;
    pub const PULSE_SM: f32 = 12.0;
    pub const BAR_W: f32 = 220.0;
    pub const BAR_H: f32 = 4.0;
    pub const NOTICE_H: f32 = 30.0;
    pub const NOTICE_BTN_H: f32 = 22.0;
    pub const BADGE_H: f32 = 18.0;
    pub const EMPTY_ICON: f32 = 36.0;
    pub const EMPTY_ICON_RADIUS: f32 = 9.0;
    pub const EMPTY_TEXT_W: f32 = 240.0;
    pub const SUGGEST_H: f32 = 22.0;
}

pub mod brand {
    use crate::Css;

    pub const SIZE: f32 = 22.0;
    pub const VIEW: f32 = 512.0;
    pub const TINTS: [Css; 7] = [
        Css::hex(0xf266a3),
        Css::hex(0xf07a3c),
        Css::hex(0xd48a12),
        Css::hex(0x2fa86a),
        Css::hex(0x1fa2b0),
        Css::hex(0x3d82f0),
        Css::hex(0xa35ee8),
    ];
    pub const FLAP: Css = Css::hex(0xececec);
    pub const STICKER: Css = Css::hex(0xffffff);
    pub const READ_OPACITY: f32 = 0.28;
    pub const SHADOW_OPACITY: f32 = 0.3;
    pub const SHADOW_LIFT_OPACITY: f32 = 0.8;
    pub const TILT_DEG: f32 = -8.0;
    pub const LIFT_TILT_DEG: f32 = -2.0;
    pub const LIFT_Y: f32 = -23.0;
    pub const LIFT_SCALE: f32 = 1.08;
    pub const SHADOW_AT: (f32, f32) = (14.0, 26.0);
    pub const SHADOW_LIFT_AT: (f32, f32) = (24.0, 58.0);
    pub const PEEL_AT: f32 = 0.64;
}
