use std::collections::HashSet;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use rusqlite::{OptionalExtension, params};

use crate::error::{Db, StorageError, io_error};
use crate::ids::BlobHash;
use crate::store::Store;

pub const BLOB_GRACE: Duration = Duration::from_millis(600_000);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Blob {
    pub mime: String,
    pub bytes: Vec<u8>,
}

impl Store {
    pub fn put_blob(&mut self, bytes: &[u8], mime: &str) -> Result<BlobHash, StorageError> {
        let hash = BlobHash::of(bytes);
        let path = self.blob_path(&hash);
        if !path.exists() {
            write_atomic(&path, bytes)?;
        }
        let now = (self.wall)();
        self.conn
            .execute(
                "INSERT INTO blobs (hash, type, size, at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (hash) DO UPDATE SET at = excluded.at",
                params![
                    hash.as_str(),
                    mime,
                    i64::try_from(bytes.len()).unwrap_or(i64::MAX),
                    now
                ],
            )
            .db()?;
        Ok(hash)
    }

    pub fn get_blob(&self, hash: &BlobHash) -> Result<Option<Blob>, StorageError> {
        let mime: Option<String> = self
            .conn
            .query_row(
                "SELECT type FROM blobs WHERE hash = ?1",
                [hash.as_str()],
                |row| row.get(0),
            )
            .optional()
            .db()?;
        let Some(mime) = mime else {
            return Ok(None);
        };
        match std::fs::read(self.blob_path(hash)) {
            Ok(bytes) => Ok(Some(Blob { mime, bytes })),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(error) => Err(io_error(error)),
        }
    }

    pub fn collect_blobs(&mut self, live: &HashSet<BlobHash>) -> Result<usize, StorageError> {
        let now = (self.wall)();
        let grace = i64::try_from(BLOB_GRACE.as_millis()).unwrap_or(i64::MAX);
        let tx = self.conn.transaction().db()?;
        let unused: Vec<String> = {
            let mut select = tx
                .prepare("SELECT hash FROM blobs WHERE at <= ?1 AND hash NOT IN (SELECT hash FROM assets)")
                .db()?;
            let rows = select
                .query_map([now.saturating_sub(grace)], |row| row.get(0))
                .db()?;
            rows.collect::<rusqlite::Result<_>>().db()?
        };
        let doomed: Vec<String> = unused
            .into_iter()
            .filter(|hash| BlobHash::parse(hash).is_none_or(|hash| !live.contains(&hash)))
            .collect();
        {
            let mut delete = tx.prepare("DELETE FROM blobs WHERE hash = ?1").db()?;
            for hash in &doomed {
                delete.execute([hash]).db()?;
            }
        }
        tx.commit().db()?;
        for hash in &doomed {
            remove_quietly(&self.blobs.join(hash))?;
        }
        self.sweep_strays(now.saturating_sub(grace))?;
        Ok(doomed.len())
    }

    fn sweep_strays(&self, cutoff_ms: i64) -> Result<(), StorageError> {
        let cutoff =
            UNIX_EPOCH + Duration::from_millis(u64::try_from(cutoff_ms).unwrap_or_default());
        let known: HashSet<String> = {
            let mut select = self.conn.prepare("SELECT hash FROM blobs").db()?;
            let rows = select.query_map([], |row| row.get(0)).db()?;
            rows.collect::<rusqlite::Result<_>>().db()?
        };
        for entry in std::fs::read_dir(&self.blobs).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if known.contains(&name) {
                continue;
            }
            let modified = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .map_err(io_error)?;
            if modified <= cutoff {
                remove_quietly(&entry.path())?;
            }
        }
        Ok(())
    }

    fn blob_path(&self, hash: &BlobHash) -> PathBuf {
        self.blobs.join(hash.as_str())
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    let mut suffix = [0u8; 8];
    getrandom::fill(&mut suffix).expect("the system random source is available");
    let temp = path.with_extension(format!("{:016x}.tmp", u64::from_le_bytes(suffix)));
    let mut file = std::fs::File::create(&temp).map_err(io_error)?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(io_error)?;
    drop(file);
    if let Err(error) = std::fs::rename(&temp, path) {
        remove_quietly(&temp)?;
        if !path.exists() {
            return Err(io_error(error));
        }
    }
    Ok(())
}

fn remove_quietly(path: &Path) -> Result<(), StorageError> {
    match std::fs::remove_file(path) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(io_error(error)),
        _ => Ok(()),
    }
}
