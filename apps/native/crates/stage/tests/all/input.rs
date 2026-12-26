use mappd_stage::camera::WHEEL_STEP_LIMIT;
use mappd_stage::input::{ViewKind, is_space, magnify_factor, view_key};
use rune::{Key, KeyEvent, MagnifyEvent, Mods};

fn text(t: &str, mods: Mods) -> KeyEvent {
    KeyEvent {
        key: Key::Text(t.to_owned()),
        mods,
    }
}

fn command(c: char, shift: bool) -> KeyEvent {
    KeyEvent {
        key: Key::Command(c),
        mods: Mods {
            cmd: true,
            shift,
            ..Mods::default()
        },
    }
}

#[test]
fn zoom_shortcuts_match_the_web() {
    let none = Mods::default();
    let shift = Mods {
        shift: true,
        ..Mods::default()
    };
    assert_eq!(view_key(&text("+", shift)), Some(ViewKind::In));
    assert_eq!(view_key(&text("=", none)), Some(ViewKind::In));
    assert_eq!(view_key(&text("-", none)), Some(ViewKind::Out));
    assert_eq!(view_key(&text("_", shift)), Some(ViewKind::Out));
    assert_eq!(view_key(&text(")", shift)), Some(ViewKind::Actual));
    assert_eq!(view_key(&text("!", shift)), Some(ViewKind::Fit));
    assert_eq!(view_key(&text("@", shift)), Some(ViewKind::Selection));
    assert_eq!(view_key(&command('=', false)), Some(ViewKind::In));
    assert_eq!(view_key(&command('-', false)), Some(ViewKind::Out));
    assert_eq!(view_key(&command('0', false)), Some(ViewKind::Actual));
    assert_eq!(view_key(&command('0', true)), None);
    assert_eq!(view_key(&text("a", none)), None);
    let alt = Mods {
        alt: true,
        ..Mods::default()
    };
    assert_eq!(view_key(&text("+", alt)), None);
}

#[test]
fn space_is_plain_space_only() {
    assert!(is_space(&text(" ", Mods::default())));
    let cmd = Mods {
        cmd: true,
        ..Mods::default()
    };
    assert!(!is_space(&text(" ", cmd)));
}

#[test]
fn magnify_steps_are_capped() {
    let mut pinch = MagnifyEvent::default();
    pinch.delta = 0.1;
    assert!((magnify_factor(&pinch) - 1.1).abs() < 1e-6);
    pinch.delta = 5.0;
    assert_eq!(magnify_factor(&pinch), WHEEL_STEP_LIMIT);
    let mut precise = MagnifyEvent::default();
    precise.wheel = true;
    precise.delta = 0.05;
    assert!((magnify_factor(&precise) - (0.1f64).exp()).abs() < 1e-6);
    precise.delta = -5.0;
    assert_eq!(magnify_factor(&precise), 1.0 / WHEEL_STEP_LIMIT);
}
