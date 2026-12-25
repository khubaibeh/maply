use std::cell::Cell;
use std::collections::HashSet;
use std::sync::Arc;

use kurbo::Point;
use mappd_model::doc::{Camera, Canvas, Element, ElementId, Shape};

use crate::access::{Access, EditError, InvalidReason, Mode, Need};
use crate::change::{ChangeSet, Direction, ElementChange};
use crate::document::{Document, RemotePatch};
use crate::history::{History, PAYLOAD_LIMIT, Record, measure};
use crate::prepare::{Keep, Prepare, Prepared, Source};
use crate::projections::{
    AccessSlice, CameraSlice, DocSlice, GridSlice, HoverSlice, Projections, Resources, ResourcesSlice, RowFilter,
    RowList, RowWindow, SelectionSlice, SummarySlice, versioned,
};
use crate::session::{SelectIntent, Selection, Session};
use crate::stats::Stats;
use crate::topics::Topics;

pub type Confine = fn(ChangeSet, &Canvas) -> ChangeSet;

pub struct Ids {
    base: String,
    next: Cell<u64>,
}

impl Ids {
    pub fn new(base: impl Into<String>) -> Ids {
        Ids {
            base: base.into(),
            next: Cell::new(0),
        }
    }

    pub fn next(&self) -> ElementId {
        let n = self.next.get();
        self.next.set(n + 1);
        ElementId(format!("{}{}", self.base, base36(n)))
    }
}

fn base36(mut n: u64) -> String {
    let mut digits = Vec::new();
    loop {
        digits.push(char::from_digit((n % 36) as u32, 36).unwrap_or('0'));
        n /= 36;
        if n == 0 {
            break;
        }
    }
    digits.iter().rev().collect()
}

pub struct Options {
    pub ids: Ids,
    pub confine: Option<Confine>,
}

pub struct Context<'a> {
    pub document: &'a Document,
    pub selection: &'a Arc<Selection>,
    ids: &'a Ids,
}

impl Context<'_> {
    pub fn new_id(&self) -> ElementId {
        self.ids.next()
    }
}

#[derive(Clone, Debug)]
pub struct EditPlan {
    pub change_set: ChangeSet,
    pub selection_after: Option<SelectIntent>,
    pub coalesce: Option<String>,
}

impl EditPlan {
    pub fn new(change_set: ChangeSet) -> EditPlan {
        EditPlan {
            change_set,
            selection_after: None,
            coalesce: None,
        }
    }
}

#[derive(Clone, Debug)]
pub enum Planned {
    Plan(Box<EditPlan>),
    Unchanged,
}

#[derive(Clone, Debug)]
pub struct Commit {
    pub generation: u64,
    pub revision: u64,
    pub change_set: Arc<ChangeSet>,
    pub direction: Direction,
    pub selection: Arc<Selection>,
    pub invalidated: Topics,
}

#[derive(Clone, Debug)]
pub enum Ran {
    Applied(Commit),
    Unchanged,
}

#[derive(Clone, Debug)]
pub enum SceneChange {
    Commit(Commit),
    Remote { revision: u64, change_set: Arc<ChangeSet> },
    Load { generation: u64 },
}

fn row_fields(a: &Element, b: &Element) -> bool {
    let (x, y) = (a.shape.base(), b.shape.base());
    x.name != y.name || x.visible != y.visible || x.locked != y.locked || a.order_key != b.order_key || bindable(a) != bindable(b)
}

fn bindable(element: &Element) -> bool {
    match &element.shape {
        Shape::Rect(s) => s.bindable,
        Shape::Circle(s) => s.bindable,
        Shape::Path(s) => s.bindable,
        Shape::Text(_) | Shape::Image(_) => false,
    }
}

fn asset_of(element: &Element) -> Option<&str> {
    match &element.shape {
        Shape::Image(image) => image.asset_id.as_deref(),
        _ => None,
    }
}

pub struct Engine {
    access: Access,
    document: Document,
    history: History,
    session: Session,
    camera: Camera,
    resources: Resources,
    snap: bool,
    projections: Projections,
    stats: Stats,
    rows_revision: u64,
    pending: Topics,
    scene: Vec<SceneChange>,
    ids: Ids,
    confine: Option<Confine>,
}

impl Engine {
    pub fn new(options: Options) -> Engine {
        Engine {
            access: Access::new(),
            document: Document::default(),
            history: History::default(),
            session: Session::new(),
            camera: Camera {
                pan: Point::ZERO,
                zoom: 1.0,
            },
            resources: Resources::default(),
            snap: true,
            projections: Projections::default(),
            stats: Stats::default(),
            rows_revision: 0,
            pending: Topics::NONE,
            scene: Vec::new(),
            ids: options.ids,
            confine: options.confine,
        }
    }

    pub fn mode(&self) -> Mode {
        self.access.mode()
    }

    pub fn snap_on(&self) -> bool {
        self.snap
    }

    pub fn document(&self) -> &Document {
        &self.document
    }

    pub fn history(&self) -> &History {
        &self.history
    }

    pub fn selection(&self) -> &Arc<Selection> {
        self.session.selection()
    }

    pub fn anchor(&self) -> Option<&ElementId> {
        self.session.anchor()
    }

    pub fn hovered(&self) -> Option<&ElementId> {
        self.session.hovered()
    }

    pub fn camera(&self) -> Camera {
        self.camera
    }

    pub fn document_assets(&self) -> HashSet<&str> {
        self.document.elements().filter_map(|e| asset_of(e)).collect()
    }

    pub fn live_assets(&self) -> HashSet<&str> {
        let mut live = self.document_assets();
        live.extend(self.history.pinned_assets());
        live
    }

    pub fn pending(&self) -> Topics {
        self.pending
    }

    pub fn take_topics(&mut self) -> Topics {
        std::mem::take(&mut self.pending)
    }

    pub fn take_scene(&mut self) -> Vec<SceneChange> {
        std::mem::take(&mut self.scene)
    }

    fn mark(&mut self, topics: Topics) {
        if topics.is_empty() || self.access.mode() == Mode::Closed {
            return;
        }
        self.pending |= topics;
        self.projections.invalidate(topics);
    }

    pub fn run(&mut self, command: impl FnOnce(&Context) -> Result<Planned, EditError>) -> Result<Ran, EditError> {
        self.access.check(Need::Edit)?;
        let context = Context {
            document: &self.document,
            selection: self.session.selection(),
            ids: &self.ids,
        };
        match command(&context)? {
            Planned::Unchanged => Ok(Ran::Unchanged),
            Planned::Plan(plan) => self.commit_plan(*plan),
        }
    }

    fn verify(&self, change_set: &ChangeSet) -> Result<(), EditError> {
        for change in &change_set.elements {
            match change {
                ElementChange::Add(after) if self.document.contains(&after.id) => {
                    return Err(EditError::Invalid(InvalidReason::Duplicate(after.id.clone())));
                }
                ElementChange::Add(_) => {}
                ElementChange::Remove(before) | ElementChange::Update { before, .. } => {
                    if !self.document.get(&before.id).is_some_and(|now| Arc::ptr_eq(now, before)) {
                        return Err(EditError::Stale);
                    }
                }
            }
        }
        Ok(())
    }

    fn commit_plan(&mut self, plan: EditPlan) -> Result<Ran, EditError> {
        let change_set = match self.confine {
            Some(confine) => confine(plan.change_set, self.document.canvas()),
            None => plan.change_set,
        };
        if change_set.is_empty() {
            if let Some(intent) = plan.selection_after {
                self.change_selection(intent);
            }
            return Ok(Ran::Unchanged);
        }
        self.verify(&change_set)?;
        let measured = measure(&change_set);
        if measured.largest_payload > PAYLOAD_LIMIT {
            return Err(EditError::Invalid(InvalidReason::Payload(measured.largest_payload)));
        }
        let selection_before = Arc::clone(self.session.selection());
        let change_set = Arc::new(change_set);
        let mut invalidated = self.apply(&change_set, Direction::Forward);
        if let Some(intent) = plan.selection_after {
            let next = self.session.resolve(intent, &self.document);
            invalidated |= self.session.replace(next);
        }
        self.history.record(
            Record {
                label: change_set.label.clone(),
                change_set: Arc::clone(&change_set),
                selection_before,
                selection_after: Arc::clone(self.session.selection()),
                coalesce: plan.coalesce,
            },
            measured,
        );
        Ok(Ran::Applied(self.publish(change_set, Direction::Forward, invalidated)))
    }

    fn apply(&mut self, change_set: &ChangeSet, direction: Direction) -> Topics {
        self.document.apply(change_set, direction);
        self.stats.apply(change_set, direction);
        let mut mask = Topics::NONE;
        if !change_set.elements.is_empty() {
            mask |= Topics::DOC | Topics::SELECTION | Topics::SUMMARY;
        }
        let rows = change_set.elements.iter().any(|change| match change {
            ElementChange::Update { before, after } => row_fields(before, after),
            _ => true,
        });
        if rows {
            self.rows_revision += 1;
            mask |= Topics::ROWS;
        }
        let bound = change_set.elements.iter().any(|change| match change {
            ElementChange::Update { before, after } => {
                before.shape.base().name != after.shape.base().name || bindable(before) != bindable(after)
            }
            _ => true,
        });
        if bound {
            mask |= Topics::GRID;
        }
        if change_set.grid.is_some() {
            mask |= Topics::GRID | Topics::DOC;
        }
        if change_set.name.is_some() || change_set.canvas.is_some() {
            mask |= Topics::DOC;
        }
        mask | self.session.reconcile(change_set, direction)
    }

    fn publish(&mut self, change_set: Arc<ChangeSet>, direction: Direction, invalidated: Topics) -> Commit {
        let commit = Commit {
            generation: self.document.generation(),
            revision: self.document.revision(),
            change_set,
            direction,
            selection: Arc::clone(self.session.selection()),
            invalidated,
        };
        self.scene.push(SceneChange::Commit(commit.clone()));
        self.mark(invalidated);
        commit
    }

    fn change_selection(&mut self, intent: SelectIntent) {
        let next = self.session.resolve(intent, &self.document);
        let topics = self.session.replace(next);
        self.mark(topics);
    }

    pub fn undo(&mut self) -> Result<Ran, EditError> {
        self.access.check(Need::Edit)?;
        let Some(entry) = self.history.take_undo() else {
            return Ok(Ran::Unchanged);
        };
        let change_set = Arc::clone(&entry.record.change_set);
        let invalidated = self.apply(&change_set, Direction::Backward)
            | self.session.replace(Arc::clone(&entry.record.selection_before));
        self.history.put_redo(entry);
        Ok(Ran::Applied(self.publish(change_set, Direction::Backward, invalidated)))
    }

    pub fn redo(&mut self) -> Result<Ran, EditError> {
        self.access.check(Need::Edit)?;
        let Some(entry) = self.history.take_redo() else {
            return Ok(Ran::Unchanged);
        };
        let change_set = Arc::clone(&entry.record.change_set);
        let invalidated = self.apply(&change_set, Direction::Forward)
            | self.session.replace(Arc::clone(&entry.record.selection_after));
        self.history.put_undo(entry);
        Ok(Ran::Applied(self.publish(change_set, Direction::Forward, invalidated)))
    }

    pub fn select(&mut self, intent: SelectIntent) -> Result<(), EditError> {
        self.access.check(Need::Select)?;
        self.change_selection(intent);
        Ok(())
    }

    pub fn hover(&mut self, id: Option<ElementId>) {
        if self.access.check(Need::Point).is_ok() {
            let topics = self.session.hover(id);
            self.mark(topics);
        }
    }

    pub fn move_camera(&mut self, view: Camera) {
        if self.access.check(Need::Read).is_err() || view == self.camera {
            return;
        }
        self.camera = view;
        self.mark(Topics::CAMERA);
    }

    pub fn set_snap(&mut self, on: bool) {
        if self.snap != on {
            self.snap = on;
            self.mark(Topics::ACCESS);
        }
    }

    pub fn set_resources(&mut self, resources: Resources) {
        self.resources = resources;
        self.mark(Topics::RESOURCES);
    }

    fn readable(&self, generation: u64) -> bool {
        self.access.mode() != Mode::Closed && generation == self.document.generation()
    }

    pub fn doc_slice(&mut self, generation: u64) -> Option<Arc<DocSlice>> {
        self.readable(generation)
            .then(|| self.projections.doc(&self.document, self.stats.types(), self.stats.min_size()))
    }

    pub fn selection_slice(&mut self, generation: u64) -> Option<Arc<SelectionSlice>> {
        self.readable(generation)
            .then(|| self.projections.selection(&self.document, self.session.selection()))
    }

    pub fn summary_slice(&mut self, generation: u64) -> Option<Arc<SummarySlice>> {
        self.readable(generation)
            .then(|| self.projections.summary(&self.document, self.session.selection()))
    }

    pub fn camera_slice(&self, generation: u64) -> Option<CameraSlice> {
        self.readable(generation).then(|| CameraSlice {
            version: versioned(&self.document),
            view: self.camera,
        })
    }

    pub fn hover_slice(&self, generation: u64) -> Option<HoverSlice> {
        self.readable(generation).then(|| HoverSlice {
            version: versioned(&self.document),
            id: self.session.hovered().cloned(),
        })
    }

    pub fn grid_slice(&self, generation: u64) -> Option<GridSlice> {
        self.readable(generation).then(|| GridSlice {
            version: versioned(&self.document),
            headers: self.document.grid().headers.clone(),
            row_count: self.document.grid().rows.len(),
        })
    }

    pub fn resources_slice(&self, generation: u64) -> Option<ResourcesSlice> {
        self.readable(generation).then(|| ResourcesSlice {
            version: versioned(&self.document),
            resources: self.resources,
        })
    }

    pub fn access_slice(&self, generation: u64) -> Option<AccessSlice> {
        self.readable(generation).then(|| AccessSlice {
            version: versioned(&self.document),
            mode: self.access.mode(),
        })
    }

    pub fn row_order(&mut self, filter: &RowFilter) -> RowList<'_> {
        self.projections.order(&self.document, self.rows_revision, filter)
    }

    pub fn rows(&mut self, generation: u64, filter: &RowFilter, start: usize, count: usize) -> Option<RowWindow> {
        self.readable(generation).then(|| {
            self.projections.rows(
                &self.document,
                self.session.selection(),
                self.rows_revision,
                filter,
                start,
                count,
            )
        })
    }

    pub fn prepare(&self, source: Source, keep: Keep) -> Prepare {
        let kept = (keep == Keep::Session).then(|| self.session.keep());
        Prepare::new(source, &self.document, kept)
    }

    pub fn install(&mut self, prepared: Prepared) -> Result<u64, EditError> {
        if self.access.mode() == Mode::Closed {
            return Err(EditError::Closed);
        }
        if prepared
            .kept
            .as_ref()
            .is_some_and(|kept| kept.selection.revision() != self.session.selection().revision())
        {
            return Err(EditError::Stale);
        }
        if prepared.is_stale_patch(&self.document) {
            return Err(EditError::Stale);
        }
        let Prepared {
            kept, content, sorted, ..
        } = prepared;
        self.stats = Stats::of(content.elements.iter().map(Arc::as_ref));
        self.document.swap(content, sorted);
        self.history.clear();
        self.session.reset();
        if let Some(kept) = kept {
            self.session.restore(kept, &self.document);
        }
        self.rows_revision += 1;
        let generation = self.document.generation();
        self.scene.push(SceneChange::Load { generation });
        self.mark(Topics::ALL);
        Ok(generation)
    }

    pub fn apply_remote(&mut self, expected_generation: u64, patch: RemotePatch) -> Result<(), EditError> {
        if !matches!(self.access.mode(), Mode::ReadOnly | Mode::Loading) {
            return Err(EditError::ReadOnly);
        }
        if self.document.generation() != expected_generation {
            return Err(EditError::Stale);
        }
        let change_set = Arc::new(self.document.changes_from(patch));
        let topics = self.apply(&change_set, Direction::Forward);
        self.mark(topics);
        self.scene.push(SceneChange::Remote {
            revision: self.document.revision(),
            change_set,
        });
        Ok(())
    }

    pub fn end_session(&mut self) {
        self.history.clear();
    }

    pub fn set_mode(&mut self, mode: Mode) {
        self.access.set(mode);
        self.mark(Topics::ACCESS);
    }

    pub fn close(&mut self) {
        self.access.close();
        self.history.clear();
        self.pending = Topics::NONE;
        self.scene.clear();
    }
}

impl From<EditPlan> for Planned {
    fn from(plan: EditPlan) -> Planned {
        Planned::Plan(Box::new(plan))
    }
}
