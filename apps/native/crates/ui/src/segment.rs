use mappd_theme::controls::seg as tok;
use mappd_theme::{Icon, SegmentOn, Theme, layout::CssLayout, motion, radius, sp, typography};
use rune::{Color, Curve, El, GridTrack, Shadow, Tx, TxHandler, el, row, text};

use crate::focus::{FocusRing, pressed_inset};
use crate::glyph::glyph;
use crate::tip::Tip;
use crate::ui::{InputKind, InputWatch};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind {
    #[default]
    Buttons,
    Tabs,
}

pub struct Segment {
    key: String,
    label: String,
    icon: Option<Icon>,
    tip: Option<String>,
    unavailable: bool,
    press: Option<TxHandler>,
}

impl Segment {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> Segment {
        Segment {
            key: key.into(),
            label: label.into(),
            icon: None,
            tip: None,
            unavailable: false,
            press: None,
        }
    }

    pub fn icon(mut self, icon: Icon) -> Segment {
        self.icon = Some(icon);
        self
    }

    pub fn tip(mut self, tip: impl Into<String>) -> Segment {
        self.tip = Some(tip.into());
        self
    }

    pub fn unavailable(mut self, unavailable: bool) -> Segment {
        self.unavailable = unavailable;
        self
    }

    pub fn on_press<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Segment {
        self.press = Some(TxHandler::new(f));
        self
    }
}

pub struct Segmented {
    key: String,
    kind: Kind,
    label: String,
    segments: Vec<Segment>,
    selected: Option<usize>,
}

impl Segmented {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> Segmented {
        Segmented {
            key: key.into(),
            kind: Kind::Buttons,
            label: label.into(),
            segments: Vec::new(),
            selected: None,
        }
    }

    pub fn kind(mut self, kind: Kind) -> Segmented {
        self.kind = kind;
        self
    }

    pub fn segment(mut self, segment: Segment) -> Segmented {
        self.segments.push(segment);
        self
    }

    pub fn selected(mut self, index: Option<usize>) -> Segmented {
        self.selected = index.filter(|&i| i < self.segments.len());
        self
    }

    pub fn build(self, t: &Theme) -> El {
        let count = self.segments.len().max(1);
        let tracks = vec![GridTrack::new(0.0, 1.0); count];
        let pill_at = self.selected.unwrap_or(0);
        let pill = seg_on(
            el().key(format!("{}-pill", self.key))
                .grid_place(pill_at, 1, 0, 1)
                .radius(radius::MD),
            t,
        )
        .opacity(if self.selected.is_some() { 1.0 } else { 0.0 })
        .frame_motion(slide(motion::ease::IN_OUT))
        .opacity_motion(slide(motion::ease::CSS_EASE))
        .inert();
        let tray = el()
            .key(self.key)
            .role(match self.kind {
                Kind::Buttons => "group",
                Kind::Tabs => "tablist",
            })
            .label(self.label)
            .grid_columns(&tracks)
            .gap(tok::TRAY_PAD)
            .padding(tok::TRAY_PAD)
            .radius(tok::TRAY_RADIUS)
            .fill(t.colors.tray)
            .box_shadow(Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: t.colors.tray_edge,
                inset: true,
            })
            .child(pill);
        let kind = self.kind;
        let selected = self.selected;
        self.segments
            .into_iter()
            .enumerate()
            .fold(tray, |tray, (i, segment)| {
                tray.child(segment_button(t, kind, segment, i, selected == Some(i)))
            })
    }
}

fn slide(ease: motion::Bezier) -> Curve {
    match InputWatch::now().kind() {
        InputKind::Key => Curve::tween(0.0, motion::ease::LINEAR.easing()),
        InputKind::Pointer => Curve::tween(motion::dur::SLIDE.as_secs_f32(), ease.easing()),
    }
}

fn segment_button(t: &Theme, kind: Kind, segment: Segment, column: usize, on: bool) -> El {
    let c = &t.colors;
    let font = match kind {
        Kind::Buttons => typography::style(typography::size::SM, typography::weight::NORMAL),
        Kind::Tabs => typography::style(typography::size::BASE, typography::weight::MEDIUM)
            .lh(typography::size::BASE * 1.2),
    };
    let label = text(segment.label.clone())
        .font(font)
        .color(if on { c.text } else { c.text_2 })
        .group_color(c.text)
        .truncate();
    let mut button = row()
        .key(segment.key.clone())
        .grid_place(column, 1, 0, 1)
        .role(match kind {
            Kind::Buttons => "button",
            Kind::Tabs => "tab",
        })
        .checked(on)
        .h(tok::H)
        .min_w(0.0)
        .px(sp(2.5))
        .gap(sp(1.5))
        .items_center()
        .justify_center()
        .radius(radius::MD)
        .fill(Color::TRANSPARENT)
        .hover_group_pointer()
        .focusable(true)
        .press_on_return()
        .focus_ring_web(t)
        .aria_disabled(segment.unavailable);
    if let Some(icon) = segment.icon {
        button = button.child(
            glyph(icon)
                .color(if on { c.text } else { c.text_2 })
                .group_color(c.text)
                .a11y_hidden(),
        );
    }
    button = button.child(label.flex_item());
    if !on && !segment.unavailable && kind == Kind::Buttons {
        button = button.press_fill(c.active);
    }
    if on && kind == Kind::Buttons {
        button = button.child(pressed_inset(t, &segment.key, radius::MD));
    }
    if let Some(tip) = &segment.tip {
        button = button.tip(tip);
    }
    match segment.press {
        Some(press) if !segment.unavailable => button.on_press(press),
        _ => button,
    }
}

pub fn seg_on(el: El, t: &Theme) -> El {
    let el = match &t.segment_on {
        SegmentOn::Gradient { top, bottom } => el.fill(*top).gradient(*top, *bottom),
        SegmentOn::Framed {
            fill,
            border_top,
            border_bottom,
            border_width,
        } => el
            .fill(*fill)
            .border_gradient(*border_width, *border_top, *border_bottom),
    };
    el.shadows(&t.shadows.segment_on)
}

pub fn arrow_group(t: &Theme, key: &str, label: impl Into<String>) -> El {
    row()
        .fill(t.colors.hover)
        .key(key.to_owned())
        .role("group")
        .label(label)
        .gap(sp(0.5))
        .padding(sp(0.5))
        .radius(radius::LG)
}

pub struct ArrowButton {
    key: String,
    icon: Icon,
    tip: String,
    disabled: bool,
    press: Option<TxHandler>,
}

impl ArrowButton {
    pub fn new(key: impl Into<String>, icon: Icon, tip: impl Into<String>) -> ArrowButton {
        ArrowButton {
            key: key.into(),
            icon,
            tip: tip.into(),
            disabled: false,
            press: None,
        }
    }

    pub fn disabled(mut self, disabled: bool) -> ArrowButton {
        self.disabled = disabled;
        self
    }

    pub fn on_press<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> ArrowButton {
        self.press = Some(TxHandler::new(f));
        self
    }

    pub fn build(self, t: &Theme) -> El {
        let c = &t.colors;
        let face = seg_on(
            el().absolute(0.0, 0.0)
                .w_full()
                .h(tok::ARROW_H)
                .radius(radius::MD),
            t,
        )
        .group_opacity(0.0, if self.disabled { 0.0 } else { 1.0 })
        .inert();
        let ink = glyph(self.icon).color(if self.disabled { c.faint } else { c.text_2 });
        let ink = if self.disabled {
            ink
        } else {
            ink.group_color(c.text)
        };
        let button = row()
            .key(self.key)
            .role("button")
            .label(self.tip.clone())
            .grow(1.0)
            .min_w(0.0)
            .h(tok::ARROW_H)
            .items_center()
            .justify_center()
            .radius(radius::MD)
            .hover_group_pointer()
            .focusable(!self.disabled)
            .press_on_return()
            .disabled(self.disabled)
            .focus_ring_web(t)
            .child(face)
            .child(ink)
            .tip(&self.tip);
        match self.press {
            Some(press) if !self.disabled => button.on_press(press),
            _ => button,
        }
    }
}
