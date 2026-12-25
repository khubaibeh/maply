use rune::Color;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Css {
    pub rgb: u32,
    pub alpha: f32,
}

impl Css {
    pub const TRANSPARENT: Css = Css { rgb: 0, alpha: 0.0 };

    pub const fn hex(rgb: u32) -> Css {
        Css { rgb, alpha: 1.0 }
    }

    pub const fn rgba(r: u8, g: u8, b: u8, alpha: f32) -> Css {
        Css {
            rgb: (r as u32) << 16 | (g as u32) << 8 | b as u32,
            alpha,
        }
    }

    pub fn color(self) -> Color {
        Color::srgb(self.rgb).alpha(self.alpha)
    }

    pub fn css_hex(self) -> String {
        format!("#{:06x}", self.rgb)
    }
}

macro_rules! palette {
    ($($name:ident: $light:expr, $dark:expr;)*) => {
        #[derive(Clone, Copy, Debug, PartialEq)]
        pub struct Palette<T> {
            $(pub $name: T,)*
        }

        pub const LIGHT: Palette<Css> = Palette { $($name: $light,)* };

        pub const DARK: Palette<Css> = Palette { $($name: $dark,)* };

        pub const NAMES: &[&str] = &[$(stringify!($name),)*];

        impl Palette<Css> {
            pub fn resolve(&self) -> Palette<Color> {
                Palette { $($name: self.$name.color(),)* }
            }

            pub fn get(&self, name: &str) -> Option<Css> {
                match name {
                    $(stringify!($name) => Some(self.$name),)*
                    _ => None,
                }
            }
        }
    };
}

palette! {
    white: Css::hex(0xffffff), Css::hex(0xffffff);
    black: Css::hex(0x000000), Css::hex(0x000000);
    chrome: Css::hex(0xf4f4f4), Css::hex(0x111111);
    bg: Css::hex(0xffffff), Css::hex(0x1a1a1a);
    stage: Css::hex(0xf7f7f7), Css::hex(0x151515);
    stage_dot: Css::hex(0xe3e3e3), Css::hex(0x232323);
    paper_edge: Css::rgba(0, 0, 0, 0.08), Css::rgba(255, 255, 255, 0.06);
    paper_shadow: Css::rgba(0, 0, 0, 0.06), Css::rgba(0, 0, 0, 0.3);
    surface: Css::hex(0xfafafa), Css::hex(0x1f1f1f);
    raised: Css::hex(0xffffff), Css::hex(0x232323);
    field: Css::hex(0xffffff), Css::hex(0x1c1c1c);
    hover: Css::hex(0xefefef), Css::hex(0x2a2a2a);
    active: Css::hex(0xe8e8e8), Css::hex(0x303030);
    border: Css::hex(0xe6e6e6), Css::hex(0x2b2b2b);
    border_strong: Css::hex(0xd6d6d6), Css::hex(0x3a3a3a);
    text: Css::hex(0x171717), Css::hex(0xededed);
    text_2: Css::hex(0x4f4f4f), Css::hex(0xb8b8b8);
    muted: Css::hex(0x8a8a8a), Css::hex(0x7f7f7f);
    faint: Css::hex(0xb5b5b5), Css::hex(0x555555);
    accent: Css::hex(0x2f6bf0), Css::hex(0x7aa2ff);
    accent_soft: Css::rgba(47, 107, 240, 0.1), Css::rgba(122, 162, 255, 0.12);
    select: Css::rgba(47, 107, 240, 0.22), Css::rgba(122, 162, 255, 0.32);
    on_accent: Css::hex(0xffffff), Css::hex(0x0f1a33);
    sw_edge: Css::rgba(0, 0, 0, 0.08), Css::rgba(255, 255, 255, 0.1);
    sw_shine: Css::rgba(255, 255, 255, 0.2), Css::rgba(255, 255, 255, 0.12);
    sw_lift: Css::rgba(0, 0, 0, 0.18), Css::rgba(0, 0, 0, 0.5);
    sw_ring_top: Css::hex(0x9a9a9a), Css::hex(0xffffff);
    sw_ring_bot: Css::hex(0x1f1f1f), Css::hex(0x8a8a8a);
    ring: Css::rgba(47, 107, 240, 0.22), Css::rgba(122, 162, 255, 0.28);
    ink: Css::hex(0x171717), Css::hex(0xededed);
    ink_hover: Css::hex(0x2e2e2e), Css::hex(0xd4d4d4);
    ink_text: Css::hex(0xfafafa), Css::hex(0x161616);
    ok: Css::hex(0x16a34a), Css::hex(0x4ade80);
    warn: Css::hex(0xc2700a), Css::hex(0xf0a43a);
    warn_soft: Css::hex(0xfdf4e6), Css::rgba(240, 164, 58, 0.1);
    bad: Css::hex(0xdc2626), Css::hex(0xf87171);
    bad_soft: Css::hex(0xfdeeee), Css::rgba(248, 113, 113, 0.1);
    tip: Css::hex(0x1c1c1c), Css::hex(0x2e2e2e);
    tip_text: Css::hex(0xf2f2f2), Css::hex(0xededed);
    scrim: Css::rgba(0, 0, 0, 0.28), Css::rgba(0, 0, 0, 0.55);
    art: Css::hex(0xffffff), Css::hex(0xf2f2f2);
    veil: Css::rgba(255, 255, 255, 0.86), Css::rgba(20, 20, 20, 0.86);
    ink_top: Css::hex(0x3d3d3d), Css::hex(0xffffff);
    ink_bot: Css::hex(0x0f0f0f), Css::hex(0xc9c9c9);
    knob_a: Css::hex(0xffffff), Css::hex(0xfafafa);
    knob_b: Css::hex(0xdcdcdc), Css::hex(0xbdbdbd);
    knob_on_a: Css::hex(0xffffff), Css::hex(0x4a4a4a);
    knob_on_b: Css::hex(0xdcdcdc), Css::hex(0x0e0e0e);
    on_top: Css::hex(0xffffff), Css::hex(0x414141);
    on_bot: Css::hex(0xf2f2f2), Css::hex(0x303030);
    edge_key: Css::hex(0xd4d4d4), Css::hex(0x141414);
    lo: Css::rgba(0, 0, 0, 0.08), Css::rgba(0, 0, 0, 0.45);
    kbd_face: Css::hex(0xffffff), Css::hex(0x2c2c2c);
    key_top: Css::hex(0xebebeb), Css::hex(0x505050);
    key_bot: Css::hex(0xc4c4c4), Css::hex(0x232323);
    pop_top: Css::hex(0xefefef), Css::hex(0x4a4a4a);
    pop_bot: Css::hex(0xcbcbcb), Css::hex(0x232323);
    fface: Css::hex(0xffffff), Css::hex(0x171717);
    f_top: Css::hex(0xd4d4d4), Css::hex(0x3a3a3a);
    f_bot: Css::hex(0xe6e6e6), Css::hex(0x2a2a2a);
    f_in: Css::rgba(0, 0, 0, 0.035), Css::rgba(0, 0, 0, 0.28);
    ff_line: Css::hex(0x8a8a8a), Css::hex(0x7a7a7a);
    ff_ring: Css::rgba(0, 0, 0, 0.05), Css::rgba(255, 255, 255, 0.05);
    fe_line: Css::hex(0xe5484d), Css::hex(0xd9474c);
    fe_ring: Css::rgba(229, 72, 77, 0.1), Css::rgba(229, 72, 77, 0.12);
    cell_line: Css::hex(0x171717), Css::hex(0xe8e8e8);
    cell_sel: Css::rgba(0, 0, 0, 0.035), Css::rgba(255, 255, 255, 0.04);
    cell_rng: Css::rgba(0, 0, 0, 0.055), Css::rgba(255, 255, 255, 0.07);
    tray: Css::rgba(0, 0, 0, 0.065), Css::rgba(255, 255, 255, 0.075);
    tray_edge: Css::rgba(0, 0, 0, 0.03), Css::rgba(255, 255, 255, 0.025);
    seg_on_border: Css::TRANSPARENT, Css::TRANSPARENT;
}
