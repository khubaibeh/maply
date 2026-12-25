use mappd_theme::layout::CssLayout;
use mappd_theme::{Theme, border, shell};
use rune::{Cx, El, el};

use crate::shell::App;

pub fn view(_app: &App, theme: &Theme, _cx: &mut Cx<App>) -> El {
    let colors = &theme.colors;
    el().key("stage")
        .h_full()
        .mx(shell::GUTTER)
        .css_border(border::HAIRLINE, colors.border)
        .radius(shell::STAGE_RADIUS)
        .clip_rounded(shell::STAGE_RADIUS)
        .fill(colors.stage)
}
