use rusqlite::{Connection, OptionalExtension, params};

use crate::error::{Db, StorageError, SwitchError};
use crate::ids::ProjectId;
use crate::project::Closing;
use crate::records::{Contents, Corrupt, View};
use crate::store::{Open, Opened, Store, not_created};

const LAST_PROJECT: &str = "project";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Demo {
    StarryNight,
}

impl Demo {
    fn key(self) -> &'static str {
        match self {
            Demo::StarryNight => "demo:starry-night",
        }
    }
}

#[derive(Debug)]
pub struct Installed<T, E> {
    pub opened: Opened<T>,
    pub failed: Option<E>,
}

impl Store {
    pub fn last_project(&self) -> Result<Option<ProjectId>, StorageError> {
        Ok(read_key(&self.conn, LAST_PROJECT)?.and_then(|text| ProjectId::parse(&text)))
    }

    pub fn resume<T>(
        &mut self,
        current: Option<Closing>,
        preferred: Option<&ProjectId>,
        decode: impl FnMut(&Contents) -> Result<T, Corrupt>,
        blank: impl FnOnce(String) -> Contents,
    ) -> Result<Opened<T>, SwitchError> {
        if let Some(closing) = current {
            self.finish(closing)?;
        }
        Ok(self.resume_stored(preferred, decode, blank)?)
    }

    pub fn install_demo<T, E>(
        &mut self,
        current: Option<Closing>,
        demo: Demo,
        load: impl FnOnce() -> Result<Contents, E>,
        mut decode: impl FnMut(&Contents) -> Result<T, Corrupt>,
        blank: impl FnOnce(String) -> Contents,
    ) -> Result<Installed<T, E>, SwitchError> {
        let kept = current.map(|closing| self.finish(closing)).transpose()?;
        let saved = read_key(&self.conn, demo.key())?.and_then(|text| ProjectId::parse(&text));
        if let Some(id) = saved
            && let Open::Opened(opened) = self.open_stored(&id, &mut decode)?
        {
            return Ok(Installed {
                opened,
                failed: None,
            });
        }
        match load() {
            Ok(contents) => {
                let opened = self
                    .create_stored(contents, decode, Some(demo))
                    .map_err(|error| not_created(kept, error))?;
                Ok(Installed {
                    opened,
                    failed: None,
                })
            }
            Err(error) => Ok(Installed {
                opened: self.resume_stored(None, decode, blank)?,
                failed: Some(error),
            }),
        }
    }

    pub fn camera(&self, project: &ProjectId) -> Result<Option<View>, StorageError> {
        self.conn
            .query_row(
                "SELECT x, y, zoom FROM cameras WHERE project = ?1",
                [project.as_str()],
                |row| {
                    Ok(View {
                        x: row.get(0)?,
                        y: row.get(1)?,
                        zoom: row.get(2)?,
                    })
                },
            )
            .optional()
            .db()
    }

    pub fn set_camera(&mut self, project: &ProjectId, view: View) -> Result<(), StorageError> {
        self.conn
            .execute(
                "INSERT INTO cameras (project, x, y, zoom) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (project) DO UPDATE SET x = excluded.x, y = excluded.y, zoom = excluded.zoom",
                params![project.as_str(), view.x, view.y, view.zoom],
            )
            .db()?;
        Ok(())
    }

    fn resume_stored<T>(
        &mut self,
        preferred: Option<&ProjectId>,
        mut decode: impl FnMut(&Contents) -> Result<T, Corrupt>,
        blank: impl FnOnce(String) -> Contents,
    ) -> Result<Opened<T>, StorageError> {
        let target = match preferred {
            Some(id) => Some(id.clone()),
            None => self.last_project()?,
        };
        if let Some(id) = target
            && let Open::Opened(opened) = self.open_stored(&id, &mut decode)?
        {
            return Ok(opened);
        }
        if let Some(newest) = self.list()?.into_iter().next()
            && let Open::Opened(opened) = self.open_stored(&newest.project, &mut decode)?
        {
            return Ok(opened);
        }
        let name = self.untitled_name()?;
        self.create_stored(blank(name), decode, None)
    }
}

pub(crate) fn remember_project(conn: &Connection, project: &ProjectId) -> rusqlite::Result<()> {
    write_key(conn, LAST_PROJECT, project.as_str())
}

pub(crate) fn remember_demo(
    conn: &Connection,
    demo: Demo,
    project: &ProjectId,
) -> rusqlite::Result<()> {
    write_key(conn, demo.key(), project.as_str())
}

fn read_key(conn: &Connection, key: &str) -> Result<Option<String>, StorageError> {
    conn.query_row("SELECT value FROM workspace WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .optional()
    .db()
}

fn write_key(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO workspace (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}
