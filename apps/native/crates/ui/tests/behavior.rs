use mappd_theme::{Scheme, Theme};
use mappd_ui::brand::{TINTS, fnv1a, tint};
use mappd_ui::button::Button;
use mappd_ui::field::{
    FieldEvent, FieldKind, FieldState, Handled, Props, eval_number, format_number, step_option,
};
use mappd_ui::menu::{Menu, MenuItem, Place};
use mappd_ui::tip::{key_chips, tip_look, tip_parts};
use rune::runtime::ElementInfo;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, col, el, row};

fn theme() -> &'static Theme {
    Theme::get(Scheme::Light)
}

fn press(key: Key) -> KeyEvent {
    KeyEvent {
        key,
        mods: Mods::default(),
    }
}

fn with(key: Key, mods: Mods) -> KeyEvent {
    KeyEvent { key, mods }
}

fn info<S: 'static>(rt: &Runtime<S>, key: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| e.key.as_deref() == Some(key))
}

fn rect<S: 'static>(rt: &Runtime<S>, key: &str) -> [f32; 4] {
    info(rt, key)
        .unwrap_or_else(|| panic!("{key} missing"))
        .rect
}

fn centre<S: 'static>(rt: &Runtime<S>, key: &str) -> (f32, f32) {
    let [x, y, w, h] = rect(rt, key);
    (x + w / 2.0, y + h / 2.0)
}

fn click<S: 'static>(rt: &mut Runtime<S>, key: &str) {
    let (x, y) = centre(rt, key);
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
}

fn settle<S: 'static>(rt: &mut Runtime<S>) {
    for _ in 0..30 {
        rt.frame(1.0 / 60.0);
    }
}

#[test]
fn tip_splits_label_and_keys() {
    let parts = tip_parts("Undo  ⌘Z");
    assert_eq!(parts.label, "Undo");
    assert_eq!(parts.keys, vec!["⌘", "Z"]);
    let plain = tip_parts("Zoom to fit");
    assert_eq!(plain.label, "Zoom to fit");
    assert!(plain.keys.is_empty());
    let spaced = tip_parts("Pick  two words");
    assert_eq!(spaced.label, "Pick  two words");
    assert_eq!(key_chips("⌘⇧+"), vec!["⌘", "⇧", "+"]);
    assert_eq!(key_chips("Ctrl+Shift+K"), vec!["Ctrl", "Shift", "K"]);
}

#[test]
fn numbers_evaluate_like_the_web() {
    assert_eq!(eval_number("1 + 2 * 3"), Some(7.0));
    assert_eq!(eval_number("(1+2)*3"), Some(9.0));
    assert_eq!(eval_number("-(2)"), Some(-2.0));
    assert_eq!(eval_number("1,5"), Some(1.5));
    assert_eq!(eval_number(".5e1"), Some(5.0));
    assert_eq!(eval_number("10/4"), Some(2.5));
    assert_eq!(eval_number("1/0"), None);
    assert_eq!(eval_number(""), None);
    assert_eq!(eval_number("2*"), None);
    assert_eq!(eval_number("abc"), None);
    assert_eq!(format_number(1.0 / 3.0), "0.33");
    assert_eq!(format_number(2.0), "2");
    assert_eq!(format_number(-0.001), "0");
    assert_eq!(format_number(1.005 * 100.0), "100.5");
}

#[test]
fn option_steps_wrap() {
    assert_eq!(step_option(&Key::Down, None, 3), Some(0));
    assert_eq!(step_option(&Key::Down, Some(2), 3), Some(0));
    assert_eq!(step_option(&Key::Up, None, 3), Some(2));
    assert_eq!(step_option(&Key::Up, Some(0), 3), Some(2));
    assert_eq!(step_option(&Key::Up, Some(2), 3), Some(1));
    assert_eq!(step_option(&Key::Down, None, 0), None);
}

#[test]
fn field_drafts_commit_and_revert() {
    let props = Props::new("10", FieldKind::Number);
    let mut field = FieldState::default();
    field.focus(&props);
    assert_eq!(field.draft(), Some("10"));
    field.edit.replace_text("10*2");
    assert_eq!(field.typed(&props), None);
    assert_eq!(
        field.key(&props, &press(Key::Enter)),
        (Handled::Took, Some(FieldEvent::Committed("20".into())))
    );
    assert_eq!(field.draft(), None);

    field.focus(&props);
    field.edit.replace_text("oops");
    field.typed(&props);
    assert_eq!(
        field.key(&props, &press(Key::Escape)),
        (Handled::Took, None)
    );
    assert_eq!(field.shown(&props), "10");
    assert_eq!(
        field.key(&props, &press(Key::Escape)),
        (Handled::Took, Some(FieldEvent::Leave))
    );

    field.focus(&props);
    field.edit.replace_text("1/0");
    field.typed(&props);
    assert_eq!(field.blur(&props), None);
}

#[test]
fn field_steps_with_arrows_and_shift() {
    let mut props = Props::new("1.5", FieldKind::Number);
    props.step = 0.5;
    let mut field = FieldState::default();
    field.focus(&props);
    assert_eq!(
        field.key(&props, &press(Key::Up)),
        (Handled::Took, Some(FieldEvent::Committed("2".into())))
    );
    let shift = Mods {
        shift: true,
        ..Mods::default()
    };
    assert_eq!(
        field.key(&props, &with(Key::Down, shift)),
        (Handled::Took, Some(FieldEvent::Committed("-3".into())))
    );
    let text = Props::new("a", FieldKind::Text);
    let mut plain = FieldState::default();
    plain.focus(&text);
    assert_eq!(plain.key(&text, &press(Key::Up)), (Handled::Pass, None));
}

#[test]
fn field_undo_only_when_clean() {
    let props = Props::new("x", FieldKind::Text);
    let mut field = FieldState::default();
    field.focus(&props);
    let cmd = Mods {
        cmd: true,
        ..Mods::default()
    };
    let shift_cmd = Mods { shift: true, ..cmd };
    let z = Key::Text("z".into());
    assert_eq!(
        field.key(&props, &with(z.clone(), cmd)),
        (Handled::Took, Some(FieldEvent::Undo))
    );
    field.focus(&props);
    assert_eq!(
        field.key(&props, &with(Key::Text("Z".into()), shift_cmd)),
        (Handled::Took, Some(FieldEvent::Redo))
    );
    field.focus(&props);
    field.edit.replace_text("xy");
    field.typed(&props);
    assert_eq!(field.key(&props, &with(z, cmd)), (Handled::Pass, None));
}

#[test]
fn area_needs_command_enter() {
    let props = Props::new("a", FieldKind::Area);
    let mut field = FieldState::default();
    field.focus(&props);
    field.edit.replace_text("a\nb");
    field.typed(&props);
    assert_eq!(field.key(&props, &press(Key::Enter)), (Handled::Pass, None));
    let cmd = Mods {
        cmd: true,
        ..Mods::default()
    };
    assert_eq!(
        field.key(&props, &with(Key::Enter, cmd)),
        (Handled::Took, Some(FieldEvent::Committed("a\nb".into())))
    );
}

#[test]
fn scrub_steps_every_two_points() {
    let props = Props::new("5", FieldKind::Number);
    let mut field = FieldState::default();
    field.scrub_start(&props, 100.0);
    assert_eq!(field.scrub_move(&props, 101.0, false), None);
    assert_eq!(
        field.scrub_move(&props, 106.0, false),
        Some(FieldEvent::Scrubbed {
            value: "8".into(),
            session: 1
        })
    );
    assert_eq!(
        field.scrub_move(&props, 96.0, true),
        Some(FieldEvent::Scrubbed {
            value: "-15".into(),
            session: 1
        })
    );
    field.scrub_end();
    assert_eq!(field.draft(), None);
    field.scrub_start(&props, 0.0);
    assert_eq!(
        field.scrub_move(&props, 2.0, false),
        Some(FieldEvent::Scrubbed {
            value: "6".into(),
            session: 2
        })
    );
}

#[test]
fn key_list_picks_with_arrows() {
    let mut props = Props::new("a1", FieldKind::Text);
    props.listed = true;
    props.options = vec!["b1".into(), "b2".into()];
    let mut field = FieldState::default();
    field.focus(&props);
    assert!(!field.list_open(&props));
    field.edit.replace_text("b");
    assert_eq!(field.typed(&props), Some(FieldEvent::Drafted("b".into())));
    assert!(field.list_open(&props));
    field.key(&props, &press(Key::Down));
    field.key(&props, &press(Key::Down));
    assert_eq!(field.active(), Some(1));
    assert_eq!(
        field.key(&props, &press(Key::Enter)),
        (Handled::Took, Some(FieldEvent::Picked("b2".into())))
    );
}

#[test]
fn brand_tint_follows_the_web_hash() {
    assert_eq!(fnv1a(""), 2_166_136_261);
    assert_eq!(fnv1a("a"), 0xe40c292c);
    assert_eq!(fnv1a("abc"), 0x1a47e90b);
    assert_eq!(tint(None), TINTS[0]);
    assert_eq!(tint(Some("abc")), TINTS[(0x1a47e90b_u32 % 7) as usize]);
}

#[derive(Default)]
struct MenuApp {
    open: bool,
    picked: Vec<&'static str>,
    low: bool,
}

fn menu_view(s: &MenuApp, cx: &mut Cx<MenuApp>) -> El {
    let t = theme();
    cx.help_look(tip_look(t));
    let trigger = Button::text("trigger", "Open")
        .on_press(|s: &mut MenuApp, _| s.open = true)
        .build(t);
    let mut root = col()
        .w_full()
        .h_full()
        .padding(20.0)
        .child(row().child(trigger));
    if s.low {
        root = root.child(el().grow(1.0)).child(
            Button::text("low", "Low")
                .on_press(|s: &mut MenuApp, _| s.open = true)
                .build(t),
        );
    }
    if s.open {
        let anchor = if s.low { "low" } else { "trigger" };
        let menu = Menu::new(
            "menu",
            "Actions",
            Place::Under {
                anchor: anchor.into(),
            },
            |s: &mut MenuApp, _| s.open = false,
        )
        .item(MenuItem::new("one", "One").on_press(|s: &mut MenuApp, _| s.picked.push("one")))
        .item(MenuItem::new("two", "Two").disabled(true))
        .sep()
        .item(MenuItem::new("three", "Three").on_press(|s: &mut MenuApp, _| s.picked.push("three")))
        .item(MenuItem::new("four", "Four"));
        root = root.child(menu.build(t));
    }
    root
}

fn menu_runtime(low: bool) -> Runtime<MenuApp> {
    let app = MenuApp {
        low,
        ..MenuApp::default()
    };
    let mut rt = Runtime::new(app, menu_view, (600.0, 400.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}

fn focused<S: 'static>(rt: &Runtime<S>) -> Option<String> {
    rt.elements()
        .into_iter()
        .find(|e| e.focused && e.key.is_some())
        .and_then(|e| e.key.map(|k| k.to_string()))
}

fn open_from_keyboard(rt: &mut Runtime<MenuApp>, trigger: &str) {
    rt.key(press(Key::Tab));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused(rt).as_deref(), Some(trigger));
    rt.key(press(Key::Enter));
    settle(rt);
}

#[test]
fn menu_arrows_wrap_and_skip_disabled() {
    let mut rt = menu_runtime(false);
    open_from_keyboard(&mut rt, "trigger");
    assert!(
        rt.state.open,
        "picked {:?} focus {:?}",
        rt.state.picked,
        focused(&rt)
    );
    assert_eq!(focused(&rt).as_deref(), Some("one"));
    rt.key(press(Key::Down));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused(&rt).as_deref(), Some("three"));
    rt.key(press(Key::End));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused(&rt).as_deref(), Some("four"));
    rt.key(press(Key::Down));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused(&rt).as_deref(), Some("one"));
    rt.key(press(Key::Up));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused(&rt).as_deref(), Some("four"));
    rt.key(press(Key::Home));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused(&rt).as_deref(), Some("one"));
}

#[test]
fn menu_pick_runs_and_closes() {
    let mut rt = menu_runtime(false);
    click(&mut rt, "trigger");
    settle(&mut rt);
    click(&mut rt, "three");
    settle(&mut rt);
    assert_eq!(rt.state.picked, vec!["three"]);
    assert!(!rt.state.open);
}

#[test]
fn menu_escape_closes_and_returns_focus() {
    let mut rt = menu_runtime(false);
    open_from_keyboard(&mut rt, "trigger");
    assert!(rt.state.open);
    rt.key(press(Key::Down));
    rt.frame(1.0 / 60.0);
    rt.key(press(Key::Escape));
    settle(&mut rt);
    assert!(!rt.state.open);
    assert_eq!(focused(&rt).as_deref(), Some("trigger"));
}

#[test]
fn menu_sits_under_its_trigger() {
    let mut rt = menu_runtime(false);
    click(&mut rt, "trigger");
    settle(&mut rt);
    let trigger = rect(&rt, "trigger");
    let menu = rect(&rt, "menu");
    assert!((menu[0] - trigger[0]).abs() < 0.5, "{menu:?} {trigger:?}");
    assert!(
        (menu[1] - (trigger[1] + trigger[3] + 2.0)).abs() < 0.5,
        "{menu:?} {trigger:?}"
    );
    assert!(menu[2] >= mappd_ui::menu::MIN_WIDTH);
}

#[test]
fn menu_flips_above_near_the_bottom() {
    let mut rt = menu_runtime(true);
    click(&mut rt, "low");
    settle(&mut rt);
    let trigger = rect(&rt, "low");
    let menu = rect(&rt, "menu");
    assert!(
        (menu[1] + menu[3] - (trigger[1] - 2.0)).abs() < 0.5,
        "{menu:?} {trigger:?}"
    );
}

#[derive(Default)]
struct TipApp;

fn tip_view(_: &TipApp, cx: &mut Cx<TipApp>) -> El {
    let t = theme();
    cx.help_look(tip_look(t));
    row()
        .padding(40.0)
        .gap(20.0)
        .child(Button::text("a", "A").tip("Undo  ⌘Z").build(t))
        .child(Button::text("b", "B").tip("Redo").build(t))
        .child(el().key("away").w(40.0).h(40.0))
}

fn hover<S: 'static>(rt: &mut Runtime<S>, key: &str) {
    let (x, y) = centre(rt, key);
    rt.pointer_move(x, y);
}

fn wait<S: 'static>(rt: &mut Runtime<S>, secs: f64) {
    let steps = (secs * 100.0).round() as usize;
    for _ in 0..steps {
        rt.frame(0.01);
    }
}

#[test]
fn tooltip_waits_then_warms() {
    let mut rt = Runtime::new(TipApp, tip_view, (500.0, 200.0), Env::new(false, 1.0));
    rt.frame(0.0);
    hover(&mut rt, "a");
    wait(&mut rt, 0.40);
    assert!(rt.help_tooltip().is_none(), "no tip before 450ms");
    wait(&mut rt, 0.10);
    let (label, at) = rt.help_tooltip().expect("tip after 450ms");
    assert!(label.starts_with("Undo"), "{label}");
    let button = rect(&rt, "a");
    assert!(
        at[1] >= button[1] + button[3],
        "tip sits below: {at:?} {button:?}"
    );
    hover(&mut rt, "b");
    wait(&mut rt, 0.05);
    assert_eq!(
        rt.help_tooltip().map(|(l, _)| l.to_owned()).as_deref(),
        Some("Redo")
    );
}

#[test]
fn tooltip_goes_cold_after_warm_window() {
    let mut rt = Runtime::new(TipApp, tip_view, (500.0, 200.0), Env::new(false, 1.0));
    rt.frame(0.0);
    hover(&mut rt, "a");
    wait(&mut rt, 0.5);
    assert!(rt.help_tooltip().is_some());
    hover(&mut rt, "away");
    wait(&mut rt, 0.5);
    assert!(rt.help_tooltip().is_none());
    hover(&mut rt, "b");
    wait(&mut rt, 0.1);
    assert!(rt.help_tooltip().is_none(), "cold again after 300ms");
}

#[test]
fn tooltip_shows_at_once_on_keyboard_focus() {
    let mut rt = Runtime::new(TipApp, tip_view, (500.0, 200.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt.key(press(Key::Tab));
    wait(&mut rt, 0.05);
    assert_eq!(focused(&rt).as_deref(), Some("a"));
    assert!(rt.help_tooltip().is_some());
}
