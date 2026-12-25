use mappd_projects_dialog::dialog::{
    DialogEvent, Open, RENAME_INPUT, Target, Tone, cancel_delete, close, confirm_delete,
    new_project, open_all, open_delete, open_file, open_project, start_delete, start_rename,
};
use rune::{Key, Mods, Runtime};

use crate::support::{App, id, keyed, press, retype, runtime, settle, shows, summary};

fn rename(rt: &mut Runtime<App>, raw: &str, name: &str, draft: &str) {
    let project = id(raw);
    let name = name.to_owned();
    rt.update(move |s, tx| start_rename(s, project, &name, tx));
    settle(rt);
    retype(rt, draft);
    press(rt, Key::Enter, Mods::NONE);
}

fn app() -> App {
    App::new(
        vec![
            summary("p_a", "Harbor", 30, 4),
            summary("p_b", "Town", 20, 0),
        ],
        Some("p_a"),
    )
}

fn target(raw: &str, name: &str, count: u64) -> Target {
    Target {
        project: id(raw),
        name: name.to_owned(),
        count,
    }
}

#[test]
fn the_requests_close_the_dialog_and_say_what_the_user_asked_for() {
    let mut rt = runtime(app());
    let cases: [(fn(&mut App), DialogEvent); 4] = [
        (close, DialogEvent::RequestedClose),
        (new_project, DialogEvent::RequestedNew),
        (open_file, DialogEvent::RequestedOpenFile),
        (
            |s: &mut App| open_project(s, id("p_b")),
            DialogEvent::RequestedOpen(id("p_b")),
        ),
    ];
    for (run, event) in cases {
        rt.update(|s, tx| open_all(s, tx));
        rt.update(|s, _| run(s));
        settle(&mut rt);
        let s = &mut rt.state;
        assert_eq!(s.dialog.open(), None);
        assert_eq!(s.dialog.take_events(), [event]);
    }
}

#[test]
fn a_rename_trims_the_name_and_skips_empty_or_unchanged_names() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_all(s, tx));
    for draft in ["   ", " Town "] {
        rename(&mut rt, "p_b", "Town", draft);
    }
    assert_eq!(rt.state.names(), ["Harbor", "Town"]);
    rename(&mut rt, "p_b", "Town", "  City  ");
    let s = &mut rt.state;
    assert_eq!(s.names(), ["Harbor", "City"]);
    assert!(s.dialog.take_events().is_empty());
    assert_eq!(s.dialog.open(), Some(Open::All));
}

#[test]
fn escape_cancels_a_rename() {
    let mut rt = runtime(app());
    rt.update(|s, tx| {
        open_all(s, tx);
        start_rename(s, id("p_b"), "Town", tx);
    });
    settle(&mut rt);
    retype(&mut rt, "City");
    press(&mut rt, Key::Escape, Mods::NONE);
    assert_eq!(rt.state.names(), ["Harbor", "Town"]);
    assert!(keyed(&rt, RENAME_INPUT).is_none());
}

#[test]
fn a_failed_rename_says_so() {
    let mut rt = runtime(app());
    rt.update(|s, tx| open_all(s, tx));
    rt.state.fail = true;
    rename(&mut rt, "p_b", "Town", "City");
    assert_eq!(
        rt.state.dialog.take_events(),
        [DialogEvent::Noticed {
            text: "The project could not be renamed.".to_owned(),
            tone: Tone::Bad,
        }]
    );
}

#[test]
fn deleting_another_project_keeps_the_list_open_and_says_so() {
    let mut rt = runtime(app());
    rt.update(|s, tx| {
        open_all(s, tx);
        start_delete(s, target("p_b", "Town", 0), tx);
        confirm_delete(s);
    });
    let s = &mut rt.state;
    assert_eq!(s.names(), ["Harbor"]);
    assert_eq!(s.dialog.open(), Some(Open::All));
    assert_eq!(
        s.dialog.take_events(),
        [DialogEvent::Noticed {
            text: "Deleted “Town”.".to_owned(),
            tone: Tone::Ok,
        }]
    );
}

#[test]
fn deleting_the_open_project_closes_the_dialog() {
    let mut rt = runtime(app());
    rt.update(|s, tx| {
        open_delete(s, tx);
        confirm_delete(s);
    });
    let s = &mut rt.state;
    assert_eq!(s.names(), ["Town"]);
    assert_eq!(s.dialog.open(), None);
    assert_eq!(
        s.dialog.take_events(),
        [DialogEvent::DeletedOpenProject("Harbor".to_owned())]
    );
}

#[test]
fn a_failed_delete_keeps_the_confirm_open() {
    let mut rt = runtime(app());
    rt.update(|s, tx| {
        open_all(s, tx);
        s.fail = true;
        start_delete(s, target("p_b", "Town", 0), tx);
        confirm_delete(s);
    });
    let s = &mut rt.state;
    assert_eq!(s.names(), ["Harbor", "Town"]);
    assert_eq!(
        s.dialog.take_events(),
        [DialogEvent::Noticed {
            text: "The project could not be deleted.".to_owned(),
            tone: Tone::Bad,
        }]
    );
}

#[test]
fn cancel_goes_back_to_the_list_or_closes_a_delete_only_dialog() {
    let mut rt = runtime(app());
    rt.update(|s, tx| {
        open_all(s, tx);
        start_delete(s, target("p_b", "Town", 0), tx);
        cancel_delete(s, tx);
    });
    assert_eq!(rt.state.dialog.open(), Some(Open::All));
    rt.update(|s, tx| {
        open_delete(s, tx);
        cancel_delete(s, tx);
    });
    let s = &mut rt.state;
    assert_eq!(s.dialog.open(), None);
    assert_eq!(s.dialog.take_events(), [DialogEvent::RequestedClose]);
}

#[test]
fn a_broken_store_shows_an_empty_list() {
    let mut app = app();
    app.broken = true;
    let mut rt = runtime(app);
    rt.update(|s, tx| open_all(s, tx));
    settle(&mut rt);
    assert!(shows(&rt, "No projects yet"));
}
