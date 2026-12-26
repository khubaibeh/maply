use std::cell::Cell;

use mappd_demos::{make_elements, starry_night};
use mappd_model::doc::{Canvas, Document, Frame, NameGrid};
use mappd_store::error::{DEMO_FAILED_TEXT, Kept, StorageError, SwitchError};
use mappd_store::ids::{BlobHash, ProjectId};
use mappd_store::project::Closing;
use mappd_store::records::View;
use mappd_store::store::{Opened, Store};
use mappd_store::workspace::Demo;
use mappd_transfer::images::{StoredImage, mime};
use mappd_transfer::project::ParsedProject;
use mappd_transfer::shape::ModeRepair;

use crate::codec::{Loaded, decode, encode};
use crate::install::camera_view;
use crate::notice::load_notes;
use mappd_model::text::grouped;

pub const DEMO_COUNT: usize = 50_000;
pub const DEMO_SPAN: f64 = 10_000.0;
pub const HOME: View = View {
    x: 0.0,
    y: 0.0,
    zoom: 1.0,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fresh {
    Blank,
    Demo,
    Copy,
    StarryNight,
}

pub struct Picks<'a> {
    pub repairer: &'a dyn ModeRepair,
    pub now_ms: i64,
    pub starry: &'a [u8],
}

pub fn demo_name(count: usize) -> String {
    format!("Demo {}", grouped(count))
}

pub fn blank_document(name: String) -> Document {
    Document {
        name,
        ..Document::new_untitled()
    }
}

pub fn demo_document(count: usize, now_ms: i64) -> Document {
    let standard = Canvas::standard();
    Document {
        name: demo_name(count),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, DEMO_SPAN, DEMO_SPAN),
            color: standard.color,
        },
        grid: NameGrid::standard(),
        elements: make_elements(count, now_ms.rem_euclid(1000) as u32, DEMO_SPAN),
    }
}

fn fresh(mut opened: Opened<Loaded>) -> Opened<Loaded> {
    opened.doc.view = None;
    opened
}

fn lost(store: &mut Store, current: Option<Closing>, error: StorageError) -> SwitchError {
    match current.map(|closing| store.close(closing)) {
        Some(Err(kept)) => SwitchError::Kept(kept),
        _ => SwitchError::Lost(error),
    }
}

pub fn pick(
    store: &mut Store,
    current: Option<Closing>,
    choice: Option<Fresh>,
    project: Option<&ProjectId>,
    picks: &Picks,
) -> Result<Opened<Loaded>, SwitchError> {
    let decoder = |contents: &_| decode(contents, picks.repairer);
    match choice {
        Some(Fresh::Blank) => {
            let name = match store.untitled_name() {
                Ok(name) => name,
                Err(error) => return Err(lost(store, current, error)),
            };
            let contents = encode(&blank_document(name), HOME);
            store.create(current, contents, decoder).map(fresh)
        }
        Some(Fresh::Demo) => {
            let contents = encode(&demo_document(DEMO_COUNT, picks.now_ms), HOME);
            store.create(current, contents, decoder).map(fresh)
        }
        Some(Fresh::Copy) => match current {
            Some(closing) => store.duplicate(closing, decoder).map_err(SwitchError::Kept),
            None => store.resume(None, project, decoder, blank_contents),
        },
        Some(Fresh::StarryNight) => {
            let made = Cell::new(false);
            let installed = store.install_demo(
                current,
                Demo::StarryNight,
                || {
                    let document = starry_night(picks.starry)?;
                    made.set(true);
                    Ok::<_, mappd_model::wire::demo::DemoError>(encode(&document, HOME))
                },
                decoder,
                blank_contents,
            )?;
            let mut opened = installed.opened;
            if made.get() {
                opened.doc.view = None;
            }
            if installed.failed.is_some() {
                opened.doc.notes.push(DEMO_FAILED_TEXT.to_owned());
            }
            Ok(opened)
        }
        None => store.resume(current, project, decoder, blank_contents),
    }
}

fn blank_contents(name: String) -> mappd_store::records::Contents {
    encode(&blank_document(name), HOME)
}

pub fn store_images(
    store: &mut Store,
    images: &[StoredImage],
) -> Result<Vec<BlobHash>, StorageError> {
    images
        .iter()
        .map(|image| store.put_blob(&image.bytes, mime(image.kind)))
        .collect()
}

pub fn adopt(
    store: &mut Store,
    current: impl FnOnce() -> Option<Closing>,
    parsed: ParsedProject,
    repairer: &dyn ModeRepair,
) -> Result<Opened<Loaded>, SwitchError> {
    if let Err(error) = store_images(store, &parsed.images) {
        return Err(lost(store, current(), error));
    }
    let view = parsed.camera.map(camera_view);
    let contents = encode(&parsed.document, view.unwrap_or(HOME));
    let mut opened = store.create(current(), contents, |contents: &_| {
        decode(contents, repairer)
    })?;
    opened.doc.view = view;
    opened.doc.repaired += parsed.repaired;
    opened.doc.notes = load_notes(parsed.named, &parsed.grid_notices)
        .into_iter()
        .chain(std::mem::take(&mut opened.doc.notes))
        .collect();
    if let Some(view) = view
        && let Err(error) = store.set_camera(opened.project.id(), view)
    {
        return Err(SwitchError::Kept(Box::new(Kept {
            project: opened.project,
            error,
        })));
    }
    Ok(opened)
}
