use rusqlite::{Connection, OptionalExtension, params};

use crate::error::{Db, StorageError};
use crate::ids::ProjectId;
use crate::records::NewProject;
use crate::store::{Loaded, Store};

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
pub enum DemoOutcome<E> {
    Opened(Box<Loaded>),
    LoadFailed(E),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl Store {
    pub fn last_project(&self) -> Result<Option<ProjectId>, StorageError> {
        Ok(read_key(&self.conn, LAST_PROJECT)?.and_then(|text| ProjectId::parse(&text)))
    }

    pub fn resume(
        &mut self,
        preferred: Option<&ProjectId>,
    ) -> Result<Option<Loaded>, StorageError> {
        let target = match preferred {
            Some(id) => Some(id.clone()),
            None => self.last_project()?,
        };
        if let Some(id) = target
            && let Some(loaded) = self.open_project(&id)?
        {
            return Ok(Some(loaded));
        }
        match self.list()?.into_iter().next() {
            Some(newest) => self.open_project(&newest.project),
            None => Ok(None),
        }
    }

    pub fn install_demo<E>(
        &mut self,
        demo: Demo,
        load: impl FnOnce() -> Result<NewProject, E>,
    ) -> Result<DemoOutcome<E>, StorageError> {
        let saved = read_key(&self.conn, demo.key())?.and_then(|text| ProjectId::parse(&text));
        if let Some(id) = saved
            && let Some(loaded) = self.open_project(&id)?
        {
            return Ok(DemoOutcome::Opened(Box::new(loaded)));
        }
        let new = match load() {
            Ok(new) => new,
            Err(error) => return Ok(DemoOutcome::LoadFailed(error)),
        };
        let project = self.create(&new)?;
        write_key(&self.conn, demo.key(), project.id().as_str()).db()?;
        Ok(DemoOutcome::Opened(Box::new(Loaded {
            project,
            meta: new.meta,
            records: new.records,
        })))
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
}

pub(crate) fn remember_project(conn: &Connection, project: &ProjectId) -> rusqlite::Result<()> {
    write_key(conn, LAST_PROJECT, project.as_str())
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
