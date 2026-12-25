use mappd_theme::{Theme, border, layout::CssLayout, motion, sp, typography};
use rune::{Curve, El, Transition, Tx, col, el, row, text};

pub const WIDTH: f32 = 720.0;
pub const RADIUS: f32 = 14.0;
pub const SIDE_ROOM: f32 = 24.0;
pub const END_ROOM: f32 = 48.0;
const POP_SCALE: f32 = 0.97;
const POP_SECS: f32 = 0.16;
const SCRIM_SECS: f32 = 0.14;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FootKind {
    Spread,
    Confirm,
}

pub fn dialog_head(t: &Theme, title: impl Into<String>, extra: impl IntoIterator<Item = El>) -> El {
    let heading = text(title.into())
        .role("heading")
        .level(2)
        .font(typography::style(
            typography::size::LG,
            typography::weight::SEMIBOLD,
        ))
        .color(t.colors.text)
        .grow(1.0)
        .shrink()
        .min_w(0.0);
    extra.into_iter().fold(
        row()
            .w_full()
            .items_center()
            .gap(sp(2.0))
            .pt(14.0)
            .pr(12.0)
            .pb(10.0)
            .pl(18.0)
            .child(heading),
        El::child,
    )
}

pub fn dialog_foot(t: &Theme, kind: FootKind, children: impl IntoIterator<Item = El>) -> El {
    let c = &t.colors;
    let foot = row()
        .w_full()
        .items_center()
        .gap(sp(2.0))
        .pt(12.0)
        .pr(14.0)
        .pb(12.0)
        .pl(18.0)
        .fill(c.surface)
        .css_border_sides([border::HAIRLINE, 0.0, 0.0, 0.0], c.border);
    let foot = match kind {
        FootKind::Spread => foot,
        FootKind::Confirm => foot.justify_end(),
    };
    children.into_iter().fold(foot, El::child)
}

pub struct Dialog {
    key: String,
    label: String,
    width: f32,
    parts: Vec<El>,
}

impl Dialog {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> Dialog {
        Dialog {
            key: key.into(),
            label: label.into(),
            width: WIDTH,
            parts: Vec::new(),
        }
    }

    pub fn width(mut self, width: f32) -> Dialog {
        self.width = width;
        self
    }

    pub fn part(mut self, part: El) -> Dialog {
        self.parts.push(part);
        self
    }

    pub fn build<S: 'static>(self, t: &Theme, close: impl Fn(&mut S, &mut Tx) + 'static) -> El {
        let c = &t.colors;
        let ease = motion::ease::OUT_QUINT.easing();
        let sheet = self.parts.into_iter().fold(
            col()
                .key(format!("{}-sheet", self.key))
                .role("dialog")
                .label(self.label)
                .w(self.width)
                .max_w_full()
                .max_h_full()
                .radius(RADIUS)
                .fill(c.raised)
                .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
                .shadows(&t.shadows.dialog)
                .clip_rounded(RADIUS)
                .modal_tx(true, close)
                .transition(Transition::scale(POP_SCALE))
                .transition_motion(
                    Curve::tween(POP_SECS, ease),
                    Curve::tween(0.0, motion::ease::LINEAR.easing()),
                ),
            El::child,
        );
        el().key(self.key)
            .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .px(SIDE_ROOM)
            .py(END_ROOM)
            .fill(c.scrim)
            .center()
            .transition(Transition::opacity())
            .transition_motion(
                Curve::tween(SCRIM_SECS, ease),
                Curve::tween(0.0, motion::ease::LINEAR.easing()),
            )
            .child(sheet)
    }
}
