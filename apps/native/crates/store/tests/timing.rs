mod support;

use std::time::{Duration, Instant};

use mappd_store::error::SaveProblem;
use mappd_store::project::{Flush, Gesture, SAVE_IDLE, SAVE_MAX_DELAY, SAVE_TICK};
use support::{Doc, HOME, create, fail_writes, heal, save, store_at};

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
    let mut project = create(&mut store, &doc);
    let t0 = Instant::now();
    assert!(!project.due(t0 + ms(5000), Gesture::Idle));
    doc.set(&mut project, 1, b"a", t0);
    assert!(!project.due(t0 + ms(299), Gesture::Idle));
    assert!(project.due(t0 + ms(300), Gesture::Idle));
    let saved = save(&mut store, &mut project, &doc).unwrap().unwrap();
    assert_eq!(saved.written, 1);
    assert!(!project.due(t0 + ms(10_000), Gesture::Idle));
}

#[test]
fn saves_after_two_seconds_while_edits_keep_coming() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = create(&mut store, &doc);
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
    let mut project = create(&mut store, &doc);
    let t0 = Instant::now();
    doc.set(&mut project, 3, b"drag", t0);
    assert!(!project.due(t0 + ms(5000), Gesture::Active));
    assert!(project.due(t0 + ms(5000), Gesture::Idle));
}

#[test]
fn holds_saves_while_a_write_is_in_flight() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = create(&mut store, &doc);
    let t0 = Instant::now();
    doc.set(&mut project, 3, b"a", t0);
    let batch = project.freeze(&doc).unwrap();
    assert!(project.is_saving());
    doc.set(&mut project, 4, b"b", t0);
    assert!(!project.due(t0 + ms(5000), Gesture::Idle));
    project.settle(store.write(batch)).unwrap();
    assert!(!project.is_saving());
    assert!(project.due(t0 + ms(5000), Gesture::Idle));
}

#[test]
fn restarts_both_timers_after_a_save() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = create(&mut store, &doc);
    let t0 = Instant::now();
    doc.set(&mut project, 1, b"a", t0);
    save(&mut store, &mut project, &doc).unwrap().unwrap();
    let t1 = t0 + ms(2500);
    doc.set(&mut project, 1, b"b", t1);
    assert!(!project.due(t1 + ms(250), Gesture::Idle));
    assert!(project.due(t1 + ms(300), Gesture::Idle));
}

#[test]
fn retries_a_failed_save_on_the_next_tick() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = create(&mut store, &doc);
    let t0 = Instant::now();
    doc.set(&mut project, 1, b"a", t0);
    fail_writes(dir.path(), "records");
    let failed = save(&mut store, &mut project, &doc).unwrap();
    assert!(matches!(failed, Err(SaveProblem::Io(_))));
    assert!(project.due(t0 + ms(400), Gesture::Idle));
    heal(dir.path(), "records");
    let saved = save(&mut store, &mut project, &doc).unwrap().unwrap();
    assert_eq!(saved.seq, 2);
}

#[test]
fn flush_saves_at_once_and_reports_the_seq() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 10, 8);
    let mut project = create(&mut store, &doc);
    let now = Instant::now();
    assert!(matches!(project.flush(&doc, HOME, now), Flush::Clean(1)));
    doc.set(&mut project, 1, b"a", now);
    let Flush::Write(batch) = project.flush(&doc, HOME, now) else {
        panic!("dirty");
    };
    assert_eq!(project.settle(store.write(batch)).unwrap().seq, 2);
    assert!(!project.is_dirty());
}
