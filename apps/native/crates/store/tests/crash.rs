mod support;

use std::borrow::Cow;
use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use mappd_store::ids::ProjectId;
use mappd_store::records::{Meta, RecordKey, Source};
use support::{Doc, reload, store_at};

const ROLE: &str = "MAPPD_STORE_CRASH_ROLE";
const ROOT: &str = "MAPPD_STORE_CRASH_ROOT";
const PROJECT: &str = "MAPPD_STORE_CRASH_PROJECT";
const CRASH_CODE: i32 = 3;
const EDITED: &[u8] = b"edited after the last save";

struct DiesMidSave<'a> {
    doc: &'a Doc,
    left: Cell<usize>,
}

impl Source for DiesMidSave<'_> {
    fn record(&self, key: &RecordKey) -> Option<Cow<'_, [u8]>> {
        if self.left.get() == 0 {
            std::process::exit(CRASH_CODE);
        }
        self.left.set(self.left.get() - 1);
        self.doc.record(key)
    }

    fn meta(&self) -> Meta {
        self.doc.meta()
    }
}

fn edit_all(doc: &mut Doc, project: &mut mappd_store::project::Project) {
    let now = Instant::now();
    for i in 0..doc.records.len() {
        doc.set(project, i, EDITED, now);
    }
}

#[test]
#[ignore = "runs only as the child of a crash test"]
fn crash_child() {
    let role = std::env::var(ROLE).expect("role");
    let root = PathBuf::from(std::env::var(ROOT).expect("root"));
    let id = ProjectId::parse(&std::env::var(PROJECT).expect("project")).expect("id");
    let (mut store, _) = store_at(&root, 50_000);
    let loaded = store.open_project(&id).expect("open").expect("present");
    let mut doc = Doc::from_loaded(&loaded);
    let mut project = loaded.project;
    edit_all(&mut doc, &mut project);
    match role.as_str() {
        "mid-save" => {
            let dying = DiesMidSave {
                doc: &doc,
                left: Cell::new(doc.records.len() / 2),
            };
            let _ = store.save(&mut project, &dying);
        }
        "after-save" => {
            store.save(&mut project, &doc).expect("saves");
        }
        other => panic!("unknown role {other}"),
    }
    std::process::exit(CRASH_CODE);
}

fn crash(root: &Path, id: &ProjectId, role: &str) {
    let status = Command::new(std::env::current_exe().unwrap())
        .args([
            "crash_child",
            "--exact",
            "--ignored",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(ROLE, role)
        .env(ROOT, root)
        .env(PROJECT, id.as_str())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(CRASH_CODE));
}

fn saved_project(root: &Path) -> (ProjectId, Doc) {
    let (mut store, _) = store_at(root, 1_000);
    let doc = Doc::sized("Poster", 400, 128);
    let id = store.create(&doc.project()).unwrap().id().clone();
    (id, doc)
}

#[test]
fn keeps_the_last_save_when_the_app_dies_mid_save() {
    let dir = tempfile::tempdir().unwrap();
    let (id, doc) = saved_project(dir.path());
    crash(dir.path(), &id, "mid-save");
    assert_eq!(reload(dir.path(), &id), doc);
    let (store, _) = store_at(dir.path(), 0);
    assert_eq!(store.list().unwrap()[0].count, 400);
}

#[test]
fn keeps_a_finished_save_when_the_app_dies_right_after() {
    let dir = tempfile::tempdir().unwrap();
    let (id, mut doc) = saved_project(dir.path());
    crash(dir.path(), &id, "after-save");
    for data in doc.records.values_mut() {
        *data = EDITED.to_vec();
    }
    let (mut store, _) = store_at(dir.path(), 0);
    let loaded = store.open_project(&id).unwrap().unwrap();
    assert_eq!(loaded.project.seq(), 2);
    assert_eq!(Doc::from_loaded(&loaded), doc);
}

#[test]
fn keeps_the_store_usable_after_a_panic_mid_save() {
    struct Panics;
    impl Source for Panics {
        fn record(&self, _: &RecordKey) -> Option<Cow<'_, [u8]>> {
            panic!("encoder bug")
        }
        fn meta(&self) -> Meta {
            panic!("encoder bug")
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut doc = Doc::sized("Poster", 20, 16);
    let before = doc.clone();
    let mut project = store.create(&doc.project()).unwrap();
    edit_all(&mut doc, &mut project);
    let unwound = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        store.save(&mut project, &Panics)
    }));
    assert!(unwound.is_err());
    assert!(project.is_dirty());
    assert_eq!(project.seq(), 1);
    assert_eq!(reload(dir.path(), project.id()), before);
}
