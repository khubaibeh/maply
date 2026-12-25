mod support;

use std::time::{Duration, Instant};

use mappd_store::error::SaveProblem;
use mappd_store::project::{Gesture, SAVE_IDLE, SAVE_MAX_DELAY, SAVE_TICK};
use support::{Doc, fail_writes, heal, store_at};

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

#[test]
fn uses_the_web_save_timing() {
    assert_eq!(SAVE_IDLE, ms(300));
    assert_eq!(SAVE_MAX_DELAY, ms(2000));
    assert_eq!(SAVE_TICK, ms(100));
}

#[test]
fn waits_for_three_hundred_quiet_milliseconds() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let t0 = Instant::now();
    assert!(!project.due(t0 + ms(5000), Gesture::Idle));
    doc.set(&mut project, 1, b"a", t0);
    assert!(!project.due(t0 + ms(299), Gesture::Idle));
    assert!(project.due(t0 + ms(300), Gesture::Idle));
    assert!(
        store
            .autosave(&mut project, &doc, t0 + ms(200), Gesture::Idle)
            .is_none()
    );
    let saved = store
        .autosave(&mut project, &doc, t0 + ms(300), Gesture::Idle)
        .unwrap()
        .unwrap();
    assert_eq!(saved.written, 1);
    assert!(!project.due(t0 + ms(10_000), Gesture::Idle));
}

#[test]
fn saves_after_two_seconds_while_edits_keep_coming() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let t0 = Instant::now();
    let mut due_at = None;
    for step in 0..30u64 {
        let now = t0 + ms(step * 100);
        if project.due(now, Gesture::Idle) {
            due_at = Some(step * 100);
            break;
        }
        doc.set(&mut project, 2, &step.to_le_bytes(), now);
    }
    assert_eq!(due_at, Some(2000));
}

#[test]
fn holds_saves_during_a_gesture() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let t0 = Instant::now();
    doc.set(&mut project, 3, b"drag", t0);
    assert!(!project.due(t0 + ms(5000), Gesture::Active));
    assert!(
        store
            .autosave(&mut project, &doc, t0 + ms(5000), Gesture::Active)
            .is_none()
    );
    assert!(project.due(t0 + ms(5000), Gesture::Idle));
}

#[test]
fn restarts_both_timers_after_a_save() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let t0 = Instant::now();
    doc.set(&mut project, 1, b"a", t0);
    store
        .autosave(&mut project, &doc, t0 + ms(1900), Gesture::Idle)
        .unwrap()
        .unwrap();
    let t1 = t0 + ms(2500);
    doc.set(&mut project, 1, b"b", t1);
    assert!(!project.due(t1 + ms(250), Gesture::Idle));
    assert!(project.due(t1 + ms(300), Gesture::Idle));
}

#[test]
fn retries_a_failed_autosave_on_the_next_tick() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    let t0 = Instant::now();
    doc.set(&mut project, 1, b"a", t0);
    fail_writes(dir.path(), "records");
    let failed = store
        .autosave(&mut project, &doc, t0 + ms(300), Gesture::Idle)
        .unwrap();
    assert!(matches!(failed, Err(SaveProblem::Io(_))));
    assert!(project.due(t0 + ms(400), Gesture::Idle));
    heal(dir.path(), "records");
    let saved = store
        .autosave(&mut project, &doc, t0 + ms(400), Gesture::Idle)
        .unwrap()
        .unwrap();
    assert_eq!(saved.seq, 2);
}

#[test]
fn flush_saves_at_once_and_reports_the_seq() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = store.create(&doc.project()).unwrap();
    assert_eq!(store.flush(&mut project, &doc).unwrap(), 1);
    doc.set(&mut project, 1, b"a", Instant::now());
    assert_eq!(store.flush(&mut project, &doc).unwrap(), 2);
    assert!(!project.is_dirty());
}
