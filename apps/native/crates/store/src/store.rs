use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};

use crate::error::{Db, Kept, Problem, SaveProblem, StorageError, io_error};
use crate::ids::{BlobHash, ProjectId};
use crate::project::{Gesture, Project, Role};
use crate::records::{Meta, NewProject, Record, RecordKey, RecordKind, Source};
use crate::workspace::remember_project;

const DATABASE_FILE: &str = "mappd.sqlite3";
const BLOB_FOLDER: &str = "blobs";
const BUSY_TIMEOUT: Duration = Duration::from_millis(6000);

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY NOT NULL,
    epoch INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    name TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    count INTEGER NOT NULL,
    meta BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
    project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind INTEGER NOT NULL,
    id TEXT NOT NULL,
    data BLOB NOT NULL,
    UNIQUE (project, kind, id)
);
CREATE TABLE IF NOT EXISTS assets (
    project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    UNIQUE (project, hash)
);
CREATE INDEX IF NOT EXISTS assets_by_hash ON assets (hash);
CREATE TABLE IF NOT EXISTS blobs (
    hash TEXT PRIMARY KEY NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cameras (
    project TEXT PRIMARY KEY NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    x REAL NOT NULL,
    y REAL NOT NULL,
    zoom REAL NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS workspace (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
) WITHOUT ROWID;
";

pub type WallClock = Box<dyn Fn() -> i64 + Send>;

pub struct Store {
    pub(crate) conn: Connection,
    pub(crate) blobs: PathBuf,
    pub(crate) wall: WallClock,
}

#[derive(Debug)]
pub struct Loaded {
    pub project: Project,
    pub meta: Meta,
    pub records: Vec<Record>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Saved {
    pub seq: u64,
    pub written: usize,
    pub removed: usize,
}

impl Store {
    pub fn open(root: &Path) -> Result<Self, StorageError> {
        Self::open_with_clock(root, Box::new(system_wall))
    }

    pub fn open_with_clock(root: &Path, wall: WallClock) -> Result<Self, StorageError> {
        let blobs = root.join(BLOB_FOLDER);
        std::fs::create_dir_all(&blobs).map_err(io_error)?;
        let conn = Connection::open(root.join(DATABASE_FILE)).db()?;
        conn.busy_timeout(BUSY_TIMEOUT).db()?;
        conn.pragma_update(None, "journal_mode", "WAL").db()?;
        conn.pragma_update(None, "synchronous", "NORMAL").db()?;
        conn.pragma_update(None, "foreign_keys", "ON").db()?;
        conn.execute_batch(SCHEMA).db()?;
        Ok(Self { conn, blobs, wall })
    }

    pub fn create(&mut self, new: &NewProject) -> Result<Project, StorageError> {
        let id = ProjectId::make();
        let now = (self.wall)();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .db()?;
        tx.execute(
            "INSERT INTO projects (id, epoch, seq, name, saved_at, count, meta) VALUES (?1, 1, 1, ?2, ?3, ?4, ?5)",
            params![id.as_str(), new.meta.name, now, count_value(new.meta.count), new.meta.data],
        )
        .db()?;
        write_assets(&tx, &id, &new.meta.assets).db()?;
        {
            let mut insert = tx
                .prepare_cached(
                    "INSERT INTO records (project, kind, id, data) VALUES (?1, ?2, ?3, ?4)",
                )
                .db()?;
            for record in &new.records {
                insert
                    .execute(params![
                        id.as_str(),
                        record.key.kind.get(),
                        record.key.id,
                        record.data
                    ])
                    .db()?;
            }
        }
        remember_project(&tx, &id).db()?;
        tx.commit().db()?;
        Ok(Project::new(id, 1, 1))
    }

    pub fn open_project(&mut self, id: &ProjectId) -> Result<Option<Loaded>, StorageError> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .db()?;
        let row = tx
            .query_row(
                "SELECT epoch, seq, name, count, meta FROM projects WHERE id = ?1",
                [id.as_str()],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()
            .db()?;
        let Some((epoch, seq, name, count, data)) = row else {
            return Ok(None);
        };
        let epoch = epoch + 1;
        tx.execute(
            "UPDATE projects SET epoch = ?1 WHERE id = ?2",
            params![epoch, id.as_str()],
        )
        .db()?;
        let assets = read_assets(&tx, id)?;
        let records = read_records(&tx, id)?;
        remember_project(&tx, id).db()?;
        tx.commit().db()?;
        let meta = Meta {
            name,
            count: stored_count(count)?,
            assets,
            data,
        };
        let project = Project::new(id.clone(), epoch, stored_count(seq)?);
        Ok(Some(Loaded {
            project,
            meta,
            records,
        }))
    }

    pub fn save(
        &mut self,
        project: &mut Project,
        source: &impl Source,
    ) -> Result<Option<Saved>, SaveProblem> {
        if project.role != Role::Owner || !project.is_dirty() {
            return Ok(None);
        }
        self.write(project, source).map(Some)
    }

    pub fn autosave(
        &mut self,
        project: &mut Project,
        source: &impl Source,
        now: Instant,
        gesture: Gesture,
    ) -> Option<Result<Saved, SaveProblem>> {
        project
            .due(now, gesture)
            .then(|| self.write(project, source))
    }

    pub fn flush(
        &mut self,
        project: &mut Project,
        source: &impl Source,
    ) -> Result<u64, SaveProblem> {
        if project.role != Role::Owner {
            return Err(SaveProblem::NotOwner);
        }
        if !project.is_dirty() {
            return Ok(project.seq);
        }
        self.write(project, source).map(|saved| saved.seq)
    }

    pub fn close(&mut self, project: Project, source: &impl Source) -> Result<(), Box<Kept>> {
        self.flush_or_keep(project, source).map(drop)
    }

    pub fn replace(
        &mut self,
        current: Project,
        source: &impl Source,
        new: &NewProject,
    ) -> Result<Project, Box<Kept>> {
        let current = self.flush_or_keep(current, source)?;
        self.create(new).map_err(|error| {
            Box::new(Kept {
                project: current,
                error: StorageError::new(Problem::NotCreated, error.detail),
            })
        })
    }

    pub fn duplicate(
        &mut self,
        current: Project,
        source: &impl Source,
    ) -> Result<Loaded, Box<Kept>> {
        let current = self.flush_or_keep(current, source)?;
        let copied = self.copy_project(current.id()).and_then(|id| {
            self.open_project(&id)?
                .ok_or_else(|| StorageError::new(Problem::Io, "the copy vanished"))
        });
        copied.map_err(|error| {
            Box::new(Kept {
                project: current,
                error: StorageError::new(Problem::NotCreated, error.detail),
            })
        })
    }

    fn flush_or_keep(
        &mut self,
        mut project: Project,
        source: &impl Source,
    ) -> Result<Project, Box<Kept>> {
        match self.flush(&mut project, source) {
            Err(SaveProblem::Io(detail)) => Err(Box::new(Kept {
                project,
                error: StorageError::new(Problem::Unsaved, detail),
            })),
            Ok(_) | Err(SaveProblem::NotOwner | SaveProblem::Fenced) => Ok(project),
        }
    }

    fn copy_project(&mut self, from: &ProjectId) -> Result<ProjectId, StorageError> {
        let id = ProjectId::make();
        let now = (self.wall)();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .db()?;
        let copied = tx
            .execute(
                "INSERT INTO projects (id, epoch, seq, name, saved_at, count, meta)
                 SELECT ?1, 1, 1, name || ' copy', ?2, count, meta FROM projects WHERE id = ?3",
                params![id.as_str(), now, from.as_str()],
            )
            .db()?;
        if copied == 0 {
            return Err(StorageError::new(
                Problem::Io,
                "the project to copy is gone",
            ));
        }
        tx.execute(
            "INSERT INTO records (project, kind, id, data)
             SELECT ?1, kind, id, data FROM records WHERE project = ?2 ORDER BY rowid",
            params![id.as_str(), from.as_str()],
        )
        .db()?;
        tx.execute(
            "INSERT INTO assets (project, hash) SELECT ?1, hash FROM assets WHERE project = ?2 ORDER BY rowid",
            params![id.as_str(), from.as_str()],
        )
        .db()?;
        tx.commit().db()?;
        Ok(id)
    }

    fn write(&mut self, project: &mut Project, source: &impl Source) -> Result<Saved, SaveProblem> {
        let now = (self.wall)();
        match write_dirty(&mut self.conn, project, source, now) {
            Ok(Some(saved)) => {
                project.seq = saved.seq;
                project.dirty.clear();
                Ok(saved)
            }
            Ok(None) => {
                project.role = Role::Fenced;
                Err(SaveProblem::Fenced)
            }
            Err(error) => Err(SaveProblem::Io(error.to_string())),
        }
    }
}

fn write_dirty(
    conn: &mut Connection,
    project: &Project,
    source: &impl Source,
    now: i64,
) -> rusqlite::Result<Option<Saved>> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = project.id.as_str();
    let head = tx
        .query_row(
            "SELECT epoch, seq FROM projects WHERE id = ?1",
            [id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()?;
    let Some((_, seq)) = head.filter(|&(epoch, _)| epoch == project.epoch) else {
        return Ok(None);
    };
    let mut written = 0;
    let mut removed = 0;
    {
        let mut upsert = tx.prepare_cached(
            "INSERT INTO records (project, kind, id, data) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (project, kind, id) DO UPDATE SET data = excluded.data",
        )?;
        let mut delete =
            tx.prepare_cached("DELETE FROM records WHERE project = ?1 AND kind = ?2 AND id = ?3")?;
        for key in &project.dirty.keys {
            match source.record(key) {
                Some(data) => {
                    upsert.execute(params![id, key.kind.get(), key.id, data.as_ref()])?;
                    written += 1;
                }
                None => removed += delete.execute(params![id, key.kind.get(), key.id])?,
            }
        }
    }
    if project.dirty.meta {
        let meta = source.meta();
        tx.execute(
            "UPDATE projects SET name = ?1, count = ?2, meta = ?3, saved_at = ?4 WHERE id = ?5",
            params![meta.name, count_value(meta.count), meta.data, now, id],
        )?;
        tx.execute("DELETE FROM assets WHERE project = ?1", [id])?;
        write_assets(&tx, &project.id, &meta.assets)?;
    }
    let seq = seq + 1;
    tx.execute(
        "UPDATE projects SET seq = ?1 WHERE id = ?2",
        params![seq, id],
    )?;
    tx.commit()?;
    Ok(Some(Saved {
        seq: seq.unsigned_abs(),
        written,
        removed,
    }))
}

fn write_assets(
    tx: &Transaction<'_>,
    project: &ProjectId,
    assets: &[BlobHash],
) -> rusqlite::Result<()> {
    let mut insert =
        tx.prepare_cached("INSERT OR IGNORE INTO assets (project, hash) VALUES (?1, ?2)")?;
    for hash in assets {
        insert.execute(params![project.as_str(), hash.as_str()])?;
    }
    Ok(())
}

fn read_assets(tx: &Transaction<'_>, project: &ProjectId) -> Result<Vec<BlobHash>, StorageError> {
    let mut select = tx
        .prepare_cached("SELECT hash FROM assets WHERE project = ?1 ORDER BY rowid")
        .db()?;
    let hashes = select
        .query_map([project.as_str()], |row| row.get::<_, String>(0))
        .db()?;
    hashes
        .map(|hash| {
            let hash = hash.db()?;
            BlobHash::parse(&hash).ok_or_else(|| {
                StorageError::new(Problem::Corrupt, format!("bad asset hash {hash}"))
            })
        })
        .collect()
}

fn read_records(tx: &Transaction<'_>, project: &ProjectId) -> Result<Vec<Record>, StorageError> {
    let mut select = tx
        .prepare_cached("SELECT kind, id, data FROM records WHERE project = ?1 ORDER BY kind, id")
        .db()?;
    let rows = select
        .query_map([project.as_str()], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Vec<u8>>(2)?,
            ))
        })
        .db()?;
    rows.map(|row| {
        let (kind, id, data) = row.db()?;
        let kind = u16::try_from(kind)
            .map_err(|_| StorageError::new(Problem::Corrupt, format!("bad record kind {kind}")))?;
        Ok(Record {
            key: RecordKey::new(RecordKind::new(kind), id),
            data,
        })
    })
    .collect()
}

pub(crate) fn count_value(count: u64) -> i64 {
    i64::try_from(count).unwrap_or(i64::MAX)
}

pub(crate) fn stored_count(value: i64) -> Result<u64, StorageError> {
    u64::try_from(value)
        .map_err(|_| StorageError::new(Problem::Corrupt, format!("negative count {value}")))
}

fn system_wall() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or_default()
}
