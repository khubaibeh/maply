use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use crate::item::AssetId;

#[derive(Clone, Debug)]
pub struct Image(Arc<tiny_skia::Pixmap>);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImageError {
    Empty,
    WrongLength { expected: usize, actual: usize },
}

impl std::fmt::Display for ImageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ImageError::Empty => write!(f, "image has no pixels"),
            ImageError::WrongLength { expected, actual } => {
                write!(f, "image needs {expected} bytes, got {actual}")
            }
        }
    }
}

impl std::error::Error for ImageError {}

impl Image {
    pub fn from_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<Self, ImageError> {
        let expected = width as usize * height as usize * 4;
        if rgba.len() != expected {
            return Err(ImageError::WrongLength {
                expected,
                actual: rgba.len(),
            });
        }
        let mut pixmap = tiny_skia::Pixmap::new(width, height).ok_or(ImageError::Empty)?;
        for (out, px) in pixmap.pixels_mut().iter_mut().zip(rgba.as_chunks::<4>().0) {
            *out = tiny_skia::ColorU8::from_rgba(px[0], px[1], px[2], px[3]).premultiply();
        }
        Ok(Self(Arc::new(pixmap)))
    }

    pub fn width(&self) -> u32 {
        self.0.width()
    }

    pub fn height(&self) -> u32 {
        self.0.height()
    }

    pub(crate) fn pixmap(&self) -> &tiny_skia::Pixmap {
        &self.0
    }
}

#[derive(Clone, Debug, Default)]
pub struct Assets {
    images: HashMap<AssetId, Image>,
}

impl Assets {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn put(&mut self, id: AssetId, image: Image) {
        self.images.insert(id, image);
    }

    pub fn get(&self, id: &AssetId) -> Option<&Image> {
        self.images.get(id)
    }

    pub fn clear(&mut self) {
        self.images.clear();
    }
}

pub const ASSET_RETRY: Duration = Duration::from_millis(5000);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AssetProblem {
    Missing,
    Unreadable,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Load {
    pub id: AssetId,
    epoch: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Settled {
    Deliver(AssetId),
    Report(AssetId, AssetProblem),
    Quiet,
}

#[derive(Debug, Default)]
pub struct AssetFeed {
    sent: HashSet<AssetId>,
    loading: HashSet<AssetId>,
    failed_at: HashMap<AssetId, Duration>,
    epoch: u64,
}

impl AssetFeed {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn sync<'a>(
        &mut self,
        ids: impl IntoIterator<Item = &'a AssetId>,
        now: Duration,
    ) -> Vec<Load> {
        let mut loads = Vec::new();
        for id in ids {
            if self.sent.contains(id) || self.loading.contains(id) {
                continue;
            }
            if self
                .failed_at
                .get(id)
                .is_some_and(|&at| now.saturating_sub(at) < ASSET_RETRY)
            {
                continue;
            }
            self.loading.insert(id.clone());
            loads.push(Load {
                id: id.clone(),
                epoch: self.epoch,
            });
        }
        loads
    }

    pub fn forget(&mut self) {
        self.epoch += 1;
        self.sent.clear();
        self.loading.clear();
    }

    pub fn settle(
        &mut self,
        load: Load,
        outcome: Result<(), AssetProblem>,
        now: Duration,
    ) -> Settled {
        if load.epoch != self.epoch {
            return Settled::Quiet;
        }
        self.loading.remove(&load.id);
        match outcome {
            Ok(()) => {
                self.failed_at.remove(&load.id);
                self.sent.insert(load.id.clone());
                Settled::Deliver(load.id)
            }
            Err(problem) => {
                let first = self.failed_at.insert(load.id.clone(), now).is_none();
                if first {
                    Settled::Report(load.id, problem)
                } else {
                    Settled::Quiet
                }
            }
        }
    }
}
