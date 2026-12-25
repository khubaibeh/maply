use std::fs::{File, TryLockError};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};

use crate::error::{Db, Kept, Problem, SaveProblem, StorageError, SwitchError, io_error};
use crate::ids::{BlobHash, ProjectId};
use crate::project::{Batch, Closing, Project, Role, Saved, Written};
use crate::records::{Contents, Corrupt, Meta, Record, RecordKey, RecordKind, View};
use crate::workspace::{Demo, remember_demo, remember_project};

const DATABASE_FILE: &str = "mappd.sqlite3";
const LOCK_FILE: &str = "mappd.lock";
const BLOB_FOLDER: &str = "blobs";
const BUSY_TIMEOUT: Duration = Duration::from_millis(6000);
pub const SCHEMA_VERSION: i64 = 1;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY NOT NULL,
    epoch INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    name TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    count INTEGER NOT NULL,
    view_x REAL NOT NULL,
    view_y REAL NOT NULL,
    view_zoom REAL NOT NULL,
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

const ADD_VIEW: &str = "
ALTER TABLE projects ADD COLUMN view_x REAL NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN view_y REAL NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN view_zoom REAL NOT NULL DEFAULT 1;
UPDATE projects SET view_x = cameras.x, view_y = cameras.y, view_zoom = cameras.zoom
    FROM cameras WHERE cameras.project = projects.id;
";

pub type WallClock = Box<dyn Fn() -> i64 + Send>;

pub struct Store {
    pub(crate) conn: Connection,
    pub(crate) blobs: PathBuf,
    pub(crate) wall: WallClock,
    _lock: File,
}

#[derive(Debug)]
pub struct Opened<T> {
    pub project: Project,
    pub doc: T,
}

#[derive(Debug)]
pub enum Open<T> {
    Opened(Opened<T>),
    Removed,
    Corrupt(String),
}

struct Stored {
    epoch: i64,
    seq: u64,
    contents: Contents,
}

impl Store {
    pub fn open(root: &Path) -> Result<Self, StorageError> {
        Self::open_with_clock(root, Box::new(system_wall))
    }

    pub fn open_with_clock(root: &Path, wall: WallClock) -> Result<Self, StorageError> {
        let blobs = root.join(BLOB_FOLDER);
        std::fs::create_dir_all(&blobs).map_err(io_error)?;
        let lock = lock_folder(root)?;
        let conn = open_database(&root.join(DATABASE_FILE))
            .map_err(|error| StorageError::new(Problem::Io, error.detail))?;
        Ok(Self {
            conn,
            blobs,
            wall,
            _lock: lock,
        })
    }

    pub fn write(&mut self, batch: Batch) -> Written {
        let now = (self.wall)();
        let result = match write_batch(&mut self.conn, &batch, now) {
            Ok(Some(saved)) => Ok(saved),
            Ok(None) => Err(SaveProblem::Fenced),
            Err(error) => Err(SaveProblem::Io(error.to_string())),
        };
        Written {
            project: batch.project,
            generation: batch.generation,
            view: batch.meta.map(|meta| meta.view),
            result,
        }
    }

    pub fn close(&mut self, closing: Closing) -> Result<(), Box<Kept>> {
        self.finish(closing).map(drop)
    }

    pub fn open_project<T>(
        &mut self,
        current: Option<Closing>,
        id: &ProjectId,
        decode: impl FnOnce(&Contents) -> Result<T, Corrupt>,
    ) -> Result<Open<T>, SwitchError> {
        if let Some(closing) = current {
            self.finish(closing)?;
        }
        Ok(self.open_stored(id, decode)?)
    }

    pub fn create<T>(
        &mut self,
        current: Option<Closing>,
        contents: Contents,
        decode: impl FnOnce(&Contents) -> Result<T, Corrupt>,
    ) -> Result<Opened<T>, SwitchError> {
        let kept = current.map(|closing| self.finish(closing)).transpose()?;
        self.create_stored(contents, decode, None)
            .map_err(|error| not_created(kept, error))
    }

    pub fn duplicate<T>(
        &mut self,
        current: Closing,
        decode: impl FnOnce(&Contents) -> Result<T, Corrupt>,
    ) -> Result<Opened<T>, Box<Kept>> {
        let project = self.finish(current)?;
        let copied =
            self.copy_project(&project.id)
                .and_then(|id| match self.open_stored(&id, decode)? {
                    Open::Opened(opened) => Ok(opened),
                    Open::Removed => Err(StorageError::new(Problem::Io, "the copy vanished")),
                    Open::Corrupt(detail) => Err(StorageError::new(Problem::Corrupt, detail)),
                });
        copied.map_err(|error| {
            Box::new(Kept {
                project,
                error: StorageError::new(Problem::NotCreated, error.detail),
            })
        })
    }

    pub(crate) fn finish(&mut self, closing: Closing) -> Result<Project, Box<Kept>> {
        let Closing { mut project, batch } = closing;
        let saved = batch.map(|batch| {
            let written = self.write(batch);
            project.settle(written)
        });
        project.reset_in_flight();
        let problem = match saved {
            Some(Err(SaveProblem::Io(detail))) => Some(StorageError::new(Problem::Unsaved, detail)),
            Some(Err(SaveProblem::Fenced | SaveProblem::NotOwner)) => Some(StorageError::new(
                Problem::Fenced,
                "the edits were not saved",
            )),
            Some(Ok(_)) | None if project.role == Role::Fenced && project.is_dirty() => Some(
                StorageError::new(Problem::Fenced, "the edits were not saved"),
            ),
            Some(Ok(_)) | None => None,
        };
        match problem {
            Some(error) => Err(Box::new(Kept { project, error })),
            None => Ok(project),
        }
    }

    pub(crate) fn open_stored<T>(
        &mut self,
        id: &ProjectId,
        decode: impl FnOnce(&Contents) -> Result<T, Corrupt>,
    ) -> Result<Open<T>, StorageError> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .db()?;
        let Some(stored) = read_stored(&tx, id)? else {
            return Ok(Open::Removed);
        };
        let doc = match decode(&stored.contents) {
            Ok(doc) => doc,
            Err(Corrupt(detail)) => return Ok(Open::Corrupt(detail)),
        };
        let epoch = stored.epoch + 1;
        tx.execute(
            "UPDATE projects SET epoch = ?1 WHERE id = ?2",
            params![epoch, id.as_str()],
        )
        .db()?;
        remember_project(&tx, id).db()?;
        tx.commit().db()?;
        let project = Project::new(id.clone(), epoch, stored.seq, stored.contents.meta.view);
        Ok(Open::Opened(Opened { project, doc }))
    }

    pub(crate) fn create_stored<T>(
        &mut self,
        contents: Contents,
        decode: impl FnOnce(&Contents) -> Result<T, Corrupt>,
        demo: Option<Demo>,
    ) -> Result<Opened<T>, StorageError> {
        let doc = decode(&contents)
            .map_err(|Corrupt(detail)| StorageError::new(Problem::InstallRejected, detail))?;
        let id = ProjectId::make();
        let now = (self.wall)();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .db()?;
        insert_contents(&tx, &id, &contents, now).db()?;
        remember_project(&tx, &id).db()?;
        if let Some(demo) = demo {
            remember_demo(&tx, demo, &id).db()?;
        }
        tx.commit().db()?;
        let project = Project::new(id, 1, 1, contents.meta.view);
        Ok(Opened { project, doc })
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
                "INSERT INTO projects (id, epoch, seq, name, saved_at, count, view_x, view_y, view_zoom, meta)
                 SELECT ?1, 1, 1, name || ' copy', ?2, count, view_x, view_y, view_zoom, meta
                 FROM projects WHERE id = ?3",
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
}

pub(crate) fn not_created(kept: Option<Project>, error: StorageError) -> SwitchError {
    match kept {
        Some(project) => SwitchError::Kept(Box::new(Kept {
            project,
            error: StorageError::new(Problem::NotCreated, error.detail),
        })),
        None => SwitchError::Lost(error),
    }
}

fn lock_folder(root: &Path) -> Result<File, StorageError> {
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join(LOCK_FILE))
        .map_err(io_error)?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(TryLockError::WouldBlock) => Err(StorageError::new(
            Problem::InUse,
            format!("{} is locked by another process", root.display()),
        )),
        Err(TryLockError::Error(error)) => Err(io_error(error)),
    }
}

fn write_batch(conn: &mut Connection, batch: &Batch, now: i64) -> rusqlite::Result<Option<Saved>> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = batch.project.as_str();
    let head = tx
        .query_row(
            "SELECT epoch, seq FROM projects WHERE id = ?1",
            [id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()?;
    let Some((_, seq)) = head.filter(|&(epoch, _)| epoch == batch.epoch) else {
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
        for (key, data) in &batch.records {
            match data {
                Some(data) => {
                    upsert.execute(params![id, key.kind.get(), key.id, data])?;
                    written += 1;
                }
                None => removed += delete.execute(params![id, key.kind.get(), key.id])?,
            }
        }
    }
    if let Some(meta) = &batch.meta {
        tx.execute(
            "UPDATE projects SET name = ?1, count = ?2, view_x = ?3, view_y = ?4, view_zoom = ?5,
             meta = ?6, saved_at = ?7 WHERE id = ?8",
            params![
                meta.name,
                count_value(meta.count),
                meta.view.x,
                meta.view.y,
                meta.view.zoom,
                meta.data,
                now,
                id
            ],
        )?;
        tx.execute("DELETE FROM assets WHERE project = ?1", [id])?;
        write_assets(&tx, &batch.project, &meta.assets)?;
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

fn insert_contents(
    tx: &Transaction<'_>,
    id: &ProjectId,
    contents: &Contents,
    now: i64,
) -> rusqlite::Result<()> {
    let meta = &contents.meta;
    tx.execute(
        "INSERT INTO projects (id, epoch, seq, name, saved_at, count, view_x, view_y, view_zoom, meta)
         VALUES (?1, 1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            id.as_str(),
            meta.name,
            now,
            count_value(meta.count),
            meta.view.x,
            meta.view.y,
            meta.view.zoom,
            meta.data
        ],
    )?;
    write_assets(tx, id, &meta.assets)?;
    let mut insert =
        tx.prepare_cached("INSERT INTO records (project, kind, id, data) VALUES (?1, ?2, ?3, ?4)")?;
    for record in &contents.records {
        insert.execute(params![
            id.as_str(),
            record.key.kind.get(),
            record.key.id,
            record.data
        ])?;
    }
    Ok(())
}

fn read_stored(tx: &Transaction<'_>, id: &ProjectId) -> Result<Option<Stored>, StorageError> {
    let row = tx
        .query_row(
            "SELECT epoch, seq, name, count, view_x, view_y, view_zoom, meta FROM projects WHERE id = ?1",
            [id.as_str()],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    View {
                        x: row.get(4)?,
                        y: row.get(5)?,
                        zoom: row.get(6)?,
                    },
                    row.get::<_, Vec<u8>>(7)?,
                ))
            },
        )
        .optional()
        .db()?;
    let Some((epoch, seq, name, count, view, data)) = row else {
        return Ok(None);
    };
    let meta = Meta {
        name,
        count: stored_count(count)?,
        assets: read_assets(tx, id)?,
        view,
        data,
    };
    Ok(Some(Stored {
        epoch,
        seq: stored_count(seq)?,
        contents: Contents {
            meta,
            records: read_records(tx, id)?,
        },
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

fn open_database(path: &Path) -> Result<Connection, StorageError> {
    let mut conn = Connection::open(path).db()?;
    conn.busy_timeout(BUSY_TIMEOUT).db()?;
    conn.pragma_update(None, "journal_mode", "WAL").db()?;
    conn.pragma_update(None, "synchronous", "NORMAL").db()?;
    conn.pragma_update(None, "foreign_keys", "ON").db()?;
    migrate(&mut conn)?;
    Ok(conn)
}

fn migrate(conn: &mut Connection) -> Result<(), StorageError> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .db()?;
    let version: i64 = tx
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .db()?;
    if version > SCHEMA_VERSION {
        return Err(StorageError::new(
            Problem::Io,
            format!("database version {version} is newer than {SCHEMA_VERSION}"),
        ));
    }
    tx.execute_batch(SCHEMA).db()?;
    if version < 1 && !has_column(&tx, "projects", "view_x")? {
        tx.execute_batch(ADD_VIEW).db()?;
    }
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)
        .db()?;
    tx.commit().db()
}

fn has_column(tx: &Transaction, table: &str, column: &str) -> Result<bool, StorageError> {
    tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
        params![table, column],
        |row| row.get(0),
    )
    .db()
}
