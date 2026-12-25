use mappd_theme::controls::brand::TINTS;
use mappd_theme::controls::{menu as menu_tok, tip as tip_tok};
use mappd_theme::{Icon, Scheme, Theme};
use mappd_ui::bits::{Lead, Tone, notice, updating_pill};
use mappd_ui::brand::{Access, brand};
use mappd_ui::brand::{fnv1a, tint};
use mappd_ui::button::Button;
use mappd_ui::chip::Chip;
use mappd_ui::field::{
    FieldEvent, FieldKind, FieldState, Handled, Props, eval_number, format_number, step_option,
};
use mappd_ui::keys::Platform;
use mappd_ui::menu::{Dismiss, Mark, Menu, MenuItem, MenuSelect, Place};
use mappd_ui::search::{SearchSize, search_box};
use mappd_ui::segment::{Kind, Segment, Segmented};
use mappd_ui::tip::{Tip, TipSide, key_chips, tip_key, tip_parts};
use mappd_ui::ui::Ui;
use rune::runtime::ElementInfo;
use rune::{
    Align, Cx, El, Env, Key, KeyEvent, Mods, Runtime, TextEdit, WheelEvent, col, el, row, text,
};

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
    wide: bool,
    end: bool,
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
        let anchor = match (s.low, s.end) {
            (true, _) => "low",
            (false, true) => "other",
            (false, false) => "trigger",
        };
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
        .item(
            MenuItem::new("two", "Two")
                .disabled(true)
                .tip("Nothing to paste"),
        )
        .sep()
        .item(MenuItem::new("three", "Three").on_press(|s: &mut MenuApp, _| s.picked.push("three")))
        .item(MenuItem::new("four", "Four"));
        let menu = match s.wide {
            true => menu
                .sep()
                .header("Recent")
                .item(MenuItem::new("starry", "Starry Night demo").hint("200,000 shapes in all"))
                .item(MenuItem::new("keyed", "Copy").keys(["Ctrl", "C"])),
            false => menu,
        };
        let menu = match s.end {
            true => menu.align(Align::End),
            false => menu,
        };
        root = root
            .child(row().child(text("Starry Night demo").key("probe")))
            .child(menu.build(t));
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

#[derive(Default)]
struct RadioApp {
    ui: Ui,
}

fn radio_view(s: &RadioApp, cx: &mut Cx<RadioApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        col().w_full().h_full().child(
            Menu::new(
                "modes",
                "Modes",
                Place::Point {
                    at: [40.0, 40.0],
                    above: 40.0,
                },
                |_: &mut RadioApp, _| {},
            )
            .dismiss(Dismiss::PassThrough { keep: None })
            .item(MenuItem::new("on", "On").mark(Mark::Radio(true)))
            .item(MenuItem::new("off", "Off").mark(Mark::Radio(false)))
            .item(MenuItem::new("plain", "Plain"))
            .build(t),
        )
    })
}

#[test]
fn radio_marks_read_as_radios() {
    let mut rt = Runtime::new(
        RadioApp::default(),
        radio_view,
        (400.0, 300.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    settle(&mut rt);
    assert_eq!(info(&rt, "on").expect("on").role, "menuitemradio");
    assert_eq!(info(&rt, "off").expect("off").role, "menuitemradio");
    assert_eq!(info(&rt, "plain").expect("plain").role, "menuitem");
    assert!(info(&rt, "on-tick").is_some());
    assert!(info(&rt, "off-tick").is_none());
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
        (menu[1] - (trigger[1] + trigger[3] + menu_tok::SIDE_OFFSET)).abs() < 0.5,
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
        (menu[1] + menu[3] - (trigger[1] - menu_tok::SIDE_OFFSET)).abs() < 0.5,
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
        (0.0..=menu_tok::SIDE_OFFSET + 0.5).contains(&gap),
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
        (0.0..=menu_tok::SIDE_OFFSET + 0.5).contains(&gap),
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
            .child(
                Button::icon("quiet", Icon::Close, "Close")
                    .no_tip()
                    .build(t),
            )
            .child(
                Chip::new("chip-end")
                    .label("Bound")
                    .count("1.2k")
                    .tip("Bound shapes")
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

#[derive(Default)]
struct RowsApp {
    ui: Ui,
    bumps: u32,
}

fn rows_view(s: &RowsApp, cx: &mut Cx<RowsApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        col()
            .w_full()
            .h_full()
            .child(
                Button::text("bump", "Bump")
                    .on_press(|s: &mut RowsApp, _| s.bumps += 1)
                    .build(t),
            )
            .child(text(format!("bumps {}", s.bumps)).key("bumps"))
            .child(
                col()
                    .w(300.0)
                    .h(200.0)
                    .scroll(rune::ScrollSpec {
                        stick_bottom: false,
                    })
                    .child(
                        col()
                            .key("rows")
                            .growth(rune::GrowthSpec::default())
                            .virtual_rows(
                                5,
                                30.0,
                                |_: &RowsApp, i| format!("row-{i}").into(),
                                move |_: &RowsApp, i| {
                                    row()
                                        .key(format!("row-{i}"))
                                        .h(30.0)
                                        .w(300.0)
                                        .child(text(format!("Row {i}")))
                                        .tip_on(&format!("Row tip {i}"), TipSide::Down)
                                },
                            )
                            .virtual_rows_version(1),
                    ),
            )
    })
}

#[test]
fn row_tips_stay_across_commits_that_skip_the_rows() {
    let mut rt = Runtime::new(
        RowsApp::default(),
        rows_view,
        (600.0, 400.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    settle(&mut rt);
    hover(&mut rt, "row-2");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "row-2"), "row tip did not show");
    rt.key(press(Key::Tab));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("bump"));
    rt.key(press(Key::Enter));
    wait(&mut rt, 0.3);
    assert_eq!(rt.state.bumps, 1);
    assert!(
        info(&rt, "bumps")
            .and_then(|e| e.text)
            .is_some_and(|t| t == "bumps 1")
    );
    assert!(tip_shown(&rt, "row-2"), "row tip closed on a commit");
}

#[test]
fn tooltip_holds_all_its_keys() {
    let mut rt = tip_runtime();
    hover(&mut rt, "a");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "a"));
    let tip = rect(&rt, &tip_key("a"));
    let caps: Vec<ElementInfo> = rt
        .elements()
        .into_iter()
        .filter(|e| {
            e.key
                .as_deref()
                .is_some_and(|k| k.starts_with(&format!("{}-key-", tip_key("a"))))
        })
        .collect();
    assert!(!caps.is_empty(), "tip has no key caps");
    for cap in caps {
        assert!(inside(tip, cap.rect), "{:?} cut from {tip:?}", cap.key);
    }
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

fn menu_with(wide: bool, end: bool) -> Runtime<MenuApp> {
    let app = MenuApp {
        wide,
        end,
        ..MenuApp::default()
    };
    let mut rt = Runtime::new(app, menu_view, (600.0, 400.0), Env::new(false, 1.0));
    rt.frame(0.0);
    click(&mut rt, "trigger");
    settle(&mut rt);
    rt
}

fn inside(outer: [f32; 4], inner: [f32; 4]) -> bool {
    inner[0] >= outer[0] - 0.5
        && inner[1] >= outer[1] - 0.5
        && inner[0] + inner[2] <= outer[0] + outer[2] + 0.5
        && inner[1] + inner[3] <= outer[1] + outer[3] + 0.5
}

fn texts_in<S: 'static>(rt: &Runtime<S>, key: &str) -> Vec<ElementInfo> {
    let outer = rect(rt, key);
    rt.elements()
        .into_iter()
        .filter(|e| e.text.is_some() && inside(outer, e.rect))
        .collect()
}

#[test]
fn menu_header_rows_sit_out_of_the_arrow_path() {
    let mut rt = menu_with(true, false);
    let header = texts_in(&rt, "menu")
        .into_iter()
        .find(|e| e.text.as_deref() == Some("Recent"))
        .expect("header row");
    assert!(!header.focusable);
    let four = rect(&rt, "four");
    let starry = rect(&rt, "starry");
    assert!(header.rect[1] > four[1] && header.rect[1] < starry[1]);
    click(&mut rt, "four");
    settle(&mut rt);
    click(&mut rt, "trigger");
    settle(&mut rt);
    rt.key(press(Key::End));
    rt.frame(STEP);
    rt.key(press(Key::Up));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("starry"));
    rt.key(press(Key::Up));
    rt.frame(STEP);
    assert_eq!(focused(&rt).as_deref(), Some("four"));
}

#[test]
fn menu_aligns_its_end_with_the_trigger() {
    let rt = menu_with(false, true);
    let trigger = rect(&rt, "other");
    let menu = rect(&rt, "menu");
    assert!(
        (menu[0] + menu[2] - (trigger[0] + trigger[2])).abs() < 0.5,
        "{menu:?} {trigger:?}"
    );
}

#[test]
fn menu_grows_to_fit_long_rows() {
    let rt = menu_with(true, false);
    let probe = rect(&rt, "probe");
    let row = texts_in(&rt, "starry");
    let label = row
        .iter()
        .find(|e| e.text.as_deref() == Some("Starry Night demo"))
        .expect("label");
    let hint = row
        .iter()
        .find(|e| e.text.as_deref() == Some("200,000 shapes in all"))
        .expect("hint");
    assert!(
        label.rect[2] >= probe[2] - 0.5,
        "{:?} {probe:?}",
        label.rect
    );
    let menu = rect(&rt, "menu");
    assert!(hint.rect[0] >= label.rect[0] + label.rect[2] - 0.5);
    assert!(hint.rect[0] + hint.rect[2] <= menu[0] + menu[2], "{menu:?}");
}

#[test]
fn menu_rows_show_key_chips() {
    let rt = menu_with(true, false);
    let keys: Vec<String> = texts_in(&rt, "keyed")
        .into_iter()
        .filter_map(|e| e.text)
        .collect();
    assert_eq!(keys, ["Copy", "Ctrl", "C"]);
}

#[test]
fn platform_keys_follow_the_web() {
    let other = Platform::Other;
    assert_eq!(
        other.combo(&[other.shift_key(), other.mod_key(), "Z"]),
        "Shift+Ctrl+Z"
    );
    assert_eq!((other.alt_key(), other.delete_key()), ("Alt", "Del"));
    let mac = Platform::Mac;
    assert_eq!(mac.combo(&[mac.shift_key(), mac.mod_key(), "Z"]), "⇧⌘Z");
    assert_eq!((mac.alt_key(), mac.delete_key()), ("⌥", "⌫"));
}

#[test]
fn icon_button_can_skip_its_tip() {
    let mut rt = tip_runtime();
    hover(&mut rt, "quiet");
    wait(&mut rt, 0.8);
    assert!(info(&rt, &tip_key("quiet")).is_none());
    assert_eq!(
        info(&rt, "quiet").and_then(|e| e.label).as_deref(),
        Some("Close")
    );
}

#[test]
fn chip_tip_takes_a_side() {
    let mut rt = tip_runtime();
    hover(&mut rt, "chip-end");
    wait(&mut rt, 0.6);
    let anchor = rect(&rt, "chip-end");
    let tip = rect(&rt, &tip_key("chip-end"));
    assert!(
        (tip[0] + tip[2] - (anchor[0] + anchor[2])).abs() < 0.5,
        "{tip:?} {anchor:?}"
    );
}

#[derive(Default)]
struct BitsApp {
    ui: Ui,
}

fn bits_view(s: &BitsApp, cx: &mut Cx<BitsApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        col()
            .padding(20.0)
            .gap(20.0)
            .child(updating_pill(t, "pill", "Other tab is updating"))
            .child(
                notice(
                    t,
                    Some(Lead::Pulse),
                    "Asking the other tab to let go…",
                    Tone::Plain,
                )
                .key("waiting"),
            )
            .child(
                Segmented::new("tabs", "Screen")
                    .kind(Kind::Tabs)
                    .segment(Segment::new("tab-canvas", "Canvas").icon(Icon::Rect))
                    .segment(Segment::new("tab-names", "Names").icon(Icon::Grid))
                    .selected(Some(0))
                    .build(t),
            )
    })
}

#[test]
fn updating_pill_and_waiting_notice_pulse() {
    let mut rt = Runtime::new(
        BitsApp::default(),
        bits_view,
        (500.0, 300.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    settle(&mut rt);
    for key in ["pill", "waiting"] {
        let outer = rect(&rt, key);
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.loop_phase.is_some() && inside(outer, e.rect)),
            "{key} has no pulse"
        );
    }
}

#[test]
fn screen_tabs_lead_with_an_icon() {
    let mut rt = Runtime::new(
        BitsApp::default(),
        bits_view,
        (500.0, 300.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    for key in ["tab-canvas", "tab-names"] {
        let outer = rect(&rt, key);
        let parts: Vec<ElementInfo> = rt
            .elements()
            .into_iter()
            .filter(|e| e.key.is_none() && e.rect[2] > 0.0 && inside(outer, e.rect))
            .collect();
        let label = parts.iter().find(|e| e.text.is_some()).expect("label");
        assert!(
            parts
                .iter()
                .any(|e| e.text.is_none() && e.rect[0] + e.rect[2] <= label.rect[0]),
            "{key} has no icon"
        );
    }
}

fn screen_tabs(prefix: &str) -> Segmented {
    Segmented::new(format!("{prefix}tabs"), "Screen")
        .kind(Kind::Tabs)
        .segment(Segment::new(format!("{prefix}canvas"), "Canvas").icon(Icon::Rect))
        .segment(Segment::new(format!("{prefix}names"), "Names").icon(Icon::Grid))
        .selected(Some(0))
}

fn tab_fit_view(_: &(), _: &mut Cx<()>) -> El {
    let t = theme();
    col()
        .padding(20.0)
        .gap(20.0)
        .child(row().child(screen_tabs("").build(t)))
        .child(row().child(screen_tabs("wide-").build(t).w(400.0)))
}

#[test]
fn screen_tabs_fit_their_labels() {
    let mut rt = Runtime::new((), tab_fit_view, (600.0, 300.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt.frame(STEP);
    let label = |key: &str| texts_in(&rt, key).remove(0).rect[2];
    for name in ["canvas", "names"] {
        assert_eq!(
            label(name),
            label(&format!("wide-{name}")),
            "{name} label is cut"
        );
    }
    assert_eq!(rect(&rt, "canvas")[2], rect(&rt, "names")[2]);
}

#[derive(Default)]
struct LiveApp {
    ui: Ui,
    shown: bool,
    gone: bool,
    picked: usize,
}

fn live_view(s: &LiveApp, cx: &mut Cx<LiveApp>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| {
        let mut line = row()
            .padding(40.0)
            .gap(20.0)
            .child(
                Button::text("toggle", "Panel")
                    .tip(if s.shown { "Hide" } else { "Show" })
                    .on_press(|s: &mut LiveApp, _| s.shown = !s.shown)
                    .build(t),
            )
            .child(
                Button::text("drop", "Drop")
                    .on_press(|s: &mut LiveApp, _| s.gone = true)
                    .build(t),
            );
        if !s.gone {
            line = line.child(Button::text("doomed", "Doomed").tip("Goes away").build(t));
        }
        col().child(line).child(
            Segmented::new("seg", "Mode")
                .segment(
                    Segment::new("seg-a", "Corner").on_press(|s: &mut LiveApp, _| s.picked = 0),
                )
                .segment(
                    Segment::new("seg-b", "Smooth").on_press(|s: &mut LiveApp, _| s.picked = 1),
                )
                .selected(Some(s.picked))
                .build(t),
        )
    })
}

fn live_runtime() -> Runtime<LiveApp> {
    let mut rt = Runtime::new(
        LiveApp::default(),
        live_view,
        (700.0, 300.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    rt
}

fn focus_by_tab<S: 'static>(rt: &mut Runtime<S>, key: &str) {
    for _ in 0..12 {
        rt.key(press(Key::Tab));
        rt.frame(STEP);
        if focused(rt).as_deref() == Some(key) {
            return;
        }
    }
    panic!("{key} never took focus");
}

fn tip_text<S: 'static>(rt: &Runtime<S>, anchor: &str) -> String {
    texts_in(rt, &tip_key(anchor))
        .into_iter()
        .filter_map(|e| e.text)
        .collect::<Vec<_>>()
        .join(" ")
}

#[test]
fn tooltip_text_follows_its_anchor() {
    let mut rt = live_runtime();
    focus_by_tab(&mut rt, "toggle");
    wait(&mut rt, 0.2);
    assert!(tip_shown(&rt, "toggle"));
    assert_eq!(tip_text(&rt, "toggle"), "Show");
    rt.key(press(Key::Enter));
    wait(&mut rt, 0.2);
    assert!(rt.state.shown);
    assert!(tip_shown(&rt, "toggle"));
    assert_eq!(tip_text(&rt, "toggle"), "Hide");
}

#[test]
fn tooltip_goes_with_its_anchor() {
    let mut rt = live_runtime();
    focus_by_tab(&mut rt, "drop");
    hover(&mut rt, "doomed");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "doomed"));
    rt.key(press(Key::Enter));
    wait(&mut rt, 0.2);
    assert!(rt.state.gone);
    assert!(info(&rt, &tip_key("doomed")).is_none_or(|tip| tip.exiting));
}

#[test]
fn tooltip_hides_on_wheel_and_blur() {
    let mut rt = live_runtime();
    hover(&mut rt, "doomed");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "doomed"));
    let (x, y) = centre(&rt, "doomed");
    rt.wheel_event(WheelEvent::new(0.0, 12.0).at(x, y));
    wait(&mut rt, 0.1);
    assert!(tip_hidden(&rt, "doomed"));
    rt.pointer_move(5.0, 5.0);
    wait(&mut rt, 0.5);
    hover(&mut rt, "doomed");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "doomed"));
    rt.window_focus(false);
    wait(&mut rt, 0.1);
    assert!(tip_hidden(&rt, "doomed"));
}

#[test]
fn segment_pill_skips_motion_after_keys() {
    let mut rt = live_runtime();
    focus_by_tab(&mut rt, "seg-b");
    rt.key(press(Key::Enter));
    rt.frame(STEP);
    assert_eq!(rt.state.picked, 1);
    let pill = info(&rt, "seg-pill").expect("pill");
    assert!(
        (pill.rect[0] - pill.target[0]).abs() < 0.5,
        "{:?} {:?}",
        pill.rect,
        pill.target
    );
    click(&mut rt, "seg-a");
    rt.frame(STEP);
    let pill = info(&rt, "seg-pill").expect("pill");
    assert!(
        (pill.rect[0] - pill.target[0]).abs() > 0.5,
        "pointer slides"
    );
}

#[test]
fn escape_closes_the_stage_menu_and_its_tip_at_once() {
    let mut rt = menu_runtime(false);
    rt.state.pass = true;
    click(&mut rt, "trigger");
    settle(&mut rt);
    assert!(rt.state.open);
    hover(&mut rt, "two");
    wait(&mut rt, 0.6);
    assert!(tip_shown(&rt, "two"));
    rt.key(press(Key::Escape));
    settle(&mut rt);
    assert!(!rt.state.open);
    assert!(tip_hidden(&rt, "two"));
}
