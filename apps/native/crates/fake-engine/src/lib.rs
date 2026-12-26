use std::any::Any;
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;
use std::time::Duration;

use kurbo::{Point, Rect, Size};
use mappd_model::doc::{Camera, Document, Element, ElementId, PathData, Shape, ShapeKind};
use mappd_model::engine::{
    Action, BindingInfo, Changes, DocInfo, EditError, EditResult, Engine, EngineMode, Field,
    FieldValue, Flag, GRID_PAGE, GestureId, GestureInfo, GestureIntent, GestureKind, GestureSample,
    GridFilter, GridInfo, GridPage, GridQuery, GridRowInfo, Handle, InvalidReason, Keep, KeyPair,
    KeyPlanInfo, KindCounts, Outcome, PointPart, PointSelect, PointSnap, PointsInfo, Prepared,
    ROWS_PAGE, Resources, ResourcesInfo, RowBind, RowFilter, RowInfo, RowStatus, RowsPage, Scalar,
    SelectIntent, SelectedRow, SelectionInfo, Slice, Stamp, Versions,
};
use mappd_transfer::project::parse_project;
use mappd_transfer::shape::KeepModes;

const SAMPLE: &[u8] = include_bytes!("../../../fixtures/sample.mappd");

#[derive(Clone, Debug, PartialEq)]
pub enum Call {
    Dispatch(Action),
    Install(u64),
    SetMode(EngineMode),
    SetResources(Resources),
    EndSession,
    Close,
    Hover(Option<ElementId>),
    MoveCamera(Camera),
    StartGesture(GestureIntent),
    MoveGesture(GestureId, GestureSample),
    CommitGesture(GestureId),
    CancelGesture(GestureId),
    SelectPoints(PointSelect),
    HoverPoint(Option<PointPart>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Need {
    Select,
    Edit,
}

fn need_of(kind: GestureKind) -> Need {
    match kind {
        GestureKind::Marquee | GestureKind::PointMarquee => Need::Select,
        _ => Need::Edit,
    }
}

fn check(mode: EngineMode, need: Need) -> Result<(), EditError> {
    match (mode, need) {
        (EngineMode::Closed, _) => Err(EditError::Closed),
        (EngineMode::Ready, _) | (EngineMode::ReadOnly, Need::Select) => Ok(()),
        (EngineMode::ReadOnly, Need::Edit) => Err(EditError::ReadOnly),
        (EngineMode::Loading, _) => Err(EditError::Loading),
    }
}

#[derive(Clone, Debug, Default)]
pub struct Journal(Rc<RefCell<Vec<Call>>>);

impl Journal {
    fn push(&self, call: Call) {
        self.0.borrow_mut().push(call);
    }

    pub fn calls(&self) -> Vec<Call> {
        self.0.borrow().clone()
    }

    pub fn clear(&self) {
        self.0.borrow_mut().clear();
    }
}

pub struct FakeEngine {
    mode: EngineMode,
    document: Document,
    camera: Camera,
    selection: BTreeSet<ElementId>,
    primary: Option<ElementId>,
    hovered: Option<ElementId>,
    snap: bool,
    undo: Option<String>,
    redo: Option<String>,
    resources: Resources,
    generation: u64,
    revision: u64,
    edits: Vec<(u64, Vec<ElementId>)>,
    edit_floor: u64,
    selection_revision: u64,
    next_gesture: u64,
    gesture: Option<(GestureId, GestureKind)>,
    pending: Changes,
    versions: Versions,
    calls: Journal,
    points: PointsInfo,
    key_plan: KeyPlanInfo,
    key_pairs: Vec<KeyPair>,
    binding: Option<BindingInfo>,
}

pub fn sample_document() -> (Document, Option<Camera>) {
    let parsed = parse_project(SAMPLE, |_| false, &KeepModes).expect("sample project parses");
    (parsed.document, parsed.camera)
}

pub fn bounds(shape: &Shape) -> Rect {
    match shape {
        Shape::Rect(s) => Rect::from_origin_size(s.origin, s.size),
        Shape::Text(s) => Rect::from_origin_size(s.origin, s.size),
        Shape::Image(s) => Rect::from_origin_size(s.origin, s.size),
        Shape::Circle(s) => Rect::from_center_size(s.center, Size::new(s.r * 2.0, s.r * 2.0)),
        Shape::Path(s) => {
            s.path
                .nodes
                .iter()
                .flat_map(|n| n.points)
                .map(|p| Rect::from_points(p, p))
                .reduce(|a, b| a.union(b))
                .unwrap_or_default()
                + s.origin.to_vec2()
        }
    }
}

fn turn_of(element: &Element) -> Option<f64> {
    match &element.shape {
        Shape::Rect(s) => Some(s.rotation.unwrap_or(0.0)),
        Shape::Text(s) => Some(s.rotation.unwrap_or(0.0)),
        Shape::Image(s) => Some(s.rotation.unwrap_or(0.0)),
        Shape::Circle(_) | Shape::Path(_) => None,
    }
}

fn own_size(shape: &Shape) -> Option<Size> {
    match shape {
        Shape::Rect(s) => s.rotation.map(|_| s.size),
        Shape::Text(s) => s.rotation.map(|_| s.size),
        Shape::Image(s) => s.rotation.map(|_| s.size),
        Shape::Circle(_) | Shape::Path(_) => None,
    }
}

fn bindable_of(element: &Element) -> Option<bool> {
    match &element.shape {
        Shape::Rect(s) => Some(s.bindable),
        Shape::Circle(s) => Some(s.bindable),
        Shape::Path(s) => Some(s.bindable),
        Shape::Text(_) | Shape::Image(_) => None,
    }
}

fn scalars(element: &Element) -> Vec<(Field, Scalar)> {
    let base = element.shape.base();
    let mut out = vec![
        (Field::Locked, Scalar::Bool(base.locked)),
        (Field::Visible, Scalar::Bool(base.visible)),
    ];
    out.push((Field::Name, Scalar::Text(base.name.clone())));
    let paints = match &element.shape {
        Shape::Rect(s) => Some((s.fill, Some((s.stroke, s.stroke_width)))),
        Shape::Circle(s) => Some((s.fill, Some((s.stroke, s.stroke_width)))),
        Shape::Path(s) => Some((s.fill, Some((s.stroke, s.stroke_width)))),
        Shape::Text(s) => Some((s.fill, None)),
        Shape::Image(_) => None,
    };
    if let Some((fill, stroke)) = paints {
        out.push((Field::Fill, Scalar::Text(fill.to_string())));
        if let Some((stroke, width)) = stroke {
            out.push((Field::Stroke, Scalar::Text(stroke.to_string())));
            out.push((Field::StrokeWidth, Scalar::Number(width)));
        }
    }
    if let Shape::Text(s) = &element.shape {
        out.push((Field::FontSize, Scalar::Number(s.font_size)));
        out.push((Field::Text, Scalar::Text(s.text.clone())));
    }
    if let Some(bindable) = bindable_of(element) {
        out.push((Field::Bindable, Scalar::Bool(bindable)));
    }
    out
}

fn fields_of(chosen: &[&Element]) -> BTreeMap<Field, FieldValue> {
    let mut fields = BTreeMap::new();
    for element in chosen {
        for (field, value) in scalars(element) {
            fields
                .entry(field)
                .and_modify(|seen: &mut FieldValue| {
                    if *seen != FieldValue::Same(value.clone()) {
                        *seen = FieldValue::Mixed;
                    }
                })
                .or_insert(FieldValue::Same(value));
        }
    }
    fields
}

fn name_of(element: &Element) -> &str {
    &element.shape.base().name
}

fn matches(element: &Element, filter: &RowFilter) -> bool {
    let kind_ok = filter.kinds.is_empty() || filter.kinds.contains(&element.shape.kind());
    let search = filter.search.to_lowercase();
    kind_ok && (search.is_empty() || name_of(element).to_lowercase().contains(&search))
}

impl FakeEngine {
    pub fn sample() -> FakeEngine {
        let (document, camera) = sample_document();
        FakeEngine::new(document, camera)
    }

    pub fn new(document: Document, camera: Option<Camera>) -> FakeEngine {
        FakeEngine {
            mode: EngineMode::Ready,
            document,
            camera: camera.unwrap_or(Camera {
                pan: Point::ZERO,
                zoom: 1.0,
            }),
            selection: BTreeSet::new(),
            primary: None,
            hovered: None,
            snap: true,
            undo: None,
            redo: None,
            resources: Resources::default(),
            generation: 1,
            revision: 0,
            edits: Vec::new(),
            edit_floor: 0,
            selection_revision: 0,
            next_gesture: 0,
            gesture: None,
            pending: Changes::ALL,
            versions: Versions::default(),
            calls: Journal::default(),
            points: PointsInfo::default(),
            key_plan: KeyPlanInfo::default(),
            key_pairs: Vec::new(),
            binding: None,
        }
    }

    pub fn calls(&self) -> Vec<Call> {
        self.calls.calls()
    }

    pub fn journal(&self) -> Journal {
        self.calls.clone()
    }

    pub fn set_points(&mut self, points: PointsInfo) {
        self.points = points;
        self.pending.insert(Slice::Points);
    }

    pub fn set_key_plan(&mut self, plan: KeyPlanInfo) {
        self.key_plan = plan;
        self.pending.insert(Slice::Keys);
    }

    pub fn set_key_pairs(&mut self, pairs: Vec<KeyPair>) {
        self.key_pairs = pairs;
        self.pending.insert(Slice::Keys);
    }

    pub fn set_binding(&mut self, binding: Option<BindingInfo>) {
        self.binding = binding;
        self.pending.insert(Slice::Selection);
    }

    pub fn set_history(&mut self, undo: Option<&str>, redo: Option<&str>) {
        self.undo = undo.map(str::to_owned);
        self.redo = redo.map(str::to_owned);
        self.pending.insert(Slice::Doc);
    }

    fn edit_check(&self) -> Result<(), EditError> {
        check(self.mode, Need::Edit)
    }

    fn select(&mut self, intent: SelectIntent) {
        let ids: Vec<ElementId> = match intent {
            SelectIntent::Set(ids) => ids,
            SelectIntent::Add(ids) => self.selection.iter().cloned().chain(ids).collect(),
            SelectIntent::Toggle(id) => {
                let mut next = self.selection.clone();
                if !next.remove(&id) {
                    next.insert(id);
                }
                next.into_iter().collect()
            }
            SelectIntent::Listed(filter) => self
                .document
                .elements
                .iter()
                .filter(|e| matches(e, &filter))
                .map(|e| e.id.clone())
                .collect(),
            SelectIntent::All => self
                .document
                .elements
                .iter()
                .map(|e| e.id.clone())
                .collect(),
            SelectIntent::Rect { rect, .. } => self
                .document
                .elements
                .iter()
                .filter(|e| rect.contains_rect(bounds(&e.shape)))
                .map(|e| e.id.clone())
                .collect(),
            SelectIntent::None
            | SelectIntent::Range { .. }
            | SelectIntent::Same(_)
            | SelectIntent::Key(_) => Vec::new(),
        };
        self.primary = ids.last().cloned();
        self.selection = ids.into_iter().collect();
        self.selection_revision += 1;
        self.pending.merge(Changes::of(&[
            Slice::Selection,
            Slice::Rows,
            Slice::Summary,
        ]));
    }

    fn toggle(&mut self, flag: Flag) -> Outcome {
        let ids = self.selection.clone();
        for element in self
            .document
            .elements
            .iter_mut()
            .filter(|e| ids.contains(&e.id))
        {
            let base = element.shape.base_mut();
            match flag {
                Flag::Locked => base.locked = !base.locked,
                Flag::Visible => base.visible = !base.visible,
                Flag::Bindable => {}
            }
        }
        self.changed_ids(ids.into_iter().collect());
        Outcome::Applied {
            label: format!("Toggle {flag:?}"),
        }
    }

    fn edit_text(
        &mut self,
        id: ElementId,
        text: String,
        top: f64,
        size: Size,
        label: String,
    ) -> EditResult {
        let Some(at) = self.document.elements.iter().position(|e| e.id == id) else {
            return Err(EditError::Invalid(InvalidReason::Missing(id)));
        };
        if text.is_empty() {
            self.document.elements.remove(at);
            self.selection.clear();
            self.primary = None;
            self.changed_ids(vec![id]);
            self.pending.insert(Slice::Selection);
            return Ok(Outcome::Applied {
                label: "Delete".to_owned(),
            });
        }
        let Shape::Text(shape) = &mut self.document.elements[at].shape else {
            return Ok(Outcome::Unchanged);
        };
        shape.text = text;
        shape.size = Size::new(size.width, size.height.max(shape.font_size));
        shape.origin.y = top;
        self.changed_doc();
        Ok(Outcome::Applied { label })
    }

    fn replace_path(
        &mut self,
        id: ElementId,
        before: Element,
        path: PathData,
        label: String,
    ) -> EditResult {
        let Some(at) = self.document.elements.iter().position(|e| e.id == id) else {
            return Err(EditError::Stale);
        };
        let element = &mut self.document.elements[at];
        if *element != before {
            return Err(EditError::Stale);
        }
        let base = element.shape.base();
        if base.locked || !base.visible {
            return Err(EditError::Locked(vec![id]));
        }
        let Shape::Path(shape) = &mut element.shape else {
            return Err(EditError::Stale);
        };
        shape.closed = path.is_closed();
        shape.path = path;
        self.changed_doc();
        self.select(SelectIntent::Set(vec![id]));
        Ok(Outcome::Applied { label })
    }

    fn changed_doc(&mut self) {
        self.changed_ids(Vec::new());
        self.edits.clear();
        self.edit_floor = self.revision;
    }

    fn changed_ids(&mut self, ids: Vec<ElementId>) {
        self.revision += 1;
        self.edits.push((self.revision, ids));
        self.pending
            .merge(Changes::of(&[Slice::Doc, Slice::Rows, Slice::Summary]));
    }

    fn end_gesture(&mut self, id: GestureId) {
        if self.gesture.is_some_and(|(active, _)| active == id) {
            self.gesture = None;
        }
    }

    fn element_at(&self, id: &ElementId) -> Option<&Element> {
        self.document.elements.iter().find(|e| &e.id == id)
    }
}

impl Engine for FakeEngine {
    fn mode(&self) -> EngineMode {
        self.mode
    }

    fn snap(&self) -> bool {
        self.snap
    }

    fn snapshot(&self) -> Document {
        self.document.clone()
    }

    fn doc(&self) -> DocInfo {
        let mut kinds = KindCounts::default();
        for element in &self.document.elements {
            kinds.add(element.shape.kind());
        }
        DocInfo {
            generation: self.generation,
            revision: self.revision,
            name: self.document.name.clone(),
            total: self.document.elements.len(),
            kinds,
            issue_count: 0,
            unbound: 0,
            canvas: self.document.canvas.clone(),
            min_size: Size::new(1.0, 1.0),
            undo: self.undo.clone(),
            redo: self.redo.clone(),
        }
    }

    fn selection(&self) -> SelectionInfo {
        let chosen: Vec<&Element> = self
            .document
            .elements
            .iter()
            .filter(|e| self.selection.contains(&e.id))
            .collect();
        let single = match chosen.as_slice() {
            [only] => Some(*only),
            _ => None,
        };
        let mut kinds: Vec<ShapeKind> = chosen.iter().map(|e| e.shape.kind()).collect();
        kinds.sort_by_key(|k| *k as u8);
        kinds.dedup();
        SelectionInfo {
            generation: self.generation,
            revision: self.revision,
            selection_revision: self.selection_revision,
            summary_ready: true,
            size: chosen.len(),
            primary: self.primary.clone(),
            kinds,
            bounds: chosen
                .iter()
                .map(|e| bounds(&e.shape))
                .reduce(|a, b| a.union(b)),
            angle: single.and_then(turn_of),
            own_size: single.and_then(|e| own_size(&e.shape)),
            locked: chosen.iter().any(|e| e.shape.base().locked),
            fields: fields_of(&chosen),
            asset: single.and_then(|e| match &e.shape {
                Shape::Image(image) => image.asset_id.clone(),
                _ => None,
            }),
            bindable: chosen
                .iter()
                .filter(|e| bindable_of(e) == Some(true))
                .count(),
            rowless: 0,
        }
    }

    fn points(&self) -> PointsInfo {
        PointsInfo {
            generation: self.generation,
            revision: self.revision,
            ..self.points.clone()
        }
    }

    fn camera(&self) -> Camera {
        self.camera
    }

    fn rows(&self, filter: &RowFilter, page: usize) -> RowsPage {
        let listed: Vec<&Element> = self
            .document
            .elements
            .iter()
            .rev()
            .filter(|e| matches(e, filter))
            .collect();
        let start = (page * ROWS_PAGE).min(listed.len());
        let rows = listed[start..]
            .iter()
            .take(ROWS_PAGE)
            .map(|e| RowInfo {
                id: e.id.clone(),
                name: name_of(e).to_owned(),
                kind: e.shape.kind(),
                issues: Vec::new(),
                visible: e.shape.base().visible,
                locked: e.shape.base().locked,
                selected: self.selection.contains(&e.id),
                bind: RowBind::None,
            })
            .collect();
        RowsPage {
            generation: self.generation,
            revision: self.revision,
            total: listed.len(),
            start,
            rows,
        }
    }

    fn selected_row(&self, filter: &RowFilter) -> SelectedRow {
        let index = self.primary.as_ref().and_then(|primary| {
            self.document
                .elements
                .iter()
                .rev()
                .filter(|e| matches(e, filter))
                .position(|e| &e.id == primary)
        });
        SelectedRow {
            revision: self.selection_revision,
            index,
            errors: 0,
            size: self.selection.len(),
        }
    }

    fn suggest_name(&self, _id: &ElementId, _draft: Option<&str>) -> Option<String> {
        None
    }

    fn key_options(&self, _id: &ElementId, _draft: &str) -> Vec<String> {
        Vec::new()
    }

    fn key_plan(&self) -> KeyPlanInfo {
        self.key_plan.clone()
    }

    fn key_pairs(&self) -> Vec<KeyPair> {
        self.key_pairs.clone()
    }

    fn grid(&self) -> GridInfo {
        GridInfo {
            generation: self.generation,
            revision: self.revision,
            headers: self.document.grid.headers.clone(),
            row_count: self.document.grid.rows.len(),
            ..GridInfo::default()
        }
    }

    fn grid_rows(&self, query: &GridQuery, page: usize) -> GridPage {
        let search = query.search.to_lowercase();
        let listed: Vec<(usize, &Vec<String>)> = self
            .document
            .grid
            .rows
            .iter()
            .enumerate()
            .filter(|(_, row)| {
                search.is_empty() || row.iter().any(|c| c.to_lowercase().contains(&search))
            })
            .filter(|_| query.filter == GridFilter::All)
            .collect();
        let start = (page * GRID_PAGE).min(listed.len());
        let rows = listed[start..]
            .iter()
            .take(GRID_PAGE)
            .map(|(index, cells)| GridRowInfo {
                index: *index,
                cells: (*cells).clone(),
                status: RowStatus::Missing,
                issues: Vec::new(),
                holders: 0,
                suggestion: None,
            })
            .collect();
        GridPage {
            generation: self.generation,
            revision: self.revision,
            total: listed.len(),
            start,
            rows,
        }
    }

    fn binding(&self) -> Option<BindingInfo> {
        self.binding.clone()
    }

    fn key_holders(&self, key: &str) -> usize {
        if key.is_empty() {
            return 0;
        }
        self.document
            .elements
            .iter()
            .filter(|element| {
                let bindable = match &element.shape {
                    Shape::Rect(s) => s.bindable,
                    Shape::Circle(s) => s.bindable,
                    Shape::Path(s) => s.bindable,
                    Shape::Text(_) | Shape::Image(_) => false,
                };
                bindable && element.shape.base().name == key
            })
            .count()
    }

    fn element(&self, id: &ElementId) -> Option<Element> {
        self.element_at(id).cloned()
    }

    fn paint_order(&self, visit: &mut dyn FnMut(&Element)) {
        self.document.elements.iter().for_each(visit);
    }

    fn hovered(&self) -> Option<ElementId> {
        self.hovered.clone()
    }

    fn resources(&self) -> ResourcesInfo {
        ResourcesInfo {
            generation: self.generation,
            revision: self.revision,
            resources: self.resources,
        }
    }

    fn stamp(&self) -> Stamp {
        Stamp {
            generation: self.generation,
            revision: self.revision,
        }
    }

    fn edited_since(&self, revision: u64) -> Option<mappd_model::engine::Edited> {
        if revision < self.edit_floor {
            return None;
        }
        let mut edited = mappd_model::engine::Edited::default();
        for (_, ids) in self.edits.iter().filter(|(at, _)| *at > revision) {
            for id in ids {
                if !edited.elements.contains(id) {
                    edited.elements.push(id.clone());
                }
            }
        }
        Some(edited)
    }

    fn document_assets(&self) -> Vec<String> {
        let assets: BTreeSet<String> = self
            .document
            .elements
            .iter()
            .filter_map(|e| match &e.shape {
                Shape::Image(image) => image.asset_id.clone(),
                _ => None,
            })
            .collect();
        assets.into_iter().collect()
    }

    fn live_assets(&self) -> BTreeSet<String> {
        self.document_assets().into_iter().collect()
    }

    fn prepare(&self, document: Document, keep: Keep) -> Box<dyn Prepared> {
        Box::new(FakePrepared {
            document,
            keep,
            selection_revision: self.selection_revision,
            base_generation: self.generation,
            base_revision: self.revision,
            phase: Phase::Pending,
        })
    }

    fn install(&mut self, prepared: Box<dyn Prepared>) -> Result<u64, EditError> {
        if self.mode == EngineMode::Closed {
            return Err(EditError::Closed);
        }
        if !prepared.done() || self.gesture.is_some() {
            return Err(EditError::Busy);
        }
        let any: Box<dyn Any> = prepared;
        let prepared = any
            .downcast::<FakePrepared>()
            .map_err(|_| EditError::Invalid(InvalidReason::ForeignPrepare))?;
        if prepared.keep == Keep::Session && prepared.selection_revision != self.selection_revision
        {
            return Err(EditError::Stale);
        }
        self.document = prepared.document;
        self.generation += 1;
        self.edits.clear();
        self.edit_floor = self.revision;
        self.hovered = None;
        if prepared.keep == Keep::Session {
            let ids: BTreeSet<ElementId> = self
                .document
                .elements
                .iter()
                .map(|e| e.id.clone())
                .collect();
            self.selection.retain(|id| ids.contains(id));
            self.primary = self.primary.take().filter(|id| ids.contains(id));
        } else {
            self.selection.clear();
            self.primary = None;
        }
        self.selection_revision += 1;
        self.pending = Changes::ALL;
        self.calls.push(Call::Install(self.generation));
        Ok(self.generation)
    }

    fn set_mode(&mut self, mode: EngineMode) {
        self.calls.push(Call::SetMode(mode));
        self.mode = mode;
        if let Some((_, kind)) = self.gesture
            && check(mode, need_of(kind)).is_err()
        {
            self.gesture = None;
            self.pending.insert(Slice::Gesture);
        }
        self.pending.insert(Slice::Access);
    }

    fn set_resources(&mut self, resources: Resources) {
        self.calls.push(Call::SetResources(resources));
        self.resources = resources;
        self.pending.insert(Slice::Resources);
    }

    fn end_session(&mut self) {
        self.calls.push(Call::EndSession);
    }

    fn close(&mut self) {
        self.calls.push(Call::Close);
        self.mode = EngineMode::Closed;
        self.gesture = None;
        self.pending
            .merge(Changes::of(&[Slice::Access, Slice::Gesture]));
    }

    fn dispatch(&mut self, action: Action) -> EditResult {
        self.calls.push(Call::Dispatch(action.clone()));
        if self.mode == EngineMode::Closed {
            return Err(EditError::Closed);
        }
        match action {
            Action::Select(intent) => {
                self.select(intent);
                Ok(Outcome::Unchanged)
            }
            Action::Snap(on) => {
                self.snap = on;
                self.pending.insert(Slice::Access);
                Ok(Outcome::Unchanged)
            }
            Action::Toggle(flag) => {
                self.edit_check()?;
                Ok(self.toggle(flag))
            }
            Action::EditText {
                id,
                text,
                top,
                size,
                label,
            } => {
                self.edit_check()?;
                self.edit_text(id, text, top, size, label)
            }
            Action::ReplacePath {
                id,
                before,
                path,
                label,
            } => {
                self.edit_check()?;
                self.replace_path(id, *before, path, label)
            }
            Action::ReplaceGrid { grid, label } => {
                self.edit_check()?;
                if grid == self.document.grid {
                    return Ok(Outcome::Unchanged);
                }
                self.document.grid = grid;
                self.changed_doc();
                self.pending.insert(Slice::Grid);
                Ok(Outcome::Applied {
                    label: if label.is_empty() {
                        "Import grid".to_owned()
                    } else {
                        label
                    },
                })
            }
            Action::RenameProject(name) => {
                self.edit_check()?;
                self.document.name = name;
                self.changed_ids(Vec::new());
                Ok(Outcome::Applied {
                    label: "Rename project".to_owned(),
                })
            }
            _ => {
                self.edit_check()?;
                Ok(Outcome::Unchanged)
            }
        }
    }

    fn hover(&mut self, id: Option<ElementId>) {
        self.calls.push(Call::Hover(id.clone()));
        if self.hovered != id {
            self.hovered = id;
            self.pending.insert(Slice::Hover);
        }
    }

    fn move_camera(&mut self, camera: Camera) {
        self.calls.push(Call::MoveCamera(camera));
        self.camera = camera;
        self.pending.insert(Slice::Camera);
    }

    fn start_gesture(&mut self, intent: GestureIntent) -> Result<GestureId, EditError> {
        let kind = intent.kind();
        self.calls.push(Call::StartGesture(intent));
        check(self.mode, need_of(kind))?;
        if self.gesture.is_some() {
            return Err(EditError::Busy);
        }
        self.next_gesture += 1;
        let id = GestureId(self.next_gesture);
        self.gesture = Some((id, kind));
        self.pending.insert(Slice::Gesture);
        Ok(id)
    }

    fn move_gesture(&mut self, id: GestureId, sample: GestureSample) -> Result<(), EditError> {
        self.calls.push(Call::MoveGesture(id, sample));
        self.pending.insert(Slice::Gesture);
        Ok(())
    }

    fn commit_gesture(&mut self, id: GestureId, _sample: Option<GestureSample>) -> EditResult {
        self.calls.push(Call::CommitGesture(id));
        self.end_gesture(id);
        self.pending.insert(Slice::Gesture);
        Ok(Outcome::Unchanged)
    }

    fn cancel_gesture(&mut self, id: GestureId) {
        self.calls.push(Call::CancelGesture(id));
        self.end_gesture(id);
        self.pending.insert(Slice::Gesture);
    }

    fn select_points(&mut self, intent: PointSelect) -> Result<(), EditError> {
        self.calls.push(Call::SelectPoints(intent));
        Ok(())
    }

    fn hover_point(&mut self, part: Option<PointPart>) {
        self.calls.push(Call::HoverPoint(part));
    }

    fn snap_point(&self, at: Point, _zoom: f64) -> PointSnap {
        PointSnap {
            at,
            x: None,
            y: None,
        }
    }

    fn pick_at(&self, at: Point, tolerance: f64) -> Option<ElementId> {
        self.document
            .elements
            .iter()
            .rev()
            .find(|e| {
                e.shape.base().visible
                    && bounds(&e.shape).inflate(tolerance, tolerance).contains(at)
            })
            .map(|e| e.id.clone())
    }

    fn pick_handle(&self, _at: Point) -> Option<Handle> {
        None
    }

    fn pick_turn(&self, _at: Point) -> Option<Handle> {
        None
    }

    fn gesture(&self) -> GestureInfo {
        GestureInfo {
            generation: self.generation,
            revision: self.revision,
            kind: self.gesture.map(|(_, kind)| kind),
            ..GestureInfo::default()
        }
    }

    fn query_rect(&self, rect: Rect, limit: usize) -> Vec<ElementId> {
        self.document
            .elements
            .iter()
            .filter(|e| rect.overlaps(bounds(&e.shape)))
            .take(limit)
            .map(|e| e.id.clone())
            .collect()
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Pending,
    Done,
    Cancelled,
}

struct FakePrepared {
    document: Document,
    keep: Keep,
    selection_revision: u64,
    base_generation: u64,
    base_revision: u64,
    phase: Phase,
}

impl Prepared for FakePrepared {
    fn base_generation(&self) -> u64 {
        self.base_generation
    }

    fn base_revision(&self) -> u64 {
        self.base_revision
    }

    fn keep(&self) -> Keep {
        self.keep
    }

    fn done(&self) -> bool {
        self.phase == Phase::Done
    }

    fn step(&mut self, _budget: Duration) -> bool {
        if self.phase == Phase::Pending {
            self.phase = Phase::Done;
        }
        self.phase == Phase::Done
    }

    fn cancel(&mut self) {
        self.phase = Phase::Cancelled;
    }
}
