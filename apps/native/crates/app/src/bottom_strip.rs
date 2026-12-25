use mappd_theme::layout::label;
use mappd_theme::{Theme, shell, typography};
use rune::{Cx, El, row};

use crate::shell::App;

pub fn view(app: &App, theme: &Theme, _cx: &mut Cx<App>) -> El {
    let colors = &theme.colors;
    let doc = app.engine.doc();
    row()
        .key("bottom-strip")
        .h_full()
        .items_center()
        .gap(shell::BOTTOM_GAP)
        .px(shell::BOTTOM_PAD_X)
        .fill(colors.chrome)
        .child(label(
            format!("{} elements", doc.total),
            typography::SM,
            colors.text_2,
        ))
}
