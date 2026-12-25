use std::collections::HashSet;

use rusqlite::params;

use crate::error::{Db, Problem, StorageError};
use crate::ids::ProjectId;
use crate::store::{Store, stored_count};

const UNTITLED: &str = "Untitled";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectSummary {
    pub project: ProjectId,
    pub name: String,
    pub saved_at: i64,
    pub count: u64,
}

impl Store {
    pub fn list(&self) -> Result<Vec<ProjectSummary>, StorageError> {
        let mut select = self
            .conn
            .prepare_cached(
                "SELECT id, name, saved_at, count FROM projects ORDER BY saved_at DESC, id ASC",
            )
            .db()?;
        let rows = select
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })
            .db()?;
        rows.map(|row| {
            let (id, name, saved_at, count) = row.db()?;
            let project = ProjectId::parse(&id).ok_or_else(|| {
                StorageError::new(Problem::Corrupt, format!("bad project id {id}"))
            })?;
            Ok(ProjectSummary {
                project,
                name,
                saved_at,
                count: stored_count(count)?,
            })
        })
        .collect()
    }

    pub fn rename(&mut self, project: &ProjectId, name: &str) -> Result<bool, StorageError> {
        let changed = self
            .conn
            .execute(
                "UPDATE projects SET name = ?1 WHERE id = ?2",
                params![name, project.as_str()],
            )
            .db()?;
        Ok(changed > 0)
    }

    pub fn delete(&mut self, project: &ProjectId) -> Result<(), StorageError> {
        self.conn
            .execute("DELETE FROM projects WHERE id = ?1", [project.as_str()])
            .db()?;
        Ok(())
    }

    pub fn untitled_name(&self) -> Result<String, StorageError> {
        let names: Vec<String> = self
            .list()?
            .into_iter()
            .map(|summary| summary.name)
            .collect();
        Ok(untitled_name(&names))
    }
}

fn untitled_name(names: &[String]) -> String {
    let taken: HashSet<&str> = names.iter().map(|name| name.trim()).collect();
    if !taken.contains(UNTITLED) {
        return UNTITLED.to_owned();
    }
    (2..)
        .map(|n| format!("{UNTITLED} {n}"))
        .find(|name| !taken.contains(name.as_str()))
        .expect("an unused number exists")
}
