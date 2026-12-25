use mappd_theme::{Theme, border};
use rune::El;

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
