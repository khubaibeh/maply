use mappd_theme::{Theme, border, sp, typography};
use rune::{El, row, text};

pub const SIZE: f32 = 18.0;
const PAD_X: f32 = 5.0;
const RADIUS: f32 = 4.0;
const GAP: f32 = 3.0;

pub fn kbd(t: &Theme, key: &str) -> El {
    row()
        .min_w(SIZE)
        .h(SIZE)
        .px(PAD_X)
        .items_center()
        .justify_center()
        .radius(RADIUS)
        .fill(t.colors.kbd_face)
        .border_gradient(border::HAIRLINE, t.colors.key_top, t.colors.key_bot)
        .child(
            text(key.to_owned())
                .font(
                    typography::numeric(typography::size::XS, typography::weight::MEDIUM)
                        .lh(typography::size::XS),
                )
                .color(t.colors.text_2),
        )
}

pub fn key_chips(t: &Theme, keys: &[String]) -> El {
    keys.iter().fold(
        row()
            .grow(1.0)
            .justify_end()
            .gap(GAP)
            .items_center()
            .pl(sp(4.0))
            .a11y_hidden(),
        |chips, key| chips.child(kbd(t, key)),
    )
}
