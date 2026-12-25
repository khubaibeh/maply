use mappd_theme::{Theme, shell};
use rune::{Cx, El, col};

use crate::shell::App;

pub fn view(_app: &App, theme: &Theme, _cx: &mut Cx<App>) -> El {
    let shadow = rune::Shadow {
        x: -shell::GUTTER,
        y: 0.0,
        blur: 0.0,
        spread: 0.0,
        color: theme.colors.chrome,
        inset: false,
    };
    col()
        .key("inspector")
        .w(shell::RIGHT)
        .h_full()
        .mr(shell::GUTTER)
        .fill(theme.colors.chrome)
        .box_shadow(shadow)
}
