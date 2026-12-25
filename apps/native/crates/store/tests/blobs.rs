mod support;

use std::collections::HashSet;
use std::fs::File;
use std::time::{Duration, SystemTime};

use mappd_store::blobs::BLOB_GRACE;
use mappd_store::ids::BlobHash;
use support::{Doc, store_at};

#[test]
fn stores_blobs_by_sha256_and_keeps_the_first_type() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, _) = store_at(dir.path(), 0);
    let hash = store.put_blob(b"one", "image/png").unwrap();
    assert_eq!(
        hash.as_str(),
        "7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed"
    );
    assert_eq!(store.put_blob(b"one", "image/jpeg").unwrap(), hash);
    let blob = store.get_blob(&hash).unwrap().unwrap();
    assert_eq!(
        (blob.mime.as_str(), blob.bytes.as_slice()),
        ("image/png", b"one".as_slice())
    );
    assert!(dir.path().join("blobs").join(hash.as_str()).is_file());
    assert_eq!(store.get_blob(&BlobHash::of(b"two")).unwrap(), None);
}

#[test]
fn collects_unused_blobs_after_ten_minutes() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 0);
    let grace = i64::try_from(BLOB_GRACE.as_millis()).unwrap();
    assert_eq!(grace, 600_000);
    let unused = store.put_blob(b"unused", "image/png").unwrap();
    let saved = store.put_blob(b"saved", "image/png").unwrap();
    let live = store.put_blob(b"live", "image/png").unwrap();
    let mut doc = Doc::new("Poster");
    doc.assets.push(saved.clone());
    support::create(&mut store, &doc);
    let live_set = HashSet::from([live.clone()]);
    assert_eq!(store.collect_blobs(&live_set).unwrap(), 0);
    wall.set(grace - 1);
    assert_eq!(store.collect_blobs(&live_set).unwrap(), 0);
    wall.set(grace);
    assert_eq!(store.collect_blobs(&live_set).unwrap(), 1);
    assert_eq!(store.get_blob(&unused).unwrap(), None);
    assert!(!dir.path().join("blobs").join(unused.as_str()).exists());
    assert!(store.get_blob(&saved).unwrap().is_some());
    assert!(store.get_blob(&live).unwrap().is_some());
}

#[test]
fn refreshes_the_grace_when_a_blob_is_put_again() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, wall) = store_at(dir.path(), 0);
    let hash = store.put_blob(b"again", "image/png").unwrap();
    wall.set(500_000);
    store.put_blob(b"again", "image/png").unwrap();
    wall.set(700_000);
    assert_eq!(store.collect_blobs(&HashSet::new()).unwrap(), 0);
    wall.set(1_100_000);
    assert_eq!(store.collect_blobs(&HashSet::new()).unwrap(), 1);
    assert_eq!(store.get_blob(&hash).unwrap(), None);
}

#[test]
fn sweeps_old_stray_files_left_by_a_crash() {
    let dir = tempfile::tempdir().unwrap();
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap();
    let now_ms = i64::try_from(now.as_millis()).unwrap();
    let (mut store, wall) = store_at(dir.path(), now_ms);
    let kept = store.put_blob(b"kept", "image/png").unwrap();
    let blobs = dir.path().join("blobs");
    let old = blobs.join("half-written.tmp");
    let young = blobs.join("in-flight.tmp");
    File::create(&old)
        .unwrap()
        .set_modified(SystemTime::UNIX_EPOCH + now - BLOB_GRACE - Duration::from_secs(1))
        .unwrap();
    File::create(&young).unwrap();
    store.collect_blobs(&HashSet::from([kept.clone()])).unwrap();
    assert!(!old.exists());
    assert!(young.exists());
    assert!(blobs.join(kept.as_str()).exists());
    wall.set(now_ms + 2 * i64::try_from(BLOB_GRACE.as_millis()).unwrap());
    store.collect_blobs(&HashSet::from([kept.clone()])).unwrap();
    assert!(!young.exists());
    assert!(blobs.join(kept.as_str()).exists());
}
