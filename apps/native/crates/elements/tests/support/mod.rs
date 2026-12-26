#![allow(dead_code)]

use kurbo::{Point, Rect, Size};
use mappd_elements::{Host, Panel};
use mappd_fake_engine::FakeEngine;
use mappd_model::doc::{Base, Camera, Document, Element, ElementId, Paint, RectShape, Shape};
use mappd_model::engine::{
    Action, BindingInfo, Changes, DocInfo, EditError, EditResult, Engine, EngineMode, GestureId,
    GestureInfo, GestureIntent, GestureSample, GridInfo, GridPage, GridQuery, Handle, Keep,
    KeyPair, KeyPlanInfo, Outcome, PointPart, PointSelect, PointSnap, PointsInfo, Prepared,
    Resources, ResourcesInfo, RowFilter, RowsPage, SelectIntent, SelectedRow, SelectionInfo, Side,
    Stamp, Versions,
};
use mappd_names::names::NameIssue;
use mappd_theme::{Scheme, Theme};
use mappd_ui::ui::Ui;
use rune::runtime::ElementInfo;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, row};
use std::collections::BTreeSet;

pub struct TestEngine {
    inner: FakeEngine,
    document: Document,
    history: Vec<Document>,
    pub actions: Vec<Action>,
    pub suggest: Option<String>,
    pub keys: Vec<String>,
    versions: Versions,
}

fn rect(name: &str, at: f64) -> Shape {
    Shape::Rect(RectShape {
        base: Base {
            name: name.to_owned(),
            locked: false,
            visible: true,
        },
        origin: Point::new(at, at),
        size: Size::new(10.0, 10.0),
        fill: Paint::None,
        stroke: Paint::None,
        stroke_width: 0.0,
        bindable: true,
        rotation: None,
    })
}

impl TestEngine {
    pub fn named(names: &[&str]) -> TestEngine {
        let elements = names
            .iter()
            .enumerate()
            .map(|(i, name)| Element {
                id: ElementId(format!("e{i}")),
                order_key: format!("{i:08}"),
                shape: rect(name, i as f64 * 20.0),
            })
            .collect();
        let document = Document {
            name: "test".to_owned(),
            elements,
            ..Document::default()
        };
        TestEngine {
            inner: FakeEngine::new(document.clone(), None),
            document,
            history: Vec::new(),
            actions: Vec::new(),
            suggest: None,
            keys: Vec::new(),
            versions: Versions::default(),
        }
    }

    pub fn name_of(&self, id: &str) -> Option<String> {
        self.document
            .elements
            .iter()
            .find(|e| e.id.0 == id)
            .map(|e| e.shape.base().name.clone())
    }

    pub fn ids(&self) -> Vec<String> {
        self.document
            .elements
            .iter()
            .map(|e| e.id.0.clone())
            .collect()
    }

    pub fn selected(&self) -> Vec<String> {
        let page = self.inner.rows(&RowFilter::default(), 0);
        page.rows
            .into_iter()
            .filter(|r| r.selected)
            .map(|r| r.id.0)
            .collect()
    }

    pub fn rename(&mut self, id: &str, name: &str) {
        self.edit(|doc| {
            if let Some(e) = doc.elements.iter_mut().find(|e| e.id.0 == id) {
                e.shape.base_mut().name = name.to_owned();
            }
        });
    }

    pub fn reopen(&mut self) {
        let mut prepared = self.inner.prepare(self.document.clone(), Keep::Fresh);
        while !prepared.done() {
            prepared.step(std::time::Duration::from_millis(5));
        }
        self.inner.install(prepared).expect("install");
    }

    pub fn undo(&mut self) {
        if let Some(previous) = self.history.pop() {
            self.reload(previous);
        }
    }

    fn reload(&mut self, document: Document) {
        let selected: Vec<ElementId> = self
            .selected()
            .into_iter()
            .map(ElementId)
            .filter(|id| document.elements.iter().any(|e| &e.id == id))
            .collect();
        self.document = document;
        self.inner = FakeEngine::new(self.document.clone(), None);
        let _ = self
            .inner
            .dispatch(Action::Select(SelectIntent::Set(selected)));
    }

    fn edit(&mut self, change: impl FnOnce(&mut Document)) {
        let mut next = self.document.clone();
        change(&mut next);
        self.history.push(self.document.clone());
        self.reload(next);
    }

    fn selected_ids(&self) -> Vec<ElementId> {
        self.selected().into_iter().map(ElementId).collect()
    }

    fn restack(&mut self, id: ElementId, target: ElementId, side: Side) {
        let selected = self.selected_ids();
        let moving: Vec<ElementId> = match selected.contains(&id) {
            true => selected,
            false => vec![id],
        };
        if moving.contains(&target) {
            return;
        }
        self.edit(|doc| {
            let (taken, mut rest): (Vec<Element>, Vec<Element>) =
                doc.elements.drain(..).partition(|e| moving.contains(&e.id));
            let at = rest.iter().position(|e| e.id == target).unwrap_or(0);
            let at = match side {
                Side::Above => at + 1,
                Side::Below => at,
            };
            rest.splice(at..at, taken);
            doc.elements = rest;
        });
    }
}

impl Engine for TestEngine {
    fn mode(&self) -> EngineMode {
        self.inner.mode()
    }

    fn snap(&self) -> bool {
        self.inner.snap()
    }

    fn snapshot(&self) -> Document {
        self.document.clone()
    }

    fn doc(&self) -> DocInfo {
        self.inner.doc()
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
        let mut rows = self.inner.rows(filter, page);
        for row in &mut rows.rows {
            if row.name.contains(' ') {
                row.issues.push(NameIssue::Spaces.key().to_owned());
            }
            if row.name.starts_with(|c: char| c.is_ascii_digit()) {
                row.issues
                    .push(NameIssue::StartsWithNumber.key().to_owned());
            }
        }
        rows
    }

    fn selected_row(&self, filter: &RowFilter) -> SelectedRow {
        self.inner.selected_row(filter)
    }

    fn suggest_name(&self, _id: &ElementId, _draft: Option<&str>) -> Option<String> {
        self.suggest.clone()
    }

    fn key_options(&self, _id: &ElementId, draft: &str) -> Vec<String> {
        let query = draft.to_lowercase();
        self.keys
            .iter()
            .filter(|key| key.to_lowercase().contains(&query))
            .cloned()
            .collect()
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
        self.inner.element(id)
    }

    fn paint_order(&self, visit: &mut dyn FnMut(&Element)) {
        self.inner.paint_order(visit)
    }

    fn hovered(&self) -> Option<ElementId> {
        self.inner.hovered()
    }

    fn resources(&self) -> ResourcesInfo {
        self.inner.resources()
    }

    fn stamp(&self) -> Stamp {
        self.inner.stamp()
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
        self.inner.install(prepared)
    }

    fn set_mode(&mut self, mode: EngineMode) {
        self.inner.set_mode(mode)
    }

    fn set_resources(&mut self, resources: Resources) {
        self.inner.set_resources(resources)
    }

    fn end_session(&mut self) {
        self.inner.end_session()
    }

    fn close(&mut self) {
        self.inner.close()
    }

    fn dispatch(&mut self, action: Action) -> EditResult {
        self.actions.push(action.clone());
        if self.inner.mode() != EngineMode::Ready && !matches!(action, Action::Select(_)) {
            return Err(EditError::ReadOnly);
        }
        match action {
            Action::Remove => {
                let gone = self.selected_ids();
                self.edit(|doc| doc.elements.retain(|e| !gone.contains(&e.id)));
                Ok(Outcome::Applied {
                    label: "Delete".to_owned(),
                })
            }
            Action::Patch {
                ids: Some(ids),
                patch,
                label,
                ..
            } if patch.name.is_some() => {
                let name = patch.name.unwrap_or_default();
                self.edit(|doc| {
                    for e in doc.elements.iter_mut().filter(|e| ids.contains(&e.id)) {
                        e.shape.base_mut().name.clone_from(&name);
                    }
                });
                Ok(Outcome::Applied { label })
            }
            Action::Restack { id, target, side } => {
                self.restack(id, target, side);
                Ok(Outcome::Applied {
                    label: "Reorder".to_owned(),
                })
            }
            Action::RenameTo { id, name } => {
                self.rename(&id.0, &name);
                Ok(Outcome::Applied {
                    label: "Rename".to_owned(),
                })
            }
            Action::ApplySuggestion { id, .. } => match self.suggest.clone() {
                Some(name) => {
                    self.rename(&id.0, &name);
                    Ok(Outcome::Applied {
                        label: "Rename".to_owned(),
                    })
                }
                None => Ok(Outcome::Unchanged),
            },
            Action::Undo => {
                self.undo();
                Ok(Outcome::Applied {
                    label: "Undo".to_owned(),
                })
            }
            other => self.inner.dispatch(other),
        }
    }

    fn hover(&mut self, id: Option<ElementId>) {
        self.inner.hover(id)
    }

    fn move_camera(&mut self, camera: Camera) {
        self.inner.move_camera(camera)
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
        self.inner.cancel_gesture(id)
    }

    fn select_points(&mut self, intent: PointSelect) -> Result<(), EditError> {
        self.inner.select_points(intent)
    }

    fn hover_point(&mut self, part: Option<PointPart>) {
        self.inner.hover_point(part)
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
        let changes = self.inner.take_changes();
        self.versions.bump(changes);
        changes
    }

    fn versions(&self) -> Versions {
        self.versions
    }
}

pub struct App {
    pub panel: Panel,
    pub engine: TestEngine,
    ui: Ui,
}

impl Host for App {
    fn panel(&self) -> &Panel {
        &self.panel
    }

    fn panel_mut(&mut self) -> &mut Panel {
        &mut self.panel
    }

    fn engine(&self) -> &dyn Engine {
        &self.engine
    }

    fn engine_mut(&mut self) -> &mut dyn Engine {
        &mut self.engine
    }

    fn theme(&self) -> &'static Theme {
        Theme::get(Scheme::Light)
    }
}

fn view(s: &App, cx: &mut Cx<App>) -> El {
    let t = s.theme();
    s.ui.view(t, cx, |_| {
        row()
            .w_full()
            .h_full()
            .child(mappd_elements::view(s).w(244.0))
    })
}

pub fn runtime(engine: TestEngine) -> Runtime<App> {
    runtime_sized(engine, 400.0)
}

pub fn runtime_sized(engine: TestEngine, height: f32) -> Runtime<App> {
    let app = App {
        panel: Panel::new(),
        engine,
        ui: Ui::new(),
    };
    let mut rt = Runtime::new(app, view, (300.0, height), Env::new(false, 1.0));
    settle(&mut rt);
    rt
}

pub fn settle(rt: &mut Runtime<App>) {
    for _ in 0..4 {
        rt.update(|s, tx| {
            let changes = s.engine.take_changes();
            mappd_elements::sync(s, changes, tx);
        });
        rt.frame(1.0 / 60.0);
    }
}

pub fn find(rt: &Runtime<App>, role: &str, label: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.role == role && e.label.as_deref() == Some(label))
}

pub fn keyed(rt: &Runtime<App>, key: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.key.as_deref() == Some(key))
}

pub fn centre(info: &ElementInfo) -> (f32, f32) {
    let [x, y, w, h] = info.rect;
    (x + w / 2.0, y + h / 2.0)
}

pub fn click_at(rt: &mut Runtime<App>, (x, y): (f32, f32)) {
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    settle(rt);
}

pub fn double_click_at(rt: &mut Runtime<App>, (x, y): (f32, f32)) {
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    settle(rt);
}

pub fn right_click_at(rt: &mut Runtime<App>, (x, y): (f32, f32)) {
    rt.pointer_move(x, y);
    rt.secondary_down(x, y);
    rt.secondary_up(x, y);
    settle(rt);
}

pub fn press(rt: &mut Runtime<App>, key: Key, mods: Mods) {
    rt.key(KeyEvent { key, mods });
    settle(rt);
}

pub fn type_text(rt: &mut Runtime<App>, text: &str) {
    rt.key(KeyEvent {
        key: Key::Text(text.to_owned()),
        mods: Mods::NONE,
    });
    settle(rt);
}

pub fn row_button(rt: &Runtime<App>, name: &str) -> Option<ElementInfo> {
    find(rt, "button", &format!("{name}, Rectangle"))
}
