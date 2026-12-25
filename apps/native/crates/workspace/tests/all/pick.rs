use std::time::Instant;

use mappd_store::project::{Closing, Project};
use mappd_store::store::Store;
use mappd_transfer::shape::KeepModes;
use mappd_workspace::codec::{DocumentSource, Loaded};
use mappd_workspace::workspace::{DEMO_COUNT, Fresh, HOME, Picks, pick};

const STARRY: &[u8] = include_bytes!("../../../theme/assets/starry-night.bin");

fn close(project: Project, doc: &Loaded) -> Closing {
    project.closing(
        &DocumentSource::new(&doc.document, HOME),
        HOME,
        Instant::now(),
    )
}

fn picks() -> Picks<'static> {
    Picks {
        repairer: &KeepModes,
        now_ms: 1_234,
        starry: STARRY,
    }
}

#[test]
fn a_new_store_resumes_into_a_blank_untitled_project() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let opened = pick(&mut store, None, None, None, &picks())
        .ok()
        .expect("opens");
    assert_eq!(opened.doc.document.name, "Untitled");
    assert!(opened.doc.document.elements.is_empty());
}

#[test]
fn blank_projects_take_the_next_untitled_name() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let first = pick(&mut store, None, Some(Fresh::Blank), None, &picks())
        .ok()
        .expect("first");
    assert_eq!(first.doc.document.name, "Untitled");
    let closing = close(first.project, &first.doc);
    let second = pick(
        &mut store,
        Some(closing),
        Some(Fresh::Blank),
        None,
        &picks(),
    )
    .ok()
    .expect("second");
    assert_eq!(second.doc.document.name, "Untitled 2");
    assert_eq!(second.doc.view, None);
}

#[test]
fn the_demo_pick_makes_fifty_thousand_shapes() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let opened = pick(&mut store, None, Some(Fresh::Demo), None, &picks())
        .ok()
        .expect("demo");
    assert_eq!(opened.doc.document.name, "Demo 50,000");
    assert_eq!(opened.doc.document.elements.len(), DEMO_COUNT);
    assert_eq!(opened.doc.document.canvas.frame.size.width, 10_000.0);
}

#[test]
fn the_starry_night_pick_reuses_the_saved_demo() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let first = pick(&mut store, None, Some(Fresh::StarryNight), None, &picks())
        .ok()
        .expect("demo");
    let id = first.project.id().clone();
    assert!(first.doc.notes.is_empty());
    let closing = close(first.project, &first.doc);
    let again = pick(
        &mut store,
        Some(closing),
        Some(Fresh::StarryNight),
        None,
        &picks(),
    )
    .ok()
    .expect("again");
    assert_eq!(again.project.id(), &id);
}

#[test]
fn a_broken_starry_night_falls_back_with_a_notice() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let broken = Picks {
        starry: b"nope",
        ..picks()
    };
    let opened = pick(&mut store, None, Some(Fresh::StarryNight), None, &broken)
        .ok()
        .expect("falls back");
    assert_eq!(opened.doc.document.name, "Untitled");
    assert_eq!(opened.doc.notes, ["Could not load the Starry Night demo."]);
}
