use mappd_theme::controls::{kbd as tok, tip};
use mappd_theme::{Theme, border, sp, typography};
use rune::{Color, El, row, text};

pub const SIZE: f32 = tok::SIZE;

fn cap() -> El {
    row()
        .min_w(tok::SIZE)
        .h(tok::SIZE)
        .px(tok::PX)
        .items_center()
        .justify_center()
        .radius(tok::RADIUS)
}

fn label(key: &str, ink: Color) -> El {
    text(key.to_owned())
        .font(
            typography::numeric(typography::size::XS, typography::weight::MEDIUM)
                .lh(typography::size::XS),
        )
        .color(ink)
}

pub fn kbd(t: &Theme, key: &str) -> El {
    cap()
        .fill(t.colors.kbd_face)
        .border_gradient(border::HAIRLINE, t.colors.key_top, t.colors.key_bot)
        .child(label(key, t.colors.text_2))
}

pub fn key_chips(t: &Theme, keys: &[String]) -> El {
    keys.iter().fold(
        row()
            .grow(1.0)
            .justify_end()
            .gap(tok::GAP)
            .items_center()
            .pl(sp(4.0))
            .a11y_hidden(),
        |chips, key| chips.child(kbd(t, key)),
    )
}

pub fn tip_kbd(t: &Theme, key: &str) -> El {
    cap()
        .fill(tip::KEY_FACE.color())
        .border_gradient(border::HAIRLINE, tip::KEY_TOP.color(), tip::KEY_BOT.color())
        .child(label(key, t.colors.tip_text))
}
