mod assets;
mod colors;
pub mod controls;
mod icon_paths;
pub mod layout;
mod metrics;
pub mod motion;
mod shadow;
pub mod typography;

use std::sync::LazyLock;

use rune::Color;

pub use assets::*;
pub use colors::{Css, DARK as DARK_COLORS, LIGHT as LIGHT_COLORS, NAMES as COLOR_NAMES, Palette};
pub use icon_paths::Icon;
pub use metrics::*;
pub use shadow::{Layer as ShadowLayer, Shadows};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Scheme {
    #[default]
    Light,
    Dark,
}

#[derive(Clone, Debug, PartialEq)]
pub enum SegmentOn {
    Gradient {
        top: Color,
        bottom: Color,
    },
    Framed {
        fill: Color,
        border_top: Color,
        border_bottom: Color,
        border_width: f32,
    },
}

#[derive(Debug)]
pub struct Theme {
    pub scheme: Scheme,
    pub raw: &'static Palette<Css>,
    pub colors: Palette<Color>,
    pub shadows: Shadows,
    pub segment_on: SegmentOn,
}

static LIGHT: LazyLock<Theme> = LazyLock::new(|| Theme {
    scheme: Scheme::Light,
    raw: &LIGHT_COLORS,
    colors: LIGHT_COLORS.resolve(),
    shadows: shadow::light(&LIGHT_COLORS),
    segment_on: SegmentOn::Gradient {
        top: LIGHT_COLORS.on_top.color(),
        bottom: LIGHT_COLORS.on_bot.color(),
    },
});

static DARK: LazyLock<Theme> = LazyLock::new(|| Theme {
    scheme: Scheme::Dark,
    raw: &DARK_COLORS,
    colors: DARK_COLORS.resolve(),
    shadows: shadow::dark(&DARK_COLORS),
    segment_on: SegmentOn::Framed {
        fill: Css::hex(0x333333).color(),
        border_top: Css::hex(0x5a5a5a).color(),
        border_bottom: Css::hex(0x2c2c2c).color(),
        border_width: 1.0,
    },
});

impl Theme {
    pub fn get(scheme: Scheme) -> &'static Theme {
        match scheme {
            Scheme::Light => &LIGHT,
            Scheme::Dark => &DARK,
        }
    }

    pub fn drop_icon_svg(&self) -> String {
        drop_icon_svg(&self.raw.accent.css_hex())
    }
}

pub const KNOB_INITIAL: (Css, Css) = (Css::hex(0xffffff), Css::hex(0xdcdcdc));
