pub const SPACING: f32 = 4.0;

pub const fn sp(steps: f32) -> f32 {
    steps * SPACING
}

pub mod radius {
    pub const XS: f32 = 3.0;
    pub const SM: f32 = 5.0;
    pub const MD: f32 = 6.0;
    pub const LG: f32 = 8.0;
    pub const XL: f32 = 10.0;
    pub const XXL: f32 = 12.0;
    pub const PILL: f32 = 999.0;
    pub const FULL: f32 = 9999.0;
}

pub mod border {
    pub const HAIRLINE: f32 = 1.0;
    pub const FOCUS: f32 = 1.5;
    pub const THICK: f32 = 2.0;
    pub const CORNER: f32 = 3.0;
    pub const FOCUS_OUTLINE: f32 = 1.5;
    pub const FOCUS_OFFSET: f32 = 2.0;
}

pub mod scrollbar {
    pub const SIZE: f32 = 10.0;
    pub const THUMB_INSET: f32 = 3.0;
    pub const THUMB_MIN: f32 = 40.0;
    pub const THUMB_RADIUS: f32 = 999.0;
}

pub mod blur {
    pub const RAIL: f32 = 12.0;
    pub const RAIL_SATURATE: f32 = 1.4;
    pub const VEIL: f32 = 1.5;
    pub const SOFT: f32 = 8.0;
}

pub mod opacity {
    pub const O0: f32 = 0.0;
    pub const O25: f32 = 0.25;
    pub const O30: f32 = 0.3;
    pub const O35: f32 = 0.35;
    pub const O40: f32 = 0.4;
    pub const O45: f32 = 0.45;
    pub const O60: f32 = 0.6;
    pub const O70: f32 = 0.7;
    pub const O80: f32 = 0.8;
    pub const O100: f32 = 1.0;
}

pub mod z {
    pub const Z1: i16 = 1;
    pub const Z2: i16 = 2;
    pub const Z3: i16 = 3;
    pub const Z4: i16 = 4;
    pub const Z5: i16 = 5;
    pub const Z6: i16 = 6;
    pub const Z7: i16 = 7;
    pub const Z10: i16 = 10;
    pub const Z20: i16 = 20;
    pub const Z30: i16 = 30;
    pub const Z40: i16 = 40;
    pub const Z50: i16 = 50;
    pub const Z60: i16 = 60;
    pub const Z90: i16 = 90;
    pub const Z100: i16 = 100;
}

pub mod shell {
    pub const TOP: f32 = 44.0;
    pub const BOTTOM: f32 = 34.0;
    pub const LEFT: f32 = 250.0;
    pub const RIGHT: f32 = 268.0;
    pub const GUTTER: f32 = 6.0;
    pub const STAGE_RADIUS: f32 = super::radius::XL;
    pub const STAGE_INNER_RADIUS: f32 = 9.0;
    pub const TOP_PAD_LEFT: f32 = 12.0;
    pub const TOP_PAD_RIGHT: f32 = 10.0;
    pub const TOP_GAP: f32 = 10.0;
    pub const BOTTOM_PAD_X: f32 = 12.0;
    pub const BOTTOM_GAP: f32 = 2.0;
    pub const ICON: f32 = 14.0;
    pub const ICON_STROKE: f32 = 1.75;
    pub const ICON_VIEW_BOX: f32 = 24.0;
}

pub mod window {
    pub const TITLE: &str = "mappd";
    pub const SIZE: (f32, f32) = (1440.0, 900.0);
    pub const MIN_SIZE: (f32, f32) = (1100.0, 660.0);
}
