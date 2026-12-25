use mappd_theme::{ShadowLayer, Theme, border, opacity};
use rune::{El, el};

pub trait FocusRing {
    fn focus_ring_web(self, t: &Theme) -> Self;
}

impl FocusRing for El {
    fn focus_ring_web(self, t: &Theme) -> El {
        self.focus_ring(
            border::FOCUS_OUTLINE,
            border::FOCUS_OFFSET,
            t.colors.ff_line,
        )
    }
}

pub fn pressed_inset(t: &Theme, owner: &str, corner: f32) -> El {
    el().absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .hover_group_pointer()
        .inert()
        .a11y_hidden()
        .child(
            el().key(format!("{owner}-inset"))
                .w_full()
                .h_full()
                .radius(corner)
                .box_shadow(ShadowLayer::inset(1.0, 2.0, 0.0, t.raw.lo).shadow())
                .group_opacity(opacity::O100, opacity::O0)
                .group_focus_within(owner.to_owned()),
        )
}
