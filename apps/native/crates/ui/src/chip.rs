use mappd_theme::{Icon, Theme, layout::CssLayout, opacity, radius, sp, typography};
use rune::{Color, El, Shadow, Tx, TxHandler, row, text};

use crate::focus::FocusRing;
use crate::glyph::glyph;
use crate::tip::Tip;

pub const HEIGHT: f32 = 24.0;
pub const MIN_WIDTH: f32 = 26.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Accent {
    #[default]
    Normal,
    Issues,
}

pub struct Chip {
    key: String,
    icon: Option<Icon>,
    label: Option<String>,
    count: Option<usize>,
    accent: Accent,
    pressed: bool,
    disabled: bool,
    tip: Option<String>,
    press: Option<TxHandler>,
}

impl Chip {
    pub fn new(key: impl Into<String>) -> Chip {
        Chip {
            key: key.into(),
            icon: None,
            label: None,
            count: None,
            accent: Accent::Normal,
            pressed: false,
            disabled: false,
            tip: None,
            press: None,
        }
    }

    pub fn icon(mut self, icon: Icon) -> Chip {
        self.icon = Some(icon);
        self
    }

    pub fn label(mut self, label: impl Into<String>) -> Chip {
        self.label = Some(label.into());
        self
    }

    pub fn count(mut self, count: usize) -> Chip {
        self.count = Some(count);
        self
    }

    pub fn accent(mut self, accent: Accent) -> Chip {
        self.accent = accent;
        self
    }

    pub fn pressed(mut self, pressed: bool) -> Chip {
        self.pressed = pressed;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Chip {
        self.disabled = disabled;
        self
    }

    pub fn tip(mut self, tip: impl Into<String>) -> Chip {
        self.tip = Some(tip.into());
        self
    }

    pub fn on_press<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Chip {
        self.press = Some(TxHandler::new(f));
        self
    }

    pub fn build(self, t: &Theme) -> El {
        let c = &t.colors;
        let lone_icon = self.label.is_none() && self.count.is_none();
        let ink = if self.pressed { c.text } else { c.text_2 };
        let issues = self.accent == Accent::Issues;
        let mut chip = row()
            .key(self.key)
            .role("button")
            .checked(self.pressed)
            .h(HEIGHT)
            .min_w(MIN_WIDTH)
            .gap(sp(1.5))
            .items_center()
            .justify_center()
            .radius(radius::MD)
            .fill(Color::TRANSPARENT)
            .hover_group_pointer()
            .focusable(!self.disabled)
            .press_on_return()
            .disabled(self.disabled)
            .focus_ring_web(t);
        chip = if lone_icon {
            chip.w(MIN_WIDTH)
        } else {
            chip.px(sp(2.0))
        };
        chip = if self.pressed {
            chip.gradient(c.active, c.hover).box_shadow(Shadow {
                x: 0.0,
                y: 1.0,
                blur: 2.0,
                spread: 0.0,
                color: c.lo,
                inset: true,
            })
        } else if self.disabled {
            chip
        } else {
            chip.hover_fill(c.hover)
        };
        if let Some(icon) = self.icon {
            let icon_ink = if issues { c.warn } else { ink };
            chip = chip.child(glyph(icon).color(icon_ink).group_color(if issues {
                c.warn
            } else {
                c.text
            }));
        }
        if let Some(label) = self.label {
            chip = chip.child(
                text(label)
                    .font(typography::style(
                        typography::size::SM,
                        typography::weight::MEDIUM,
                    ))
                    .color(ink)
                    .group_color(c.text)
                    .flex_item(),
            );
        }
        if let Some(count) = self.count {
            chip = chip.child(
                text(count.to_string())
                    .font(typography::numeric(
                        typography::size::SM,
                        typography::weight::NORMAL,
                    ))
                    .color(if issues { c.warn } else { c.muted }),
            );
        }
        if self.disabled {
            chip = chip.layer_opacity(opacity::O35);
        }
        if let Some(tip) = &self.tip {
            chip = chip.label(tip.clone()).tip(tip);
        }
        match self.press {
            Some(press) if !self.disabled => chip.on_press(press),
            _ => chip,
        }
    }
}
