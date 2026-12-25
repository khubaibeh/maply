use std::cell::Cell;
use std::collections::HashSet;
use std::sync::Arc;

use kurbo::{Point, Rect, Vec2};
use mappd_geom::fit::{self, Change, ConfineMode};
use mappd_geom::hit::hit_shape;
use mappd_geom::shape::Shape as Geom;
use mappd_model::doc::{self, Camera, Canvas, Element, ElementId, Shape, ShapeKind};
use mappd_model::engine::{
    Action, BindingInfo, Changes, Coalesce, DocInfo, EditError, EditResult, Engine as Contract,
    EngineMode, Field, FieldValue, Flag, GestureId, GestureIntent, GestureSample, GridInfo,
    GridPage, GridQuery, Handle, InvalidReason, KeyPlanInfo, Outcome, Patch, PointPart,
    PointSelect, PointsInfo, RowFilter, RowsPage, Scalar, SelectIntent, SelectedRow, SelectionInfo,
    Slice, Versions,
};
use mappd_steps::handles::{SelectionBox, handle_at, turn_at};

use crate::access::{Access, Need};
use crate::change::{ChangeSet, Direction, ElementChange};
use crate::commands::{remove_selection, set_fields, set_project_name};
use crate::document::{Content, Document, RemotePatch};
use crate::edits::{
    add_elements, align, box_of, canvas_box, duplicate, move_by, reorder, resize, restack,
    rotate_by, set_canvas, set_rotation,
};
use crate::history::{History, PAYLOAD_LIMIT, Record, measure};
use crate::prepare::{Keep, Prepare, Prepared, Source};
use crate::projections::{Projections, RowList, measure as measure_slots};
use crate::session::{Selection, Session};
use crate::shape::{geom_of, with_geom};
use crate::stats::Stats;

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
        digits.extend(char::from_digit((n % 36) as u32, 36));
        n /= 36;
        if n == 0 {
            break;
        }
    }
    digits.iter().rev().collect()
}

pub struct Options {
    pub ids: Ids,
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
    pub confine: ConfineMode,
}

impl EditPlan {
    pub fn new(change_set: ChangeSet) -> EditPlan {
        EditPlan {
            change_set,
            selection_after: None,
            coalesce: None,
            confine: ConfineMode::Edit,
        }
    }
}

#[derive(Clone, Debug)]
pub enum Planned {
    Plan(Box<EditPlan>),
    Unchanged,
}

impl From<EditPlan> for Planned {
    fn from(plan: EditPlan) -> Planned {
        Planned::Plan(Box::new(plan))
    }
}

#[derive(Clone, Debug)]
pub struct Commit {
    pub generation: u64,
    pub revision: u64,
    pub change_set: Arc<ChangeSet>,
    pub direction: Direction,
    pub selection: Arc<Selection>,
    pub invalidated: Changes,
}

#[derive(Clone, Debug)]
pub enum Ran {
    Applied(Commit),
    Unchanged,
}

impl From<Ran> for Outcome {
    fn from(ran: Ran) -> Outcome {
        match ran {
            Ran::Applied(commit) => Outcome::Applied {
                label: commit.change_set.label.clone(),
            },
            Ran::Unchanged => Outcome::Unchanged,
        }
    }
}

#[derive(Clone, Debug)]
pub enum SceneChange {
    Commit(Commit),
    Remote {
        revision: u64,
        change_set: Arc<ChangeSet>,
    },
    Load {
        generation: u64,
    },
}

fn confine(mut change_set: ChangeSet, canvas: &Canvas, mode: ConfineMode) -> ChangeSet {
    let frame = canvas_box(change_set.canvas.as_ref().map_or(canvas, |c| &c.after));
    let geoms: Vec<(Option<Geom>, Option<Geom>)> = change_set
        .elements
        .iter()
        .map(|change| match change {
            ElementChange::Remove(_) => (None, None),
            ElementChange::Add(after) => (None, Some(geom_of(&after.shape))),
            ElementChange::Update { before, after } => {
                (Some(geom_of(&before.shape)), Some(geom_of(&after.shape)))
            }
        })
        .collect();
    let changes: Vec<Change<'_>> = geoms
        .iter()
        .map(|sides| match sides {
            (Some(before), Some(after)) => Change::Update { before, after },
            (None, Some(after)) => Change::Add(after),
            _ => Change::Remove,
        })
        .collect();
    for (at, shape) in fit::confine(&changes, frame, mode) {
        let change = &mut change_set.elements[at];
        let Some(after) = change.after() else {
            continue;
        };
        let fitted = Arc::new(Element {
            shape: with_geom(&after.shape, &shape),
            ..Element::clone(after)
        });
        match change {
            ElementChange::Add(after) | ElementChange::Update { after, .. } => *after = fitted,
            ElementChange::Remove(_) => {}
        }
    }
    change_set
}

fn row_fields(a: &Element, b: &Element) -> bool {
    let (x, y) = (a.shape.base(), b.shape.base());
    x.name != y.name
        || x.visible != y.visible
        || x.locked != y.locked
        || a.order_key != b.order_key
        || bindable(a) != bindable(b)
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

fn home() -> Camera {
    Camera {
        pan: Point::ZERO,
        zoom: 1.0,
    }
}

fn toggle_patch(flag: Flag, on: bool) -> (Field, Patch, &'static str) {
    let value = Some(!on);
    match flag {
        Flag::Locked => (
            Field::Locked,
            Patch {
                locked: value,
                ..Patch::default()
            },
            if on { "Unlock" } else { "Lock" },
        ),
        Flag::Visible => (
            Field::Visible,
            Patch {
                visible: value,
                ..Patch::default()
            },
            if on { "Show" } else { "Hide" },
        ),
        Flag::Bindable => (
            Field::Bindable,
            Patch {
                bindable: value,
                ..Patch::default()
            },
            if on { "Not bindable" } else { "Bindable" },
        ),
    }
}

fn field_of(flag: Flag) -> Field {
    toggle_patch(flag, false).0
}

pub struct Engine {
    access: Access,
    document: Document,
    history: History,
    session: Session,
    camera: Camera,
    snap: bool,
    projections: Projections,
    stats: Stats,
    rows_revision: u64,
    pending: Changes,
    versions: Versions,
    scene: Vec<SceneChange>,
    gestures: u64,
    keys: u64,
    ids: Ids,
}

impl Engine {
    pub fn new(options: Options) -> Engine {
        Engine {
            access: Access::default(),
            document: Document::default(),
            history: History::default(),
            session: Session::new(),
            camera: home(),
            snap: true,
            projections: Projections::default(),
            stats: Stats::default(),
            rows_revision: 0,
            pending: Changes::NONE,
            versions: Versions::default(),
            scene: Vec::new(),
            gestures: 0,
            keys: 0,
            ids: options.ids,
        }
    }

    pub fn document(&self) -> &Document {
        &self.document
    }

    pub fn history(&self) -> &History {
        &self.history
    }

    pub fn selected(&self) -> &Arc<Selection> {
        self.session.selection()
    }

    pub fn anchor(&self) -> Option<&ElementId> {
        self.session.anchor()
    }

    pub fn document_assets(&self) -> HashSet<&str> {
        self.document
            .elements()
            .filter_map(|e| asset_of(e))
            .collect()
    }

    pub fn live_assets(&self) -> HashSet<&str> {
        let mut live = self.document_assets();
        live.extend(self.history.pinned_assets());
        live
    }

    pub fn pending(&self) -> Changes {
        self.pending
    }

    pub fn take_scene(&mut self) -> Vec<SceneChange> {
        std::mem::take(&mut self.scene)
    }

    fn next_key(&mut self) -> u64 {
        self.keys += 1;
        self.keys
    }

    fn mark(&mut self, changes: Changes) {
        if changes.is_empty() || self.access.mode() == EngineMode::Closed {
            return;
        }
        self.pending.merge(changes);
        self.projections.invalidate(changes);
    }

    pub fn run(
        &mut self,
        command: impl FnOnce(&Context) -> Result<Planned, EditError>,
    ) -> Result<Ran, EditError> {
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
                    return Err(EditError::Invalid(InvalidReason::Duplicate(
                        after.id.clone(),
                    )));
                }
                ElementChange::Add(_) => {}
                ElementChange::Remove(before) | ElementChange::Update { before, .. } => {
                    if !self
                        .document
                        .get(&before.id)
                        .is_some_and(|now| Arc::ptr_eq(now, before))
                    {
                        return Err(EditError::Stale);
                    }
                }
            }
        }
        Ok(())
    }

    fn commit_plan(&mut self, plan: EditPlan) -> Result<Ran, EditError> {
        let mut change_set = confine(plan.change_set, self.document.canvas(), plan.confine);
        change_set.key = self.next_key();
        if change_set.is_empty() {
            if let Some(intent) = plan.selection_after {
                self.change_selection(intent);
            }
            return Ok(Ran::Unchanged);
        }
        self.verify(&change_set)?;
        let measured = measure(&change_set);
        if measured.largest_payload > PAYLOAD_LIMIT {
            return Err(EditError::Invalid(InvalidReason::Payload {
                bytes: measured.largest_payload,
            }));
        }
        let selection_before = Arc::clone(self.session.selection());
        let change_set = Arc::new(change_set);
        let mut invalidated = self.apply(&change_set, Direction::Forward);
        if let Some(intent) = plan.selection_after {
            invalidated.merge(self.select_now(intent));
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
        Ok(Ran::Applied(self.publish(
            change_set,
            Direction::Forward,
            invalidated,
        )))
    }

    fn apply(&mut self, change_set: &ChangeSet, direction: Direction) -> Changes {
        self.document.apply(change_set, direction);
        self.stats.apply(change_set, direction);
        let mut mask = Changes::NONE;
        if !change_set.elements.is_empty() {
            mask.merge(Changes::of(&[Slice::Doc, Slice::Selection, Slice::Summary]));
        }
        let rows = change_set.elements.iter().any(|change| match change {
            ElementChange::Update { before, after } => row_fields(before, after),
            _ => true,
        });
        if rows {
            self.rows_revision += 1;
            mask.insert(Slice::Rows);
        }
        let bound = change_set.elements.iter().any(|change| match change {
            ElementChange::Update { before, after } => {
                (bindable(before) || bindable(after))
                    && (before.shape.base().name != after.shape.base().name
                        || bindable(before) != bindable(after))
            }
            ElementChange::Add(e) | ElementChange::Remove(e) => bindable(e),
        });
        if bound {
            mask.insert(Slice::Grid);
        }
        if change_set.grid.is_some() {
            mask.merge(Changes::of(&[Slice::Grid, Slice::Doc]));
        }
        if change_set.name.is_some() || change_set.canvas.is_some() {
            mask.insert(Slice::Doc);
        }
        mask.merge(
            self.session
                .reconcile(change_set, direction, &self.document),
        );
        mask
    }

    fn publish(
        &mut self,
        change_set: Arc<ChangeSet>,
        direction: Direction,
        invalidated: Changes,
    ) -> Commit {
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

    fn select_now(&mut self, intent: SelectIntent) -> Changes {
        let (projections, document, revision) =
            (&self.projections, &self.document, self.rows_revision);
        self.session.select(intent, document, |filter| {
            projections.order(document, revision, filter)
        })
    }

    fn change_selection(&mut self, intent: SelectIntent) {
        let changes = self.select_now(intent);
        self.mark(changes);
    }

    pub fn undo(&mut self) -> Result<Ran, EditError> {
        self.access.check(Need::Edit)?;
        let Some(entry) = self.history.take_undo() else {
            return Ok(Ran::Unchanged);
        };
        let change_set = Arc::clone(&entry.record.change_set);
        let mut invalidated = self.apply(&change_set, Direction::Backward);
        invalidated.merge(
            self.session
                .replace(Arc::clone(&entry.record.selection_before)),
        );
        self.history.put_redo(entry);
        Ok(Ran::Applied(self.publish(
            change_set,
            Direction::Backward,
            invalidated,
        )))
    }

    pub fn redo(&mut self) -> Result<Ran, EditError> {
        self.access.check(Need::Edit)?;
        let Some(entry) = self.history.take_redo() else {
            return Ok(Ran::Unchanged);
        };
        let change_set = Arc::clone(&entry.record.change_set);
        let mut invalidated = self.apply(&change_set, Direction::Forward);
        invalidated.merge(
            self.session
                .replace(Arc::clone(&entry.record.selection_after)),
        );
        self.history.put_undo(entry);
        Ok(Ran::Applied(self.publish(
            change_set,
            Direction::Forward,
            invalidated,
        )))
    }

    pub fn row_order(&self, filter: &RowFilter) -> RowList<'_> {
        self.projections
            .order(&self.document, self.rows_revision, filter)
    }

    pub fn prepare(&self, source: Source, keep: Keep) -> Prepare {
        let kept = (keep == Keep::Session).then(|| self.session.keep());
        Prepare::new(source, &self.document, kept)
    }

    pub fn install(&mut self, prepared: Prepared) -> Result<u64, EditError> {
        if self.access.mode() == EngineMode::Closed {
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
            kept,
            content,
            built,
            ..
        } = prepared;
        self.document.swap(content, built);
        self.stats = Stats::of(self.document.elements().map(Arc::as_ref));
        self.history.clear();
        self.session.reset();
        if let Some(kept) = kept {
            self.session.restore(kept, &self.document);
        }
        self.rows_revision += 1;
        let generation = self.document.generation();
        self.scene.push(SceneChange::Load { generation });
        self.mark(Changes::ALL);
        Ok(generation)
    }

    pub fn apply_remote(
        &mut self,
        expected_generation: u64,
        patch: RemotePatch,
    ) -> Result<(), EditError> {
        if !matches!(
            self.access.mode(),
            EngineMode::ReadOnly | EngineMode::Loading
        ) {
            return Err(EditError::ReadOnly);
        }
        if self.document.generation() != expected_generation {
            return Err(EditError::Stale);
        }
        let mut change_set = self.document.changes_from(patch);
        change_set.key = self.next_key();
        let change_set = Arc::new(change_set);
        let changes = self.apply(&change_set, Direction::Forward);
        self.mark(changes);
        self.scene.push(SceneChange::Remote {
            revision: self.document.revision(),
            change_set,
        });
        Ok(())
    }

    pub fn end_session(&mut self) {
        self.history.clear();
    }

    pub fn set_mode(&mut self, mode: EngineMode) {
        self.access.set(mode);
        self.mark(Changes::of(&[Slice::Access, Slice::Doc]));
    }

    pub fn close(&mut self) {
        self.access.close();
        self.history.clear();
        self.pending = Changes::NONE;
        self.scene.clear();
    }

    fn toggle(&mut self, flag: Flag) -> EditResult {
        if self.session.selection().is_empty() {
            return Ok(Outcome::Unchanged);
        }
        self.access.check(Need::Edit)?;
        let on = self.selection().fields.get(&field_of(flag))
            == Some(&FieldValue::Same(Scalar::Bool(true)));
        let (_, patch, label) = toggle_patch(flag, on);
        Ok(self
            .run(set_fields(None, patch, label.to_owned(), None))?
            .into())
    }

    fn selection_box(&self) -> Option<(SelectionBox, Vec<ShapeKind>)> {
        let info = self.selection();
        if info.locked {
            return None;
        }
        let selection = self.session.selection();
        let own = (selection.len() == 1)
            .then(|| {
                selection
                    .primary_slot()
                    .and_then(|slot| self.document.at(slot))
            })
            .flatten()
            .and_then(|element| geom_of(&element.shape).body())
            .and_then(|body| {
                body.rotation.map(|angle| SelectionBox {
                    frame: body.frame,
                    angle: Some(angle),
                })
            });
        let found = own.or_else(|| {
            info.bounds.map(|bounds| SelectionBox {
                frame: box_of(bounds),
                angle: None,
            })
        })?;
        Some((found, info.kinds))
    }

    fn selection_bounds(&self) -> Option<Rect> {
        measure_slots(&self.document, self.session.selection().slots()).bounds
    }

    fn patch(
        &mut self,
        ids: Option<Vec<ElementId>>,
        patch: Patch,
        label: String,
        coalesce: Option<Coalesce>,
    ) -> EditResult {
        let fields = Patch {
            name: None,
            rotation: None,
            ..patch
        };
        let mut outcome = Outcome::Unchanged;
        if let Some(degrees) = patch.rotation {
            outcome = self
                .run(set_rotation(ids.clone(), degrees, coalesce.clone()))?
                .into();
        }
        if fields == Patch::default() {
            return Ok(outcome);
        }
        Ok(self.run(set_fields(ids, fields, label, coalesce))?.into())
    }
}

impl Contract for Engine {
    fn mode(&self) -> EngineMode {
        self.access.mode()
    }

    fn doc(&self) -> DocInfo {
        self.projections.doc(|| DocInfo {
            generation: self.document.generation(),
            name: self.document.name().to_owned(),
            total: self.document.len(),
            kinds: self.stats.kinds(),
            issue_count: 0,
            unbound: 0,
            canvas: self.document.canvas().clone(),
            min_size: self.stats.min_size(),
            undo: self.history.undo_label().map(str::to_owned),
            redo: self.history.redo_label().map(str::to_owned),
            mode: self.access.mode(),
            snap: self.snap,
        })
    }

    fn selection(&self) -> SelectionInfo {
        self.projections
            .selection(&self.document, self.session.selection())
    }

    fn points(&self) -> PointsInfo {
        PointsInfo::default()
    }

    fn camera(&self) -> Camera {
        self.camera
    }

    fn rows(&self, filter: &RowFilter, page: usize) -> RowsPage {
        self.projections.rows(
            &self.document,
            self.session.selection(),
            self.rows_revision,
            filter,
            page,
        )
    }

    fn selected_row(&self, filter: &RowFilter) -> SelectedRow {
        self.projections.selected_row(
            &self.document,
            self.session.selection(),
            self.rows_revision,
            filter,
        )
    }

    fn suggest_name(&self, _id: &ElementId, _draft: Option<&str>) -> Option<String> {
        None
    }

    fn key_options(&self, _id: &ElementId, _draft: &str) -> Vec<String> {
        Vec::new()
    }

    fn key_plan(&self) -> KeyPlanInfo {
        KeyPlanInfo::default()
    }

    fn grid(&self) -> GridInfo {
        GridInfo {
            generation: self.document.generation(),
            headers: self.document.grid().headers.clone(),
            row_count: self.document.grid().rows.len(),
            ..GridInfo::default()
        }
    }

    fn grid_rows(&self, _query: &GridQuery, _page: usize) -> GridPage {
        GridPage {
            generation: self.document.generation(),
            ..GridPage::default()
        }
    }

    fn binding(&self) -> Option<BindingInfo> {
        None
    }

    fn element(&self, id: &ElementId) -> Option<Element> {
        self.document.get(id).map(|e| Element::clone(e))
    }

    fn paint_order(&self, visit: &mut dyn FnMut(&Element)) {
        self.document.elements().for_each(|e| visit(e));
    }

    fn hovered(&self) -> Option<ElementId> {
        self.session.hovered().cloned()
    }

    fn load(&mut self, document: doc::Document, camera: Option<Camera>) {
        let content = Content {
            name: document.name,
            canvas: document.canvas,
            grid: document.grid,
            elements: document.elements.into_iter().map(Arc::new).collect(),
        };
        let prepared = self.prepare(Source::Load(content), Keep::Fresh).run();
        if self.install(prepared).is_err() {
            return;
        }
        self.camera = camera.unwrap_or_else(home);
        if self.access.mode() == EngineMode::Loading {
            self.set_mode(EngineMode::Ready);
        }
    }

    fn dispatch(&mut self, action: Action) -> EditResult {
        match action {
            Action::Undo => Ok(self.undo()?.into()),
            Action::Redo => Ok(self.redo()?.into()),
            Action::Select(intent) => {
                self.access.check(Need::Select)?;
                self.change_selection(intent);
                Ok(Outcome::Unchanged)
            }
            Action::Patch {
                ids,
                patch,
                label,
                coalesce,
            } => self.patch(ids, patch, label, coalesce),
            Action::Toggle(flag) => self.toggle(flag),
            Action::Remove => Ok(self.run(remove_selection)?.into()),
            Action::MoveBy { delta, coalesce } => Ok(self.run(move_by(delta, coalesce))?.into()),
            Action::Place { x, y, coalesce } => {
                let Some(bounds) = self.selection_bounds() else {
                    return Ok(Outcome::Unchanged);
                };
                let delta = Vec2::new(
                    x.map_or(0.0, |x| x - bounds.x0),
                    y.map_or(0.0, |y| y - bounds.y0),
                );
                Ok(self.run(move_by(delta, coalesce))?.into())
            }
            Action::Resize {
                width,
                height,
                coalesce,
            } => {
                let Some(bounds) = self.selection_bounds() else {
                    return Ok(Outcome::Unchanged);
                };
                Ok(self.run(resize(bounds, width, height, coalesce))?.into())
            }
            Action::Rotate { by, to, coalesce } => match (to, by) {
                (Some(to), _) => Ok(self.run(set_rotation(None, to, coalesce))?.into()),
                (None, Some(by)) => Ok(self.run(rotate_by(by, coalesce))?.into()),
                (None, None) => Ok(Outcome::Unchanged),
            },
            Action::Align(to) => Ok(self.run(align(to))?.into()),
            Action::Reorder(to) => Ok(self.run(reorder(to))?.into()),
            Action::Restack { id, target, side } => {
                let selection = self.session.selection();
                let ids = if selection.contains(&self.document, &id) {
                    selection.ids().to_vec()
                } else {
                    vec![id]
                };
                Ok(self.run(restack(ids, target, side))?.into())
            }
            Action::Duplicate => Ok(self.run(duplicate)?.into()),
            Action::Add { shapes, label } => Ok(self.run(add_elements(shapes, label))?.into()),
            Action::Canvas {
                width,
                height,
                color,
            } => Ok(self.run(set_canvas(width, height, color))?.into()),
            Action::RenameProject(name) => Ok(self.run(set_project_name(name))?.into()),
            Action::Snap(on) => {
                self.access.check(Need::Read)?;
                if self.snap != on {
                    self.snap = on;
                    self.mark(Changes::of(&[Slice::Access, Slice::Doc]));
                }
                Ok(Outcome::Unchanged)
            }
            Action::Copy => {
                self.access.check(Need::Read)?;
                Ok(Outcome::Unchanged)
            }
            _ => {
                self.access.check(Need::Edit)?;
                Ok(Outcome::Unchanged)
            }
        }
    }

    fn hover(&mut self, id: Option<ElementId>) {
        if self.access.check(Need::Point).is_ok() {
            let changes = self.session.hover(id);
            self.mark(changes);
        }
    }

    fn move_camera(&mut self, camera: Camera) {
        if self.access.check(Need::Read).is_err() || camera == self.camera {
            return;
        }
        self.camera = camera;
        self.mark(Changes::NONE.with(Slice::Camera));
    }

    fn start_gesture(&mut self, intent: GestureIntent) -> Result<GestureId, EditError> {
        let need = match intent {
            GestureIntent::Marquee { .. } | GestureIntent::PointMarquee { .. } => Need::Select,
            _ => Need::Edit,
        };
        self.access.check(need)?;
        self.gestures += 1;
        Ok(GestureId(self.gestures))
    }

    fn move_gesture(&mut self, _id: GestureId, _sample: GestureSample) -> Result<(), EditError> {
        self.access.check(Need::Point)
    }

    fn commit_gesture(&mut self, _id: GestureId, _sample: Option<GestureSample>) -> EditResult {
        self.access.check(Need::Point)?;
        Ok(Outcome::Unchanged)
    }

    fn cancel_gesture(&mut self, _id: GestureId) {}

    fn select_points(&mut self, _intent: PointSelect) -> Result<(), EditError> {
        self.access.check(Need::Point)
    }

    fn hover_point(&mut self, _part: Option<PointPart>) {}

    fn pick_at(&self, at: Point, tolerance: f64) -> Option<ElementId> {
        self.access.check(Need::Point).ok()?;
        self.document.pick(
            at,
            tolerance,
            |element, fact| fact.open().then_some(element.order_key.as_str()),
            |element| hit_shape(&geom_of(&element.shape), at, tolerance),
        )
    }

    fn pick_handle(&self, at: Point) -> Option<Handle> {
        self.access.check(Need::Point).ok()?;
        let (selection, _) = self.selection_box()?;
        handle_at(selection, self.camera.zoom, at)
    }

    fn pick_turn(&self, at: Point) -> Option<Handle> {
        self.access.check(Need::Point).ok()?;
        let (selection, kinds) = self.selection_box()?;
        turn_at(selection, &kinds, self.camera.zoom, at)
    }

    fn query_rect(&self, rect: Rect, limit: usize) -> Vec<ElementId> {
        let mut found = Vec::new();
        self.document.search_capped(rect, limit, &mut found);
        found
    }

    fn take_changes(&mut self) -> Changes {
        let changes = std::mem::take(&mut self.pending);
        self.versions.bump(changes);
        changes
    }

    fn versions(&self) -> Versions {
        self.versions
    }
}
