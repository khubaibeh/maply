use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::Instant;

use mappd_model::doc::{Document, Element};
use mappd_model::engine::{Engine, Stamp};
use mappd_store::catalog::ProjectSummary;
use mappd_store::error::{Problem, SaveProblem, StorageError, SwitchError};
use mappd_store::ids::ProjectId;
use mappd_store::project::{Closing, Flush, Gesture, Project, Saved, Written};
use mappd_store::records::{RecordKey, View};
use mappd_store::store::{Opened, Store};
use mappd_store::worker::{Pending, Worker};
use mappd_transfer::shape::KeepModes;

use crate::codec::{DocumentSource, Loaded, element_key, grid_keys};
use crate::install::camera_view;
use crate::workspace::{Fresh, Picks, pick};

#[derive(Debug, Clone, PartialEq)]
pub struct OpenedProject {
    pub project: ProjectId,
    pub document: Document,
    pub view: Option<View>,
    pub notice: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum OpenEvent {
    Opened(OpenedProject),
    Failed(StorageError),
    Kept(StorageError),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveEvent {
    Saved(Saved),
    Failed(SaveProblem),
    NotOwner,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlushStart {
    Clean,
    Writing,
    NotOwner,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Request {
    Pick(Option<Fresh>, Option<ProjectId>),
}

type Picked = Result<Opened<Loaded>, SwitchError>;
type Listed = Result<Vec<ProjectSummary>, StorageError>;

enum Storage {
    Opening(Receiver<Result<Worker, StorageError>>),
    Ready(Worker),
    Failed(StorageError),
}

struct Bound {
    project: Project,
    generation: Option<u64>,
    seen: u64,
    last: Document,
    view: View,
}

impl Bound {
    fn catch_up(&mut self, engine: &dyn Engine, now: Instant) -> Document {
        let revision = engine.stamp().revision;
        if revision != self.seen {
            self.seen = revision;
            self.project.mark_meta(now);
        }
        let snapshot = engine.snapshot();
        self.project
            .mark_many(changed_keys(&self.last, &snapshot), now);
        snapshot
    }
}

pub struct Session {
    storage: Storage,
    starry: &'static [u8],
    clock: fn() -> i64,
    open: Option<Bound>,
    waiting: Option<Request>,
    job: Option<Pending<Picked>>,
    writing: Option<Pending<Written>>,
    listing: Option<Pending<Listed>>,
    catalog: Listed,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

fn closed() -> StorageError {
    StorageError::new(Problem::Io, "the store is not open")
}

fn changed_keys(last: &Document, next: &Document) -> Vec<RecordKey> {
    let before: HashMap<&str, &Element> = last
        .elements
        .iter()
        .map(|element| (element.id.0.as_str(), element))
        .collect();
    let mut keys: Vec<RecordKey> = next
        .elements
        .iter()
        .filter(|element| before.get(element.id.0.as_str()) != Some(element))
        .map(|element| element_key(&element.id))
        .collect();
    let after: HashMap<&str, &Element> = next
        .elements
        .iter()
        .map(|element| (element.id.0.as_str(), element))
        .collect();
    keys.extend(
        last.elements
            .iter()
            .filter(|element| !after.contains_key(element.id.0.as_str()))
            .map(|element| element_key(&element.id)),
    );
    if last.grid != next.grid {
        keys.extend(grid_keys(last.grid.rows.len(), next.grid.rows.len()));
    }
    keys
}

impl Session {
    pub fn start(root: PathBuf, starry: &'static [u8]) -> Session {
        let (reply, opened) = mpsc::channel();
        std::thread::Builder::new()
            .name("mappd-store-open".to_owned())
            .spawn(move || {
                let _ = reply.send(Store::open(&root).map(Worker::spawn));
            })
            .expect("the store opener starts");
        Session::with(Storage::Opening(opened), starry)
    }

    pub fn from_store(store: Store, starry: &'static [u8]) -> Session {
        Session::with(Storage::Ready(Worker::spawn(store)), starry)
    }

    fn with(storage: Storage, starry: &'static [u8]) -> Session {
        Session {
            storage,
            starry,
            clock: now_ms,
            open: None,
            waiting: None,
            job: None,
            writing: None,
            listing: None,
            catalog: Ok(Vec::new()),
        }
    }

    pub fn open_id(&self) -> Option<&ProjectId> {
        self.open.as_ref().map(|bound| bound.project.id())
    }

    pub fn is_busy(&self) -> bool {
        self.job.is_some() || self.waiting.is_some()
    }

    pub fn is_saving(&self) -> bool {
        self.writing.is_some()
    }

    pub fn is_dirty(&self) -> bool {
        self.open
            .as_ref()
            .is_some_and(|bound| bound.project.is_dirty())
    }

    pub fn store_problem(&self) -> Option<&StorageError> {
        match &self.storage {
            Storage::Failed(error) => Some(error),
            _ => None,
        }
    }

    pub fn projects(&self) -> Result<Vec<ProjectSummary>, StorageError> {
        self.catalog.clone()
    }

    pub fn boot(&mut self, engine: &dyn Engine, now: Instant) {
        self.request(engine, now, Request::Pick(None, None));
    }

    pub fn open(&mut self, engine: &dyn Engine, now: Instant, project: ProjectId) {
        self.request(engine, now, Request::Pick(None, Some(project)));
    }

    pub fn new_project(&mut self, engine: &dyn Engine, now: Instant, fresh: Fresh) {
        self.request(engine, now, Request::Pick(Some(fresh), None));
    }

    pub fn reopen_after_delete(&mut self, engine: &dyn Engine, now: Instant) {
        self.request(engine, now, Request::Pick(None, None));
    }

    fn request(&mut self, engine: &dyn Engine, now: Instant, request: Request) {
        if self.job.is_some() {
            return;
        }
        self.waiting = Some(request);
        self.start_job(engine, now);
    }

    fn closing(&mut self, engine: &dyn Engine, now: Instant) -> Option<Closing> {
        let mut bound = self.open.take()?;
        self.writing = None;
        if bound.generation != Some(engine.stamp().generation) {
            let source = DocumentSource::new(&bound.last, bound.view);
            return Some(bound.project.closing(&source, bound.view, now));
        }
        let snapshot = bound.catch_up(engine, now);
        let view = camera_view(engine.camera());
        let source = DocumentSource::new(&snapshot, view);
        Some(bound.project.closing(&source, view, now))
    }

    fn start_job(&mut self, engine: &dyn Engine, now: Instant) {
        if self.job.is_some() || !self.ready() {
            return;
        }
        let Some(Request::Pick(fresh, project)) = self.waiting.take() else {
            return;
        };
        let current = self.closing(engine, now);
        let starry = self.starry;
        let now_ms = (self.clock)();
        let Storage::Ready(worker) = &self.storage else {
            return;
        };
        self.job = Some(worker.run(move |store| {
            let picks = Picks {
                repairer: &KeepModes,
                now_ms,
                starry,
            };
            pick(store, current, fresh, project.as_ref(), &picks)
        }));
    }

    fn ready(&mut self) -> bool {
        if let Storage::Opening(opened) = &self.storage {
            match opened.try_recv() {
                Ok(Ok(worker)) => {
                    self.storage = Storage::Ready(worker);
                    self.refresh_projects();
                }
                Ok(Err(error)) => self.storage = Storage::Failed(error),
                Err(TryRecvError::Empty) => {}
                Err(TryRecvError::Disconnected) => self.storage = Storage::Failed(closed()),
            }
        }
        matches!(self.storage, Storage::Ready(_))
    }

    pub fn refresh_projects(&mut self) {
        if let Storage::Ready(worker) = &self.storage {
            self.listing = Some(worker.run(|store| store.list()));
        }
    }

    pub fn poll(&mut self, engine: &dyn Engine, now: Instant) -> Option<OpenEvent> {
        if let Some(listing) = &self.listing
            && let Some(listed) = listing.try_take()
        {
            self.catalog = listed;
            self.listing = None;
        }
        if !self.ready() {
            if let Storage::Failed(error) = &self.storage
                && self.waiting.take().is_some()
            {
                return Some(OpenEvent::Failed(error.clone()));
            }
            return None;
        }
        if self.job.is_none() {
            self.start_job(engine, now);
        }
        let picked = self.job.as_ref()?.try_take()?;
        self.job = None;
        self.refresh_projects();
        match picked {
            Ok(opened) => {
                let notice = opened.doc.notice();
                let project = opened.project.id().clone();
                let Loaded { document, view, .. } = opened.doc;
                self.open = Some(Bound {
                    project: opened.project,
                    generation: None,
                    seen: 0,
                    last: document.clone(),
                    view: view.unwrap_or(crate::workspace::HOME),
                });
                Some(OpenEvent::Opened(OpenedProject {
                    project,
                    document,
                    view,
                    notice,
                }))
            }
            Err(SwitchError::Kept(kept)) => {
                let kept = *kept;
                self.open = Some(Bound {
                    project: kept.project,
                    generation: None,
                    seen: 0,
                    last: engine.snapshot(),
                    view: camera_view(engine.camera()),
                });
                self.opened(engine);
                Some(OpenEvent::Kept(kept.error))
            }
            Err(SwitchError::Lost(error)) => Some(OpenEvent::Failed(error)),
        }
    }

    pub fn opened(&mut self, engine: &dyn Engine) {
        let Stamp {
            generation,
            revision,
        } = engine.stamp();
        if let Some(bound) = &mut self.open {
            bound.generation = Some(generation);
            bound.seen = revision;
        }
    }

    pub fn tick(
        &mut self,
        engine: &dyn Engine,
        now: Instant,
        gesture: Gesture,
    ) -> Option<SaveEvent> {
        let event = self.settle();
        let bound = self.open.as_mut()?;
        let stamp = engine.stamp();
        if bound.generation != Some(stamp.generation) {
            return event;
        }
        if stamp.revision != bound.seen {
            bound.seen = stamp.revision;
            bound.project.mark_meta(now);
        }
        let view = camera_view(engine.camera());
        if view != bound.view {
            bound.view = view;
            bound.project.mark_meta(now);
        }
        if event.is_none() && self.writing.is_none() && bound.project.due(now, gesture) {
            self.save(engine, now);
        }
        event
    }

    fn settle(&mut self) -> Option<SaveEvent> {
        let written = self.writing.as_ref()?.try_take()?;
        self.writing = None;
        let bound = self.open.as_mut()?;
        let event = match bound.project.settle(written) {
            Ok(saved) => SaveEvent::Saved(saved),
            Err(SaveProblem::NotOwner) => SaveEvent::NotOwner,
            Err(problem) => SaveEvent::Failed(problem),
        };
        self.refresh_projects();
        Some(event)
    }

    fn save(&mut self, engine: &dyn Engine, now: Instant) {
        let Some(bound) = self.open.as_mut() else {
            return;
        };
        let snapshot = bound.catch_up(engine, now);
        let source = DocumentSource::new(&snapshot, bound.view);
        let batch = bound.project.freeze(&source);
        bound.last = snapshot;
        if let (Some(batch), Storage::Ready(worker)) = (batch, &self.storage) {
            self.writing = Some(worker.write(batch));
        }
    }

    pub fn flush(&mut self, engine: &dyn Engine, now: Instant) -> FlushStart {
        let Some(bound) = self.open.as_mut() else {
            return FlushStart::Closed;
        };
        if self.writing.is_some() {
            return FlushStart::Writing;
        }
        let snapshot = bound.catch_up(engine, now);
        let view = camera_view(engine.camera());
        bound.view = view;
        let source = DocumentSource::new(&snapshot, view);
        let flushed = bound.project.flush(&source, view, now);
        bound.last = snapshot;
        match (flushed, &self.storage) {
            (Flush::Write(batch), Storage::Ready(worker)) => {
                self.writing = Some(worker.write(batch));
                FlushStart::Writing
            }
            (Flush::Write(_), _) => FlushStart::Closed,
            (Flush::Clean(_), _) => FlushStart::Clean,
            (Flush::NotOwner, _) => FlushStart::NotOwner,
        }
    }

    pub fn close(&mut self, engine: &dyn Engine, now: Instant) -> Result<(), StorageError> {
        if let Some(writing) = self.writing.take() {
            let written = writing.wait();
            if let Some(bound) = self.open.as_mut() {
                let _ = bound.project.settle(written);
            }
        }
        let Some(closing) = self.closing(engine, now) else {
            return Ok(());
        };
        let Storage::Ready(worker) = &self.storage else {
            return Err(closed());
        };
        worker
            .run(move |store| store.close(closing).map_err(|kept| kept.error))
            .wait()
    }

    pub fn rename(&mut self, project: &ProjectId, name: &str) -> bool {
        let Storage::Ready(worker) = &self.storage else {
            return false;
        };
        let (id, name) = (project.clone(), name.to_owned());
        let renamed = worker
            .run(move |store| store.rename(&id, &name))
            .wait()
            .unwrap_or(false);
        self.refresh_projects();
        renamed
    }

    pub fn delete(&mut self, project: &ProjectId) -> bool {
        let Storage::Ready(worker) = &self.storage else {
            return false;
        };
        if self.open_id() == Some(project) {
            self.open = None;
            self.writing = None;
        }
        let id = project.clone();
        let deleted = worker.run(move |store| store.delete(&id)).wait().is_ok();
        self.refresh_projects();
        deleted
    }
}
