use rune::TextStyle;

pub const FAMILY: &str = "Inter";
pub const FONT_FILE: &[u8] = include_bytes!("../assets/fonts/Inter.ttf");
pub const FEATURES: &str = "'cv11' 1";
pub const NUMERIC_FEATURES: &str = "'tnum' 1, 'zero' 1, 'cv11' 1";
pub const VARIATIONS: &str = "'opsz' 14";
pub const ROOT_LINE_HEIGHT: f32 = 1.45;

pub mod size {
    pub const XS: f32 = 11.0;
    pub const SM: f32 = 12.0;
    pub const BASE: f32 = 13.0;
    pub const LG: f32 = 15.0;
}

pub mod weight {
    pub const NORMAL: f32 = 400.0;
    pub const MEDIUM: f32 = 500.0;
    pub const SEMIBOLD: f32 = 600.0;
}

pub mod leading {
    pub const NONE: f32 = 1.0;
    pub const TIGHT_130: f32 = 1.3;
    pub const SNUG_140: f32 = 1.4;
    pub const ROOT: f32 = 1.45;
    pub const NORMAL_150: f32 = 1.5;
    pub const PX_16: f32 = 16.0;
    pub const PX_20: f32 = 20.0;
}

pub mod tracking {
    pub const NORMAL_EM: f32 = 0.0;
    pub const CAPS_EM: f32 = 0.05;
}

pub const fn style(size: f32, weight: f32) -> TextStyle {
    TextStyle::new(size, weight)
        .lh(size * ROOT_LINE_HEIGHT)
        .features(FEATURES)
        .variations(VARIATIONS)
}

pub const fn numeric(size: f32, weight: f32) -> TextStyle {
    style(size, weight).features(NUMERIC_FEATURES)
}

pub const XS: TextStyle = style(size::XS, weight::NORMAL);
pub const SM: TextStyle = style(size::SM, weight::NORMAL);
pub const BASE: TextStyle = style(size::BASE, weight::NORMAL);
pub const LG: TextStyle = style(size::LG, weight::NORMAL);
