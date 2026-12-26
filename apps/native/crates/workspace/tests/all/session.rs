use std::path::Path;
use std::thread::sleep;
use std::time::{Duration, Instant};

use kurbo::{Point, Size};
use mappd_fake_engine::{FakeEngine, sample_document};
use mappd_model::doc::{
    Base, Document, Element, ElementId, ImageType, NotBindable, Shape, ShapeKind, TextShape,
};
use mappd_model::engine::{Action, Engine, Flag, SelectIntent};
use mappd_store::ids::BlobHash;
use mappd_store::project::Gesture;
use mappd_store::store::Store;
use mappd_transfer::images::StoredImage;
use mappd_transfer::project::ParsedProject;
use mappd_workspace::install::install;
use mappd_workspace::session::{FlushStart, OpenEvent, OpenedProject, SaveEvent, Session};
use mappd_workspace::workspace::Fresh;

const STARRY: &[u8] = include_bytes!("../../../theme/assets/starry-night.bin");

fn fake() -> FakeEngine {
    FakeEngine::new(Document::new_untitled(), None)
}

fn shapes() -> Document {
    let (mut document, _) = sample_document();
    document
        .elements
        .retain(|element| element.shape.kind() != ShapeKind::Image);
    document
}

fn session(dir: &Path) -> Session {
    Session::from_store(Store::open(dir).expect("store opens"), STARRY)
}

fn wait_open(session: &mut Session, engine: &mut FakeEngine) -> OpenedProject {
    for _ in 0..5000 {
        match session.poll(engine, Instant::now()) {
            Some(OpenEvent::Opened(opened)) => {
                install(engine, opened.document.clone(), opened.view).expect("installs");
                session.opened(engine);
                return opened;
            }
            Some(other) => panic!("open failed: {other:?}"),
            None => sleep(Duration::from_millis(1)),
        }
    }
    panic!("the open never landed");
}

fn wait_save(session: &mut Session, engine: &FakeEngine, at: Instant) -> SaveEvent {
    for _ in 0..5000 {
        if let Some(event) = session.tick(engine, at, Gesture::Idle) {
            return event;
        }
        sleep(Duration::from_millis(1));
    }
    panic!("the save never landed");
}

fn wait_projects(session: &mut Session, engine: &FakeEngine, count: usize) -> Vec<String> {
    for _ in 0..5000 {
        session.poll(engine, Instant::now());
        let names: Vec<String> = session
            .projects()
            .expect("lists")
            .into_iter()
            .map(|summary| summary.name)
            .collect();
        if names.len() == count {
            return names;
        }
        sleep(Duration::from_millis(1));
    }
    panic!("the list never had {count} projects");
}

fn edit(engine: &mut FakeEngine) {
    engine
        .dispatch(Action::Select(SelectIntent::All))
        .expect("selects");
    engine
        .dispatch(Action::Toggle(Flag::Locked))
        .expect("locks");
    engine
        .dispatch(Action::RenameProject("Plan C".to_owned()))
        .expect("renames");
}

#[test]
fn boot_opens_a_blank_project_in_an_empty_store() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    let mut session = session(dir.path());
    session.boot(&engine, Instant::now());
    let opened = wait_open(&mut session, &mut engine);
    assert_eq!(opened.document.name, "Untitled");
    assert_eq!(session.open_id(), Some(&opened.project));
    assert_eq!(wait_projects(&mut session, &engine, 1), ["Untitled"]);
}

#[test]
fn edits_save_after_the_idle_time_and_come_back_on_boot() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    {
        let mut session = session(dir.path());
        session.boot(&engine, Instant::now());
        wait_open(&mut session, &mut engine);
        install(&mut engine, shapes(), None).expect("installs");
        session.opened(&engine);
        let at = Instant::now();
        assert_eq!(session.tick(&engine, at, Gesture::Idle), None);
        edit(&mut engine);
        assert_eq!(session.tick(&engine, at, Gesture::Idle), None);
        assert!(session.is_dirty());
        let later = at + Duration::from_secs(5);
        assert_eq!(session.tick(&engine, later, Gesture::Active), None);
        assert!(!session.is_saving());
        assert!(matches!(
            wait_save(&mut session, &engine, later),
            SaveEvent::Saved(_)
        ));
        assert!(!session.is_dirty());
        session.close(&engine, later).expect("closes");
    }
    let edited = engine.snapshot();
    let mut fresh = fake();
    let mut session = session(dir.path());
    session.boot(&fresh, Instant::now());
    let opened = wait_open(&mut session, &mut fresh);
    assert_eq!(opened.document.name, "Plan C");
    let locks = |document: &Document| {
        let mut locks: Vec<(String, bool)> = document
            .elements
            .iter()
            .map(|e| (e.id.0.clone(), e.shape.base().locked))
            .collect();
        locks.sort();
        locks
    };
    assert_eq!(opened.document.elements.len(), shapes().elements.len());
    assert_eq!(locks(&opened.document), locks(&edited));
}

#[test]
fn closing_writes_the_last_edits() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    {
        let mut session = session(dir.path());
        session.boot(&engine, Instant::now());
        wait_open(&mut session, &mut engine);
        engine
            .dispatch(Action::RenameProject("Kept".to_owned()))
            .expect("renames");
        session.close(&engine, Instant::now()).expect("closes");
    }
    let mut session = session(dir.path());
    session.boot(&engine, Instant::now());
    assert_eq!(wait_open(&mut session, &mut engine).document.name, "Kept");
}

#[test]
fn a_flush_writes_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    let mut session = session(dir.path());
    session.boot(&engine, Instant::now());
    wait_open(&mut session, &mut engine);
    let at = Instant::now();
    assert_eq!(session.flush(&engine, at), FlushStart::Clean);
    edit(&mut engine);
    assert_eq!(session.flush(&engine, at), FlushStart::Writing);
    assert!(matches!(
        wait_save(&mut session, &engine, at),
        SaveEvent::Saved(_)
    ));
}

#[test]
fn a_new_project_closes_the_current_one() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    let mut session = session(dir.path());
    session.boot(&engine, Instant::now());
    let first = wait_open(&mut session, &mut engine);
    session.new_project(&engine, Instant::now(), Fresh::Blank);
    let second = wait_open(&mut session, &mut engine);
    assert_ne!(first.project, second.project);
    assert_eq!(second.document.name, "Untitled 2");
    let mut names = wait_projects(&mut session, &engine, 2);
    names.sort();
    assert_eq!(names, ["Untitled", "Untitled 2"]);
    session.open(&engine, Instant::now(), first.project.clone());
    assert_eq!(wait_open(&mut session, &mut engine).project, first.project);
}

#[test]
fn rename_and_delete_update_the_list() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    let mut session = session(dir.path());
    session.boot(&engine, Instant::now());
    let first = wait_open(&mut session, &mut engine);
    session.new_project(&engine, Instant::now(), Fresh::Blank);
    let second = wait_open(&mut session, &mut engine);
    assert!(session.rename(&first.project, "Field notes"));
    let mut names = wait_projects(&mut session, &engine, 2);
    names.sort();
    assert_eq!(names, ["Field notes", "Untitled 2"]);
    assert!(session.delete(&second.project));
    assert_eq!(session.open_id(), None);
    assert_eq!(wait_projects(&mut session, &engine, 1), ["Field notes"]);
    session.reopen_after_delete(&engine, Instant::now());
    assert_eq!(wait_open(&mut session, &mut engine).project, first.project);
}

#[test]
fn a_store_that_cannot_open_fails_the_boot() {
    let dir = tempfile::tempdir().unwrap();
    let _held = Store::open(dir.path()).expect("store opens");
    let engine = fake();
    let mut session = Session::start(dir.path().to_path_buf(), STARRY);
    session.boot(&engine, Instant::now());
    for _ in 0..5000 {
        match session.poll(&engine, Instant::now()) {
            Some(OpenEvent::Failed(error)) => {
                assert_eq!(error.problem, mappd_store::error::Problem::InUse);
                assert!(session.store_problem().is_some());
                return;
            }
            Some(other) => panic!("unexpected: {other:?}"),
            None => sleep(Duration::from_millis(1)),
        }
    }
    panic!("the boot never failed");
}

fn note() -> Element {
    Element {
        id: ElementId("note".to_owned()),
        order_key: "zz".to_owned(),
        shape: Shape::Text(TextShape {
            base: Base {
                name: "note".to_owned(),
                locked: false,
                visible: true,
            },
            origin: Point::new(10.0, 20.0),
            size: Size::new(80.0, 20.0),
            text: "label".to_owned(),
            font_size: 14.0,
            fill: "#000000".parse().expect("paint"),
            bindable: NotBindable,
            rotation: None,
        }),
    }
}

#[test]
fn a_deleted_element_stays_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    {
        let mut session = session(dir.path());
        session.boot(&engine, Instant::now());
        wait_open(&mut session, &mut engine);
        let mut document = shapes();
        document.elements.push(note());
        install(&mut engine, document, None).expect("installs");
        session.opened(&engine);
        let at = Instant::now() + Duration::from_secs(5);
        assert!(matches!(
            wait_save(&mut session, &engine, at),
            SaveEvent::Saved(_)
        ));
        engine
            .dispatch(Action::EditText {
                id: ElementId("note".to_owned()),
                text: String::new(),
                top: 0.0,
                size: Size::new(10.0, 10.0),
                label: "Edit text".to_owned(),
            })
            .expect("deletes");
        assert_eq!(session.tick(&engine, at, Gesture::Idle), None);
        assert!(matches!(
            wait_save(&mut session, &engine, at + Duration::from_secs(5)),
            SaveEvent::Saved(_)
        ));
        session
            .close(&engine, at + Duration::from_secs(5))
            .expect("closes");
    }
    let mut fresh = fake();
    let mut session = session(dir.path());
    session.boot(&fresh, Instant::now());
    let opened = wait_open(&mut session, &mut fresh);
    assert_eq!(opened.document.elements.len(), shapes().elements.len());
    assert!(
        opened
            .document
            .elements
            .iter()
            .all(|element| element.id.0 != "note")
    );
}

#[test]
fn an_adopted_file_opens_as_a_new_project_with_its_images() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = fake();
    let mut session = session(dir.path());
    session.boot(&engine, Instant::now());
    wait_open(&mut session, &mut engine);
    let bytes = b"not really a png".to_vec();
    let hash = BlobHash::of(&bytes).as_str().to_owned();
    let parsed = ParsedProject {
        document: Document {
            name: "Imported".to_owned(),
            ..shapes()
        },
        camera: None,
        images: vec![StoredImage {
            hash: hash.clone(),
            kind: ImageType::Png,
            bytes: bytes.clone(),
        }],
        repaired: 0,
        named: 0,
        grid_notices: Vec::new(),
    };
    session.adopt(&engine, Instant::now(), parsed);
    assert!(session.is_busy());
    let opened = wait_open(&mut session, &mut engine);
    assert_eq!(opened.document.name, "Imported");
    assert_eq!(opened.document.elements.len(), shapes().elements.len());
    assert_eq!(session.open_id(), Some(&opened.project));
    let mut names = wait_projects(&mut session, &engine, 2);
    names.sort();
    assert_eq!(names, ["Imported", "Untitled"]);
    assert_eq!(session.blob(&hash), Some(bytes));
    assert!(session.has_blob(&hash));
    assert!(!session.has_blob(BlobHash::of(b"missing").as_str()));
    assert!(!session.has_blob("not-a-hash"));
}
