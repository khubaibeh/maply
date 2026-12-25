mod support;

use std::time::Instant;

use mappd_store::error::{DEMO_FAILED_TEXT, Problem, SAVED_TEXT, SaveProblem, SwitchError};
use mappd_store::ids::ProjectId;
use mappd_store::project::{Flush, Role};
use mappd_store::records::{Contents, RecordKey, RecordKind, View};
use mappd_store::store::{Open, Store};
use mappd_store::workspace::Demo;
use support::{
    Doc, HOME, PAYLOAD, blank, bump_epoch, create, decode, fail_inserts, fail_writes, filler, heal,
    open, reload, save, store_at,
};

fn lost(error: SwitchError) -> Problem {
    match error {
        SwitchError::Lost(error) => error.problem,
        SwitchError::Kept(kept) => panic!("kept: {:?}", kept.error),
    }
}

#[test]
fn creates_and_reopens_a_project_with_every_record() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 200, 64);
    doc.records
        .insert(RecordKey::new(PAYLOAD, "e1\0p\0v1"), filler(9, 5000));
    doc.view = View {
        x: 4.0,
        y: 5.0,
        zoom: 0.25,
    };
    let project = create(&mut store, &doc);
    assert_eq!(project.seq(), 1);
    assert!(!project.is_dirty());
    assert_eq!(reload(&mut store, project.id()), doc);
}

#[test]
fn saves_only_the_dirty_records_in_one_step() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 500, 64);
    let mut project = create(&mut store, &doc);
    let now = Instant::now();
    for i in 0..10 {
        doc.set(&mut project, i * 7, b"moved", now);
    }
    doc.remove(&mut project, 499, now);
    let saved = save(&mut store, &mut project, &doc).unwrap().unwrap();
    assert_eq!((saved.seq, saved.written, saved.removed), (2, 10, 1));
    assert!(!project.is_dirty());
    assert!(save(&mut store, &mut project, &doc).is_none());
    assert_eq!(reload(&mut store, project.id()), doc);
}

#[test]
fn handles_a_two_megabyte_document_quickly() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Starry", 30_000, 70);
    let start = Instant::now();
    let id = create(&mut store, &doc).id().clone();
    let created = start.elapsed();
    let start = Instant::now();
    let opened = open(&mut store, &id);
    let load_time = start.elapsed();
    assert_eq!(opened.doc, doc);
    let mut project = opened.project;
    let now = Instant::now();
    for i in 0..64 {
        doc.set(&mut project, i * 400, &filler(i, 70), now);
    }
    let start = Instant::now();
    let batch = project.freeze(&doc).unwrap();
    let frozen = start.elapsed();
    let start = Instant::now();
    let written = store.write(batch);
    let write_time = start.elapsed();
    let saved = project.settle(written).unwrap();
    println!(
        "2 MB create {created:?}, load {load_time:?}, 64 record freeze {frozen:?}, write {write_time:?}"
    );
    assert_eq!(saved.written, 64);
    assert!(frozen.as_millis() < 50);
    assert_eq!(reload(&mut store, &id), doc);
}

#[test]
fn fails_a_save_when_a_write_fails_and_keeps_the_old_save() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 40, 16);
    let before = doc.clone();
    let mut project = create(&mut store, &doc);
    doc.set(&mut project, 3, b"moved", Instant::now());
    fail_writes(dir.path(), "records");
    let failed = save(&mut store, &mut project, &doc).unwrap().unwrap_err();
    assert!(matches!(failed, SaveProblem::Io(ref detail) if detail.contains("disk full")));
    assert_eq!(project.seq(), 1);
    assert!(project.is_dirty());
    assert!(!project.is_saving());
    heal(dir.path(), "records");
    assert_eq!(reload(&mut store, project.id()), before);
}

#[test]
fn fails_create_and_leaves_no_project_behind() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    fail_writes(dir.path(), "records");
    let error = store
        .create(None, Doc::sized("Poster", 5, 8).contents(), decode)
        .unwrap_err();
    assert_eq!(lost(error), Problem::Io);
    assert!(store.list().unwrap().is_empty());
    assert_eq!(store.last_project().unwrap(), None);
}

#[test]
fn rejects_contents_the_model_cannot_install() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let error = store
        .create(None, Doc::new("corrupt").contents(), decode)
        .unwrap_err();
    assert_eq!(lost(error), Problem::InstallRejected);
    assert!(store.list().unwrap().is_empty());
}

#[test]
fn keeps_the_previous_project_when_a_new_one_fails() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Old", 10, 8);
    let mut project = create(&mut store, &doc);
    let id = project.id().clone();
    let now = Instant::now();
    doc.set(&mut project, 1, b"pending", now);
    fail_inserts(dir.path(), "projects");
    let closing = project.closing(&doc, HOME, now);
    let SwitchError::Kept(kept) = store
        .create(Some(closing), Doc::sized("New", 3, 8).contents(), decode)
        .unwrap_err()
    else {
        panic!("the old project stays");
    };
    assert_eq!(kept.error.problem, Problem::NotCreated);
    assert_eq!(kept.project.id(), &id);
    assert_eq!(kept.project.role(), Role::Owner);
    assert!(!kept.project.is_dirty());
    assert!(!kept.project.is_saving());
    heal(dir.path(), "projects");
    let ids: Vec<ProjectId> = store
        .list()
        .unwrap()
        .into_iter()
        .map(|s| s.project)
        .collect();
    assert_eq!(ids, vec![id.clone()]);
    assert_eq!(store.last_project().unwrap(), Some(id.clone()));
    assert_eq!(reload(&mut store, &id), doc);
}

#[test]
fn saves_the_open_project_before_every_switch() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut a_doc = Doc::sized("A", 10, 8);
    let mut a = create(&mut store, &a_doc);
    let a_id = a.id().clone();
    let now = Instant::now();
    a_doc.set(&mut a, 1, b"before create", now);
    let b = store
        .create(
            Some(a.closing(&a_doc, HOME, now)),
            Doc::new("B").contents(),
            decode,
        )
        .unwrap();
    assert_eq!(reload(&mut store, &a_id), a_doc);
    let mut b_doc = b.doc;
    let mut b_project = b.project;
    let b_id = b_project.id().clone();
    b_doc.set(&mut b_project, 0, b"before open", now);
    let Open::Opened(a_again) = store
        .open_project(Some(b_project.closing(&b_doc, HOME, now)), &a_id, decode)
        .unwrap()
    else {
        panic!("opens a");
    };
    let mut a_doc = a_again.doc;
    let mut a = a_again.project;
    a_doc.set(&mut a, 2, b"before resume", now);
    let resumed = store
        .resume(
            Some(a.closing(&a_doc, HOME, now)),
            Some(&b_id),
            decode,
            blank,
        )
        .unwrap();
    assert_eq!(resumed.doc, b_doc);
    assert_eq!(reload(&mut store, &a_id), a_doc);
}

#[test]
fn keeps_the_project_and_its_edits_when_the_save_on_close_fails() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = create(&mut store, &doc);
    let now = Instant::now();
    doc.set(&mut project, 4, b"moved", now);
    fail_writes(dir.path(), "records");
    let kept = store.close(project.closing(&doc, HOME, now)).unwrap_err();
    assert_eq!(kept.error.problem, Problem::Unsaved);
    assert!(kept.project.is_dirty());
    let SwitchError::Kept(kept) = store
        .open_project(
            Some(kept.project.closing(&doc, HOME, now)),
            &ProjectId::parse("p_x").unwrap(),
            decode,
        )
        .unwrap_err()
    else {
        panic!("the project stays");
    };
    assert_eq!(kept.error.problem, Problem::Unsaved);
    heal(dir.path(), "records");
    let id = kept.project.id().clone();
    store.close(kept.project.closing(&doc, HOME, now)).unwrap();
    assert_eq!(reload(&mut store, &id), doc);
}

#[test]
fn saves_a_moved_camera_on_flush_and_close() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 4, 8);
    let mut project = create(&mut store, &doc);
    let now = Instant::now();
    assert!(matches!(project.flush(&doc, HOME, now), Flush::Clean(1)));
    doc.view = View {
        x: 30.0,
        y: 40.0,
        zoom: 2.0,
    };
    wall.set(2_000);
    let Flush::Write(batch) = project.flush(&doc, doc.view, now) else {
        panic!("the camera moved");
    };
    assert_eq!(project.settle(store.write(batch)).unwrap().seq, 2);
    assert!(matches!(
        project.flush(&doc, doc.view, now),
        Flush::Clean(2)
    ));
    assert_eq!(store.list().unwrap()[0].saved_at, 2_000);
    doc.view.zoom = 3.0;
    wall.set(3_000);
    let id = project.id().clone();
    store.close(project.closing(&doc, doc.view, now)).unwrap();
    assert_eq!(reload(&mut store, &id).view, doc.view);
    assert_eq!(store.list().unwrap()[0].saved_at, 3_000);
}

#[test]
fn fences_a_stale_owner_and_keeps_its_unsaved_edits_on_close() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 40, 8);
    let mut project = create(&mut store, &doc);
    bump_epoch(dir.path(), project.id());
    let now = Instant::now();
    doc.set(&mut project, 30, b"first", now);
    assert_eq!(
        save(&mut store, &mut project, &doc).unwrap().unwrap_err(),
        SaveProblem::Fenced
    );
    assert_eq!(project.role(), Role::Fenced);
    assert!(project.freeze(&doc).is_none());
    assert!(matches!(project.flush(&doc, HOME, now), Flush::NotOwner));
    let kept = store.close(project.closing(&doc, HOME, now)).unwrap_err();
    assert_eq!(kept.error.problem, Problem::Fenced);
    assert!(kept.project.is_dirty());
    assert_eq!(kept.project.role(), Role::Fenced);
}

#[test]
fn lets_only_one_process_use_a_data_folder() {
    let dir = tempfile::tempdir().unwrap();
    let (store, _) = store_at(dir.path(), 1_000);
    let error = Store::open(dir.path()).err().unwrap();
    assert_eq!(error.problem, Problem::InUse);
    assert_eq!(
        error.problem.text(),
        "Another copy of this app holds the storage. Close it to continue."
    );
    drop(store);
    assert!(Store::open(dir.path()).is_ok());
}

#[test]
fn reports_a_deleted_project_as_gone() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 4, 8);
    let mut project = create(&mut store, &doc);
    store
        .set_camera(
            project.id(),
            View {
                x: 1.0,
                y: 2.0,
                zoom: 3.0,
            },
        )
        .unwrap();
    store.delete(project.id()).unwrap();
    assert!(matches!(
        store.open_project(None, project.id(), decode).unwrap(),
        Open::Removed
    ));
    assert_eq!(store.camera(project.id()).unwrap(), None);
    doc.set(&mut project, 0, b"x", Instant::now());
    assert_eq!(
        save(&mut store, &mut project, &doc).unwrap().unwrap_err(),
        SaveProblem::Fenced
    );
    assert!(store.list().unwrap().is_empty());
}

#[test]
fn opens_a_corrupt_project_without_claiming_or_remembering_it() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let bad = create(&mut store, &Doc::new("corrupt-to-be"));
    store.rename(bad.id(), "corrupt").unwrap();
    let good = create(&mut store, &Doc::new("Good"));
    let opened = store.open_project(None, bad.id(), decode).unwrap();
    assert!(matches!(opened, Open::Corrupt(ref detail) if detail == "bad page"));
    assert_eq!(store.last_project().unwrap().as_ref(), Some(good.id()));
}

#[test]
fn lists_projects_newest_first_with_name_and_count() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let a = create(&mut store, &Doc::sized("A", 3, 8));
    wall.set(3_000);
    let b = create(&mut store, &Doc::sized("B", 5, 8));
    wall.set(2_000);
    let c = create(&mut store, &Doc::sized("C", 0, 8));
    let list = store.list().unwrap();
    let order: Vec<(&ProjectId, &str, i64, u64)> = list
        .iter()
        .map(|s| (&s.project, s.name.as_str(), s.saved_at, s.count))
        .collect();
    assert_eq!(
        order,
        vec![
            (b.id(), "B", 3_000, 5),
            (c.id(), "C", 2_000, 0),
            (a.id(), "A", 1_000, 3)
        ]
    );
}

#[test]
fn moves_saved_at_only_when_meta_is_saved() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 5, 8);
    let mut project = create(&mut store, &doc);
    wall.set(5_000);
    doc.set(&mut project, 1, b"moved", Instant::now());
    save(&mut store, &mut project, &doc);
    assert_eq!(store.list().unwrap()[0].saved_at, 1_000);
    assert!(store.rename(project.id(), "Renamed").unwrap());
    assert_eq!(store.list().unwrap()[0].saved_at, 1_000);
    doc.rename(&mut project, "Renamed", Instant::now());
    save(&mut store, &mut project, &doc);
    assert_eq!(store.list().unwrap()[0].saved_at, 5_000);
}

#[test]
fn renames_only_projects_that_exist() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let project = create(&mut store, &Doc::new("Poster"));
    assert!(store.rename(project.id(), "Map").unwrap());
    assert_eq!(store.list().unwrap()[0].name, "Map");
    let missing = ProjectId::parse("p_missing").unwrap();
    assert!(!store.rename(&missing, "Ghost").unwrap());
}

#[test]
fn duplicates_the_open_project_with_its_pending_edits() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 20, 8);
    doc.records.insert(
        RecordKey::new(RecordKind::new(9), "grid0"),
        b"rows".to_vec(),
    );
    let mut project = create(&mut store, &doc);
    let original = project.id().clone();
    let now = Instant::now();
    doc.set(&mut project, 3, b"pending", now);
    wall.set(9_000);
    let copy = store
        .duplicate(project.closing(&doc, HOME, now), decode)
        .unwrap();
    assert_ne!(copy.project.id(), &original);
    let mut expected = doc.clone();
    expected.name = "Poster copy".to_owned();
    assert_eq!(copy.doc, expected);
    assert_eq!(
        store.last_project().unwrap().as_ref(),
        Some(copy.project.id())
    );
    let list = store.list().unwrap();
    assert_eq!(
        (list[0].name.as_str(), list[0].saved_at),
        ("Poster copy", 9_000)
    );
    assert_eq!(reload(&mut store, &original), doc);
}

#[test]
fn picks_untitled_names_like_the_web_app() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    assert_eq!(store.untitled_name().unwrap(), "Untitled");
    create(&mut store, &Doc::new(" Untitled "));
    assert_eq!(store.untitled_name().unwrap(), "Untitled 2");
    create(&mut store, &Doc::new("Untitled 2"));
    create(&mut store, &Doc::new("Untitled 4"));
    assert_eq!(store.untitled_name().unwrap(), "Untitled 3");
}

#[test]
fn resumes_the_last_project_then_the_newest_then_a_blank() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let a = create(&mut store, &Doc::new("A"));
    wall.set(5_000);
    let b = create(&mut store, &Doc::new("B"));
    open(&mut store, a.id());
    let resume = |store: &mut Store, preferred: Option<&ProjectId>| {
        store.resume(None, preferred, decode, blank).unwrap()
    };
    assert_eq!(resume(&mut store, None).doc.name, "A");
    assert_eq!(resume(&mut store, Some(b.id())).doc.name, "B");
    assert_eq!(store.last_project().unwrap().as_ref(), Some(b.id()));
    store.delete(b.id()).unwrap();
    assert_eq!(resume(&mut store, None).doc.name, "A");
    let gone = ProjectId::parse("p_gone").unwrap();
    assert_eq!(resume(&mut store, Some(&gone)).doc.name, "A");
    store.delete(a.id()).unwrap();
    let fresh = resume(&mut store, None);
    assert_eq!(fresh.doc.name, "Untitled");
    assert_eq!(
        store.last_project().unwrap().as_ref(),
        Some(fresh.project.id())
    );
}

#[test]
fn skips_a_corrupt_last_project_on_resume() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let bad = create(&mut store, &Doc::new("Bad"));
    wall.set(5_000);
    create(&mut store, &Doc::new("Newest"));
    open(&mut store, bad.id());
    store.rename(bad.id(), "corrupt").unwrap();
    let resumed = store.resume(None, None, decode, blank).unwrap();
    assert_eq!(resumed.doc.name, "Newest");
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let only = create(&mut store, &Doc::new("Only"));
    store.rename(only.id(), "corrupt").unwrap();
    let resumed = store.resume(None, None, decode, blank).unwrap();
    assert_eq!(resumed.doc.name, "Untitled");
    assert_eq!(store.list().unwrap().len(), 2);
    assert_eq!(
        store.last_project().unwrap().as_ref(),
        Some(resumed.project.id())
    );
}

#[test]
fn installs_the_demo_once_and_reopens_it_later() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let failed = store
        .install_demo(
            None,
            Demo::StarryNight,
            || Err::<Contents, _>("broken"),
            decode,
            blank,
        )
        .unwrap();
    assert_eq!(failed.failed, Some("broken"));
    assert_eq!(failed.opened.doc.name, "Untitled");
    let demo = Doc::sized("Starry Night", 50, 32);
    let first = store
        .install_demo(
            None,
            Demo::StarryNight,
            || Ok::<_, ()>(demo.contents()),
            decode,
            blank,
        )
        .unwrap();
    assert_eq!(first.failed, None);
    assert_eq!(first.opened.doc, demo);
    assert_eq!(
        store.last_project().unwrap().as_ref(),
        Some(first.opened.project.id())
    );
    let again = store
        .install_demo(
            None,
            Demo::StarryNight,
            || -> Result<Contents, ()> { panic!("no reload") },
            decode,
            blank,
        )
        .unwrap();
    assert_eq!(again.opened.project.id(), first.opened.project.id());
    store.delete(first.opened.project.id()).unwrap();
    let fresh = store
        .install_demo(
            None,
            Demo::StarryNight,
            || Ok::<_, ()>(demo.contents()),
            decode,
            blank,
        )
        .unwrap();
    assert_ne!(fresh.opened.project.id(), first.opened.project.id());
}

#[test]
fn installs_the_demo_in_one_step() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    fail_inserts(dir.path(), "workspace");
    let demo = Doc::sized("Starry Night", 5, 8);
    let error = store
        .install_demo(
            None,
            Demo::StarryNight,
            || Ok::<_, ()>(demo.contents()),
            decode,
            blank,
        )
        .unwrap_err();
    assert_eq!(lost(error), Problem::Io);
    assert!(store.list().unwrap().is_empty());
}

#[test]
fn keeps_a_camera_per_project() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let project = create(&mut store, &Doc::new("Poster"));
    assert_eq!(store.camera(project.id()).unwrap(), None);
    store
        .set_camera(
            project.id(),
            View {
                x: 10.0,
                y: -4.5,
                zoom: 2.0,
            },
        )
        .unwrap();
    store
        .set_camera(
            project.id(),
            View {
                x: 11.0,
                y: -4.5,
                zoom: 0.5,
            },
        )
        .unwrap();
    assert_eq!(
        store.camera(project.id()).unwrap(),
        Some(View {
            x: 11.0,
            y: -4.5,
            zoom: 0.5
        })
    );
}

#[test]
fn shows_the_web_texts_for_storage_and_save_problems() {
    assert_eq!(
        Problem::Io.text(),
        "Storage failed. Reload the page to try again."
    );
    assert_eq!(
        Problem::Busy.text(),
        "Storage is busy. Reload the page to try again."
    );
    assert_eq!(
        Problem::Corrupt.text(),
        "The saved data could not be read. Your other projects are safe."
    );
    assert_eq!(
        Problem::InstallRejected.text(),
        "This project could not be loaded."
    );
    assert_eq!(
        Problem::Fenced.text(),
        "Another tab took over this project."
    );
    assert_eq!(
        Problem::Unsaved.text(),
        "Could not save this project. It stays open."
    );
    assert_eq!(
        Problem::NotCreated.text(),
        "Could not save the new project. The last one stays open."
    );
    assert_eq!(SAVED_TEXT, "Saved.");
    assert_eq!(DEMO_FAILED_TEXT, "Could not load the Starry Night demo.");
    assert_eq!(
        SaveProblem::NotOwner.text(),
        "This tab cannot save. Take over first."
    );
    assert_eq!(
        SaveProblem::Fenced.text(),
        "Save failed. Your work is still here."
    );
    assert_eq!(
        SaveProblem::Io("x".to_owned()).text(),
        "Save failed. Your work is still here."
    );
}

#[test]
fn rejects_a_damaged_database_file_as_corrupt() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("mappd.sqlite3"), vec![7u8; 8192]).unwrap();
    let error = Store::open(dir.path()).err().unwrap();
    assert_eq!(error.problem, Problem::Corrupt);
}

#[test]
fn resolves_a_per_user_app_data_folder() {
    let root = mappd_store::paths::default_root().unwrap();
    assert!(root.is_absolute());
    assert!(root.components().any(|part| part.as_os_str() == "mappd"));
}
