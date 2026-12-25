mod support;

use std::time::Instant;

use mappd_store::store::Open;
use mappd_store::worker::Worker;
use support::{Doc, HOME, decode, key, store_at};

#[test]
fn writes_batches_in_order_on_the_store_thread() {
    let dir = tempfile::tempdir().unwrap();
    let (store, _) = store_at(dir.path(), 0);
    let worker = Worker::spawn(store);
    let mut doc = Doc::sized("Poster", 20, 8);
    let contents = doc.contents();
    let mut project = worker
        .run(move |store| store.create(None, contents, decode))
        .wait()
        .unwrap()
        .project;
    let now = Instant::now();
    doc.set(&mut project, 1, b"first", now);
    let first = worker.write(project.freeze(&doc).unwrap());
    doc.set(&mut project, 2, b"second", now);
    let second = worker.write(project.freeze(&doc).unwrap());
    assert_eq!(project.settle(first.wait()).unwrap().seq, 2);
    assert_eq!(project.settle(second.wait()).unwrap().seq, 3);
    assert!(!project.is_dirty());
    assert!(!project.is_saving());
    worker
        .run(move |store| {
            store
                .close(project.closing(&doc, HOME, now))
                .map_err(|kept| kept.error)
        })
        .wait()
        .unwrap();
}

#[test]
fn keeps_edits_made_while_a_write_is_in_flight() {
    let dir = tempfile::tempdir().unwrap();
    let (store, _) = store_at(dir.path(), 0);
    let worker = Worker::spawn(store);
    let mut doc = Doc::sized("Poster", 20, 8);
    let contents = doc.contents();
    let mut project = worker
        .run(move |store| store.create(None, contents, decode))
        .wait()
        .unwrap()
        .project;
    let now = Instant::now();
    doc.set(&mut project, 1, b"frozen", now);
    doc.set(&mut project, 2, b"frozen", now);
    let pending = worker.write(project.freeze(&doc).unwrap());
    doc.set(&mut project, 2, b"during the write", now);
    doc.set(&mut project, 3, b"during the write", now);
    let saved = project.settle(pending.wait()).unwrap();
    assert_eq!(saved.written, 2);
    assert!(project.is_dirty());
    let batch = project.freeze(&doc).unwrap();
    let saved = project.settle(worker.write(batch).wait()).unwrap();
    assert_eq!(saved.written, 2);
    assert!(!project.is_dirty());
    let id = project.id().clone();
    let reloaded = worker
        .run(move |store| store.open_project(None, &id, decode).unwrap())
        .wait();
    let Open::Opened(reloaded) = reloaded else {
        panic!("opens");
    };
    assert_eq!(reloaded.doc, doc);
}

#[test]
fn acks_only_marks_older_than_the_batch() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let mut doc = Doc::sized("Poster", 20, 8);
    let mut project = support::create(&mut store, &doc);
    let now = Instant::now();
    doc.set(&mut project, 5, b"old", now);
    let batch = project.freeze(&doc).unwrap();
    doc.set(&mut project, 5, b"new", now);
    project.settle(store.write(batch)).unwrap();
    assert!(project.is_dirty());
    let batch = project.freeze(&doc).unwrap();
    assert_eq!(project.settle(store.write(batch)).unwrap().written, 1);
    assert!(!project.is_dirty());
    assert_eq!(
        support::reload(&mut store, project.id()).records[&key(5)],
        b"new"
    );
}

#[test]
fn polls_a_pending_result_without_blocking() {
    let dir = tempfile::tempdir().unwrap();
    let (store, _) = store_at(dir.path(), 0);
    let worker = Worker::spawn(store);
    let (gate, wait) = std::sync::mpsc::channel::<()>();
    let pending = worker.run(move |store| {
        wait.recv().unwrap();
        store.list().unwrap().len()
    });
    assert_eq!(pending.try_take(), None);
    gate.send(()).unwrap();
    let mut result = None;
    while result.is_none() {
        result = pending.try_take();
        std::thread::yield_now();
    }
    assert_eq!(result, Some(0));
}
