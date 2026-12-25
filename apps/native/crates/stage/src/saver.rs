use std::time::Duration;

use rune::prefs::Prefs;
use serde::{Deserialize, Serialize};

use crate::camera::{View, clamp_zoom};

pub const CAMERA_SAVE: Duration = Duration::from_millis(500);

pub fn camera_key(project: &str) -> String {
    format!("mappd:camera:{project}")
}

pub trait CameraStore {
    fn read(&self, key: &str) -> Option<String>;
    fn write(&mut self, key: &str, value: &str);
    fn forget(&mut self, key: &str);
}

impl CameraStore for Prefs {
    fn read(&self, key: &str) -> Option<String> {
        self.get::<String>(key)
    }

    fn write(&mut self, key: &str, value: &str) {
        if let Err(error) = self.set(key, value) {
            eprintln!("mappd: camera not saved: {error}");
        }
    }

    fn forget(&mut self, key: &str) {
        if let Err(error) = self.remove(key) {
            eprintln!("mappd: camera not forgotten: {error}");
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Saved {
    x: f64,
    y: f64,
    zoom: f64,
}

pub fn parse_camera(raw: &str) -> Option<View> {
    let Saved { x, y, zoom } = serde_json::from_str(raw).ok()?;
    (x.is_finite() && y.is_finite() && zoom.is_finite() && zoom > 0.0).then(|| View {
        x,
        y,
        zoom: clamp_zoom(zoom),
    })
}

pub fn read_camera(store: &dyn CameraStore, project: &str) -> Option<View> {
    parse_camera(&store.read(&camera_key(project))?)
}

pub fn write_camera(store: &mut dyn CameraStore, project: &str, view: View) {
    let saved = Saved {
        x: view.x,
        y: view.y,
        zoom: view.zoom,
    };
    if let Ok(text) = serde_json::to_string(&saved) {
        store.write(&camera_key(project), &text);
    }
}

pub fn forget_camera(store: &mut dyn CameraStore, project: &str) {
    store.forget(&camera_key(project));
}

#[derive(Clone, Debug, PartialEq)]
struct Pending {
    project: String,
    view: View,
}

#[derive(Debug, Default)]
pub struct CameraSaver {
    pending: Option<Pending>,
    due: Option<Duration>,
}

impl CameraSaver {
    pub fn new() -> CameraSaver {
        CameraSaver::default()
    }

    pub fn note(&mut self, store: &mut dyn CameraStore, project: &str, view: View, now: Duration) {
        if self.pending.as_ref().is_some_and(|p| p.project != project) {
            self.flush(store);
        }
        self.pending = Some(Pending {
            project: project.to_owned(),
            view,
        });
        if self.due.is_none() {
            self.due = Some(now + CAMERA_SAVE);
        }
    }

    pub fn due(&self) -> Option<Duration> {
        self.due
    }

    pub fn tick(&mut self, store: &mut dyn CameraStore, now: Duration) -> Option<Duration> {
        let due = self.due?;
        if now < due {
            return Some(due - now);
        }
        self.flush(store);
        None
    }

    pub fn flush(&mut self, store: &mut dyn CameraStore) {
        self.due = None;
        if let Some(Pending { project, view }) = self.pending.take() {
            write_camera(store, &project, view);
        }
    }
}
