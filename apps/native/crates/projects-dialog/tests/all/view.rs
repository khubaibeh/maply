use mappd_projects_dialog::dialog::{DialogEvent, Open, SEARCH_INPUT, Tone, open_all, open_delete};
use rune::{Key, Mods};

use crate::support::{
    App, NOW, click, find, hover, id, keyed, press, runtime, settle, shows, summary,
};

const HOUR: i64 = 3_600_000;

fn app() -> App {
    App::new(
        vec![
            summary("p_a", "Harbor", NOW - 2 * HOUR, 4),
            summary("p_b", "Town", NOW - 30_000, 1),
            summary("p_c", "Coast", NOW - 3 * 86_400_000, 0),
        ],
        Some("p_a"),
    )
}

#[test]
fn nothing_shows_until_the_dialog_opens() {
    let mut rt = runtime(app());
    assert!(keyed(&rt, "projects-dialog").is_none());
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    assert!(keyed(&rt, "projects-dialog").is_some());
    assert!(keyed(&rt, SEARCH_INPUT).is_some_and(|input| input.focused));
}

#[test]
fn the_list_shows_rows_newest_first_with_their_meta() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    assert!(shows(&rt, "3 projects"));
    assert!(shows(&rt, "Open now"));
    assert!(shows(&rt, " · 4 shapes"));
    assert!(shows(&rt, "1 shape · just now"));
    assert!(shows(&rt, "0 shapes · Nov 11"));
    let open = find(&rt, "button", "Open Harbor").expect("current row");
    assert!(open.disabled);
    let town = find(&rt, "button", "Open Town").expect("town row");
    let coast = find(&rt, "button", "Open Coast").expect("coast row");
    assert!(town.rect[1] < coast.rect[1]);
}

#[test]
fn a_click_on_a_row_asks_to_open_it() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    let town = find(&rt, "button", "Open Town").expect("town row");
    click(&mut rt, &town);
    let s = &mut rt.state;
    assert_eq!(s.dialog.open(), None);
    assert_eq!(
        s.dialog.take_events(),
        [DialogEvent::RequestedOpen(id("p_b"))]
    );
}

#[test]
fn row_tools_show_only_on_a_lit_row() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    assert!(find(&rt, "button", "Delete Town").is_none());
    let town = find(&rt, "button", "Open Town").expect("town row");
    hover(&mut rt, &town);
    assert!(find(&rt, "button", "Rename Town").is_some());
    let delete = find(&rt, "button", "Delete Town").expect("delete tool");
    click(&mut rt, &delete);
    assert!(shows(&rt, "Delete “Town”?"));
    assert!(shows(
        &rt,
        "This removes the project and its 1 shape from this browser. You cannot undo it."
    ));
    let confirm = find(&rt, "button", "Delete").expect("delete button");
    click(&mut rt, &confirm);
    let s = &mut rt.state;
    assert_eq!(s.names(), ["Harbor", "Coast"]);
    assert_eq!(
        s.dialog.take_events(),
        [DialogEvent::Noticed {
            text: "Deleted “Town”.".to_owned(),
            tone: Tone::Ok,
        }]
    );
}

#[test]
fn the_rename_tool_of_the_open_project_is_off_when_read_only() {
    let mut app = app();
    app.read_only = true;
    let mut rt = runtime(app);
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    let harbor = find(&rt, "button", "Open Harbor").expect("current row");
    hover(&mut rt, &harbor);
    assert!(find(&rt, "button", "Rename Harbor").is_some_and(|tool| tool.disabled));
}

#[test]
fn search_filters_the_rows_and_offers_a_clear_button() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    press(&mut rt, Key::Text("ow".to_owned()), Mods::NONE);
    assert!(shows(&rt, "1 of 3 projects"));
    assert!(find(&rt, "button", "Open Town").is_some());
    assert!(find(&rt, "button", "Open Coast").is_none());
    press(&mut rt, Key::Text("zz".to_owned()), Mods::NONE);
    assert!(shows(&rt, "No project matches “owzz”"));
    let clear = find(&rt, "button", "Clear search").expect("clear button");
    click(&mut rt, &clear);
    assert!(shows(&rt, "3 projects"));
}

#[test]
fn the_delete_only_dialog_targets_the_open_project() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_delete(s, tx));
    settle(&mut rt);
    assert_eq!(rt.state.dialog.open(), Some(Open::Delete));
    assert!(shows(&rt, "Delete “Harbor”?"));
    assert!(shows(
        &rt,
        "This removes the project and its 4 shapes from this browser. You cannot undo it."
    ));
    assert!(keyed(&rt, "projects-cancel").is_some_and(|cancel| cancel.focused));
}

#[test]
fn an_empty_project_leaves_the_shapes_out_of_the_warning() {
    let mut rt = runtime(App::new(vec![summary("p_a", "Blank", NOW, 0)], Some("p_a")));
    rt.update(|s, tx| open_delete(s, tx));
    settle(&mut rt);
    assert!(shows(
        &rt,
        "This removes the project from this browser. You cannot undo it."
    ));
}
