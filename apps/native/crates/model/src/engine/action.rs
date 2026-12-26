use kurbo::{Point, Rect, Size};

use super::view::GestureKind;
use crate::doc::{Element, ElementId, NameGrid, Paint, PathData, Shape, ShapeKind};
use crate::wire::clip::Clip;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RowFilter {
    pub search: String,
    pub kinds: Vec<ShapeKind>,
    pub issues_only: bool,
    pub unbound_only: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SameBy {
    Kind,
    Fill,
}

#[derive(Clone, Debug, PartialEq)]
pub enum SelectIntent {
    Set(Vec<ElementId>),
    Add(Vec<ElementId>),
    Toggle(ElementId),
    Range { to: ElementId, filter: RowFilter },
    Listed(RowFilter),
    Rect { rect: Rect, inside: bool, add: bool },
    Same(SameBy),
    Key(String),
    All,
    None,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Patch {
    pub name: Option<String>,
    pub fill: Option<Paint>,
    pub stroke: Option<Paint>,
    pub stroke_width: Option<f64>,
    pub locked: Option<bool>,
    pub visible: Option<bool>,
    pub text: Option<String>,
    pub font_size: Option<f64>,
    pub rotation: Option<f64>,
    pub bindable: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Coalesce(pub String);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum AlignTo {
    Left,
    Center,
    Right,
    Top,
    Middle,
    Bottom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Reorder {
    Front,
    Back,
    Forward,
    Backward,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Side {
    Above,
    Below,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Flag {
    Locked,
    Visible,
    Bindable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FixScope {
    All,
    Selection,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum KeyOrder {
    View,
    Grid,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CellWrite {
    pub row: usize,
    pub col: usize,
    pub value: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum PointEdit {
    Corner,
    Smooth,
    Symmetric,
    Retract,
    PullIn,
    PullOut,
    Add,
    Curve,
    Straighten,
    Delete,
    Open,
    Join,
    Close,
    DeleteSegments,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum PointAction {
    Edit(PointEdit),
    DeleteFit,
    Continue,
    Transform,
    Independent,
    IndependentBend,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PointTarget {
    Point,
    Handle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PointFlag {
    BoxOn,
    Independent,
    IndependentBend,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Undo,
    Redo,
    Select(SelectIntent),
    Patch {
        ids: Option<Vec<ElementId>>,
        patch: Patch,
        label: String,
        coalesce: Option<Coalesce>,
    },
    MoveBy {
        delta: kurbo::Vec2,
        coalesce: Option<Coalesce>,
    },
    Place {
        x: Option<f64>,
        y: Option<f64>,
        coalesce: Option<Coalesce>,
    },
    Resize {
        width: Option<f64>,
        height: Option<f64>,
        coalesce: Option<Coalesce>,
    },
    Rotate {
        by: Option<f64>,
        to: Option<f64>,
        coalesce: Option<Coalesce>,
    },
    Align(AlignTo),
    Reorder(Reorder),
    Restack {
        id: ElementId,
        target: ElementId,
        side: Side,
    },
    Duplicate,
    Remove,
    Add {
        shapes: Vec<Shape>,
        label: String,
    },
    Paste {
        clip: Box<Clip>,
        at: Option<Point>,
    },
    Canvas {
        width: Option<f64>,
        height: Option<f64>,
        color: Option<Paint>,
    },
    RenameProject(String),
    EditText {
        id: ElementId,
        text: String,
        top: f64,
        size: Size,
        label: String,
    },
    ReplacePath {
        id: ElementId,
        before: Box<Element>,
        path: PathData,
        label: String,
    },
    Snap(bool),
    Copy,
    Cut,
    Toggle(Flag),
    FixNames(FixScope),
    ApplySuggestion {
        id: ElementId,
        draft: Option<String>,
    },
    RenameTo {
        id: ElementId,
        name: String,
    },
    PreviewKeys {
        order: KeyOrder,
        start: usize,
    },
    ClearKeys,
    ApplyKeys,
    SetCells {
        writes: Vec<CellWrite>,
        label: String,
    },
    WriteBlock {
        row: usize,
        col: usize,
        block: Vec<Vec<String>>,
    },
    InsertRows {
        at: usize,
        count: usize,
    },
    AddKeyRows(Vec<String>),
    AddElementRows(Option<Vec<ElementId>>),
    AddSelectionRows,
    RemoveRows(Vec<usize>),
    MoveRows {
        from: usize,
        count: usize,
        to: usize,
    },
    InsertColumns {
        at: usize,
        headers: Vec<String>,
    },
    RemoveColumns {
        at: usize,
        count: usize,
    },
    RenameHeader {
        col: usize,
        name: String,
    },
    ClearGridProblem,
    ReplaceGrid {
        grid: NameGrid,
        label: String,
    },
    EnterPoints(Option<ElementId>),
    ExitPoints,
    PointEdit(PointEdit),
    NudgePoints(kurbo::Vec2),
    PointField {
        target: PointTarget,
        x: Option<f64>,
        y: Option<f64>,
        scrub: Option<Coalesce>,
    },
    PointFlag {
        flag: PointFlag,
        on: bool,
    },
    OpenFit,
    ApplyFit,
    CancelFit,
    CutPath,
    DuplicatePath,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Handle {
    N,
    Ne,
    E,
    Se,
    S,
    Sw,
    W,
    Nw,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum HandleSide {
    In,
    Out,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum StyleField {
    Fill,
    Stroke,
    StrokeWidth,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum GestureIntent {
    Move {
        at: Point,
    },
    Marquee {
        at: Point,
    },
    Resize {
        at: Point,
        handle: Handle,
    },
    Rotate {
        at: Point,
    },
    Style(StyleField),
    PointMarquee {
        at: Point,
        add: bool,
        leave: bool,
    },
    Anchors {
        at: Point,
        node: usize,
        pull: bool,
    },
    PointHandle {
        at: Point,
        node: usize,
        side: HandleSide,
    },
    Bend {
        at: Point,
        segment: usize,
        t: f64,
    },
    PointBox {
        at: Point,
        handle: Option<Handle>,
    },
}

impl GestureIntent {
    pub fn kind(&self) -> GestureKind {
        match self {
            GestureIntent::Move { .. } => GestureKind::Move,
            GestureIntent::Marquee { .. } => GestureKind::Marquee,
            GestureIntent::Resize { .. } => GestureKind::Resize,
            GestureIntent::Rotate { .. } => GestureKind::Rotate,
            GestureIntent::Style(_) => GestureKind::Style,
            GestureIntent::PointMarquee { .. } => GestureKind::PointMarquee,
            GestureIntent::Anchors { .. } => GestureKind::Anchors,
            GestureIntent::PointHandle { .. } => GestureKind::PointHandle,
            GestureIntent::Bend { .. } => GestureKind::Bend,
            GestureIntent::PointBox { .. } => GestureKind::PointBox,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum SampleValue {
    Text(String),
    Number(f64),
}

#[derive(Clone, Debug, PartialEq)]
pub struct GestureSample {
    pub at: Point,
    pub shift: bool,
    pub alt: bool,
    pub mods: bool,
    pub value: Option<SampleValue>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct GestureId(pub u64);

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PointPart {
    Anchor { node: usize },
    Handle { node: usize, side: HandleSide },
    Segment { segment: usize, t: f64 },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PointSelect {
    Anchor { node: usize, toggle: bool },
    Segment { segment: usize, toggle: bool },
    Rect { rect: Rect, add: bool },
    Traverse { forward: bool },
    ToggleFocus,
    All,
    None,
}
