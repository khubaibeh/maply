use mappd_theme::{Css, Icon, Scheme, Theme, motion, opacity, radius, sp, typography};
use rune::{Color, Curve, El, Shadow, Tx, TxHandler, el, row, text};

use crate::focus::FocusRing;
use crate::glyph::glyph;
use crate::tip::Tip;

const BORDER: f32 = 1.0;
const SMALL_ICON: f32 = 22.0;
const SMALL_GAP: f32 = 5.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Size {
    #[default]
    Base,
    Small,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Look {
    #[default]
    Plain,
    Quiet,
    Solid,
    Danger,
    Outline,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tone {
    #[default]
    Normal,
    Danger,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Face {
    pub fill: (Css, Css),
    pub edge: (Css, Css),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RaisedLook {
    pub rest: Face,
    pub hover: Face,
    pub text: Css,
    pub shadow_alpha: f32,
}

pub fn raised_look(look: Look, scheme: Scheme) -> Option<RaisedLook> {
    let face = |a, b, c, d| Face {
        fill: (Css::hex(a), Css::hex(b)),
        edge: (Css::hex(c), Css::hex(d)),
    };
    let white = Css::hex(0xffffff);
    let look = match (look, scheme) {
        (Look::Plain | Look::Quiet, _) => return None,
        (Look::Solid, Scheme::Light) => RaisedLook {
            rest: face(0x262626, 0x1a1a1a, 0x5a5a5a, 0x1a1a1a),
            hover: face(0x333333, 0x262626, 0x666666, 0x262626),
            text: white,
            shadow_alpha: 0.14,
        },
        (Look::Solid, Scheme::Dark) => RaisedLook {
            rest: face(0xf7f7f7, 0xe8e8e8, 0xffffff, 0xcfcfcf),
            hover: face(0xe6e6e6, 0xd6d6d6, 0xf2f2f2, 0xbdbdbd),
            text: Css::hex(0x111111),
            shadow_alpha: 0.45,
        },
        (Look::Outline, Scheme::Light) => RaisedLook {
            rest: face(0xffffff, 0xfafafa, 0xe6e6e6, 0xcdcdcd),
            hover: face(0xf7f7f7, 0xf2f2f2, 0xe0e0e0, 0xc6c6c6),
            text: mappd_theme::LIGHT_COLORS.text,
            shadow_alpha: 0.06,
        },
        (Look::Outline, Scheme::Dark) => RaisedLook {
            rest: face(0x2b2b2b, 0x242424, 0x555555, 0x2a2a2a),
            hover: face(0x333333, 0x2b2b2b, 0x5e5e5e, 0x303030),
            text: mappd_theme::DARK_COLORS.text,
            shadow_alpha: 0.45,
        },
        (Look::Danger, Scheme::Light) => RaisedLook {
            rest: face(0xe5484d, 0xdb3b40, 0xf3878a, 0xdb3b40),
            hover: face(0xd63f44, 0xcc3237, 0xea7d80, 0xcc3237),
            text: white,
            shadow_alpha: 0.12,
        },
        (Look::Danger, Scheme::Dark) => RaisedLook {
            rest: face(0xcf4348, 0xc23a3f, 0xe87a7e, 0xc23a3f),
            hover: face(0xcf4348, 0xc23a3f, 0xe87a7e, 0xc23a3f),
            text: white,
            shadow_alpha: 0.45,
        },
    };
    Some(look)
}

enum Content {
    Label { text: String, lead: Option<Icon> },
    Icon { icon: Icon, tone: Tone },
}

pub struct Button {
    key: String,
    content: Content,
    size: Size,
    look: Look,
    pressed: bool,
    disabled: bool,
    tip: Option<String>,
    press: Option<TxHandler>,
}

impl Button {
    pub fn text(key: impl Into<String>, label: impl Into<String>) -> Button {
        Button::with(
            key,
            Content::Label {
                text: label.into(),
                lead: None,
            },
        )
    }

    pub fn icon(key: impl Into<String>, icon: Icon, label: impl Into<String>) -> Button {
        let mut button = Button::with(
            key,
            Content::Icon {
                icon,
                tone: Tone::Normal,
            },
        );
        button.tip = Some(label.into());
        button
    }

    fn with(key: impl Into<String>, content: Content) -> Button {
        Button {
            key: key.into(),
            content,
            size: Size::Base,
            look: Look::Plain,
            pressed: false,
            disabled: false,
            tip: None,
            press: None,
        }
    }

    pub fn lead(mut self, icon: Icon) -> Button {
        if let Content::Label { lead, .. } = &mut self.content {
            *lead = Some(icon);
        }
        self
    }

    pub fn tone(mut self, tone: Tone) -> Button {
        if let Content::Icon { tone: own, .. } = &mut self.content {
            *own = tone;
        }
        self
    }

    pub fn size(mut self, size: Size) -> Button {
        self.size = size;
        self
    }

    pub fn look(mut self, look: Look) -> Button {
        self.look = look;
        self
    }

    pub fn pressed(mut self, pressed: bool) -> Button {
        self.pressed = pressed;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Button {
        self.disabled = disabled;
        self
    }

    pub fn tip(mut self, tip: impl Into<String>) -> Button {
        self.tip = Some(tip.into());
        self
    }

    pub fn on_press<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Button {
        self.press = Some(TxHandler::new(f));
        self
    }

    pub fn build(self, t: &Theme) -> El {
        let c = &t.colors;
        let small = self.size == Size::Small;
        let icon_only = matches!(self.content, Content::Icon { .. });
        let raised = raised_look(self.look, t.scheme).filter(|_| !icon_only);
        let height = match (small, icon_only) {
            (true, true) => SMALL_ICON,
            (true, false) => sp(6.0),
            (false, _) => sp(7.0),
        };
        let (rest_ink, hover_ink) = match (&self.content, self.look) {
            (
                Content::Icon {
                    tone: Tone::Danger, ..
                },
                _,
            ) => (c.bad, c.bad),
            (Content::Icon { .. }, _) | (_, Look::Quiet) => (c.text_2, c.text),
            _ => (c.text, c.text),
        };
        let ink = match (self.disabled, icon_only, raised, self.pressed) {
            (true, true, _, _) => c.faint,
            (true, false, Some(_), _) => c.faint,
            (false, _, Some(r), _) => r.text.color(),
            (false, _, None, true) => c.text,
            _ => rest_ink,
        };
        let font = typography::style(
            if small {
                typography::size::SM
            } else {
                typography::size::BASE
            },
            typography::weight::MEDIUM,
        );
        let pad_x = if icon_only {
            0.0
        } else if small {
            sp(2.0) + BORDER
        } else {
            sp(2.5) + BORDER
        };
        let mut button = row()
            .key(self.key)
            .role("button")
            .h(height)
            .min_w(height)
            .px(pad_x)
            .gap(if small { SMALL_GAP } else { sp(1.5) })
            .items_center()
            .justify_center()
            .radius(if small { radius::SM } else { radius::MD })
            .fill(Color::TRANSPARENT)
            .hover_motion(fade(), fade())
            .press_motion(fade(), fade())
            .hover_group_pointer()
            .focus_ring_web(t)
            .disabled(self.disabled)
            .focusable(!self.disabled)
            .press_on_return();
        if icon_only {
            button = button.w(height);
        }
        button = match (raised, self.disabled) {
            (Some(_), true) => button.fill(c.hover).box_shadow(Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: c.border,
                inset: true,
            }),
            (Some(r), false) => button
                .fill(r.rest.fill.0.color())
                .gradient(r.rest.fill.0.color(), r.rest.fill.1.color())
                .border_gradient(BORDER, r.rest.edge.0.color(), r.rest.edge.1.color())
                .box_shadow(Shadow {
                    x: 0.0,
                    y: 1.0,
                    blur: 2.0,
                    spread: 0.0,
                    color: Css::rgba(0, 0, 0, r.shadow_alpha).color(),
                    inset: false,
                })
                .child(hover_face(
                    r.hover,
                    height,
                    if small { radius::SM } else { radius::MD },
                )),
            (None, _) if self.pressed => button.gradient(c.active, c.hover).box_shadow(Shadow {
                x: 0.0,
                y: 1.0,
                blur: 2.0,
                spread: 0.0,
                color: c.lo,
                inset: true,
            }),
            (None, true) => button,
            (None, false) => button.hover_fill(c.hover).press_fill(c.active),
        };
        if self.disabled && raised.is_none() && !icon_only {
            button = button.layer_opacity(opacity::O40);
        }
        let tint = |el: El| {
            if self.disabled || raised.is_some() || self.pressed {
                el.color(ink)
            } else {
                el.color(ink).group_color(hover_ink)
            }
        };
        button = match self.content {
            Content::Label { text: label, lead } => {
                let button = match lead {
                    Some(icon) => button.child(tint(glyph(icon))),
                    None => button,
                };
                button.child(tint(text(label).font(font)))
            }
            Content::Icon { icon, .. } => button.child(tint(glyph(icon))),
        };
        if let Some(tip) = &self.tip {
            button = button.label(tip.clone()).tip(tip);
        }
        match self.press {
            Some(press) if !self.disabled => button.on_press(press),
            _ => button,
        }
    }
}

fn fade() -> Curve {
    Curve::tween(
        motion::dur::TOGGLE.as_secs_f32(),
        motion::ease::OUT_QUINT.easing(),
    )
}

fn hover_face(face: Face, height: f32, corner: f32) -> El {
    el().absolute(0.0, 0.0)
        .w_full()
        .h(height)
        .radius(corner)
        .fill(face.fill.0.color())
        .gradient(face.fill.0.color(), face.fill.1.color())
        .border_gradient(BORDER, face.edge.0.color(), face.edge.1.color())
        .group_opacity(0.0, 1.0)
        .inert()
}
