mod support;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use mappd_store::ids::ProjectId;
use mappd_store::records::{Contents, Corrupt};
use mappd_store::worker::Worker;
use support::{Doc, create, decode, filler, open, reload, store_at};

const ROLE: &str = "MAPPD_STORE_CRASH_ROLE";
const ROOT: &str = "MAPPD_STORE_CRASH_ROOT";
const PROJECT: &str = "MAPPD_STORE_CRASH_PROJECT";
const CRASH_CODE: i32 = 3;
const FINISHED_TOO_SOON: i32 = 4;
const EDITED: &[u8] = b"edited after the last save";
const BIG_RECORDS: usize = 40_000;
const WAL_MID_SAVE: u64 = 4 * 1024 * 1024;

#[test]
#[ignore = "runs only as the child of a crash test"]
fn crash_child() {
    let role = std::env::var(ROLE).expect("role");
    let root = PathBuf::from(std::env::var(ROOT).expect("root"));
    let id = ProjectId::parse(&std::env::var(PROJECT).expect("project")).expect("id");
    let (mut store, _) = store_at(&root, 50_000);
    let opened = open(&mut store, &id);
    let mut doc = opened.doc;
    let mut project = opened.project;
    let worker = Worker::spawn(store);
    let now = Instant::now();
    match role.as_str() {
        "mid-save" => {
            for i in 0..BIG_RECORDS {
                doc.set(&mut project, i, &filler(i, 1024), now);
            }
            let pending = worker.write(project.freeze(&doc).expect("dirty"));
            let wal = root.join("mappd.sqlite3-wal");
            loop {
                if pending.try_take().is_some() {
                    std::process::exit(FINISHED_TOO_SOON);
                }
                if std::fs::metadata(&wal).is_ok_and(|meta| meta.len() > WAL_MID_SAVE) {
                    std::process::exit(CRASH_CODE);
                }
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        "after-save" => {
            for i in 0..doc.records.len() {
                doc.set(&mut project, i, EDITED, now);
            }
            let written = worker.write(project.freeze(&doc).expect("dirty")).wait();
            project.settle(written).expect("saves");
            std::process::exit(CRASH_CODE);
        }
        other => panic!("unknown role {other}"),
    }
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
    let id = create(&mut store, &doc).id().clone();
    (id, doc)
}

#[test]
fn keeps_the_last_save_when_the_app_dies_mid_write() {
    let dir = tempfile::tempdir().unwrap();
    let (id, doc) = saved_project(dir.path());
    crash(dir.path(), &id, "mid-save");
    let (mut store, _) = store_at(dir.path(), 0);
    let opened = open(&mut store, &id);
    assert_eq!(opened.project.seq(), 1);
    assert_eq!(opened.doc, doc);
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
    let opened = open(&mut store, &id);
    assert_eq!(opened.project.seq(), 2);
    assert_eq!(opened.doc, doc);
}

#[test]
fn rolls_back_an_open_when_the_model_panics() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let first = create(&mut store, &Doc::new("First"));
    let second = create(&mut store, &Doc::new("Second"));
    let unwound = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        store.open_project(None, first.id(), |_: &Contents| -> Result<Doc, Corrupt> {
            panic!("decoder bug")
        })
    }));
    assert!(unwound.is_err());
    assert_eq!(store.last_project().unwrap().as_ref(), Some(second.id()));
    assert_eq!(reload(&mut store, first.id()).name, "First");
    assert!(store.open_project(None, second.id(), decode).is_ok());
}
