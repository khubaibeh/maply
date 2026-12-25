mod support;

use mappd_store::error::Problem;
use mappd_store::records::View;
use mappd_store::store::{SCHEMA_VERSION, Store};
use support::{Doc, HOME, create, reload, store_at};

fn version(root: &std::path::Path) -> i64 {
    rusqlite::Connection::open(root.join("mappd.sqlite3"))
        .unwrap()
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap()
}

#[test]
fn a_new_database_starts_at_the_current_version() {
    let dir = tempfile::tempdir().unwrap();
    let (store, _) = store_at(dir.path(), 1_000);
    drop(store);
    assert_eq!(version(dir.path()), SCHEMA_VERSION);
}

#[test]
fn a_version_zero_database_gains_the_view_columns() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 1_000);
    let mut seen = Doc::new("Seen");
    seen.view = View {
        x: 4.0,
        y: 5.0,
        zoom: 0.25,
    };
    let seen_id = create(&mut store, &seen).id().clone();
    let plain_id = create(&mut store, &Doc::new("Plain")).id().clone();
    let camera = View {
        x: 7.0,
        y: 8.0,
        zoom: 2.0,
    };
    store.set_camera(&seen_id, camera).unwrap();
    drop(store);
    let conn = rusqlite::Connection::open(dir.path().join("mappd.sqlite3")).unwrap();
    conn.execute_batch(
        "UPDATE projects SET view_zoom = 3;
         ALTER TABLE projects DROP COLUMN view_x;
         ALTER TABLE projects DROP COLUMN view_y;
         ALTER TABLE projects DROP COLUMN view_zoom;
         PRAGMA user_version = 0;",
    )
    .unwrap();
    drop(conn);
    let (mut store, _) = store_at(dir.path(), 2_000);
    let mut seen_back = seen.clone();
    seen_back.view = camera;
    assert_eq!(reload(&mut store, &seen_id), seen_back);
    assert_eq!(reload(&mut store, &plain_id).view, HOME);
    drop(store);
    assert_eq!(version(dir.path()), SCHEMA_VERSION);
}

#[test]
fn a_newer_database_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let (store, _) = store_at(dir.path(), 1_000);
    drop(store);
    let conn = rusqlite::Connection::open(dir.path().join("mappd.sqlite3")).unwrap();
    conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
        .unwrap();
    drop(conn);
    let error = Store::open(dir.path()).err().expect("store refuses");
    assert_eq!(error.problem, Problem::Io);
}

#[test]
fn a_broken_database_file_is_a_storage_failure() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("mappd.sqlite3"),
        b"this is not a database at all, only junk bytes that fill the header",
    )
    .unwrap();
    let error = Store::open(dir.path()).err().expect("store refuses");
    assert_eq!(error.problem, Problem::Io);
}
