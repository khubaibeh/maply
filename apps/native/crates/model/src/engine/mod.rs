mod action;
mod change;
mod error;
mod limits;
mod view;

pub use action::*;
pub use change::{Changes, Slice, Versions};
pub use error::{EditError, GridLimit, InvalidReason, ScaleProblem};
pub use limits::{HISTORY_BYTES, HISTORY_ENTRIES, PAYLOAD_BYTES};
pub use view::*;

use kurbo::{Point, Rect};

use crate::doc::{Camera, Document, Element, ElementId};
use crate::wire::clip::Clip;

#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    Applied { label: String },
    Unchanged,
    Copied(Clip),
}

pub type EditResult = Result<Outcome, EditError>;

pub trait Engine {
    fn mode(&self) -> EngineMode;
    fn doc(&self) -> DocInfo;
    fn selection(&self) -> SelectionInfo;
    fn points(&self) -> PointsInfo;
    fn camera(&self) -> Camera;
    fn rows(&self, filter: &RowFilter, page: usize) -> RowsPage;
    fn selected_row(&self, filter: &RowFilter) -> SelectedRow;
    fn suggest_name(&self, id: &ElementId, draft: Option<&str>) -> Option<String>;
    fn key_options(&self, id: &ElementId, draft: &str) -> Vec<String>;
    fn key_plan(&self) -> KeyPlanInfo;
    fn grid(&self) -> GridInfo;
    fn grid_rows(&self, query: &GridQuery, page: usize) -> GridPage;
    fn binding(&self) -> Option<BindingInfo>;
    fn element(&self, id: &ElementId) -> Option<Element>;
    fn paint_order(&self, visit: &mut dyn FnMut(&Element));
    fn hovered(&self) -> Option<ElementId>;

    fn load(&mut self, document: Document, camera: Option<Camera>);
    fn dispatch(&mut self, action: Action) -> EditResult;
    fn hover(&mut self, id: Option<ElementId>);
    fn move_camera(&mut self, camera: Camera);
    fn start_gesture(&mut self, intent: GestureIntent) -> Result<GestureId, EditError>;
    fn move_gesture(&mut self, id: GestureId, sample: GestureSample) -> Result<(), EditError>;
    fn commit_gesture(&mut self, id: GestureId, sample: Option<GestureSample>) -> EditResult;
    fn cancel_gesture(&mut self, id: GestureId);
    fn select_points(&mut self, intent: PointSelect) -> Result<(), EditError>;
    fn hover_point(&mut self, part: Option<PointPart>);

    fn pick_at(&self, at: Point, tolerance: f64) -> Option<ElementId>;
    fn pick_handle(&self, at: Point) -> Option<Handle>;
    fn pick_turn(&self, at: Point) -> Option<Handle>;
    fn query_rect(&self, rect: Rect, limit: usize) -> Vec<ElementId>;

    fn take_changes(&mut self) -> Changes;
    fn versions(&self) -> Versions;
}
