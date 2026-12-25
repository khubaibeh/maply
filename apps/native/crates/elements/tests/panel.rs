mod support;

use mappd_elements::issues::check_draft;
use mappd_elements::{PanelEvent, VIEWPORT};
use mappd_model::doc::ElementId;
use mappd_model::engine::{Action, Engine, SelectIntent, Side};
use rune::{Key, Mods, PhysicalInput, Runtime};
use support::{
    TestEngine, centre, click_at, double_click_at, find, keyed, press, right_click_at, row_button,
    runtime, runtime_sized, settle, type_text,
};

fn id(raw: &str) -> ElementId {
    ElementId(raw.to_owned())
}

fn select_all() -> Mods {
    Mods::CMD
}

fn hold(rt: &mut Runtime<support::App>, mods: Mods) {
    rt.physical_input(PhysicalInput::Modifiers(mods));
    settle(rt);
}

#[test]
fn right_click_selects_the_row_and_delete_removes_only_that_element() {
    let mut rt = runtime(TestEngine::named(&["door_1", "wall"]));
    let wall = row_button(&rt, "wall").expect("wall row");
    right_click_at(&mut rt, centre(&wall));
    assert_eq!(rt.state.engine.selected(), vec!["e1"]);
    assert!(find(&rt, "menu", "Actions for wall").is_some());
    let delete = find(&rt, "menuitem", "Delete").expect("delete item");
    click_at(&mut rt, centre(&delete));
    assert_eq!(rt.state.engine.ids(), vec!["e0"]);
    assert!(row_button(&rt, "wall").is_none());
    assert!(row_button(&rt, "door_1").is_some());
    assert!(find(&rt, "menu", "Actions for wall").is_none());
}

#[test]
fn double_click_renames_through_the_engine_and_one_undo_restores_the_name() {
    let mut rt = runtime(TestEngine::named(&["door_1", "wall"]));
    let door = row_button(&rt, "door_1").expect("door row");
    double_click_at(&mut rt, centre(&door));
    let field = find(&rt, "combobox", "New name for door_1").expect("rename field");
    assert!(field.focused);
    press(&mut rt, Key::Command('a'), select_all());
    type_text(&mut rt, "door_2");
    press(&mut rt, Key::Enter, Mods::NONE);
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("door_2"));
    assert!(row_button(&rt, "door_2").is_some());
    rt.update(|s, _| {
        let _ = s.engine.dispatch(Action::Undo);
        s.panel.take_events();
    });
    settle(&mut rt);
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("door_1"));
    assert!(row_button(&rt, "door_1").is_some());
}

#[test]
fn a_search_closed_and_opened_again_shows_the_current_names() {
    let mut rt = runtime(TestEngine::named(&["door_1", "wall"]));
    let search = find(&rt, "textbox", "Search element names")
        .or_else(|| keyed(&rt, mappd_elements::SEARCH_INPUT))
        .expect("search field");
    click_at(&mut rt, centre(&search));
    type_text(&mut rt, "wall");
    assert!(row_button(&rt, "wall").is_some());
    assert!(row_button(&rt, "door_1").is_none());
    let clear = find(&rt, "button", "Clear search").expect("clear button");
    click_at(&mut rt, centre(&clear));
    assert!(row_button(&rt, "door_1").is_some());
    rt.update(|s, _| s.engine.rename("e0", "wall_2"));
    settle(&mut rt);
    click_at(&mut rt, centre(&search));
    type_text(&mut rt, "wall");
    assert!(row_button(&rt, "wall").is_some());
    assert!(row_button(&rt, "wall_2").is_some());
}

#[test]
fn escape_in_the_search_clears_it() {
    let mut rt = runtime(TestEngine::named(&["door_1", "wall"]));
    let search = keyed(&rt, mappd_elements::SEARCH_INPUT).expect("search field");
    click_at(&mut rt, centre(&search));
    type_text(&mut rt, "zzz");
    assert!(keyed(&rt, "elements-empty").is_some());
    assert!(find(&rt, "button", "Clear search").is_some());
    press(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.state.panel.filter().search, "");
    assert!(row_button(&rt, "door_1").is_some());
}

#[test]
fn a_click_selects_and_modifiers_toggle_or_extend() {
    let mut rt = runtime(TestEngine::named(&["a", "b", "c"]));
    let b = row_button(&rt, "b").expect("b row");
    click_at(&mut rt, centre(&b));
    assert_eq!(rt.state.engine.selected(), vec!["e1"]);
    let c = row_button(&rt, "c").expect("c row");
    rt.update(|s, _| s.engine.actions.clear());
    hold(&mut rt, Mods::CMD);
    click_at(&mut rt, centre(&c));
    assert_eq!(
        rt.state.engine.actions,
        vec![Action::Select(SelectIntent::Toggle(id("e2")))]
    );
    hold(&mut rt, Mods::NONE);
    rt.update(|s, _| s.engine.actions.clear());
    hold(&mut rt, Mods::SHIFT);
    let a = row_button(&rt, "a").expect("a row");
    click_at(&mut rt, centre(&a));
    let filter = rt.state.panel.filter();
    assert_eq!(
        rt.state.engine.actions,
        vec![Action::Select(SelectIntent::Range {
            to: id("e0"),
            filter
        })]
    );
}

#[test]
fn rows_follow_a_selection_made_on_the_stage() {
    let names: Vec<String> = (0..200).map(|i| format!("shape_{i}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut rt = runtime(TestEngine::named(&names));
    assert!(row_button(&rt, "shape_0").is_none());
    rt.update(|s, tx| {
        let _ = s
            .engine
            .dispatch(Action::Select(SelectIntent::Set(vec![id("e0")])));
        let changes = s.engine.take_changes();
        mappd_elements::sync(s, changes, tx);
    });
    for _ in 0..30 {
        rt.frame(1.0 / 60.0);
    }
    let row = row_button(&rt, "shape_0").expect("selected row is shown");
    let viewport = keyed(&rt, VIEWPORT).expect("viewport");
    let [_, top, _, height] = viewport.rect;
    assert!(row.rect[1] >= top && row.rect[1] + row.rect[3] <= top + height + 0.5);
}

#[test]
fn ctrl_a_on_a_row_selects_every_listed_row() {
    let mut rt = runtime(TestEngine::named(&["a", "b", "c"]));
    let b = row_button(&rt, "b").expect("b row");
    click_at(&mut rt, centre(&b));
    press(&mut rt, Key::Command('a'), Mods::CMD);
    let mut selected = rt.state.engine.selected();
    selected.sort();
    assert_eq!(selected, vec!["e0", "e1", "e2"]);
}

fn drag(rt: &mut Runtime<support::App>, from: (f32, f32), to: (f32, f32)) {
    rt.pointer_move(from.0, from.1);
    rt.pointer_down(from.0, from.1);
    rt.frame(1.0 / 60.0);
    let steps = 6;
    for i in 1..=steps {
        let k = i as f32 / steps as f32;
        rt.pointer_move(from.0 + (to.0 - from.0) * k, from.1 + (to.1 - from.1) * k);
        rt.frame(1.0 / 60.0);
    }
}

#[test]
fn dragging_a_row_restacks_it_at_the_drop_line() {
    let mut rt = runtime(TestEngine::named(&["a", "b", "c", "d"]));
    let a = row_button(&rt, "a").expect("a row");
    let d = row_button(&rt, "d").expect("d row");
    let to = (centre(&d).0, d.rect[1] + 3.0);
    drag(&mut rt, centre(&a), to);
    assert!(keyed(&rt, "elements-drop-line").is_some());
    rt.pointer_up(to.0, to.1);
    settle(&mut rt);
    assert!(rt.state.engine.actions.contains(&Action::Restack {
        id: id("e0"),
        target: id("e3"),
        side: Side::Above,
    }));
    assert_eq!(rt.state.engine.ids(), vec!["e1", "e2", "e3", "e0"]);
    assert!(keyed(&rt, "elements-drop-line").is_none());
    assert!(
        !rt.state
            .engine
            .actions
            .iter()
            .any(|a| matches!(a, Action::Select(_)))
    );
}

#[test]
fn dropping_in_the_lower_half_of_a_row_places_below_it() {
    let mut rt = runtime(TestEngine::named(&["a", "b", "c", "d"]));
    let d = row_button(&rt, "d").expect("d row");
    let b = row_button(&rt, "b").expect("b row");
    let to = (centre(&b).0, b.rect[1] + b.rect[3] - 4.0);
    drag(&mut rt, centre(&d), to);
    rt.pointer_up(to.0, to.1);
    settle(&mut rt);
    assert!(rt.state.engine.actions.contains(&Action::Restack {
        id: id("e3"),
        target: id("e0"),
        side: Side::Above,
    }));
}

#[test]
fn a_small_move_stays_a_click() {
    let mut rt = runtime(TestEngine::named(&["a", "b"]));
    let a = row_button(&rt, "a").expect("a row");
    let (x, y) = centre(&a);
    drag(&mut rt, (x, y), (x, y + 2.0));
    rt.pointer_up(x, y + 2.0);
    settle(&mut rt);
    assert!(
        !rt.state
            .engine
            .actions
            .iter()
            .any(|a| matches!(a, Action::Restack { .. }))
    );
    assert_eq!(rt.state.engine.selected(), vec!["e0"]);
}

#[test]
fn row_drag_is_frozen_while_searching() {
    let mut rt = runtime(TestEngine::named(&["a1", "a2", "a3"]));
    let search = keyed(&rt, mappd_elements::SEARCH_INPUT).expect("search field");
    click_at(&mut rt, centre(&search));
    type_text(&mut rt, "a");
    let first = row_button(&rt, "a1").expect("a1 row");
    let last = row_button(&rt, "a3").expect("a3 row");
    drag(&mut rt, centre(&first), centre(&last));
    assert!(keyed(&rt, "elements-drop-line").is_none());
    rt.pointer_up(centre(&last).0, centre(&last).1);
    settle(&mut rt);
    assert!(
        !rt.state
            .engine
            .actions
            .iter()
            .any(|a| matches!(a, Action::Restack { .. }))
    );
}

#[test]
fn dragging_near_the_bottom_edge_scrolls_the_list() {
    let names: Vec<String> = (0..80).map(|i| format!("shape_{i}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut rt = runtime_sized(TestEngine::named(&names), 360.0);
    let viewport = keyed(&rt, VIEWPORT).expect("viewport");
    let [_, top, _, height] = viewport.rect;
    let first = row_button(&rt, "shape_79").expect("top row");
    let edge = (centre(&first).0, top + height - 4.0);
    drag(&mut rt, centre(&first), edge);
    for _ in 0..10 {
        rt.pointer_move(edge.0, edge.1);
        rt.frame(1.0 / 60.0);
    }
    let offset = rt
        .scroll_offset_f64(VIEWPORT)
        .map(|(_, y)| y)
        .unwrap_or(0.0);
    assert!(offset > 0.0, "offset {offset}");
    press(&mut rt, Key::Escape, Mods::NONE);
    rt.pointer_up(edge.0, edge.1);
    settle(&mut rt);
    assert!(
        !rt.state
            .engine
            .actions
            .iter()
            .any(|a| matches!(a, Action::Restack { .. }))
    );
}

#[test]
fn rename_validation_flags_errors_and_suggests_a_free_name() {
    let clean = check_draft("door_2", None);
    assert!(!clean.invalid);
    assert_eq!(clean.tip, None);
    let spaced = check_draft("door 2", None);
    assert!(spaced.invalid);
    assert_eq!(spaced.tip.as_deref(), Some("Name has spaces"));
    let reserved = check_draft("mappd-x", None);
    assert!(reserved.invalid);
    let note = check_draft("2door", None);
    assert!(!note.invalid);
    assert_eq!(
        note.tip.as_deref(),
        Some("Tip: some tools skip ids that start with a number")
    );
    let taken = check_draft("wall", Some("wall_2".to_owned()));
    assert!(taken.invalid);
    assert_eq!(
        taken.tip.as_deref(),
        Some("Another element has this name\nSuggested: wall_2")
    );
    let empty = check_draft("", Some("x".to_owned()));
    assert!(!empty.invalid);
    assert_eq!(empty.suggestion, None);
}

#[test]
fn an_empty_or_unchanged_rename_sends_nothing() {
    let mut rt = runtime(TestEngine::named(&["door_1"]));
    let door = row_button(&rt, "door_1").expect("door row");
    double_click_at(&mut rt, centre(&door));
    press(&mut rt, Key::Enter, Mods::NONE);
    let door = row_button(&rt, "door_1").expect("door row");
    double_click_at(&mut rt, centre(&door));
    press(&mut rt, Key::Command('a'), Mods::CMD);
    press(&mut rt, Key::Backspace, Mods::NONE);
    press(&mut rt, Key::Enter, Mods::NONE);
    assert!(
        !rt.state
            .engine
            .actions
            .iter()
            .any(|a| matches!(a, Action::Patch { .. }))
    );
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("door_1"));
}

#[test]
fn escape_cancels_a_rename() {
    let mut rt = runtime(TestEngine::named(&["door_1"]));
    let door = row_button(&rt, "door_1").expect("door row");
    double_click_at(&mut rt, centre(&door));
    type_text(&mut rt, "_x");
    press(&mut rt, Key::Escape, Mods::NONE);
    assert!(find(&rt, "combobox", "New name for door_1").is_none());
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("door_1"));
}

#[test]
fn a_taken_name_offers_the_suggestion_button() {
    let mut engine = TestEngine::named(&["door_1", "wall"]);
    engine.suggest = Some("wall_2".to_owned());
    let mut rt = runtime(engine);
    let door = row_button(&rt, "door_1").expect("door row");
    double_click_at(&mut rt, centre(&door));
    press(&mut rt, Key::Command('a'), Mods::CMD);
    type_text(&mut rt, "wall");
    let apply = find(&rt, "button", "Rename to wall_2").expect("apply button");
    click_at(&mut rt, centre(&apply));
    assert!(rt.state.engine.actions.contains(&Action::ApplySuggestion {
        id: id("e0"),
        draft: Some("wall".to_owned()),
    }));
}

#[test]
fn kind_chips_filter_and_all_resets() {
    let mut rt = runtime(TestEngine::named(&["a", "b"]));
    let rect = keyed(&rt, "filter-rectangle").expect("rect chip");
    click_at(&mut rt, centre(&rect));
    assert_eq!(
        rt.state.panel.filter().kinds,
        vec![mappd_model::doc::ShapeKind::Rect]
    );
    let all = keyed(&rt, "filter-all").expect("all chip");
    click_at(&mut rt, centre(&all));
    assert!(rt.state.panel.filter().kinds.is_empty());
}

#[test]
fn the_export_button_reports_the_listed_filter() {
    let mut rt = runtime(TestEngine::named(&["a", "b"]));
    let export = keyed(&rt, "elements-export").expect("export button");
    click_at(&mut rt, centre(&export));
    let events = rt.state.panel.take_events();
    assert!(matches!(events.as_slice(), [PanelEvent::ExportNames(_)]));
}

#[test]
fn hide_and_lock_tools_patch_one_element() {
    let mut rt = runtime(TestEngine::named(&["a"]));
    let row = row_button(&rt, "a").expect("a row");
    rt.pointer_move(centre(&row).0, centre(&row).1);
    settle(&mut rt);
    let hide = find(&rt, "button", "Hide a").expect("hide tool");
    click_at(&mut rt, centre(&hide));
    let lock = find(&rt, "button", "Lock a").expect("lock tool");
    click_at(&mut rt, centre(&lock));
    let labels: Vec<&str> = rt
        .state
        .engine
        .actions
        .iter()
        .filter_map(|a| match a {
            Action::Patch { label, .. } => Some(label.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(labels, vec!["Hide", "Lock"]);
}

#[test]
fn an_empty_document_shows_the_empty_state() {
    let rt = runtime(TestEngine::named(&[]));
    assert!(keyed(&rt, "elements-empty").is_some());
    let export = keyed(&rt, "elements-export").expect("export button");
    assert!(export.disabled);
}

#[test]
fn the_suggestion_button_applies_on_pointer_down_with_a_frame_before_up() {
    let mut engine = TestEngine::named(&["door_1", "wall"]);
    engine.suggest = Some("wall_2".to_owned());
    let mut rt = runtime(engine);
    let door = row_button(&rt, "door_1").expect("door row");
    double_click_at(&mut rt, centre(&door));
    press(&mut rt, Key::Command('a'), Mods::CMD);
    type_text(&mut rt, "wall");
    let apply = find(&rt, "button", "Rename to wall_2").expect("apply button");
    let (x, y) = centre(&apply);
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.frame(1.0 / 60.0);
    rt.pointer_up(x, y);
    settle(&mut rt);
    assert!(rt.state.engine.actions.contains(&Action::ApplySuggestion {
        id: id("e0"),
        draft: Some("wall".to_owned()),
    }));
    assert!(
        !rt.state
            .engine
            .actions
            .iter()
            .any(|a| matches!(a, Action::RenameTo { name, .. } if name == "wall"))
    );
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("wall_2"));
}

fn keyed_engine() -> TestEngine {
    let mut engine = TestEngine::named(&["door_1"]);
    engine.keys = vec!["door".to_owned(), "door_a".to_owned(), "wall".to_owned()];
    engine
}

fn open_keys(rt: &mut Runtime<support::App>) {
    let door = row_button(rt, "door_1").expect("door row");
    double_click_at(rt, centre(&door));
    press(rt, Key::Command('a'), Mods::CMD);
    type_text(rt, "do");
}

#[test]
fn key_options_follow_the_arrows_and_enter_picks_one() {
    let mut rt = runtime(keyed_engine());
    open_keys(&mut rt);
    assert!(keyed(&rt, "key-option-0").is_some());
    assert!(keyed(&rt, "key-option-1").is_some());
    assert!(keyed(&rt, "key-option-2").is_none());
    press(&mut rt, Key::Down, Mods::NONE);
    press(&mut rt, Key::Down, Mods::NONE);
    press(&mut rt, Key::Up, Mods::NONE);
    press(&mut rt, Key::Enter, Mods::NONE);
    assert!(rt.state.engine.actions.contains(&Action::RenameTo {
        id: id("e0"),
        name: "door".to_owned(),
    }));
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("door"));
}

#[test]
fn a_key_option_click_picks_it_with_a_frame_before_up() {
    let mut rt = runtime(keyed_engine());
    open_keys(&mut rt);
    let option = keyed(&rt, "key-option-1").expect("second option");
    let (x, y) = centre(&option);
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.frame(1.0 / 60.0);
    rt.pointer_up(x, y);
    settle(&mut rt);
    assert!(rt.state.engine.actions.contains(&Action::RenameTo {
        id: id("e0"),
        name: "door_a".to_owned(),
    }));
    assert_eq!(rt.state.engine.name_of("e0").as_deref(), Some("door_a"));
}

#[test]
fn the_note_icon_selects_on_click_and_renames_on_double_click() {
    let mut rt = runtime(TestEngine::named(&["2door", "wall"]));
    rt.update(|s, _| s.engine.actions.clear());
    let note = keyed(&rt, "hint-e0").expect("note icon");
    click_at(&mut rt, centre(&note));
    assert_eq!(rt.state.engine.selected(), vec!["e0"]);
    let note = keyed(&rt, "hint-e0").expect("note icon");
    double_click_at(&mut rt, centre(&note));
    assert!(find(&rt, "combobox", "New name for 2door").is_some());
}

#[test]
fn the_menu_key_and_shift_f10_open_the_menu_under_the_row() {
    let mut rt = runtime(TestEngine::named(&["a", "b"]));
    let b = row_button(&rt, "b").expect("b row");
    click_at(&mut rt, centre(&b));
    press(&mut rt, Key::ContextMenu, Mods::NONE);
    let menu = find(&rt, "menu", "Actions for b").expect("menu from the menu key");
    let row = keyed(&rt, "row-e1").expect("b row");
    assert!(
        menu.rect[1] >= row.rect[1] + row.rect[3] - 0.5
            || menu.rect[1] + menu.rect[3] <= row.rect[1] + 0.5
    );
    assert!(menu.rect[0] >= row.rect[0] + 20.0);
    press(&mut rt, Key::Escape, Mods::NONE);
    assert!(find(&rt, "menu", "Actions for b").is_none());
    let b = row_button(&rt, "b").expect("b row");
    click_at(&mut rt, centre(&b));
    press(&mut rt, Key::Function(10), Mods::SHIFT);
    assert!(find(&rt, "menu", "Actions for b").is_some());
}

#[test]
fn row_tools_show_only_on_a_lit_row() {
    let mut rt = runtime(TestEngine::named(&["a", "b"]));
    rt.pointer_move(1.0, 1.0);
    settle(&mut rt);
    assert!(find(&rt, "button", "Hide a").is_none());
    assert!(find(&rt, "button", "Lock b").is_none());
    let row = row_button(&rt, "a").expect("a row");
    rt.pointer_move(centre(&row).0, centre(&row).1);
    settle(&mut rt);
    assert!(find(&rt, "button", "Hide a").is_some());
    assert!(find(&rt, "button", "Hide b").is_none());
}

#[test]
fn a_new_document_resets_the_scroll() {
    let names: Vec<String> = (0..80).map(|i| format!("shape_{i}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut rt = runtime_sized(TestEngine::named(&names), 360.0);
    rt.update(|_, tx| tx.scroll_to_instant(VIEWPORT, 0.0, 600.0));
    settle(&mut rt);
    let before = rt
        .scroll_offset_f64(VIEWPORT)
        .map(|(_, y)| y)
        .unwrap_or(0.0);
    assert!(before > 0.0, "offset {before}");
    rt.update(|s, _| s.engine.reopen());
    settle(&mut rt);
    let after = rt
        .scroll_offset_f64(VIEWPORT)
        .map(|(_, y)| y)
        .unwrap_or(0.0);
    assert_eq!(after, 0.0);
}

#[test]
fn the_fix_menu_opens_under_its_row() {
    let mut rt = runtime(TestEngine::named(&["a", "door 1", "b"]));
    let mark = keyed(&rt, "mark-e1").expect("issue mark");
    click_at(&mut rt, centre(&mark));
    let menu = keyed(&rt, "fix-menu").expect("fix menu");
    let row = keyed(&rt, "row-e1").expect("door row");
    let below = menu.rect[1] >= row.rect[1] + row.rect[3] - 0.5;
    let above = menu.rect[1] + menu.rect[3] <= row.rect[1] + 0.5;
    assert!(below || above, "menu {:?} row {:?}", menu.rect, row.rect);
    assert!((menu.rect[1] - (row.rect[1] + row.rect[3])).abs() < 12.0 || above);
}
