use std::collections::HashSet;
use std::fmt;
use std::io::Cursor;
use std::thread::JoinHandle;

use crossbeam_channel::{Receiver, Sender, unbounded};
use image::{ImageError, ImageFormat, ImageReader, Limits};
use mappd_model::doc::ImageType;
use mappd_raster::{AssetProblem, Image, Load};

pub const IMAGE_KEEP: usize = 12;
pub const MAX_SIDE: u32 = 32_767;
pub const MAX_PIXELS: u64 = 268_435_456;
pub const MISSING_NOTICE: &str = "An image is missing from storage.";
pub const UNREADABLE_NOTICE: &str = "Could not read an image from storage.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AssetBytes {
    pub kind: ImageType,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Unreadable;

pub trait AssetSource: Send + 'static {
    fn load(&self, id: &str) -> Result<Option<AssetBytes>, Unreadable>;
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DecodeError {
    Unsupported(ImageType),
    TooLarge,
    Broken(String),
}

impl fmt::Display for DecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DecodeError::Unsupported(kind) => write!(f, "{kind:?} images do not decode to pixels"),
            DecodeError::TooLarge => f.write_str("image is too large to decode"),
            DecodeError::Broken(detail) => write!(f, "image is broken: {detail}"),
        }
    }
}

impl std::error::Error for DecodeError {}

pub fn notice(problem: AssetProblem) -> &'static str {
    match problem {
        AssetProblem::Missing => MISSING_NOTICE,
        AssetProblem::Unreadable => UNREADABLE_NOTICE,
    }
}

fn format_of(kind: ImageType) -> Option<ImageFormat> {
    match kind {
        ImageType::Png => Some(ImageFormat::Png),
        ImageType::Jpeg => Some(ImageFormat::Jpeg),
        ImageType::Gif => Some(ImageFormat::Gif),
        ImageType::Webp => Some(ImageFormat::WebP),
        ImageType::Svg => None,
    }
}

pub fn decode(asset: &AssetBytes) -> Result<Image, DecodeError> {
    let format = format_of(asset.kind).ok_or(DecodeError::Unsupported(asset.kind))?;
    let mut reader = ImageReader::with_format(Cursor::new(asset.bytes.as_slice()), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_PIXELS * 4);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|error| match error {
        ImageError::Limits(_) => DecodeError::TooLarge,
        other => DecodeError::Broken(other.to_string()),
    })?;
    let rgba = decoded.into_rgba8();
    Image::from_rgba(rgba.width(), rgba.height(), rgba.as_raw())
        .map_err(|e| DecodeError::Broken(format!("{e:?}")))
}

pub fn read_asset(source: &dyn AssetSource, id: &str) -> Result<Image, AssetProblem> {
    match source.load(id) {
        Ok(Some(asset)) => decode(&asset).map_err(|_| AssetProblem::Unreadable),
        Ok(None) => Err(AssetProblem::Missing),
        Err(Unreadable) => Err(AssetProblem::Unreadable),
    }
}

pub fn images_fit<'a>(assets: impl IntoIterator<Item = &'a str>, room: usize) -> bool {
    let mut seen = HashSet::new();
    for id in assets {
        if seen.insert(id) && seen.len() > room {
            return false;
        }
    }
    true
}

pub type Loaded = (Load, Result<Image, AssetProblem>);

pub struct Loader {
    requests: Option<Sender<Load>>,
    results: Receiver<Loaded>,
    waiting: usize,
    thread: Option<JoinHandle<()>>,
}

impl Loader {
    pub fn spawn(source: Box<dyn AssetSource>) -> Loader {
        let (requests, inbox) = unbounded::<Load>();
        let (results, outbox) = unbounded();
        let thread = std::thread::Builder::new()
            .name("mappd-stage-images".into())
            .spawn(move || {
                for load in inbox {
                    let outcome = read_asset(source.as_ref(), load.id.as_str());
                    if results.send((load, outcome)).is_err() {
                        return;
                    }
                }
            })
            .expect("spawn image loader thread");
        Loader {
            requests: Some(requests),
            results: outbox,
            waiting: 0,
            thread: Some(thread),
        }
    }

    pub fn request(&mut self, load: Load) {
        if let Some(requests) = &self.requests
            && requests.send(load).is_ok()
        {
            self.waiting += 1;
        }
    }

    pub fn take(&mut self) -> Vec<Loaded> {
        let out: Vec<Loaded> = self.results.try_iter().collect();
        self.waiting = self.waiting.saturating_sub(out.len());
        out
    }

    pub fn waiting(&self) -> usize {
        self.waiting
    }
}

impl Drop for Loader {
    fn drop(&mut self) {
        self.requests = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
