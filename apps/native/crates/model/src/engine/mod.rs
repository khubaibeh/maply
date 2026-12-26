mod action;
mod change;
mod error;
mod limits;
mod prepare;
mod view;

pub use action::*;
pub use change::{Changes, Slice, Versions};
pub use error::{EditError, GridLimit, InvalidReason, ScaleProblem};
pub use limits::{HISTORY_BYTES, HISTORY_ENTRIES, PAYLOAD_BYTES};
pub use prepare::{Keep, Prepared};
pub use view::*;

use std::collections::BTreeSet;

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
    fn snap(&self) -> bool;
    fn doc(&self) -> DocInfo;
    fn snapshot(&self) -> Document;
    fn selection(&self) -> SelectionInfo;
    fn points(&self) -> PointsInfo;
    fn gesture(&self) -> GestureInfo;
    fn camera(&self) -> Camera;
    fn rows(&self, filter: &RowFilter, page: usize) -> RowsPage;
    fn selected_row(&self, filter: &RowFilter) -> SelectedRow;
    fn suggest_name(&self, id: &ElementId, draft: Option<&str>) -> Option<String>;
    fn key_options(&self, id: &ElementId, draft: &str) -> Vec<String>;
    fn key_plan(&self) -> KeyPlanInfo;
    fn key_pairs(&self) -> Vec<KeyPair>;
    fn grid(&self) -> GridInfo;
    fn grid_rows(&self, query: &GridQuery, page: usize) -> GridPage;
    fn binding(&self) -> Option<BindingInfo>;
    fn key_holders(&self, _key: &str) -> usize {
        0
    }
    fn element(&self, id: &ElementId) -> Option<Element>;
    fn paint_order(&self, visit: &mut dyn FnMut(&Element));
    fn hovered(&self) -> Option<ElementId>;
    fn resources(&self) -> ResourcesInfo;
    fn stamp(&self) -> Stamp;
    fn edited_since(&self, _revision: u64) -> Option<Edited> {
        None
    }
    fn document_assets(&self) -> Vec<String>;
    fn live_assets(&self) -> BTreeSet<String>;

    fn prepare(&self, document: Document, keep: Keep) -> Box<dyn Prepared>;
    fn install(&mut self, prepared: Box<dyn Prepared>) -> Result<u64, EditError>;
    fn set_mode(&mut self, mode: EngineMode);
    fn set_resources(&mut self, resources: Resources);
    fn end_session(&mut self);
    fn close(&mut self);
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
    fn snap_point(&self, at: Point, zoom: f64) -> PointSnap;
    fn pick_handle(&self, at: Point) -> Option<Handle>;
    fn pick_turn(&self, at: Point) -> Option<Handle>;
    fn query_rect(&self, rect: Rect, limit: usize) -> Vec<ElementId>;

    fn take_changes(&mut self) -> Changes;
    fn versions(&self) -> Versions;
}
