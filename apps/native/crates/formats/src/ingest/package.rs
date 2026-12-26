use mappd_names::ingest::INGEST_LIMITS;

use super::WorkbookError;
use super::markup::binary;
use crate::zip::{ZipArchive, ZipEntry, ZipLimits, open_zip};

const LIMITS: ZipLimits = ZipLimits {
    file_bytes: INGEST_LIMITS.file_bytes as u64,
    entries: 100_000,
    entry_bytes: 536_870_912,
    total_bytes: 2_147_483_648,
};

pub(super) struct Package<'a> {
    zip: ZipArchive<'a>,
}

impl<'a> Package<'a> {
    pub(super) fn open(bytes: &'a [u8]) -> Result<Self, WorkbookError> {
        open_zip(bytes, LIMITS)
            .map(|zip| Self { zip })
            .map_err(|error| WorkbookError(error.detail))
    }

    fn entry(&self, path: &str) -> Option<&ZipEntry> {
        let wanted = path.to_lowercase().replace('\\', "/");
        self.zip
            .entries()
            .iter()
            .find(|entry| entry.name.to_lowercase().replace('\\', "/") == wanted)
    }

    pub(super) fn has(&self, path: &str) -> bool {
        self.entry(path).is_some()
    }

    pub(super) fn text(&self, path: &str) -> Result<Vec<u8>, WorkbookError> {
        let entry = self
            .entry(path)
            .ok_or_else(|| WorkbookError(format!("cannot find {path}")))?;
        self.zip
            .read(entry)
            .map(|bytes| binary(&bytes))
            .map_err(|error| WorkbookError(error.detail))
    }

    pub(super) fn try_text(&self, path: &str) -> Option<Vec<u8>> {
        self.text(path).ok()
    }
}
