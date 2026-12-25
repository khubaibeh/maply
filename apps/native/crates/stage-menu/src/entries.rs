use mappd_model::doc::ShapeKind;
use mappd_model::engine::{
    Action, Field, FieldValue, Flag, NodeMode, PointAction, PointEdit, PointsInfo, Reorder, SameBy,
    Scalar, SelectIntent, SelectionInfo,
};
use mappd_ui::keys::Platform;
use mappd_ui::menu::{Mark, MenuAction};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Item {
    Cut,
    Copy,
    Paste,
    Duplicate,
    Delete,
    Front,
    Forward,
    Backward,
    Back,
    RotateRight,
    RotateLeft,
    ResetRotation,
    Lock,
    Hide,
    Zoom,
    SelectType,
    Reveal,
    SelectAll,
    Fit,
    EditPoints,
    Done,
    CopyPath,
    CutPath,
    DuplicatePath,
    DeleteFit,
    Point(PointEdit),
    PointContinue,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Pick {
    Engine(Action),
    Paste { at: [f32; 2] },
    Pen,
    ZoomSelection,
    Fit,
    Reveal,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub item: Item,
    pub label: String,
    pub keys: Vec<String>,
    pub edits: bool,
    pub reason: Option<String>,
    pub checked: Option<bool>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub title: Option<&'static str>,
    pub groups: Vec<Vec<Entry>>,
}

pub const WIDTH: f32 = 256.0;
pub const EDGE: f32 = 8.0;
const ITEM_TALL: f32 = 28.0;
const SEP_TALL: f32 = 9.0;
const PAD_TALL: f32 = 10.0;
const TITLE_TALL: f32 = 24.0;

fn point_name(edit: PointEdit) -> &'static str {
    match edit {
        PointEdit::Corner => "corner",
        PointEdit::Smooth => "smooth",
        PointEdit::Symmetric => "symmetric",
        PointEdit::Retract => "retract",
        PointEdit::PullIn => "pull-in",
        PointEdit::PullOut => "pull-out",
        PointEdit::Add => "add",
        PointEdit::Curve => "curve",
        PointEdit::Straighten => "straighten",
        PointEdit::Delete => "delete",
        PointEdit::Open => "open",
        PointEdit::Join => "join",
        PointEdit::Close => "close",
        PointEdit::DeleteSegments => "delete-segments",
    }
}

impl Item {
    pub fn key(self) -> String {
        match self {
            Item::Cut => "cut".into(),
            Item::Copy => "copy".into(),
            Item::Paste => "paste".into(),
            Item::Duplicate => "duplicate".into(),
            Item::Delete => "delete".into(),
            Item::Front => "front".into(),
            Item::Forward => "forward".into(),
            Item::Backward => "backward".into(),
            Item::Back => "back".into(),
            Item::RotateRight => "rotateRight".into(),
            Item::RotateLeft => "rotateLeft".into(),
            Item::ResetRotation => "resetRotation".into(),
            Item::Lock => "lock".into(),
            Item::Hide => "hide".into(),
            Item::Zoom => "zoom".into(),
            Item::SelectType => "selectType".into(),
            Item::Reveal => "reveal".into(),
            Item::SelectAll => "selectAll".into(),
            Item::Fit => "fit".into(),
            Item::EditPoints => "editPoints".into(),
            Item::Done => "done".into(),
            Item::CopyPath => "copyPath".into(),
            Item::CutPath => "cutPath".into(),
            Item::DuplicatePath => "duplicatePath".into(),
            Item::DeleteFit => "deleteFit".into(),
            Item::Point(edit) => format!("pt-{}", point_name(edit)),
            Item::PointContinue => "pt-continue".into(),
        }
    }

    pub fn menu_action(self, label: &str) -> Option<MenuAction> {
        Some(match self {
            Item::Cut => MenuAction::Cut,
            Item::Copy => MenuAction::Copy,
            Item::Paste => MenuAction::Paste,
            Item::Duplicate => MenuAction::Duplicate,
            Item::Delete => MenuAction::Delete,
            Item::Front => MenuAction::Front,
            Item::Forward => MenuAction::Forward,
            Item::Backward => MenuAction::Backward,
            Item::Back => MenuAction::Back,
            Item::RotateRight => MenuAction::RotateRight,
            Item::RotateLeft => MenuAction::RotateLeft,
            Item::ResetRotation => MenuAction::ResetRotation,
            Item::Lock => MenuAction::Lock {
                locked: label == "Unlock",
            },
            Item::Hide => MenuAction::Hide {
                hidden: label == "Show",
            },
            Item::Zoom => MenuAction::Zoom,
            Item::SelectType => MenuAction::SelectType,
            Item::Reveal => MenuAction::Reveal,
            Item::SelectAll => MenuAction::SelectAll,
            Item::Fit => MenuAction::Fit,
            Item::EditPoints => MenuAction::EditPoints,
            Item::Done => MenuAction::Done,
            Item::CopyPath => MenuAction::CopyPath,
            Item::CutPath => MenuAction::CutPath,
            Item::DuplicatePath => MenuAction::DuplicatePath,
            Item::DeleteFit => MenuAction::DeleteFit,
            Item::PointContinue => MenuAction::PointContinue,
            Item::Point(edit) => match edit {
                PointEdit::Add => MenuAction::PointAdd,
                PointEdit::Curve => MenuAction::PointCurve,
                PointEdit::Retract => MenuAction::PointRetract,
                PointEdit::PullIn => MenuAction::PointPullIn,
                PointEdit::PullOut => MenuAction::PointPullOut,
                PointEdit::Open => MenuAction::PointOpen,
                PointEdit::Join => MenuAction::PointJoin,
                PointEdit::Close => MenuAction::PointClose,
                PointEdit::DeleteSegments => MenuAction::PointDeleteSegments,
                PointEdit::Delete => MenuAction::PointDelete,
                PointEdit::Corner
                | PointEdit::Smooth
                | PointEdit::Symmetric
                | PointEdit::Straighten => {
                    return None;
                }
            },
        })
    }
}

impl Entry {
    fn new(item: Item, label: impl Into<String>, keys: &[&str], edits: bool) -> Entry {
        Entry {
            item,
            label: label.into(),
            keys: keys.iter().map(|k| (*k).to_owned()).collect(),
            edits,
            reason: None,
            checked: None,
        }
    }

    pub fn disabled(&self, read_only: bool) -> bool {
        (self.edits && read_only) || self.reason.is_some()
    }

    pub fn mark(&self) -> Mark {
        match self.checked {
            Some(true) => Mark::Check,
            Some(false) => Mark::Blank,
            None => self
                .item
                .menu_action(&self.label)
                .map_or(Mark::Blank, |a| Mark::Icon(a.icon())),
        }
    }

    pub fn danger(&self) -> bool {
        matches!(
            self.item,
            Item::Delete | Item::DeleteFit | Item::Point(PointEdit::Delete)
        )
    }
}

#[derive(Clone, Copy)]
enum Slot {
    Edit(PointEdit),
    Continue,
    DeleteFit,
}

impl Slot {
    fn action(self) -> PointAction {
        match self {
            Slot::Edit(edit) => PointAction::Edit(edit),
            Slot::Continue => PointAction::Continue,
            Slot::DeleteFit => PointAction::DeleteFit,
        }
    }

    fn item(self) -> Item {
        match self {
            Slot::Edit(edit) => Item::Point(edit),
            Slot::Continue => Item::PointContinue,
            Slot::DeleteFit => Item::DeleteFit,
        }
    }
}

fn point_entries(points: &PointsInfo, shape: &[(Slot, &str, Vec<String>, bool)]) -> Vec<Entry> {
    shape
        .iter()
        .filter(|(slot, _, _, always)| *always || !points.disabled.contains_key(&slot.action()))
        .map(|(slot, label, keys, _)| {
            let mode = match slot {
                Slot::Edit(PointEdit::Corner) => Some(NodeMode::Corner),
                Slot::Edit(PointEdit::Smooth) => Some(NodeMode::Smooth),
                Slot::Edit(PointEdit::Symmetric) => Some(NodeMode::Symmetric),
                _ => None,
            };
            let label = match slot {
                Slot::Edit(PointEdit::Open) if points.breaks => "Break path",
                _ => label,
            };
            Entry {
                item: slot.item(),
                label: label.to_owned(),
                keys: keys.clone(),
                edits: true,
                reason: points.disabled.get(&slot.action()).cloned(),
                checked: mode.map(|m| points.mode == Some(m)),
            }
        })
        .collect()
}

fn point_groups(points: &PointsInfo, platform: Platform) -> Vec<Vec<Entry>> {
    let none = Vec::new;
    let modes = [
        (Slot::Edit(PointEdit::Corner), "Make corner", none(), true),
        (Slot::Edit(PointEdit::Smooth), "Make smooth", none(), true),
        (
            Slot::Edit(PointEdit::Symmetric),
            "Make symmetric",
            none(),
            true,
        ),
    ];
    let edits = [
        (Slot::Edit(PointEdit::Add), "Add point", none(), false),
        (Slot::Edit(PointEdit::Curve), "Curve", none(), false),
        (
            Slot::Edit(PointEdit::Straighten),
            "Straighten",
            none(),
            false,
        ),
        (
            Slot::Edit(PointEdit::Retract),
            "Retract handles",
            none(),
            false,
        ),
        (
            Slot::Edit(PointEdit::PullIn),
            "Pull in-handle",
            none(),
            false,
        ),
        (
            Slot::Edit(PointEdit::PullOut),
            "Pull out-handle",
            none(),
            false,
        ),
        (Slot::Edit(PointEdit::Open), "Open path", none(), false),
        (Slot::Edit(PointEdit::Join), "Join", none(), false),
        (Slot::Edit(PointEdit::Close), "Close path", none(), false),
        (Slot::Continue, "Continue path", none(), false),
        (
            Slot::Edit(PointEdit::DeleteSegments),
            "Delete segment",
            none(),
            false,
        ),
    ];
    let delete = platform.delete_key().to_owned();
    let deletes = [
        (
            Slot::Edit(PointEdit::Delete),
            "Delete",
            vec![delete.clone()],
            true,
        ),
        (
            Slot::DeleteFit,
            "Delete and fit…",
            vec![platform.shift_key().to_owned(), delete],
            true,
        ),
    ];
    let mut groups: Vec<Vec<Entry>> =
        [point_entries(points, &modes), point_entries(points, &edits)]
            .into_iter()
            .filter(|g| !g.is_empty())
            .collect();
    groups.push(vec![
        Entry::new(
            Item::CopyPath,
            "Copy path",
            &[platform.mod_key(), "C"],
            false,
        ),
        Entry::new(Item::CutPath, "Cut path", &[], true),
        Entry::new(Item::DuplicatePath, "Duplicate path", &[], true),
    ]);
    groups.push(point_entries(points, &deletes));
    groups.push(vec![Entry::new(Item::Done, "Done", &["Esc"], false)]);
    groups
}

fn same_bool(selection: &SelectionInfo, field: Field) -> Option<bool> {
    match selection.fields.get(&field) {
        Some(FieldValue::Same(Scalar::Bool(b))) => Some(*b),
        _ => None,
    }
}

fn selection_groups(selection: &SelectionInfo, platform: Platform) -> Vec<Vec<Entry>> {
    let m = platform.mod_key();
    let shift = platform.shift_key();
    let alt = platform.alt_key();
    let locked = same_bool(selection, Field::Locked) == Some(true);
    let hidden = same_bool(selection, Field::Visible) == Some(false);
    let kinds = &selection.kinds;
    let mut groups = Vec::new();
    if selection.size == 1 && kinds.as_slice() == [ShapeKind::Path] {
        let mut entry = Entry::new(Item::EditPoints, "Edit points", &["↵"], true);
        entry.reason = if locked {
            Some("Unlock the path first".to_owned())
        } else if hidden {
            Some("Show the path first".to_owned())
        } else {
            None
        };
        groups.push(vec![entry]);
    }
    groups.push(vec![
        Entry::new(Item::Cut, "Cut", &[m, "X"], true),
        Entry::new(Item::Copy, "Copy", &[m, "C"], false),
        Entry::new(Item::Paste, "Paste", &[m, "V"], true),
        Entry::new(Item::Duplicate, "Duplicate", &[m, "D"], true),
    ]);
    groups.push(vec![
        Entry::new(Item::Front, "Bring to front", &[m, "]"], true),
        Entry::new(Item::Forward, "Bring forward", &["]"], true),
        Entry::new(Item::Backward, "Send backward", &["["], true),
        Entry::new(Item::Back, "Send to back", &[m, "["], true),
    ]);
    let mut turns = Vec::new();
    if kinds.iter().any(|k| *k != ShapeKind::Circle) {
        turns.push(Entry::new(
            Item::RotateRight,
            "Rotate 90° right",
            &[shift, "R"],
            true,
        ));
        turns.push(Entry::new(
            Item::RotateLeft,
            "Rotate 90° left",
            &[alt, shift, "R"],
            true,
        ));
        if kinds
            .iter()
            .any(|k| matches!(k, ShapeKind::Rect | ShapeKind::Text | ShapeKind::Image))
        {
            turns.push(Entry::new(Item::ResetRotation, "Reset rotation", &[], true));
        }
    }
    turns.push(Entry::new(
        Item::Lock,
        if locked { "Unlock" } else { "Lock" },
        &[shift, m, "L"],
        true,
    ));
    turns.push(Entry::new(Item::Hide, "Hide", &[shift, m, "H"], true));
    groups.push(turns);
    groups.push(vec![
        Entry::new(Item::Zoom, "Zoom to selection", &[shift, "2"], false),
        Entry::new(Item::SelectType, "Select same type", &[], false),
        Entry::new(Item::Reveal, "Focus in sidebar", &[], false),
    ]);
    groups.push(vec![Entry::new(
        Item::Delete,
        "Delete",
        &[platform.delete_key()],
        true,
    )]);
    groups
}

pub fn layout(
    selection: Option<&SelectionInfo>,
    points: Option<&PointsInfo>,
    platform: Platform,
) -> Layout {
    let size = selection.map_or(0, |s| s.size);
    match (points, selection) {
        (Some(points), _) => Layout {
            title: Some("Point"),
            groups: point_groups(points, platform),
        },
        (None, Some(selection)) if size > 0 => Layout {
            title: None,
            groups: selection_groups(selection, platform),
        },
        _ => {
            let m = platform.mod_key();
            Layout {
                title: Some("Canvas"),
                groups: vec![vec![
                    Entry::new(Item::Paste, "Paste", &[m, "V"], true),
                    Entry::new(Item::SelectAll, "Select all", &[m, "A"], false),
                    Entry::new(Item::Fit, "Fit canvas", &[platform.shift_key(), "1"], false),
                ]],
            }
        }
    }
}

impl Layout {
    pub fn tall(&self) -> f32 {
        let items: usize = self.groups.iter().map(Vec::len).sum();
        items as f32 * ITEM_TALL
            + self.groups.len().saturating_sub(1) as f32 * SEP_TALL
            + PAD_TALL
            + if self.title.is_some() {
                TITLE_TALL
            } else {
                0.0
            }
    }

    pub fn place(&self, at: [f32; 2], room: [f32; 2]) -> [f32; 2] {
        let [x, y] = at;
        let [width, height] = room;
        let left = x.min(width - WIDTH - EDGE).max(EDGE);
        let tall = self.tall();
        let top = if y + tall + EDGE > height {
            (y - tall).max(EDGE)
        } else {
            y
        };
        [left, top]
    }

    pub fn entry(&self, item: Item) -> Option<&Entry> {
        self.groups.iter().flatten().find(|e| e.item == item)
    }
}

pub fn pick(item: Item, at: [f32; 2]) -> Pick {
    let engine = |action| Pick::Engine(action);
    match item {
        Item::Cut => engine(Action::Cut),
        Item::Copy | Item::CopyPath => engine(Action::Copy),
        Item::Duplicate => engine(Action::Duplicate),
        Item::Delete => engine(Action::Remove),
        Item::Front => engine(Action::Reorder(Reorder::Front)),
        Item::Forward => engine(Action::Reorder(Reorder::Forward)),
        Item::Backward => engine(Action::Reorder(Reorder::Backward)),
        Item::Back => engine(Action::Reorder(Reorder::Back)),
        Item::SelectAll => engine(Action::Select(SelectIntent::All)),
        Item::SelectType => engine(Action::Select(SelectIntent::Same(SameBy::Kind))),
        Item::RotateRight => engine(rotate_by(90.0)),
        Item::RotateLeft => engine(rotate_by(-90.0)),
        Item::ResetRotation => engine(Action::Rotate {
            by: None,
            to: Some(0.0),
            coalesce: None,
        }),
        Item::EditPoints => engine(Action::EnterPoints(None)),
        Item::Done => engine(Action::ExitPoints),
        Item::CutPath => engine(Action::CutPath),
        Item::DuplicatePath => engine(Action::DuplicatePath),
        Item::DeleteFit => engine(Action::OpenFit),
        Item::Point(edit) => engine(Action::PointEdit(edit)),
        Item::Lock => engine(Action::Toggle(Flag::Locked)),
        Item::Hide => engine(Action::Toggle(Flag::Visible)),
        Item::Paste => Pick::Paste { at },
        Item::PointContinue => Pick::Pen,
        Item::Zoom => Pick::ZoomSelection,
        Item::Fit => Pick::Fit,
        Item::Reveal => Pick::Reveal,
    }
}

pub fn rotate_by(by: f64) -> Action {
    Action::Rotate {
        by: Some(by),
        to: None,
        coalesce: None,
    }
}

pub fn kind_name(kind: ShapeKind) -> &'static str {
    match kind {
        ShapeKind::Rect => "Rectangle",
        ShapeKind::Circle => "Circle",
        ShapeKind::Path => "Path",
        ShapeKind::Text => "Text",
        ShapeKind::Image => "Image",
    }
}

pub fn selection_name(selection: &SelectionInfo) -> String {
    match (selection.size, selection.kinds.first()) {
        (1, Some(kind)) => kind_name(*kind).to_owned(),
        (size, _) => format!("{size} elements"),
    }
}

pub fn points_name(points: &PointsInfo) -> String {
    match points.anchors {
        1 => "Point".to_owned(),
        n => format!("{n} points"),
    }
}
