use std::collections::BTreeSet;

use kurbo::{Point, Rect, Size};
use mappd_model::doc::{Camera, Document, Element, ElementId, Shape, ShapeKind};
use mappd_model::engine::{
    Action, BindingInfo, Changes, DocInfo, EditError, EditResult, Engine, EngineMode, Flag,
    GRID_PAGE, GestureId, GestureIntent, GestureSample, GridFilter, GridInfo, GridPage, GridQuery,
    GridRowInfo, Handle, KeyPlanInfo, KindCounts, Outcome, PointPart, PointSelect, PointsInfo,
    ROWS_PAGE, RowBind, RowFilter, RowInfo, RowStatus, RowsPage, SelectIntent, SelectedRow,
    SelectionInfo, Slice, Versions,
};
use mappd_model::wire::project::{Manifest, parse_lines};

const SAMPLE_MANIFEST: &str = include_str!("../../../fixtures/sample/mappd.json");
const SAMPLE_LINES: &str = include_str!("../../../fixtures/sample/elements.jsonl");

#[derive(Clone, Debug, PartialEq)]
pub enum Call {
    Dispatch(Action),
    Load,
    Hover(Option<ElementId>),
    MoveCamera(Camera),
    StartGesture(GestureIntent),
    MoveGesture(GestureId, GestureSample),
    CommitGesture(GestureId),
    CancelGesture(GestureId),
    SelectPoints(PointSelect),
    HoverPoint(Option<PointPart>),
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
    generation: u64,
    selection_revision: u64,
    next_gesture: u64,
    pending: Changes,
    versions: Versions,
    calls: Vec<Call>,
}

pub fn sample_document() -> (Document, Option<Camera>) {
    let manifest = Manifest::parse(SAMPLE_MANIFEST.as_bytes()).expect("sample manifest parses");
    let shapes = parse_lines(SAMPLE_LINES, manifest.shapes).expect("sample lines parse");
    let elements = shapes
        .into_iter()
        .enumerate()
        .map(|(i, mut shape)| {
            if shape.base().name.is_none() {
                shape.base_mut().name = Some(format!("{}_{}", prefix(shape.kind()), i + 1));
            }
            Element {
                id: ElementId(format!("e{i}")),
                order_key: format!("{i:08}"),
                shape,
            }
        })
        .collect();
    let document = Document {
        name: manifest.name,
        canvas: manifest.canvas,
        grid: manifest.grid,
        elements,
    };
    (document, manifest.camera)
}

fn prefix(kind: ShapeKind) -> &'static str {
    match kind {
        ShapeKind::Rect => "rect",
        ShapeKind::Circle => "circle",
        ShapeKind::Path => "path",
        ShapeKind::Text => "text",
        ShapeKind::Image => "image",
    }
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

fn name_of(element: &Element) -> &str {
    element.shape.base().name.as_deref().unwrap_or_default()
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
            generation: 1,
            selection_revision: 0,
            next_gesture: 0,
            pending: Changes::ALL,
            versions: Versions::default(),
            calls: Vec::new(),
        }
    }

    pub fn calls(&self) -> &[Call] {
        &self.calls
    }

    pub fn set_mode(&mut self, mode: EngineMode) {
        self.mode = mode;
        self.pending.insert(Slice::Access);
    }

    pub fn set_history(&mut self, undo: Option<&str>, redo: Option<&str>) {
        self.undo = undo.map(str::to_owned);
        self.redo = redo.map(str::to_owned);
        self.pending.insert(Slice::Doc);
    }

    fn edit_check(&self) -> Result<(), EditError> {
        match self.mode {
            EngineMode::Ready => Ok(()),
            EngineMode::ReadOnly => Err(EditError::ReadOnly),
            EngineMode::Loading => Err(EditError::Loading),
            EngineMode::Closed => Err(EditError::Closed),
        }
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
        self.changed_doc();
        Outcome::Applied {
            label: format!("Toggle {flag:?}"),
        }
    }

    fn changed_doc(&mut self) {
        self.generation += 1;
        self.pending
            .merge(Changes::of(&[Slice::Doc, Slice::Rows, Slice::Summary]));
    }

    fn element_at(&self, id: &ElementId) -> Option<&Element> {
        self.document.elements.iter().find(|e| &e.id == id)
    }
}

impl Engine for FakeEngine {
    fn mode(&self) -> EngineMode {
        self.mode
    }

    fn doc(&self) -> DocInfo {
        let mut kinds = KindCounts::default();
        for element in &self.document.elements {
            kinds.add(element.shape.kind());
        }
        DocInfo {
            generation: self.generation,
            name: self.document.name.clone(),
            total: self.document.elements.len(),
            kinds,
            issue_count: 0,
            unbound: 0,
            canvas: self.document.canvas.clone(),
            min_size: Size::new(1.0, 1.0),
            undo: self.undo.clone(),
            redo: self.redo.clone(),
            mode: self.mode,
            snap: self.snap,
        }
    }

    fn selection(&self) -> SelectionInfo {
        let chosen: Vec<&Element> = self
            .document
            .elements
            .iter()
            .filter(|e| self.selection.contains(&e.id))
            .collect();
        let mut kinds: Vec<ShapeKind> = chosen.iter().map(|e| e.shape.kind()).collect();
        kinds.sort_by_key(|k| *k as u8);
        kinds.dedup();
        SelectionInfo {
            generation: self.generation,
            revision: self.selection_revision,
            size: chosen.len(),
            primary: self.primary.clone(),
            kinds,
            bounds: chosen
                .iter()
                .map(|e| bounds(&e.shape))
                .reduce(|a, b| a.union(b)),
            locked: chosen.iter().any(|e| e.shape.base().locked),
            ..SelectionInfo::default()
        }
    }

    fn points(&self) -> PointsInfo {
        PointsInfo::default()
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
        KeyPlanInfo::default()
    }

    fn grid(&self) -> GridInfo {
        GridInfo {
            generation: self.generation,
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
            total: listed.len(),
            start,
            rows,
        }
    }

    fn binding(&self) -> Option<BindingInfo> {
        None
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

    fn load(&mut self, document: Document, camera: Option<Camera>) {
        self.calls.push(Call::Load);
        *self = FakeEngine {
            calls: std::mem::take(&mut self.calls),
            ..FakeEngine::new(document, camera)
        };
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
                self.pending.insert(Slice::Doc);
                Ok(Outcome::Unchanged)
            }
            Action::Toggle(flag) => {
                self.edit_check()?;
                Ok(self.toggle(flag))
            }
            Action::RenameProject(name) => {
                self.edit_check()?;
                self.document.name = name;
                self.changed_doc();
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
        self.calls.push(Call::StartGesture(intent));
        self.edit_check()?;
        self.next_gesture += 1;
        self.pending.insert(Slice::Gesture);
        Ok(GestureId(self.next_gesture))
    }

    fn move_gesture(&mut self, id: GestureId, sample: GestureSample) -> Result<(), EditError> {
        self.calls.push(Call::MoveGesture(id, sample));
        self.pending.insert(Slice::Gesture);
        Ok(())
    }

    fn commit_gesture(&mut self, id: GestureId, _sample: Option<GestureSample>) -> EditResult {
        self.calls.push(Call::CommitGesture(id));
        self.pending.insert(Slice::Gesture);
        Ok(Outcome::Unchanged)
    }

    fn cancel_gesture(&mut self, id: GestureId) {
        self.calls.push(Call::CancelGesture(id));
        self.pending.insert(Slice::Gesture);
    }

    fn select_points(&mut self, intent: PointSelect) -> Result<(), EditError> {
        self.calls.push(Call::SelectPoints(intent));
        Ok(())
    }

    fn hover_point(&mut self, part: Option<PointPart>) {
        self.calls.push(Call::HoverPoint(part));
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
