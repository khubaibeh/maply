use std::collections::BTreeSet;
use std::time::Duration;

use kurbo::{Point, Rect};
use mappd_fake_engine::FakeEngine;
use mappd_model::doc::{Camera, Document, Element, ElementId};
use mappd_model::engine::{
    Action, BindingInfo, Changes, DocInfo, EditError, EditResult, Engine, EngineMode, GestureId,
    GestureInfo, GestureIntent, GestureSample, GridInfo, GridPage, GridQuery, Handle, Keep,
    KeyPair, KeyPlanInfo, PointPart, PointSelect, PointSnap, PointsInfo, Prepared, Resources,
    ResourcesInfo, RowFilter, RowsPage, SelectedRow, SelectionInfo, Slice, Stamp, Versions,
};

pub fn install(engine: &mut dyn Engine, document: Document) -> u64 {
    let mut prepared = engine.prepare(document, Keep::Fresh);
    while !prepared.done() {
        prepared.step(Duration::from_millis(5));
    }
    engine.install(prepared).expect("install")
}

pub struct Edited {
    inner: FakeEngine,
    document: Option<Document>,
    bump: u64,
    pending: Changes,
}

impl Edited {
    pub fn new(document: Document) -> Edited {
        Edited {
            inner: FakeEngine::new(document, None),
            document: None,
            bump: 0,
            pending: Changes::default(),
        }
    }

    pub fn edit(&mut self, document: Document) {
        self.document = Some(document);
        self.bump += 1;
        self.pending
            .merge(Changes::of(&[Slice::Doc, Slice::Rows, Slice::Summary]));
    }

    pub fn load(&mut self, document: Document) -> u64 {
        self.document = None;
        install(&mut self.inner, document)
    }
}

impl Engine for Edited {
    fn mode(&self) -> EngineMode {
        self.inner.mode()
    }

    fn snap(&self) -> bool {
        self.inner.snap()
    }

    fn snapshot(&self) -> Document {
        self.document
            .clone()
            .unwrap_or_else(|| self.inner.snapshot())
    }

    fn doc(&self) -> DocInfo {
        let mut doc = self.inner.doc();
        doc.revision += self.bump;
        if let Some(document) = &self.document {
            doc.total = document.elements.len();
            doc.canvas = document.canvas.clone();
        }
        doc
    }

    fn selection(&self) -> SelectionInfo {
        self.inner.selection()
    }

    fn points(&self) -> PointsInfo {
        self.inner.points()
    }

    fn gesture(&self) -> GestureInfo {
        self.inner.gesture()
    }

    fn camera(&self) -> Camera {
        self.inner.camera()
    }

    fn rows(&self, filter: &RowFilter, page: usize) -> RowsPage {
        self.inner.rows(filter, page)
    }

    fn selected_row(&self, filter: &RowFilter) -> SelectedRow {
        self.inner.selected_row(filter)
    }

    fn suggest_name(&self, id: &ElementId, draft: Option<&str>) -> Option<String> {
        self.inner.suggest_name(id, draft)
    }

    fn key_options(&self, id: &ElementId, draft: &str) -> Vec<String> {
        self.inner.key_options(id, draft)
    }

    fn key_plan(&self) -> KeyPlanInfo {
        self.inner.key_plan()
    }

    fn key_pairs(&self) -> Vec<KeyPair> {
        self.inner.key_pairs()
    }

    fn grid(&self) -> GridInfo {
        self.inner.grid()
    }

    fn grid_rows(&self, query: &GridQuery, page: usize) -> GridPage {
        self.inner.grid_rows(query, page)
    }

    fn binding(&self) -> Option<BindingInfo> {
        self.inner.binding()
    }

    fn element(&self, id: &ElementId) -> Option<Element> {
        match &self.document {
            Some(document) => document.elements.iter().find(|e| &e.id == id).cloned(),
            None => self.inner.element(id),
        }
    }

    fn paint_order(&self, visit: &mut dyn FnMut(&Element)) {
        match &self.document {
            Some(document) => document.elements.iter().for_each(visit),
            None => self.inner.paint_order(visit),
        }
    }

    fn hovered(&self) -> Option<ElementId> {
        self.inner.hovered()
    }

    fn resources(&self) -> ResourcesInfo {
        self.inner.resources()
    }

    fn stamp(&self) -> Stamp {
        let stamp = self.inner.stamp();
        Stamp {
            generation: stamp.generation,
            revision: stamp.revision + self.bump,
        }
    }

    fn document_assets(&self) -> Vec<String> {
        self.inner.document_assets()
    }

    fn live_assets(&self) -> BTreeSet<String> {
        self.inner.live_assets()
    }

    fn prepare(&self, document: Document, keep: Keep) -> Box<dyn Prepared> {
        self.inner.prepare(document, keep)
    }

    fn install(&mut self, prepared: Box<dyn Prepared>) -> Result<u64, EditError> {
        self.document = None;
        self.inner.install(prepared)
    }

    fn set_mode(&mut self, mode: EngineMode) {
        self.inner.set_mode(mode);
    }

    fn set_resources(&mut self, resources: Resources) {
        self.inner.set_resources(resources);
    }

    fn end_session(&mut self) {
        self.inner.end_session();
    }

    fn close(&mut self) {
        self.inner.close();
    }

    fn dispatch(&mut self, action: Action) -> EditResult {
        self.inner.dispatch(action)
    }

    fn hover(&mut self, id: Option<ElementId>) {
        self.inner.hover(id);
    }

    fn move_camera(&mut self, camera: Camera) {
        self.inner.move_camera(camera);
    }

    fn start_gesture(&mut self, intent: GestureIntent) -> Result<GestureId, EditError> {
        self.inner.start_gesture(intent)
    }

    fn move_gesture(&mut self, id: GestureId, sample: GestureSample) -> Result<(), EditError> {
        self.inner.move_gesture(id, sample)
    }

    fn commit_gesture(&mut self, id: GestureId, sample: Option<GestureSample>) -> EditResult {
        self.inner.commit_gesture(id, sample)
    }

    fn cancel_gesture(&mut self, id: GestureId) {
        self.inner.cancel_gesture(id);
    }

    fn select_points(&mut self, intent: PointSelect) -> Result<(), EditError> {
        self.inner.select_points(intent)
    }

    fn hover_point(&mut self, part: Option<PointPart>) {
        self.inner.hover_point(part);
    }

    fn pick_at(&self, at: Point, tolerance: f64) -> Option<ElementId> {
        self.inner.pick_at(at, tolerance)
    }

    fn snap_point(&self, at: Point, zoom: f64) -> PointSnap {
        self.inner.snap_point(at, zoom)
    }

    fn pick_handle(&self, at: Point) -> Option<Handle> {
        self.inner.pick_handle(at)
    }

    fn pick_turn(&self, at: Point) -> Option<Handle> {
        self.inner.pick_turn(at)
    }

    fn query_rect(&self, rect: Rect, limit: usize) -> Vec<ElementId> {
        self.inner.query_rect(rect, limit)
    }

    fn take_changes(&mut self) -> Changes {
        let mut changes = self.inner.take_changes();
        changes.merge(std::mem::take(&mut self.pending));
        changes
    }

    fn versions(&self) -> Versions {
        self.inner.versions()
    }
}
