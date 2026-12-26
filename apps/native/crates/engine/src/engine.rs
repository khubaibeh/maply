use std::any::Any;
use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashSet};
use std::sync::Arc;

use kurbo::{Point, Rect, Vec2};
use mappd_geom::fit::{self, Change, ConfineMode};
use mappd_geom::hit::hit_shape;
use mappd_geom::rotation::centre_of;
use mappd_geom::shape::Shape as Geom;
use mappd_model::doc::{self, Camera, Canvas, Element, ElementId, Shape, ShapeKind};
use mappd_model::engine::{
    Action, BindStatus, BindingInfo, Changes, Coalesce, DocInfo, EditError, EditResult,
    ElementTotals, Engine as Contract, EngineMode, Field, FieldValue, FixScope, Flag, GRID_PAGE,
    GestureId, GestureInfo, GestureIntent, GestureKind, GestureSample, GridInfo, GridLimit,
    GridPage, GridProblem, GridQuery, GridRowInfo, Handle, InvalidReason, Keep, KeyOrder, KeyPair,
    KeyPlanInfo, Outcome, PAYLOAD_BYTES, Patch, PointPart, PointSelect, PointSnap, PointsInfo,
    Prepared, Resources, ResourcesInfo, RowFilter, RowsPage, Scalar, SelectIntent, SelectedRow,
    SelectionInfo, Slice, Stamp, Versions,
};
use mappd_names::names::{NameIssues, TakenNames, clean_name, next_free_name, sanitize_name};
use mappd_steps::guide::extend_guides;
use mappd_steps::handles::{SelectionBox, handle_at, turn_at, turns_nothing};
use mappd_steps::resize::{OwnStart, Ratio, ResizeStart, TurnFrame};
use mappd_steps::rules::{Member, Need as StepNeed, keeps_ratio, need_of, snaps_for};
use mappd_steps::snap::{Snapping, StepContext, snap_point};
use mappd_steps::turn::TurnStart;

use crate::access::{Access, Need};
use crate::change::{ChangeSet, Direction, ElementChange};
use crate::commands::{
    apply_suggestion, assign_names, edit_text, fix_names, remove_selection, rename, rename_each,
    replace_path, set_fields, set_project_name,
};
use crate::document::{Document, bits};
use crate::edits::{
    add_elements, align, box_of, canvas_box, duplicate, locked_in, move_by, reorder, resize,
    restack, rotate_by, set_canvas, set_rotation,
};
use crate::gesture::{self, Gesture, Motion, Preview, Targets};
use crate::grid_edits::{
    add_element_rows, add_key_rows, add_selection_rows, insert_blank_rows, insert_columns,
    move_rows, remove_columns, remove_rows, rename_header, replace_grid, set_cells, write_block,
};
use crate::history::{History, Record, measure};
use crate::keys::{
    ASSIGN_LABEL, KEY_OPTIONS, KeyList, KeyPlan, free_keys_in, grid_order, plan_keys, rank_keys,
};
use crate::names::{RowKeys, bindable, element_kind, name_of};
use crate::prepare::{Prepare, Ready};
use crate::projections::{Projections, RowList, measure as measure_slots};
use crate::session::{Selection, Session, SessionKeep};
use crate::shape::{geom_of, with_geom};
use crate::stats::Stats;

#[derive(Clone, Copy, Debug)]
struct Turned {
    selection: u64,
    revision: u64,
    pivot: Point,
    sum: f64,
}

fn turnable(shape: &Shape) -> bool {
    matches!(shape, Shape::Rect(_) | Shape::Text(_) | Shape::Image(_))
}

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

type FreeKeys = ((u64, u64), Arc<KeyList>);

#[derive(Clone, Debug, PartialEq)]
struct PlanKey {
    generation: u64,
    revision: u64,
    selection: u64,
    keys: u64,
    bind: u64,
    view: Option<GridQuery>,
}

const SUGGESTIONS: usize = 3;

fn grid_problem(error: &EditError) -> Option<GridProblem> {
    match error {
        EditError::Invalid(InvalidReason::GridLimit(GridLimit::Columns)) => {
            Some(GridProblem::Columns)
        }
        EditError::Invalid(InvalidReason::GridLimit(GridLimit::Cells)) => Some(GridProblem::Cells),
        EditError::Invalid(InvalidReason::GridRange) => Some(GridProblem::Range),
        EditError::Invalid(InvalidReason::KeyColumn) => Some(GridProblem::KeyColumn),
        _ => None,
    }
}

fn later(first: Outcome, next: Outcome) -> Outcome {
    if next == Outcome::Unchanged {
        first
    } else {
        next
    }
}

type GridOrder = ((u64, u64, GridQuery), Arc<Vec<usize>>);

fn key_suggestion(key: &str, issues: &[String], taken: &RowKeys) -> Option<String> {
    if key.is_empty() || issues.is_empty() {
        return None;
    }
    let name = next_free_name(&sanitize_name(key, "row"), taken);
    (name != key).then_some(name)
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
    Load { generation: u64 },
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
    gesture: Option<Gesture>,
    targets: Option<Arc<Targets>>,
    free: RefCell<Option<Arc<Targets>>>,
    key_source: Option<(KeyOrder, usize)>,
    key_revision: u64,
    names_query: RefCell<GridQuery>,
    grid_cache: RefCell<Option<GridOrder>>,
    grid_problem: Option<GridProblem>,
    key_plan: RefCell<Option<(PlanKey, Arc<KeyPlan>)>>,
    free_keys: RefCell<Option<FreeKeys>>,
    turned: Option<Turned>,
    resources: Resources,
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
            gesture: None,
            targets: None,
            free: RefCell::new(None),
            key_source: None,
            key_revision: 0,
            names_query: RefCell::new(GridQuery::default()),
            grid_cache: RefCell::new(None),
            grid_problem: None,
            key_plan: RefCell::new(None),
            free_keys: RefCell::new(None),
            turned: None,
            resources: Resources::default(),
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

    fn mark(&mut self, mut changes: Changes) {
        if changes.is_empty() || self.access.mode() == EngineMode::Closed {
            return;
        }
        if self.key_source.is_some()
            && changes.touches(&[Slice::Doc, Slice::Selection, Slice::Grid, Slice::Rows])
        {
            changes.insert(Slice::Keys);
        }
        self.pending.merge(changes);
        self.projections.invalidate(changes);
    }

    pub fn run(
        &mut self,
        command: impl FnOnce(&Context) -> Result<Planned, EditError>,
    ) -> Result<Ran, EditError> {
        self.gate(Need::Edit)?;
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
        if measured.largest_payload > PAYLOAD_BYTES {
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
            mask.merge(Changes::of(&[Slice::Grid, Slice::Doc, Slice::Rows]));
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
        self.gate(Need::Edit)?;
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
        self.gate(Need::Edit)?;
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

    fn kept(&self, keep: Keep) -> Option<SessionKeep> {
        (keep == Keep::Session).then(|| self.session.keep())
    }

    fn run_grid(
        &mut self,
        command: impl FnOnce(&Context) -> Result<Planned, EditError>,
    ) -> EditResult {
        let ran = self.run(command);
        let problem = match &ran {
            Ok(_) => None,
            Err(error) => match grid_problem(error) {
                Some(problem) => Some(problem),
                None => return ran.map(Outcome::from),
            },
        };
        if self.grid_problem != problem {
            self.grid_problem = problem;
            self.mark(Changes::NONE.with(Slice::Grid));
        }
        ran.map(Outcome::from)
    }

    fn clear_grid_problem(&mut self) -> EditResult {
        if self.grid_problem.take().is_some() {
            self.mark(Changes::NONE.with(Slice::Grid));
        }
        Ok(Outcome::Unchanged)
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

    fn gate(&self, need: Need) -> Result<(), EditError> {
        self.access.check(need)?;
        if self.gesture.is_some() {
            return Err(EditError::Busy);
        }
        Ok(())
    }

    fn context(&self) -> Context<'_> {
        Context {
            document: &self.document,
            selection: self.session.selection(),
            ids: &self.ids,
        }
    }

    fn single(&self) -> Option<&Arc<Element>> {
        let selection = self.session.selection();
        if selection.len() != 1 {
            return None;
        }
        selection
            .primary_slot()
            .and_then(|slot| self.document.at(slot))
    }

    fn own_frame(&self) -> Option<TurnFrame> {
        let body = geom_of(&self.single()?.shape).body()?;
        body.rotation.map(|angle| TurnFrame {
            frame: body.frame,
            angle,
        })
    }

    fn build_targets(&self, selection: Option<&Selection>) -> Targets {
        let mut xs = Vec::with_capacity(self.document.len() * 3);
        let mut ys = Vec::with_capacity(self.document.len() * 3);
        for slot in self.document.order() {
            let Some(fact) = self.document.fact(*slot) else {
                continue;
            };
            if fact.bits & bits::HIDDEN != 0 || selection.is_some_and(|s| s.holds(*slot)) {
                continue;
            }
            let r = fact.rect;
            xs.extend([r.x0, r.x0 + (r.x1 - r.x0) / 2.0, r.x1]);
            ys.extend([r.y0, r.y0 + (r.y1 - r.y0) / 2.0, r.y1]);
        }
        xs.sort_unstable_by(f64::total_cmp);
        ys.sort_unstable_by(f64::total_cmp);
        Targets {
            revision: self.document.revision(),
            selection: selection.map_or(0, Selection::revision),
            xs,
            ys,
        }
    }

    fn snap_targets(&mut self) -> Arc<Targets> {
        let selection = Arc::clone(self.session.selection());
        if let Some(targets) = &self.targets
            && targets.revision == self.document.revision()
            && targets.selection == selection.revision()
        {
            return Arc::clone(targets);
        }
        let targets = Arc::new(self.build_targets(Some(&selection)));
        self.targets = Some(Arc::clone(&targets));
        targets
    }

    fn preview_keys(&mut self, source: Option<(KeyOrder, usize)>) -> Result<(), EditError> {
        if source.is_some() {
            self.access.check(Need::Edit)?;
        }
        if source.is_none() && self.key_source.is_none() {
            return Ok(());
        }
        self.key_source = source;
        self.key_revision += 1;
        *self.key_plan.borrow_mut() = None;
        self.mark(Changes::NONE.with(Slice::Keys));
        Ok(())
    }

    fn grid_view(&self, query: &GridQuery) -> Option<Arc<Vec<usize>>> {
        let key = (
            self.document.generation(),
            self.document.revision(),
            query.clone(),
        );
        if let Some((at, order)) = self.grid_cache.borrow().as_ref()
            && *at == key
        {
            return Some(Arc::clone(order));
        }
        let order = Arc::new(grid_order(
            self.document.grid(),
            self.document.names(),
            query,
        )?);
        *self.grid_cache.borrow_mut() = Some((key, Arc::clone(&order)));
        Some(order)
    }

    fn name_suggestions(&self, element: &Element) -> Vec<String> {
        let own = HashSet::from([element.id.clone()]);
        let taken = self.document.names().besides(&own);
        let base = clean_name(name_of(element));
        let words: Vec<&str> = base.split_whitespace().collect();
        let seeds = if words.len() > 1 {
            vec![words.join("_"), words.join("-"), words.concat()]
        } else {
            vec![base.clone()]
        };
        let fallback = element_kind(element.shape.kind()).default_name();
        let mut out: Vec<String> = Vec::new();
        for seed in seeds {
            let clean = sanitize_name(&seed, &fallback);
            let free = if taken.has(&clean) {
                next_free_name(&clean, &taken)
            } else {
                clean
            };
            if !out.contains(&free) && !NameIssues::of(&free).has_error() {
                out.push(free);
            }
            if out.len() == SUGGESTIONS {
                break;
            }
        }
        out
    }

    fn free_keys(&self) -> Arc<KeyList> {
        let key = (self.document.generation(), self.document.names().revision());
        if let Some((at, list)) = self.free_keys.borrow().as_ref()
            && *at == key
        {
            return Arc::clone(list);
        }
        let list = Arc::new(free_keys_in(
            self.document.grid(),
            self.document.names(),
            None,
            0,
        ));
        *self.free_keys.borrow_mut() = Some((key, Arc::clone(&list)));
        list
    }

    fn plan(&self) -> Option<Arc<KeyPlan>> {
        let (order, start) = self.key_source?;
        if self.access.mode() == EngineMode::Closed {
            return None;
        }
        let query = self.names_query.borrow().clone();
        let selection = self.session.selection();
        let key = PlanKey {
            generation: self.document.generation(),
            revision: self.document.revision(),
            selection: selection.revision(),
            keys: self.key_revision,
            bind: self.document.names().revision(),
            view: (order == KeyOrder::View).then(|| query.clone()),
        };
        if let Some((at, plan)) = self.key_plan.borrow().as_ref()
            && *at == key
        {
            return Some(Arc::clone(plan));
        }
        let ids = selection.ids();
        let plan = Arc::new(if ids.is_empty() {
            KeyPlan::default()
        } else {
            let grid = self.document.grid();
            let names = self.document.names();
            let order = match order {
                KeyOrder::View => grid_order(grid, names, &query),
                KeyOrder::Grid => None,
            };
            let list = free_keys_in(grid, names, order.as_deref(), start - 1);
            plan_keys(&self.document, ids, &list)
        });
        *self.key_plan.borrow_mut() = Some((key, Arc::clone(&plan)));
        Some(plan)
    }

    fn apply_keys(&mut self) -> Result<Outcome, EditError> {
        let plan = self.plan();
        self.preview_keys(None)?;
        match plan {
            Some(plan) if !plan.pairs.is_empty() => Ok(self
                .run(assign_names(plan.pairs.clone(), ASSIGN_LABEL))?
                .into()),
            _ => Ok(Outcome::Unchanged),
        }
    }

    fn free_targets(&self) -> Arc<Targets> {
        if let Some(targets) = self.free.borrow().as_ref()
            && targets.revision == self.document.revision()
        {
            return Arc::clone(targets);
        }
        let targets = Arc::new(self.build_targets(None));
        *self.free.borrow_mut() = Some(Arc::clone(&targets));
        targets
    }

    fn turn_start(&self, bounds: Option<Rect>) -> Option<TurnStart> {
        let bounds = box_of(bounds?);
        if let Some(frame) = self.own_frame() {
            return Some(TurnStart {
                pivot: centre_of(frame.frame),
                base: frame.angle,
                frame,
            });
        }
        let frame = TurnFrame {
            frame: bounds,
            angle: 0.0,
        };
        let centre = centre_of(bounds);
        if self
            .single()
            .is_some_and(|e| e.shape.rotation().is_none() && turnable(&e.shape))
        {
            return Some(TurnStart {
                pivot: centre,
                base: 0.0,
                frame,
            });
        }
        let selection = self.session.selection();
        match self.turned {
            Some(kept)
                if kept.selection == selection.revision()
                    && kept.revision == self.document.revision() =>
            {
                Some(TurnStart {
                    pivot: kept.pivot,
                    base: kept.sum,
                    frame,
                })
            }
            _ => Some(TurnStart {
                pivot: centre,
                base: 0.0,
                frame,
            }),
        }
    }

    fn keep_turn(&mut self, change_set: &ChangeSet, pivot: Point, sum: f64) {
        let shift = match change_set.elements.first() {
            Some(ElementChange::Update { after, .. }) => self
                .document
                .get(&after.id)
                .map(|now| geom_of(&now.shape).anchor() - geom_of(&after.shape).anchor())
                .unwrap_or(Vec2::ZERO),
            _ => Vec2::ZERO,
        };
        self.turned = Some(Turned {
            selection: self.session.selection().revision(),
            revision: self.document.revision(),
            pivot: pivot + shift,
            sum,
        });
    }

    fn token(&self, id: GestureId) -> Result<&Gesture, EditError> {
        let gesture = self
            .gesture
            .as_ref()
            .filter(|g| g.id == id)
            .ok_or(EditError::Stale)?;
        self.access.check(gesture.need)?;
        Ok(gesture)
    }

    fn step_context(&self) -> StepContext<'static> {
        StepContext {
            canvas: canvas_box(self.document.canvas()),
            snap: None,
            snapping: if self.snap {
                Snapping::On
            } else {
                Snapping::Off
            },
            zoom: self.camera.zoom,
        }
    }

    fn preview(&mut self, sample: &GestureSample) {
        let context = self.step_context();
        let Some(gesture) = self.gesture.as_mut() else {
            return;
        };
        gesture.preview(&context, sample);
        if gesture.guides.is_empty() || gesture.kind == GestureKind::Marquee {
            return;
        }
        let document = &self.document;
        let selection = &gesture.selection;
        let mut found = Vec::new();
        gesture.guides = extend_guides(&gesture.guides, context.canvas, context.zoom, |strip| {
            found.clear();
            document.search(strip.edges(), &mut found);
            found
                .iter()
                .map(|id| {
                    let slot = document.slot_of(id)?;
                    let fact = document.fact(slot)?;
                    (fact.bits & bits::HIDDEN == 0 && !selection.holds(slot))
                        .then(|| box_of(fact.rect))
                })
                .collect::<Vec<_>>()
        });
    }

    fn begin(&mut self, intent: GestureIntent) -> Result<Gesture, EditError> {
        let need = match need_of(&intent) {
            StepNeed::Select => Need::Select,
            StepNeed::Edit => Need::Edit,
        };
        self.gate(need)?;
        let selection = Arc::clone(self.session.selection());
        let info = self.selection();
        let kind = intent.kind();
        if matches!(
            kind,
            GestureKind::Move | GestureKind::Resize | GestureKind::Rotate | GestureKind::Style
        ) {
            if selection.is_empty() {
                return Err(EditError::Invalid(InvalidReason::EmptySelection));
            }
            if kind == GestureKind::Rotate && turns_nothing(&info.kinds) {
                return Err(EditError::Invalid(InvalidReason::NoTurn));
            }
            if kind != GestureKind::Style {
                locked_in(&self.context())?;
            }
        }
        let bounds = matches!(
            kind,
            GestureKind::Move | GestureKind::Resize | GestureKind::Rotate
        )
        .then_some(info.bounds)
        .flatten();
        let motion = match intent {
            GestureIntent::Move { at } => Motion::Move { at },
            GestureIntent::Marquee { at } => Motion::Marquee { at },
            GestureIntent::Style(field) => Motion::Style(field),
            GestureIntent::Rotate { at } => {
                let start = self
                    .turn_start(bounds)
                    .ok_or(EditError::Invalid(InvalidReason::NoTurn))?;
                Motion::Turn { at, start }
            }
            GestureIntent::Resize { at, handle } => {
                let held = bounds.map(box_of);
                let own = self.own_frame().zip(held).map(|(frame, held)| {
                    OwnStart::new(frame, held, canvas_box(self.document.canvas()))
                });
                let keep = match own {
                    Some(own) if !own.quarter() => self
                        .single()
                        .is_some_and(|e| e.shape.kind() == ShapeKind::Image),
                    _ => {
                        let members: Vec<Member> = selection
                            .slots()
                            .iter()
                            .filter_map(|slot| self.document.at(*slot))
                            .map(|e| Member {
                                kind: e.shape.kind(),
                                angle: e.shape.rotation().unwrap_or(0.0),
                            })
                            .collect();
                        keeps_ratio(&members)
                    }
                };
                let ratio = if keep { Ratio::Keep } else { Ratio::Free };
                Motion::Resize(ResizeStart::new(at, handle, held, own, ratio))
            }
            GestureIntent::PointMarquee { .. }
            | GestureIntent::Anchors { .. }
            | GestureIntent::PointHandle { .. }
            | GestureIntent::Bend { .. }
            | GestureIntent::PointBox { .. } => {
                return Err(EditError::Invalid(InvalidReason::Edit(
                    "not-editing".to_owned(),
                )));
            }
        };
        let snaps = self.snap
            && snaps_for(&intent)
            && !matches!(&motion, Motion::Resize(start) if !start.snaps());
        let snap = snaps.then(|| self.snap_targets());
        self.gestures += 1;
        Ok(Gesture::new(
            GestureId(self.gestures),
            kind,
            need,
            selection,
            bounds.map(box_of),
            snap,
            motion,
        ))
    }

    fn selection_box(&self) -> Option<(SelectionBox, Vec<ShapeKind>)> {
        let info = self.selection();
        let locked = info.locked;
        let own = self.own_frame().map(|own| SelectionBox {
            frame: own.frame,
            angle: Some(own.angle),
            locked,
        });
        let found = own.or_else(|| {
            info.bounds.map(|bounds| SelectionBox {
                frame: box_of(bounds),
                angle: None,
                locked,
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
        if let Some(name) = patch.name {
            let targets = ids
                .clone()
                .unwrap_or_else(|| self.session.selection().ids().to_vec());
            outcome = later(outcome, self.run(rename_each(targets, name))?.into());
        }
        if fields == Patch::default() {
            return Ok(outcome);
        }
        Ok(later(
            outcome,
            self.run(set_fields(ids, fields, label, coalesce))?.into(),
        ))
    }
}

impl Contract for Engine {
    fn mode(&self) -> EngineMode {
        self.access.mode()
    }

    fn snap(&self) -> bool {
        self.snap
    }

    fn snapshot(&self) -> doc::Document {
        doc::Document {
            name: self.document.name().to_owned(),
            canvas: self.document.canvas().clone(),
            grid: self.document.grid().clone(),
            elements: self
                .document
                .elements()
                .map(|element| element.as_ref().clone())
                .collect(),
        }
    }

    fn doc(&self) -> DocInfo {
        self.projections.doc(|| DocInfo {
            generation: self.document.generation(),
            revision: self.document.revision(),
            name: self.document.name().to_owned(),
            total: self.document.len(),
            kinds: self.stats.kinds(),
            issue_count: self.document.names().flagged_count(),
            unbound: self.document.names().unbound_count(),
            canvas: self.document.canvas().clone(),
            min_size: self.stats.min_size(),
            undo: self.history.undo_label().map(str::to_owned),
            redo: self.history.redo_label().map(str::to_owned),
        })
    }

    fn selection(&self) -> SelectionInfo {
        self.projections
            .selection(&self.document, self.session.selection())
    }

    fn points(&self) -> PointsInfo {
        PointsInfo {
            generation: self.document.generation(),
            revision: self.document.revision(),
            ..PointsInfo::default()
        }
    }

    fn gesture(&self) -> GestureInfo {
        GestureInfo {
            generation: self.document.generation(),
            revision: self.document.revision(),
            ..self
                .gesture
                .as_ref()
                .map_or_else(GestureInfo::default, Gesture::info)
        }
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

    fn suggest_name(&self, id: &ElementId, draft: Option<&str>) -> Option<String> {
        if self.access.mode() == EngineMode::Closed {
            return None;
        }
        let element = self.document.get(id)?;
        self.document.names().suggest(element, draft)
    }

    fn key_options(&self, id: &ElementId, draft: &str) -> Vec<String> {
        if self.access.mode() == EngineMode::Closed
            || !self.document.get(id).is_some_and(|e| bindable(e))
        {
            return Vec::new();
        }
        let names = self.document.names();
        rank_keys(&self.free_keys(), draft, |key| names.has(key), KEY_OPTIONS)
    }

    fn key_plan(&self) -> KeyPlanInfo {
        let plan = self.plan();
        let query = self.names_query.borrow();
        let pairs = plan.as_ref().map_or(&[][..], |plan| plan.pairs.as_slice());
        KeyPlanInfo {
            active: plan.is_some(),
            shapes: plan.as_ref().map_or(0, |plan| plan.shapes),
            assigned: pairs.len(),
            left: plan.as_ref().map_or(0, |plan| plan.left),
            skipped: plan.as_ref().map_or(0, |plan| plan.skipped),
            keys: plan.as_ref().map_or(0, |plan| plan.keys),
            first: pairs.first().map(|pair| pair.name.clone()),
            last: pairs.last().map(|pair| pair.name.clone()),
            view_filter: query.filter,
            view_sorted: query.sort.is_some(),
            view_search: query.search.clone(),
        }
    }

    fn key_pairs(&self) -> Vec<KeyPair> {
        self.plan().map_or_else(Vec::new, |plan| plan.pairs.clone())
    }

    fn grid(&self) -> GridInfo {
        let names = self.document.names();
        let bindable = names.bindable_count();
        let unbound = names.unbound_count();
        GridInfo {
            generation: self.document.generation(),
            revision: self.document.revision(),
            headers: self.document.grid().headers.clone(),
            row_count: self.document.grid().rows.len(),
            rows: names.totals(),
            elements: ElementTotals {
                bound: bindable - unbound,
                unbound,
                off: self.document.len() - bindable,
            },
            problem: self.grid_problem,
        }
    }

    fn grid_rows(&self, query: &GridQuery, page: usize) -> GridPage {
        if self.access.mode() != EngineMode::Closed {
            self.names_query.borrow_mut().clone_from(query);
        }
        let grid = self.document.grid();
        let names = self.document.names();
        let order = self.grid_view(query);
        let total = order.as_ref().map_or(grid.rows.len(), |order| order.len());
        let start = page.saturating_mul(GRID_PAGE).min(total);
        let taken = names.row_keys();
        let rows = (start..total.min(start + GRID_PAGE))
            .map(|i| {
                let index = order.as_ref().map_or(i, |order| order[i]);
                let cells = &grid.rows[index];
                let key = cells.first().map_or("", String::as_str);
                let issues = names.row_issues(key);
                GridRowInfo {
                    index,
                    cells: cells.clone(),
                    status: names.row_status(key),
                    holders: if key.is_empty() { 0 } else { names.bound(key) },
                    suggestion: key_suggestion(key, &issues, &taken),
                    issues,
                }
            })
            .collect();
        GridPage {
            generation: self.document.generation(),
            revision: self.document.revision(),
            total,
            start,
            rows,
        }
    }

    fn key_holders(&self, key: &str) -> usize {
        if self.access.mode() == EngineMode::Closed || key.is_empty() {
            return 0;
        }
        self.document.names().bound(key)
    }

    fn binding(&self) -> Option<BindingInfo> {
        let selection = self.session.selection();
        if selection.len() != 1 {
            return None;
        }
        let id = selection.primary()?;
        let element = self.document.get(id)?;
        let names = self.document.names();
        let issues = names.issues_of(element);
        let status = names.bind_status(element);
        Some(BindingInfo {
            id: id.clone(),
            status,
            row: (status == BindStatus::Bound)
                .then(|| names.first_row(name_of(element)))
                .flatten(),
            name: name_of(element).to_owned(),
            issues: issues.iter().map(|issue| issue.key().to_owned()).collect(),
            suggestions: if issues.has_error() {
                self.name_suggestions(element)
            } else {
                Vec::new()
            },
        })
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

    fn resources(&self) -> ResourcesInfo {
        ResourcesInfo {
            generation: self.document.generation(),
            revision: self.document.revision(),
            resources: self.resources,
        }
    }

    fn stamp(&self) -> Stamp {
        Stamp {
            generation: self.document.generation(),
            revision: self.document.revision(),
        }
    }

    fn edited_since(&self, revision: u64) -> Option<mappd_model::engine::Edited> {
        self.document.edited_since(revision)
    }

    fn document_assets(&self) -> Vec<String> {
        let assets: BTreeSet<&str> = self
            .document
            .elements()
            .filter_map(|e| asset_of(e))
            .collect();
        assets.into_iter().map(str::to_owned).collect()
    }

    fn live_assets(&self) -> BTreeSet<String> {
        self.document
            .elements()
            .filter_map(|e| asset_of(e))
            .chain(self.history.pinned_assets())
            .map(str::to_owned)
            .collect()
    }

    fn prepare(&self, document: doc::Document, keep: Keep) -> Box<dyn Prepared> {
        Box::new(Prepare::load(
            document,
            &self.document,
            keep,
            self.kept(keep),
        ))
    }

    fn install(&mut self, prepared: Box<dyn Prepared>) -> Result<u64, EditError> {
        if self.access.mode() == EngineMode::Closed {
            return Err(EditError::Closed);
        }
        if !prepared.done() || self.gesture.is_some() {
            return Err(EditError::Busy);
        }
        let any: Box<dyn Any> = prepared;
        let mut prepared = *any
            .downcast::<Prepare>()
            .map_err(|_| EditError::Invalid(InvalidReason::ForeignPrepare))?;
        if prepared
            .kept
            .as_ref()
            .is_some_and(|kept| kept.selection.revision() != self.session.selection().revision())
        {
            return Err(EditError::Stale);
        }
        let kept = prepared.kept.take();
        let Some(Ready { content, built }) = prepared.take() else {
            return Err(EditError::Busy);
        };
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

    fn set_mode(&mut self, mode: EngineMode) {
        self.access.set(mode);
        if self
            .gesture
            .as_ref()
            .is_some_and(|g| self.access.check(g.need).is_err())
        {
            self.gesture = None;
            self.mark(Changes::NONE.with(Slice::Gesture));
        }
        self.mark(Changes::NONE.with(Slice::Access));
    }

    fn set_resources(&mut self, resources: Resources) {
        self.resources = resources;
        self.mark(Changes::NONE.with(Slice::Resources));
    }

    fn end_session(&mut self) {
        self.history.clear();
    }

    fn close(&mut self) {
        self.access.close();
        self.gesture = None;
        self.history.clear();
        self.pending = Changes::NONE;
        self.scene.clear();
    }

    fn dispatch(&mut self, action: Action) -> EditResult {
        match action {
            Action::Undo => Ok(self.undo()?.into()),
            Action::Redo => Ok(self.redo()?.into()),
            Action::Select(intent) => {
                self.gate(Need::Select)?;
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
            Action::RenameTo { id, name } => Ok(self.run(rename(id, name))?.into()),
            Action::ApplySuggestion { id, draft } => {
                Ok(self.run(apply_suggestion(id, draft))?.into())
            }
            Action::FixNames(scope) => {
                let ids = match scope {
                    FixScope::All => None,
                    FixScope::Selection => Some(self.session.selection().ids().to_vec()),
                };
                Ok(self.run(fix_names(ids))?.into())
            }
            Action::EditText {
                id,
                text,
                top,
                size,
                label,
            } => Ok(self.run(edit_text(id, text, top, size, label))?.into()),
            Action::ReplacePath {
                id,
                before,
                path,
                label,
            } => Ok(self.run(replace_path(id, *before, path, label))?.into()),
            Action::Snap(on) => {
                self.access.check(Need::Read)?;
                if self.snap != on {
                    self.snap = on;
                    self.mark(Changes::NONE.with(Slice::Access));
                }
                Ok(Outcome::Unchanged)
            }
            Action::Copy => {
                self.access.check(Need::Read)?;
                Ok(Outcome::Unchanged)
            }
            Action::PreviewKeys { order, start } => {
                self.preview_keys(Some((order, start.max(1))))?;
                Ok(Outcome::Unchanged)
            }
            Action::ClearKeys => {
                self.preview_keys(None)?;
                Ok(Outcome::Unchanged)
            }
            Action::ApplyKeys => self.apply_keys(),
            Action::SetCells { writes, label } => self.run_grid(set_cells(writes, label)),
            Action::WriteBlock { row, col, block } => self.run_grid(write_block(row, col, block)),
            Action::InsertRows { at, count } => self.run_grid(insert_blank_rows(at, count)),
            Action::AddKeyRows(keys) => self.run_grid(add_key_rows(keys)),
            Action::AddElementRows(ids) => self.run_grid(add_element_rows(ids)),
            Action::AddSelectionRows => self.run_grid(add_selection_rows()),
            Action::RemoveRows(indexes) => self.run_grid(remove_rows(indexes)),
            Action::MoveRows { from, count, to } => self.run_grid(move_rows(from, count, to)),
            Action::InsertColumns { at, headers } => self.run_grid(insert_columns(at, headers)),
            Action::RemoveColumns { at, count } => self.run_grid(remove_columns(at, count)),
            Action::RenameHeader { col, name } => self.run_grid(rename_header(col, name)),
            Action::ClearGridProblem => self.clear_grid_problem(),
            Action::ReplaceGrid { grid, label } => self.run_grid(replace_grid(grid, label)),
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
        let gesture = self.begin(intent)?;
        let id = gesture.id;
        self.gesture = Some(gesture);
        self.mark(Changes::NONE.with(Slice::Gesture));
        Ok(id)
    }

    fn move_gesture(&mut self, id: GestureId, sample: GestureSample) -> Result<(), EditError> {
        self.token(id)?;
        self.preview(&sample);
        self.mark(Changes::NONE.with(Slice::Gesture));
        Ok(())
    }

    fn commit_gesture(&mut self, id: GestureId, sample: Option<GestureSample>) -> EditResult {
        self.token(id)?;
        if let Some(sample) = &sample {
            self.preview(sample);
        }
        let Some(gesture) = self.gesture.take() else {
            return Ok(Outcome::Unchanged);
        };
        self.mark(Changes::NONE.with(Slice::Gesture));
        let planned = gesture::plan(&gesture, &self.context())?;
        self.access.check(gesture.need)?;
        let Planned::Plan(plan) = planned else {
            return Ok(Outcome::Unchanged);
        };
        let ran = self.commit_plan(*plan)?;
        if let (Ran::Applied(commit), Preview::Turn(step), Motion::Turn { start, .. }) =
            (&ran, &gesture.preview, &gesture.motion)
        {
            let change_set = Arc::clone(&commit.change_set);
            self.keep_turn(&change_set, start.pivot, step.to);
        }
        Ok(ran.into())
    }

    fn cancel_gesture(&mut self, id: GestureId) {
        if self.token(id).is_ok() {
            self.gesture = None;
            self.mark(Changes::NONE.with(Slice::Gesture));
        }
    }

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

    fn snap_point(&self, at: Point, zoom: f64) -> PointSnap {
        if !self.snap {
            return PointSnap {
                at,
                x: None,
                y: None,
            };
        }
        let targets = self.free_targets();
        snap_point(
            targets.view(),
            Some(canvas_box(self.document.canvas())),
            at,
            zoom,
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
