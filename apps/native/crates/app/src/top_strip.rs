use mappd_theme::layout::label;
use mappd_theme::{Theme, shell, typography};
use rune::{Cx, El, row};

use crate::shell::App;

pub fn view(app: &App, theme: &Theme, _cx: &mut Cx<App>) -> El {
    let colors = &theme.colors;
    row()
        .key("top-strip")
        .h_full()
        .items_center()
        .gap(shell::TOP_GAP)
        .pl(shell::TOP_PAD_LEFT)
        .pr(shell::TOP_PAD_RIGHT)
        .fill(colors.chrome)
        .child(label(
            app.engine.doc().name,
            typography::style(typography::size::BASE, typography::weight::MEDIUM),
            colors.text,
        ))
}
