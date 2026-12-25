use mappd_theme::controls::brand::TINTS;
use mappd_theme::controls::{menu as menu_tok, tip as tip_tok};
use mappd_theme::{Scheme, Theme};
use mappd_ui::brand::{Access, brand};
use mappd_ui::brand::{fnv1a, tint};
use mappd_ui::button::Button;
use mappd_ui::field::{
    FieldEvent, FieldKind, FieldState, Handled, Props, eval_number, format_number, step_option,
};
use mappd_ui::menu::{Dismiss, Menu, MenuItem, MenuSelect, Place};
use mappd_ui::search::{SearchSize, search_box};
use mappd_ui::tip::{TipSide, key_chips, tip_key, tip_parts};
use mappd_ui::ui::Ui;
use rune::runtime::ElementInfo;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, TextEdit, col, el, row};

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

const STEP: f64 = 1.0 / 60.0;

#[derive(Default)]
struct MenuApp {
    ui: Ui,
    open: bool,
    picked: Vec<&'static str>,
    low: bool,
    pass: bool,
    outside: u32,
}

fn menu_view(s: &MenuApp, cx: &mut Cx<MenuApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| menu_page(s, t))
}

fn menu_page(s: &MenuApp, t: &Theme) -> El {
    let trigger = Button::text("trigger", "Open")
        .on_press(|s: &mut MenuApp, _| s.open = true)
        .build(t);
    let other = Button::text("other", "Other")
        .on_press(|s: &mut MenuApp, _| s.outside += 1)
        .build(t);
    let mut root = col()
        .w_full()
        .h_full()
        .padding(20.0)
        .child(row().gap(300.0).child(trigger).child(other));
    if s.low {
        root = root.child(el().grow(1.0)).child(
            Button::text("low", "Low")
                .on_press(|s: &mut MenuApp, _| s.open = true)
                .build(t),
        );
    }
    if s.open {
        let anchor = if s.low { "low" } else { "trigger" };
        let place = if s.pass {
            Place::Point {
                at: [120.0, 60.0],
                above: 60.0,
            }
        } else {
            Place::Under {
                anchor: anchor.into(),
            }
        };
        let dismiss = if s.pass {
            Dismiss::PassThrough { keep: None }
        } else {
            Dismiss::Modal
        };
        let menu = Menu::new("menu", "Actions", place, |s: &mut MenuApp, _| {
            s.open = false
        })
        .dismiss(dismiss)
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
    rt.frame(STEP);
    assert_eq!(focused(rt).as_deref(), Some(trigger));
    rt.key(press(Key::Enter));
    settle(rt);
}

#[test]
fn menu_arrows_wrap_and_skip_disabled() {
    let mut rt = menu_runtime(false);
    open_from_keyboard(&mut rt, "trigger");
    assert!(rt.state.open);
    assert_eq!(focused(&rt).as_deref(), Some("one"));
    rt.key(press(Key::Down));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("three"));
    rt.key(press(Key::End));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("four"));
    rt.key(press(Key::Down));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("one"));
    rt.key(press(Key::Up));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("four"));
    rt.key(press(Key::Home));
    rt.frame(STEP);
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
    rt.frame(STEP);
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
    assert!(menu[2] >= menu_tok::MIN_W);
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

#[test]
fn modal_menu_swallows_the_outside_press() {
    let mut rt = menu_runtime(false);
    click(&mut rt, "trigger");
    settle(&mut rt);
    click(&mut rt, "other");
    settle(&mut rt);
    assert!(!rt.state.open);
    assert_eq!(rt.state.outside, 0);
}

#[test]
fn stage_menu_lets_the_outside_press_through() {
    let mut rt = menu_runtime(false);
    rt.state.pass = true;
    click(&mut rt, "trigger");
    settle(&mut rt);
    assert_eq!(focused(&rt).as_deref(), Some("one"));
    click(&mut rt, "other");
    settle(&mut rt);
    assert!(!rt.state.open);
    assert_eq!(rt.state.outside, 1);
}

#[test]
fn stage_menu_closes_on_escape() {
    let mut rt = menu_runtime(false);
    rt.state.pass = true;
    click(&mut rt, "trigger");
    settle(&mut rt);
    rt.key(press(Key::Escape));
    settle(&mut rt);
    assert!(!rt.state.open);
}

fn mid_pop(rt: &mut Runtime<MenuApp>) -> ElementInfo {
    for _ in 0..3 {
        rt.frame(STEP);
    }
    info(rt, "menu").expect("menu shown")
}

#[test]
fn menu_grows_from_its_trigger() {
    let mut rt = menu_runtime(false);
    click(&mut rt, "trigger");
    let menu = mid_pop(&mut rt);
    let trigger = rect(&rt, "trigger");
    assert!(menu.scale < 0.999, "still popping: {}", menu.scale);
    assert!(
        (menu.rect[0] - trigger[0]).abs() < 0.5,
        "left edge holds: {:?} {trigger:?}",
        menu.rect
    );
    let gap = menu.rect[1] - (trigger[1] + trigger[3]);
    assert!(
        (0.0..=2.5).contains(&gap),
        "top holds near the trigger: {gap}"
    );
}

#[test]
fn flipped_menu_grows_from_its_bottom() {
    let mut rt = menu_runtime(true);
    click(&mut rt, "low");
    let menu = mid_pop(&mut rt);
    let trigger = rect(&rt, "low");
    assert!(menu.scale < 0.999, "still popping: {}", menu.scale);
    let gap = trigger[1] - (menu.rect[1] + menu.rect[3]);
    assert!(
        (0.0..=2.5).contains(&gap),
        "bottom holds near the trigger: {gap}"
    );
}

#[test]
fn menu_skips_motion_after_keys() {
    let mut rt = menu_runtime(false);
    rt.key(press(Key::Tab));
    rt.frame(STEP);
    rt.key(press(Key::Enter));
    rt.frame(STEP);
    let menu = info(&rt, "menu").expect("menu shown");
    assert!((menu.scale - 1.0).abs() < 1e-3, "no pop: {}", menu.scale);
    assert!(
        (menu.opacity - 1.0).abs() < 1e-3,
        "no fade: {}",
        menu.opacity
    );
    rt.key(press(Key::Escape));
    rt.frame(STEP);
    assert!(
        info(&rt, "menu").is_none_or(|m| m.exiting && m.opacity < 1e-3),
        "closes at once"
    );
}

#[test]
fn menu_pops_after_a_pointer_press() {
    let mut rt = menu_runtime(false);
    rt.key(press(Key::Tab));
    rt.frame(STEP);
    click(&mut rt, "trigger");
    let menu = info(&rt, "menu").expect("menu shown");
    assert!(menu.scale < 0.999 || menu.opacity < 0.999);
}

#[derive(Default)]
struct TipApp {
    ui: Ui,
}

fn tip_view(s: &TipApp, cx: &mut Cx<TipApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        row()
            .padding(40.0)
            .gap(20.0)
            .child(Button::text("a", "A").tip("Undo  ⌘Z").build(t))
            .child(Button::text("b", "B").tip("Redo").build(t))
            .child(
                Button::text("start", "Start wide button")
                    .tip("Show")
                    .tip_side(TipSide::DownStart)
                    .build(t),
            )
            .child(
                Button::text("end", "End wide button")
                    .tip("Hide")
                    .tip_side(TipSide::DownEnd)
                    .build(t),
            )
            .child(el().key("away").w(40.0).h(40.0))
    })
}

fn tip_runtime() -> Runtime<TipApp> {
    let mut rt = Runtime::new(
        TipApp::default(),
        tip_view,
        (900.0, 200.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    rt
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

fn tip_shown<S: 'static>(rt: &Runtime<S>, anchor: &str) -> bool {
    info(rt, &tip_key(anchor)).is_some_and(|tip| !tip.exiting && tip.opacity > 0.99)
}

fn tip_hidden<S: 'static>(rt: &Runtime<S>, anchor: &str) -> bool {
    info(rt, &tip_key(anchor)).is_none_or(|tip| tip.exiting || tip.opacity < 0.01)
}

#[test]
fn tooltip_waits_then_warms() {
    let mut rt = tip_runtime();
    hover(&mut rt, "a");
    wait(&mut rt, 0.40);
    assert!(tip_hidden(&rt, "a"), "no tip before 450ms");
    wait(&mut rt, 0.20);
    assert!(tip_shown(&rt, "a"), "tip after 450ms");
    let button = rect(&rt, "a");
    let tip = rect(&rt, &tip_key("a"));
    assert!(
        (tip[1] - (button[1] + button[3] + tip_tok::GAP)).abs() < 0.5,
        "tip sits 6 below: {tip:?} {button:?}"
    );
    hover(&mut rt, "b");
    wait(&mut rt, 0.15);
    assert!(tip_shown(&rt, "b"), "warm tip shows at once");
    assert!(tip_hidden(&rt, "a"));
}

#[test]
fn tooltip_goes_cold_after_warm_window() {
    let mut rt = tip_runtime();
    hover(&mut rt, "a");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "a"));
    hover(&mut rt, "away");
    wait(&mut rt, 0.5);
    assert!(tip_hidden(&rt, "a"));
    hover(&mut rt, "b");
    wait(&mut rt, 0.1);
    assert!(tip_hidden(&rt, "b"), "cold again after 300ms");
}

#[test]
fn tooltip_shows_at_once_on_keyboard_focus() {
    let mut rt = tip_runtime();
    rt.key(press(Key::Tab));
    wait(&mut rt, 0.15);
    assert_eq!(focused(&rt).as_deref(), Some("a"));
    assert!(tip_shown(&rt, "a"));
    rt.key(press(Key::Escape));
    wait(&mut rt, 0.05);
    assert!(tip_hidden(&rt, "a"), "escape hides");
}

#[test]
fn tooltip_press_hides_and_resets_warmth() {
    let mut rt = tip_runtime();
    hover(&mut rt, "a");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "a"));
    click(&mut rt, "a");
    wait(&mut rt, 0.05);
    assert!(tip_hidden(&rt, "a"));
    hover(&mut rt, "b");
    wait(&mut rt, 0.15);
    assert!(tip_hidden(&rt, "b"), "a press leaves no warmth");
}

#[test]
fn tooltip_aligns_start_and_end() {
    let mut rt = tip_runtime();
    hover(&mut rt, "start");
    wait(&mut rt, 0.6);
    let anchor = rect(&rt, "start");
    let tip = rect(&rt, &tip_key("start"));
    assert!((tip[0] - anchor[0]).abs() < 0.5, "{tip:?} {anchor:?}");
    hover(&mut rt, "end");
    wait(&mut rt, 0.2);
    let anchor = rect(&rt, "end");
    let tip = rect(&rt, &tip_key("end"));
    assert!(
        (tip[0] + tip[2] - (anchor[0] + anchor[2])).abs() < 0.5,
        "{tip:?} {anchor:?}"
    );
}

#[test]
fn tooltip_arrow_is_a_turned_square_on_the_anchor() {
    let mut rt = tip_runtime();
    hover(&mut rt, "start");
    wait(&mut rt, 0.6);
    let anchor = rect(&rt, "start");
    let tip = rect(&rt, &tip_key("start"));
    let arrow = info(&rt, &format!("{}-arrow", tip_key("start"))).expect("arrow");
    let [x, y, w, h] = arrow.target;
    assert!((w - tip_tok::ARROW).abs() < 0.01 && (h - tip_tok::ARROW).abs() < 0.01);
    assert!((arrow.radius - tip_tok::ARROW_RADIUS).abs() < 0.01);
    let mid = x + w / 2.0;
    let want = (anchor[0] + anchor[2] / 2.0).clamp(
        tip[0] + tip_tok::ARROW_EDGE,
        tip[0] + tip[2] - tip_tok::ARROW_EDGE,
    );
    assert!((mid - want).abs() < 0.5, "arrow at {mid}, want {want}");
    assert!(
        (y - (tip[1] - tip_tok::ARROW_OUT)).abs() < 0.5,
        "{y} {tip:?}"
    );
}

#[test]
fn tooltip_keys_use_the_tip_keycap() {
    let mut rt = tip_runtime();
    hover(&mut rt, "a");
    wait(&mut rt, 0.6);
    let tip = tip_key("a");
    let caps: Vec<ElementInfo> = (0..2)
        .map(|i| info(&rt, &format!("{tip}-key-{i}")).expect("keycap"))
        .collect();
    for cap in caps {
        assert_eq!(cap.fill, tip_tok::KEY_FACE.color());
        assert!(cap.border_color.is_some(), "gradient edge");
    }
}

#[derive(Default)]
struct PressApp {
    ui: Ui,
}

fn press_view(s: &PressApp, cx: &mut Cx<PressApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        row()
            .padding(40.0)
            .gap(20.0)
            .child(Button::text("lead", "Lead").build(t))
            .child(Button::text("on", "On").pressed(true).build(t))
    })
}

#[test]
fn pressed_inset_hides_under_keyboard_focus() {
    let mut rt = Runtime::new(
        PressApp::default(),
        press_view,
        (400.0, 120.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    let inset = |rt: &Runtime<PressApp>| info(rt, "on-inset").expect("inset").opacity;
    assert!(inset(&rt) > 0.99);
    hover(&mut rt, "on");
    settle(&mut rt);
    assert!(inset(&rt) > 0.99, "pointer hover keeps it");
    rt.key(press(Key::Tab));
    rt.key(press(Key::Tab));
    settle(&mut rt);
    assert_eq!(focused(&rt).as_deref(), Some("on"));
    assert!(inset(&rt) < 0.01, "keyboard focus hides it");
}

struct SearchApp {
    ui: Ui,
    query: TextEdit,
    open: bool,
}

fn search_view(s: &SearchApp, cx: &mut Cx<SearchApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        col()
            .padding(40.0)
            .gap(20.0)
            .child(
                search_box(
                    t,
                    "find",
                    "Search",
                    &s.query,
                    |s: &mut SearchApp| &mut s.query,
                    "Search layers",
                    SearchSize::Base,
                )
                .w(200.0),
            )
            .child(
                el().w(150.0).child(
                    MenuSelect::<SearchApp>::new("sel", "Unit", "mm")
                        .option("px", "Pixels")
                        .option("mm", "Millimetres")
                        .open(s.open, |s: &mut SearchApp, _| s.open = !s.open)
                        .build(t),
                ),
            )
    })
}

fn search_runtime() -> Runtime<SearchApp> {
    let app = SearchApp {
        ui: Ui::new(),
        query: TextEdit::new(""),
        open: false,
    };
    let mut rt = Runtime::new(app, search_view, (500.0, 300.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn search_focus_turns_the_border_blue() {
    let mut rt = search_runtime();
    let c = &theme().colors;
    assert_ne!(
        info(&rt, "find").and_then(|e| e.border_color),
        Some(c.ff_line)
    );
    click(&mut rt, "find-input");
    settle(&mut rt);
    assert_eq!(
        info(&rt, "find").and_then(|e| e.border_color),
        Some(c.ff_line)
    );
}

#[test]
fn select_menu_takes_the_trigger_width() {
    let mut rt = search_runtime();
    click(&mut rt, "sel");
    settle(&mut rt);
    assert!(rt.state.open);
    let trigger = rect(&rt, "sel");
    let menu = rect(&rt, "sel-menu");
    assert!((trigger[2] - 150.0).abs() < 0.5, "{trigger:?}");
    assert!((menu[2] - trigger[2]).abs() < 0.5, "{menu:?} {trigger:?}");
}

#[derive(Default)]
struct BrandApp {
    ui: Ui,
}

fn brand_view(s: &BrandApp, cx: &mut Cx<BrandApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        row()
            .padding(40.0)
            .gap(40.0)
            .child(brand("mark", Some("abc"), Access::Edit))
            .child(el().key("away").w(40.0).h(40.0))
    })
}

#[test]
fn brand_lifts_in_one_motion_on_hover() {
    let mut rt = Runtime::new(
        BrandApp::default(),
        brand_view,
        (300.0, 120.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    let turn = |rt: &Runtime<BrandApp>| info(rt, "mark-turn").expect("turn");
    let rest = turn(&rt);
    assert!((rest.scale - 1.0).abs() < 1e-3);
    hover(&mut rt, "mark");
    rt.frame(STEP);
    rt.frame(STEP);
    let mid = turn(&rt);
    assert!(
        mid.scale > 1.0 && mid.scale < 1.08,
        "mid lift: {}",
        mid.scale
    );
    settle(&mut rt);
    let lifted = turn(&rt);
    assert!((lifted.scale - 1.08).abs() < 1e-3, "{}", lifted.scale);
    assert!(lifted.target[1] < rest.target[1] - 0.5, "rises");
    hover(&mut rt, "away");
    settle(&mut rt);
    assert!((turn(&rt).scale - 1.0).abs() < 1e-3);
}
