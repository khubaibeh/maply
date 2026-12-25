use std::collections::HashMap;
use std::sync::LazyLock;

use mappd_theme::{Icon, shell};
use rune::{El, OwnedIcon, icon};

static GLYPHS: LazyLock<HashMap<Icon, OwnedIcon>> = LazyLock::new(|| {
    Icon::ALL
        .iter()
        .map(|&name| {
            (
                name,
                OwnedIcon::from_parts(format!("mappd-{name:?}"), shell::ICON_VIEW_BOX, body(name)),
            )
        })
        .collect()
});

fn body(name: Icon) -> String {
    name.paths()
        .iter()
        .map(|d| {
            format!(
                r#"<path d="{d}" fill="none" stroke="currentColor" stroke-width="{}" stroke-linecap="round" stroke-linejoin="round"/>"#,
                shell::ICON_STROKE
            )
        })
        .collect()
}

pub fn glyph(name: Icon) -> El {
    glyph_sized(name, shell::ICON)
}

pub fn glyph_sized(name: Icon, size: f32) -> El {
    icon(GLYPHS[&name].clone(), size)
}
