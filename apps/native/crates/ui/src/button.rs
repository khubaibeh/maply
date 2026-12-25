use mappd_theme::controls::{Face, Raised, btn};
use mappd_theme::{Css, Icon, Scheme, ShadowLayer, Theme, motion, opacity, radius, typography};
use rune::{Color, Curve, El, Shadow, Tx, TxHandler, el, row, text};

use crate::focus::{FocusRing, pressed_inset};
use crate::glyph::glyph;
use crate::tip::{Tip, TipSide};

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

pub fn raised_look(look: Look, scheme: Scheme) -> Option<&'static Raised> {
    match (look, scheme) {
        (Look::Plain | Look::Quiet, _) => None,
        (Look::Solid, Scheme::Light) => Some(&btn::SOLID_LIGHT),
        (Look::Solid, Scheme::Dark) => Some(&btn::SOLID_DARK),
        (Look::Outline, Scheme::Light) => Some(&btn::OUTLINE_LIGHT),
        (Look::Outline, Scheme::Dark) => Some(&btn::OUTLINE_DARK),
        (Look::Danger, Scheme::Light) => Some(&btn::DANGER_LIGHT),
        (Look::Danger, Scheme::Dark) => Some(&btn::DANGER_DARK),
    }
}

enum Content {
    Label {
        text: String,
        lead: Option<Icon>,
    },
    Icon {
        icon: Icon,
        tone: Tone,
        label: String,
    },
}

pub struct Button {
    key: String,
    content: Content,
    size: Size,
    look: Look,
    pressed: bool,
    disabled: bool,
    tip: Option<String>,
    tip_side: TipSide,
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
        let label = label.into();
        let mut button = Button::with(
            key,
            Content::Icon {
                icon,
                tone: Tone::Normal,
                label: label.clone(),
            },
        );
        button.tip = Some(label);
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
            tip_side: TipSide::Down,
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

    pub fn no_tip(mut self) -> Button {
        self.tip = None;
        self
    }

    pub fn tip_side(mut self, side: TipSide) -> Button {
        self.tip_side = side;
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
            (true, true) => btn::ICON_SM,
            (true, false) => btn::H_SM,
            (false, _) => btn::H,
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
            (false, _, Some(r), _) => r.text.map_or(c.text, Css::color),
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
            btn::PX_SM + btn::BORDER
        } else {
            btn::PX + btn::BORDER
        };
        let mut button = row()
            .key(self.key.clone())
            .role("button")
            .h(height)
            .min_w(height)
            .px(pad_x)
            .gap(if small { btn::GAP_SM } else { btn::GAP })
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
        button =
            match (raised, self.disabled) {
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
                    .border_gradient(btn::BORDER, r.rest.edge.0.color(), r.rest.edge.1.color())
                    .box_shadow(ShadowLayer::drop(1.0, 2.0, 0.0, r.shadow).shadow())
                    .child(hover_face(
                        r.hover,
                        height,
                        if small { radius::SM } else { radius::MD },
                    )),
                (None, _) if self.pressed => button.gradient(c.active, c.hover).child(
                    pressed_inset(t, &self.key, if small { radius::SM } else { radius::MD }),
                ),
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
            Content::Icon { icon, label, .. } => button.label(label).child(tint(glyph(icon))),
        };
        if let Some(tip) = &self.tip {
            button = button.tip_on(tip, self.tip_side);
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
        .border_gradient(btn::BORDER, face.edge.0.color(), face.edge.1.color())
        .group_opacity(0.0, 1.0)
        .inert()
}
