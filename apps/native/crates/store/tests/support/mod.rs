#![allow(dead_code)]

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Instant;

use mappd_store::ids::BlobHash;
use mappd_store::project::Project;
use mappd_store::records::{Meta, NewProject, Record, RecordKey, RecordKind, Source};
use mappd_store::store::{Loaded, Store};

pub const ELEMENT: RecordKind = RecordKind::new(1);
pub const PAYLOAD: RecordKind = RecordKind::new(2);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Doc {
    pub name: String,
    pub records: BTreeMap<RecordKey, Vec<u8>>,
    pub assets: Vec<BlobHash>,
    pub data: Vec<u8>,
}

impl Doc {
    pub fn new(name: &str) -> Self {
        Self {
            name: name.to_owned(),
            records: BTreeMap::new(),
            assets: Vec::new(),
            data: b"canvas".to_vec(),
        }
    }

    pub fn sized(name: &str, count: usize, bytes: usize) -> Self {
        let mut doc = Self::new(name);
        for i in 0..count {
            doc.records.insert(key(i), filler(i, bytes));
        }
        doc
    }

    pub fn from_loaded(loaded: &Loaded) -> Self {
        Self {
            name: loaded.meta.name.clone(),
            records: loaded
                .records
                .iter()
                .map(|record| (record.key.clone(), record.data.clone()))
                .collect(),
            assets: loaded.meta.assets.clone(),
            data: loaded.meta.data.clone(),
        }
    }

    pub fn project(&self) -> NewProject {
        NewProject {
            meta: self.meta(),
            records: self
                .records
                .iter()
                .map(|(key, data)| Record {
                    key: key.clone(),
                    data: data.clone(),
                })
                .collect(),
        }
    }

    pub fn set(&mut self, project: &mut Project, index: usize, data: &[u8], now: Instant) {
        let key = key(index);
        let added = self.records.insert(key.clone(), data.to_vec()).is_none();
        project.mark(key, now);
        if added {
            project.mark_meta(now);
        }
    }

    pub fn remove(&mut self, project: &mut Project, index: usize, now: Instant) {
        let key = key(index);
        self.records.remove(&key);
        project.mark(key, now);
        project.mark_meta(now);
    }

    pub fn rename(&mut self, project: &mut Project, name: &str, now: Instant) {
        name.clone_into(&mut self.name);
        project.mark_meta(now);
    }
}

impl Source for Doc {
    fn record(&self, key: &RecordKey) -> Option<Cow<'_, [u8]>> {
        self.records
            .get(key)
            .map(|data| Cow::Borrowed(data.as_slice()))
    }

    fn meta(&self) -> Meta {
        Meta {
            name: self.name.clone(),
            count: u64::try_from(self.records.len()).expect("count fits"),
            assets: self.assets.clone(),
            data: self.data.clone(),
        }
    }
}

pub fn key(index: usize) -> RecordKey {
    RecordKey::new(ELEMENT, format!("e{index}"))
}

pub fn filler(seed: usize, bytes: usize) -> Vec<u8> {
    (0..bytes)
        .map(|i| u8::try_from((seed * 31 + i) % 251).expect("byte"))
        .collect()
}

#[derive(Clone)]
pub struct Wall(Arc<AtomicI64>);

impl Wall {
    pub fn set(&self, ms: i64) {
        self.0.store(ms, Ordering::SeqCst);
    }
}

pub fn store_at(root: &Path, start: i64) -> (Store, Wall) {
    let wall = Wall(Arc::new(AtomicI64::new(start)));
    let reader = wall.clone();
    let store = Store::open_with_clock(root, Box::new(move || reader.0.load(Ordering::SeqCst)))
        .expect("store opens");
    (store, wall)
}

pub fn fail_writes(root: &Path, table: &str) {
    let conn = rusqlite::Connection::open(root.join("mappd.sqlite3")).expect("raw open");
    conn.execute_batch(&format!(
        "CREATE TRIGGER fault_insert_{table} BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;
         CREATE TRIGGER fault_update_{table} BEFORE UPDATE ON {table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;"
    ))
    .expect("fault installs");
}

pub fn fail_inserts(root: &Path, table: &str) {
    let conn = rusqlite::Connection::open(root.join("mappd.sqlite3")).expect("raw open");
    conn.execute_batch(&format!(
        "CREATE TRIGGER fault_insert_{table} BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;"
    ))
    .expect("fault installs");
}

pub fn heal(root: &Path, table: &str) {
    let conn = rusqlite::Connection::open(root.join("mappd.sqlite3")).expect("raw open");
    conn.execute_batch(&format!(
        "DROP TRIGGER IF EXISTS fault_insert_{table}; DROP TRIGGER IF EXISTS fault_update_{table};"
    ))
    .expect("fault heals");
}

pub fn reload(root: &Path, project: &mappd_store::ids::ProjectId) -> Doc {
    let (mut store, _) = store_at(root, 0);
    let loaded = store.open_project(project).expect("open").expect("present");
    Doc::from_loaded(&loaded)
}
