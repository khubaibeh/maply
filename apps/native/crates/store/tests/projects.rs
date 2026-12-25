mod support;

use std::time::Instant;

use mappd_store::error::{Problem, SAVED_TEXT, SaveProblem};
use mappd_store::ids::ProjectId;
use mappd_store::project::Role;
use mappd_store::records::{RecordKey, RecordKind};
use mappd_store::workspace::{Demo, DemoOutcome, View};
use support::{Doc, PAYLOAD, fail_inserts, fail_writes, filler, heal, reload, store_at};

#[test]
fn creates_and_reopens_a_project_with_every_record() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 200, 64);
    doc.records
        .insert(RecordKey::new(PAYLOAD, "e1\0p\0v1"), filler(9, 5000));
    let project = store.create(&doc.project()).unwrap();
    assert_eq!(project.seq(), 1);
    assert!(!project.is_dirty());
    assert_eq!(reload(dir.path(), project.id()), doc);
}

#[test]
fn saves_only_the_dirty_records_in_one_step() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 500, 64);
    let mut project = store.create(&doc.project()).unwrap();
    let now = Instant::now();
    for i in 0..10 {
        doc.set(&mut project, i * 7, b"moved", now);
    }
    doc.remove(&mut project, 499, now);
    let saved = store.save(&mut project, &doc).unwrap().unwrap();
    assert_eq!((saved.seq, saved.written, saved.removed), (2, 10, 1));
    assert!(!project.is_dirty());
    assert_eq!(store.save(&mut project, &doc).unwrap(), None);
    assert_eq!(reload(dir.path(), project.id()), doc);
}

#[test]
fn keeps_edits_made_after_a_save_for_the_next_save() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 30, 16);
    let mut project = store.create(&doc.project()).unwrap();
    let now = Instant::now();
    doc.set(&mut project, 1, b"a", now);
    store.save(&mut project, &doc).unwrap();
    doc.set(&mut project, 2, b"b", now);
    doc.remove(&mut project, 7, now);
    doc.rename(&mut project, "late", now);
    assert!(project.is_dirty());
    assert_eq!(store.save(&mut project, &doc).unwrap().unwrap().seq, 3);
    assert!(!project.is_dirty());
    assert_eq!(reload(dir.path(), project.id()), doc);
}

#[test]
fn handles_a_two_megabyte_document_quickly() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Starry", 30_000, 70);
    let start = Instant::now();
    let id = store.create(&doc.project()).unwrap().id().clone();
    let created = start.elapsed();
    drop(store);
    let (mut store, _) = store_at(dir.path(), 2_000);
    let start = Instant::now();
    let loaded = store.open_project(&id).unwrap().unwrap();
    let load_time = start.elapsed();
    assert_eq!(Doc::from_loaded(&loaded), doc);
    let mut project = loaded.project;
    let now = Instant::now();
    for i in 0..64 {
        doc.set(&mut project, i * 400, &filler(i, 70), now);
    }
    let start = Instant::now();
    let saved = store.save(&mut project, &doc).unwrap().unwrap();
    let incremental = start.elapsed();
    println!("2 MB create {created:?}, load {load_time:?}, 64 record save {incremental:?}");
    assert_eq!(saved.written, 64);
    assert!(incremental.as_millis() < 250);
    assert_eq!(reload(dir.path(), project.id()), doc);
}

#[test]
fn fails_a_save_when_a_write_fails_and_keeps_the_old_save() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 40, 16);
    let before = doc.clone();
    let mut project = store.create(&doc.project()).unwrap();
    doc.set(&mut project, 3, b"moved", Instant::now());
    fail_writes(dir.path(), "records");
    let failed = store.save(&mut project, &doc).unwrap_err();
    assert!(matches!(failed, SaveProblem::Io(ref detail) if detail.contains("disk full")));
    assert_eq!(project.seq(), 1);
    assert!(project.is_dirty());
    heal(dir.path(), "records");
    assert_eq!(reload(dir.path(), project.id()), before);
}

#[test]
fn fails_create_and_leaves_no_project_behind() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    fail_writes(dir.path(), "records");
    let error = store
        .create(&Doc::sized("Poster", 5, 8).project())
        .unwrap_err();
    assert_eq!(error.problem, Problem::Io);
    assert!(store.list().unwrap().is_empty());
    assert_eq!(store.last_project().unwrap(), None);
}

#[test]
fn keeps_the_previous_project_when_a_new_one_fails() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Old", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let id = project.id().clone();
    doc.set(&mut project, 1, b"pending", Instant::now());
    fail_inserts(dir.path(), "projects");
    let kept = store
        .replace(project, &doc, &Doc::sized("New", 3, 8).project())
        .unwrap_err();
    assert_eq!(kept.error.problem, Problem::NotCreated);
    assert_eq!(kept.project.id(), &id);
    assert_eq!(kept.project.role(), Role::Owner);
    assert!(!kept.project.is_dirty());
    heal(dir.path(), "projects");
    let ids: Vec<ProjectId> = store
        .list()
        .unwrap()
        .into_iter()
        .map(|s| s.project)
        .collect();
    assert_eq!(ids, vec![id.clone()]);
    assert_eq!(store.last_project().unwrap(), Some(id.clone()));
    assert_eq!(reload(dir.path(), &id), doc);
}

#[test]
fn replace_saves_the_old_project_then_opens_the_new_one() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Old", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let old = project.id().clone();
    doc.set(&mut project, 2, b"pending", Instant::now());
    let fresh = store
        .replace(project, &doc, &Doc::new("New").project())
        .unwrap();
    assert_eq!(store.last_project().unwrap().as_ref(), Some(fresh.id()));
    assert_eq!(reload(dir.path(), &old), doc);
}

#[test]
fn keeps_the_project_and_its_edits_when_the_save_on_close_fails() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    doc.set(&mut project, 4, b"moved", Instant::now());
    fail_writes(dir.path(), "records");
    let kept = store.close(project, &doc).unwrap_err();
    assert_eq!(kept.error.problem, Problem::Unsaved);
    assert!(kept.project.is_dirty());
    let replaced = store
        .replace(kept.project, &doc, &Doc::new("New").project())
        .unwrap_err();
    assert_eq!(replaced.error.problem, Problem::Unsaved);
    heal(dir.path(), "records");
    let id = replaced.project.id().clone();
    store.close(replaced.project, &doc).unwrap();
    assert_eq!(reload(dir.path(), &id), doc);
}

#[test]
fn fences_a_stale_owner_when_another_store_opens_the_project() {
    let dir = tempfile::tempdir().unwrap();
    let (mut first, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 40, 8);
    let mut stale = first.create(&doc.project()).unwrap();
    let (mut second, _) = store_at(dir.path(), 2_000);
    let loaded = second.open_project(stale.id()).unwrap().unwrap();
    let mut other = Doc::from_loaded(&loaded);
    let mut owner = loaded.project;
    let now = Instant::now();
    other.set(&mut owner, 4, b"second", now);
    second.save(&mut owner, &other).unwrap();
    doc.set(&mut stale, 30, b"first", now);
    assert_eq!(
        first.save(&mut stale, &doc).unwrap_err(),
        SaveProblem::Fenced
    );
    assert_eq!(stale.role(), Role::Fenced);
    assert_eq!(first.save(&mut stale, &doc).unwrap(), None);
    assert_eq!(
        first.flush(&mut stale, &doc).unwrap_err(),
        SaveProblem::NotOwner
    );
    first.close(stale, &doc).unwrap();
    let id = owner.id().clone();
    second.close(owner, &other).unwrap();
    assert_eq!(reload(dir.path(), &id), other);
}

#[test]
fn reports_a_deleted_project_as_gone() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 4, 8);
    let mut project = store.create(&doc.project()).unwrap();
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
    assert!(store.open_project(project.id()).unwrap().is_none());
    assert_eq!(store.camera(project.id()).unwrap(), None);
    doc.set(&mut project, 0, b"x", Instant::now());
    assert_eq!(
        store.save(&mut project, &doc).unwrap_err(),
        SaveProblem::Fenced
    );
    assert!(store.list().unwrap().is_empty());
}

#[test]
fn lists_projects_newest_first_with_name_and_count() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    let a = store.create(&Doc::sized("A", 3, 8).project()).unwrap();
    wall.set(3_000);
    let b = store.create(&Doc::sized("B", 5, 8).project()).unwrap();
    wall.set(2_000);
    let c = store.create(&Doc::sized("C", 0, 8).project()).unwrap();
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
    let mut project = store.create(&doc.project()).unwrap();
    wall.set(5_000);
    doc.set(&mut project, 1, b"moved", Instant::now());
    store.save(&mut project, &doc).unwrap();
    assert_eq!(store.list().unwrap()[0].saved_at, 1_000);
    assert!(store.rename(project.id(), "Renamed").unwrap());
    assert_eq!(store.list().unwrap()[0].saved_at, 1_000);
    doc.rename(&mut project, "Renamed", Instant::now());
    store.save(&mut project, &doc).unwrap();
    assert_eq!(store.list().unwrap()[0].saved_at, 5_000);
}

#[test]
fn renames_only_projects_that_exist() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let project = store.create(&Doc::new("Poster").project()).unwrap();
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
    let mut project = store.create(&doc.project()).unwrap();
    let original = project.id().clone();
    doc.set(&mut project, 3, b"pending", Instant::now());
    wall.set(9_000);
    let copy = store.duplicate(project, &doc).unwrap();
    assert_ne!(copy.project.id(), &original);
    assert_eq!(copy.meta.name, "Poster copy");
    let mut expected = doc.clone();
    expected.name = "Poster copy".to_owned();
    assert_eq!(Doc::from_loaded(&copy), expected);
    assert_eq!(
        store.last_project().unwrap().as_ref(),
        Some(copy.project.id())
    );
    let list = store.list().unwrap();
    assert_eq!(
        (list[0].name.as_str(), list[0].saved_at),
        ("Poster copy", 9_000)
    );
    assert_eq!(reload(dir.path(), &original), doc);
}

#[test]
fn picks_untitled_names_like_the_web_app() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    assert_eq!(store.untitled_name().unwrap(), "Untitled");
    store.create(&Doc::new(" Untitled ").project()).unwrap();
    assert_eq!(store.untitled_name().unwrap(), "Untitled 2");
    store.create(&Doc::new("Untitled 2").project()).unwrap();
    store.create(&Doc::new("Untitled 4").project()).unwrap();
    assert_eq!(store.untitled_name().unwrap(), "Untitled 3");
}

#[test]
fn resumes_the_last_project_then_the_newest_then_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 1_000);
    assert!(store.resume(None).unwrap().is_none());
    let a = store.create(&Doc::new("A").project()).unwrap();
    wall.set(5_000);
    let b = store.create(&Doc::new("B").project()).unwrap();
    store.open_project(a.id()).unwrap().unwrap();
    assert_eq!(store.resume(None).unwrap().unwrap().meta.name, "A");
    assert_eq!(store.resume(Some(b.id())).unwrap().unwrap().meta.name, "B");
    assert_eq!(store.last_project().unwrap().as_ref(), Some(b.id()));
    store.delete(b.id()).unwrap();
    assert_eq!(store.resume(None).unwrap().unwrap().meta.name, "A");
    let gone = ProjectId::parse("p_gone").unwrap();
    assert_eq!(store.resume(Some(&gone)).unwrap().unwrap().meta.name, "A");
    store.delete(a.id()).unwrap();
    assert!(store.resume(None).unwrap().is_none());
}

#[test]
fn installs_the_demo_once_and_reopens_it_later() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let failed = store
        .install_demo(Demo::StarryNight, || {
            Err::<mappd_store::records::NewProject, _>("broken")
        })
        .unwrap();
    assert!(matches!(failed, DemoOutcome::LoadFailed("broken")));
    assert!(store.list().unwrap().is_empty());
    let demo = Doc::sized("Starry Night", 50, 32);
    let DemoOutcome::Opened(first) = store
        .install_demo(Demo::StarryNight, || Ok::<_, ()>(demo.project()))
        .unwrap()
    else {
        panic!("demo installs");
    };
    assert_eq!(Doc::from_loaded(&first), demo);
    assert_eq!(
        store.last_project().unwrap().as_ref(),
        Some(first.project.id())
    );
    let DemoOutcome::Opened(again) = store
        .install_demo(Demo::StarryNight, || -> Result<_, ()> {
            panic!("no reload")
        })
        .unwrap()
    else {
        panic!("demo reopens");
    };
    assert_eq!(again.project.id(), first.project.id());
    store.delete(first.project.id()).unwrap();
    let DemoOutcome::Opened(fresh) = store
        .install_demo(Demo::StarryNight, || Ok::<_, ()>(demo.project()))
        .unwrap()
    else {
        panic!("demo installs again");
    };
    assert_ne!(fresh.project.id(), first.project.id());
}

#[test]
fn keeps_a_camera_per_project() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let project = store.create(&Doc::new("Poster").project()).unwrap();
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
        Problem::Unsaved.text(),
        "Could not save this project. It stays open."
    );
    assert_eq!(
        Problem::NotCreated.text(),
        "Could not save the new project. The last one stays open."
    );
    assert_eq!(SAVED_TEXT, "Saved.");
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
    let error = mappd_store::store::Store::open(dir.path()).err().unwrap();
    assert_eq!(error.problem, Problem::Corrupt);
}

#[test]
fn resolves_a_per_user_app_data_folder() {
    let root = mappd_store::paths::default_root().unwrap();
    assert!(root.is_absolute());
    assert!(root.components().any(|part| part.as_os_str() == "mappd"));
}
