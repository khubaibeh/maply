use std::time::Duration;

use kurbo::Point;
use mappd_model::doc::{Camera, Document, ImageType};
use mappd_model::engine::{EditError, Engine, Keep, Prepared};
use mappd_store::error::{Problem, StorageError};
use mappd_store::records::View;

pub const INSTALL_TRIES: usize = 4;
pub const INSTALL_SLICE: Duration = Duration::from_millis(8);

pub fn camera_view(camera: Camera) -> View {
    View {
        x: camera.pan.x,
        y: camera.pan.y,
        zoom: camera.zoom,
    }
}

pub fn view_camera(view: View) -> Camera {
    Camera {
        pan: Point::new(view.x, view.y),
        zoom: view.zoom,
    }
}

pub fn mime(kind: ImageType) -> &'static str {
    match kind {
        ImageType::Png => "image/png",
        ImageType::Jpeg => "image/jpeg",
        ImageType::Webp => "image/webp",
        ImageType::Gif => "image/gif",
        ImageType::Svg => "image/svg+xml",
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Working,
    Installed(u64),
    Failed(StorageError),
}

pub struct Install {
    document: Option<Document>,
    view: Option<View>,
    prepared: Option<Box<dyn Prepared>>,
    tries: usize,
}

fn rejected(detail: &str) -> Step {
    Step::Failed(StorageError::new(Problem::InstallRejected, detail))
}

impl Install {
    pub fn new(document: Document, view: Option<View>) -> Self {
        Self {
            document: Some(document),
            view,
            prepared: None,
            tries: 0,
        }
    }

    pub fn tries(&self) -> usize {
        self.tries
    }

    pub fn step(&mut self, engine: &mut dyn Engine, budget: Duration) -> Step {
        let mut prepared = match self.prepared.take() {
            Some(prepared) => prepared,
            None => {
                let Some(document) = self.next_document() else {
                    return rejected("busy");
                };
                self.tries += 1;
                engine.prepare(document, Keep::Fresh)
            }
        };
        if !prepared.step(budget) {
            self.prepared = Some(prepared);
            return Step::Working;
        }
        match engine.install(prepared) {
            Ok(generation) => {
                if let Some(view) = self.view {
                    engine.move_camera(view_camera(view));
                }
                self.document = None;
                Step::Installed(generation)
            }
            Err(EditError::Closed) => rejected("closed"),
            Err(EditError::Busy) => rejected("busy"),
            Err(_) if self.tries < INSTALL_TRIES => Step::Working,
            Err(_) => rejected("busy"),
        }
    }

    pub fn run(mut self, engine: &mut dyn Engine, budget: Duration) -> Result<u64, StorageError> {
        loop {
            match self.step(engine, budget) {
                Step::Working => continue,
                Step::Installed(generation) => return Ok(generation),
                Step::Failed(error) => return Err(error),
            }
        }
    }

    fn next_document(&mut self) -> Option<Document> {
        if self.tries + 1 < INSTALL_TRIES {
            self.document.clone()
        } else {
            self.document.take()
        }
    }
}

pub fn install(
    engine: &mut dyn Engine,
    document: Document,
    view: Option<View>,
) -> Result<u64, StorageError> {
    Install::new(document, view).run(engine, INSTALL_SLICE)
}
