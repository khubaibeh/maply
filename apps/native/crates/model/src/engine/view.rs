use std::collections::BTreeMap;

use kurbo::{Point, Rect, Size};

use super::action::{HandleSide, PointAction};
use crate::doc::{Canvas, ElementId, ShapeKind};

pub const ROWS_PAGE: usize = 64;
pub const GRID_PAGE: usize = 64;
pub const KEY_OPTION_LIMIT: usize = 8;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum EngineMode {
    #[default]
    Loading,
    Ready,
    ReadOnly,
    Closed,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct KindCounts {
    pub rect: usize,
    pub circle: usize,
    pub path: usize,
    pub text: usize,
    pub image: usize,
}

impl KindCounts {
    pub fn get(&self, kind: ShapeKind) -> usize {
        match kind {
            ShapeKind::Rect => self.rect,
            ShapeKind::Circle => self.circle,
            ShapeKind::Path => self.path,
            ShapeKind::Text => self.text,
            ShapeKind::Image => self.image,
        }
    }

    pub fn add(&mut self, kind: ShapeKind) {
        match kind {
            ShapeKind::Rect => self.rect += 1,
            ShapeKind::Circle => self.circle += 1,
            ShapeKind::Path => self.path += 1,
            ShapeKind::Text => self.text += 1,
            ShapeKind::Image => self.image += 1,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DocInfo {
    pub generation: u64,
    pub revision: u64,
    pub name: String,
    pub total: usize,
    pub kinds: KindCounts,
    pub issue_count: usize,
    pub unbound: usize,
    pub canvas: Canvas,
    pub min_size: Size,
    pub undo: Option<String>,
    pub redo: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum FieldValue {
    Same(Scalar),
    Mixed,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Scalar {
    Text(String),
    Number(f64),
    Bool(bool),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Field {
    Name,
    Fill,
    Stroke,
    StrokeWidth,
    Locked,
    Visible,
    Text,
    FontSize,
    Rotation,
    Bindable,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SelectionInfo {
    pub generation: u64,
    pub revision: u64,
    pub selection_revision: u64,
    pub summary_ready: bool,
    pub size: usize,
    pub primary: Option<ElementId>,
    pub kinds: Vec<ShapeKind>,
    pub bounds: Option<Rect>,
    pub angle: Option<f64>,
    pub own_size: Option<Size>,
    pub locked: bool,
    pub fields: BTreeMap<Field, FieldValue>,
    pub asset: Option<String>,
    pub bindable: usize,
    pub rowless: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GestureKind {
    Move,
    Marquee,
    Resize,
    Rotate,
    Style,
    PointMarquee,
    Anchors,
    PointHandle,
    Bend,
    PointBox,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GuideAxis {
    X,
    Y,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GuideLine {
    pub axis: GuideAxis,
    pub at: f64,
    pub from: f64,
    pub to: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TurnedBox {
    pub bounds: Rect,
    pub angle: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct GestureInfo {
    pub generation: u64,
    pub revision: u64,
    pub kind: Option<GestureKind>,
    pub bounds: Option<Rect>,
    pub guides: Vec<GuideLine>,
    pub frame: Option<TurnedBox>,
    pub angle: Option<f64>,
}

impl GestureInfo {
    pub fn active(&self) -> bool {
        self.kind.is_some()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum NodeMode {
    Corner,
    Smooth,
    Symmetric,
    Mixed,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PointsInfo {
    pub generation: u64,
    pub revision: u64,
    pub editor_revision: u64,
    pub active: bool,
    pub target: Option<ElementId>,
    pub total: usize,
    pub anchors: usize,
    pub segments: usize,
    pub mode: Option<NodeMode>,
    pub point: Option<Point>,
    pub bounds: Option<Rect>,
    pub handle: Option<(Point, HandleSide)>,
    pub disabled: BTreeMap<PointAction, String>,
    pub delete_note: Option<String>,
    pub fit_open: bool,
    pub fit_fallback: bool,
    pub box_on: bool,
    pub independent: bool,
    pub independent_bend: bool,
    pub breaks: bool,
    pub summary: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RowBind {
    Bound,
    Unbound,
    Off,
    None,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RowInfo {
    pub id: ElementId,
    pub name: String,
    pub kind: ShapeKind,
    pub issues: Vec<String>,
    pub visible: bool,
    pub locked: bool,
    pub selected: bool,
    pub bind: RowBind,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RowsPage {
    pub generation: u64,
    pub revision: u64,
    pub total: usize,
    pub start: usize,
    pub rows: Vec<RowInfo>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SelectedRow {
    pub revision: u64,
    pub index: Option<usize>,
    pub errors: usize,
    pub size: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyPair {
    pub id: ElementId,
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KeyPlanInfo {
    pub active: bool,
    pub shapes: usize,
    pub assigned: usize,
    pub left: usize,
    pub skipped: usize,
    pub keys: usize,
    pub first: Option<String>,
    pub last: Option<String>,
    pub view_filter: GridFilter,
    pub view_sorted: bool,
    pub view_search: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum GridFilter {
    #[default]
    All,
    Missing,
    Bound,
    Conflict,
    Issues,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SortDir {
    Asc,
    Desc,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GridQuery {
    pub search: String,
    pub filter: GridFilter,
    pub sort: Option<(usize, SortDir)>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RowTotals {
    pub missing: usize,
    pub bound: usize,
    pub conflict: usize,
    pub issues: usize,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ElementTotals {
    pub bound: usize,
    pub unbound: usize,
    pub off: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GridProblem {
    Columns,
    Cells,
    KeyColumn,
    Range,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GridInfo {
    pub generation: u64,
    pub revision: u64,
    pub headers: Vec<String>,
    pub row_count: usize,
    pub rows: RowTotals,
    pub elements: ElementTotals,
    pub problem: Option<GridProblem>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RowStatus {
    Missing,
    Bound,
    Conflict,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GridRowInfo {
    pub index: usize,
    pub cells: Vec<String>,
    pub status: RowStatus,
    pub issues: Vec<String>,
    pub holders: usize,
    pub suggestion: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GridPage {
    pub generation: u64,
    pub revision: u64,
    pub total: usize,
    pub start: usize,
    pub rows: Vec<GridRowInfo>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum BindStatus {
    Bound,
    Unbound,
    Off,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BindingInfo {
    pub id: ElementId,
    pub status: BindStatus,
    pub row: Option<usize>,
    pub name: String,
    pub issues: Vec<String>,
    pub suggestions: Vec<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum SaveState {
    #[default]
    None,
    Saved,
    Saving,
    Unsaved,
    ReadOnly,
    Failed,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum LockState {
    Owner,
    Reader,
    Behind,
    Waiting,
    Moved,
    Removed,
    Closed,
    #[default]
    None,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProjectInfo {
    pub lock: LockState,
    pub updating: bool,
    pub id: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Stamp {
    pub generation: u64,
    pub revision: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Edited {
    pub elements: Vec<ElementId>,
    pub grid: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Resources {
    pub fonts_ready: bool,
    pub pending_images: usize,
}

impl Default for Resources {
    fn default() -> Resources {
        Resources {
            fonts_ready: true,
            pending_images: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct ResourcesInfo {
    pub generation: u64,
    pub revision: u64,
    pub resources: Resources,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PointSnap {
    pub at: Point,
    pub x: Option<f64>,
    pub y: Option<f64>,
}
