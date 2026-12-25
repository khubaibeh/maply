use mappd_theme::{Theme, shell};
use rune::{Cx, El, col};

use crate::shell::App;

pub fn view(_app: &App, theme: &Theme, _cx: &mut Cx<App>) -> El {
    col()
        .key("element-list")
        .h_full()
        .ml(shell::GUTTER)
        .fill(theme.colors.chrome)
}
