#![allow(dead_code)]

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Instant;

use mappd_store::error::SaveProblem;
use mappd_store::ids::{BlobHash, ProjectId};
use mappd_store::project::{Project, Saved};
use mappd_store::records::{Contents, Corrupt, Meta, Record, RecordKey, RecordKind, Source, View};
use mappd_store::store::{Open, Opened, Store};

pub const ELEMENT: RecordKind = RecordKind::new(1);
pub const PAYLOAD: RecordKind = RecordKind::new(2);
pub const HOME: View = View {
    x: 0.0,
    y: 0.0,
    zoom: 1.0,
};

#[derive(Debug, Clone, PartialEq)]
pub struct Doc {
    pub name: String,
    pub records: BTreeMap<RecordKey, Vec<u8>>,
    pub assets: Vec<BlobHash>,
    pub view: View,
    pub data: Vec<u8>,
}

impl Doc {
    pub fn new(name: &str) -> Self {
        Self {
            name: name.to_owned(),
            records: BTreeMap::new(),
            assets: Vec::new(),
            view: HOME,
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

    pub fn contents(&self) -> Contents {
        Contents {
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
            view: self.view,
            data: self.data.clone(),
        }
    }
}

pub fn decode(contents: &Contents) -> Result<Doc, Corrupt> {
    if contents.meta.name == "corrupt" {
        return Err(Corrupt("bad page".to_owned()));
    }
    Ok(Doc {
        name: contents.meta.name.clone(),
        records: contents
            .records
            .iter()
            .map(|record| (record.key.clone(), record.data.clone()))
            .collect(),
        assets: contents.meta.assets.clone(),
        view: contents.meta.view,
        data: contents.meta.data.clone(),
    })
}

pub fn blank(name: String) -> Contents {
    Doc::new(&name).contents()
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

pub fn create(store: &mut Store, doc: &Doc) -> Project {
    store
        .create(None, doc.contents(), decode)
        .expect("creates")
        .project
}

pub fn open(store: &mut Store, id: &ProjectId) -> Opened<Doc> {
    match store.open_project(None, id, decode).expect("opens") {
        Open::Opened(opened) => opened,
        Open::Removed => panic!("removed"),
        Open::Corrupt(detail) => panic!("corrupt: {detail}"),
    }
}

pub fn reload(store: &mut Store, id: &ProjectId) -> Doc {
    open(store, id).doc
}

pub fn save(
    store: &mut Store,
    project: &mut Project,
    doc: &Doc,
) -> Option<Result<Saved, SaveProblem>> {
    let batch = project.freeze(doc)?;
    Some(project.settle(store.write(batch)))
}

fn raw(root: &Path) -> rusqlite::Connection {
    rusqlite::Connection::open(root.join("mappd.sqlite3")).expect("raw open")
}

pub fn fail_writes(root: &Path, table: &str) {
    raw(root)
        .execute_batch(&format!(
            "CREATE TRIGGER fault_insert_{table} BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;
             CREATE TRIGGER fault_update_{table} BEFORE UPDATE ON {table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;"
        ))
        .expect("fault installs");
}

pub fn fail_inserts(root: &Path, table: &str) {
    raw(root)
        .execute_batch(&format!(
            "CREATE TRIGGER fault_insert_{table} BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'disk full'); END;"
        ))
        .expect("fault installs");
}

pub fn heal(root: &Path, table: &str) {
    raw(root)
        .execute_batch(&format!(
            "DROP TRIGGER IF EXISTS fault_insert_{table}; DROP TRIGGER IF EXISTS fault_update_{table};"
        ))
        .expect("fault heals");
}

pub fn bump_epoch(root: &Path, id: &ProjectId) {
    raw(root)
        .execute(
            "UPDATE projects SET epoch = 999 WHERE id = ?1",
            [id.as_str()],
        )
        .expect("epoch moves");
}
