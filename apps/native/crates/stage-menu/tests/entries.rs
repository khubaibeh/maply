use mappd_model::doc::ShapeKind;
use mappd_model::engine::{
    Action, Field, FieldValue, Flag, NodeMode, PointAction, PointEdit, PointsInfo, Reorder, SameBy,
    Scalar, SelectIntent, SelectionInfo,
};
use mappd_stage_menu::entries::{
    Item, Layout, Pick, WIDTH, layout, pick, points_name, selection_name,
};
use mappd_ui::keys::Platform;
use mappd_ui::menu::Mark;

const OTHER: Platform = Platform::Other;

fn selection(kinds: &[ShapeKind]) -> SelectionInfo {
    SelectionInfo {
        size: kinds.len(),
        kinds: kinds.to_vec(),
        ..SelectionInfo::default()
    }
}

fn items(layout: &Layout) -> Vec<Vec<String>> {
    layout
        .groups
        .iter()
        .map(|g| g.iter().map(|e| e.item.key()).collect())
        .collect()
}

#[test]
fn empty_canvas_menu_has_paste_select_all_and_fit() {
    let menu = layout(None, None, OTHER);
    assert_eq!(menu.title, Some("Canvas"));
    assert_eq!(items(&menu), vec![vec!["paste", "selectAll", "fit"]]);
    assert_eq!(
        menu.entry(Item::Paste).map(|e| e.keys.clone()),
        Some(vec!["Ctrl".into(), "V".into()])
    );
    assert_eq!(
        menu.entry(Item::Fit).map(|e| e.keys.clone()),
        Some(vec!["Shift".into(), "1".into()])
    );
    let empty = selection(&[]);
    assert_eq!(layout(Some(&empty), None, OTHER), menu);
}

#[test]
fn selection_menu_groups_follow_the_web() {
    let menu = layout(Some(&selection(&[ShapeKind::Rect])), None, OTHER);
    assert_eq!(menu.title, None);
    assert_eq!(
        items(&menu),
        vec![
            vec!["cut", "copy", "paste", "duplicate"],
            vec!["front", "forward", "backward", "back"],
            vec!["rotateRight", "rotateLeft", "resetRotation", "lock", "hide"],
            vec!["zoom", "selectType", "reveal"],
            vec!["delete"],
        ]
    );
    let rotate = menu.entry(Item::RotateLeft).expect("rotate left");
    assert_eq!(rotate.keys, vec!["Alt", "Shift", "R"]);
    assert!(menu.entry(Item::Delete).expect("delete").danger());
    assert_eq!(menu.entry(Item::Lock).expect("lock").label, "Lock");
}

#[test]
fn circles_do_not_rotate_and_paths_do_not_reset() {
    let circles = layout(Some(&selection(&[ShapeKind::Circle])), None, OTHER);
    assert!(circles.entry(Item::RotateRight).is_none());
    assert!(circles.entry(Item::ResetRotation).is_none());
    let mixed = layout(
        Some(&selection(&[
            ShapeKind::Circle,
            ShapeKind::Circle,
            ShapeKind::Path,
        ])),
        None,
        OTHER,
    );
    assert!(mixed.entry(Item::RotateRight).is_some());
    assert!(mixed.entry(Item::ResetRotation).is_none());
    assert!(mixed.entry(Item::EditPoints).is_none());
}

#[test]
fn one_path_offers_edit_points_with_reasons() {
    let mut path = selection(&[ShapeKind::Path]);
    let menu = layout(Some(&path), None, OTHER);
    assert_eq!(items(&menu)[0], vec!["editPoints"]);
    let edit = menu.entry(Item::EditPoints).expect("edit points");
    assert_eq!(edit.keys, vec!["↵"]);
    assert_eq!(edit.reason, None);
    path.fields
        .insert(Field::Visible, FieldValue::Same(Scalar::Bool(false)));
    let hidden = layout(Some(&path), None, OTHER);
    assert_eq!(
        hidden
            .entry(Item::EditPoints)
            .and_then(|e| e.reason.clone())
            .as_deref(),
        Some("Show the path first")
    );
    path.fields
        .insert(Field::Locked, FieldValue::Same(Scalar::Bool(true)));
    let locked = layout(Some(&path), None, OTHER);
    let edit = locked.entry(Item::EditPoints).expect("edit points");
    assert_eq!(edit.reason.as_deref(), Some("Unlock the path first"));
    assert!(edit.disabled(false));
    assert_eq!(locked.entry(Item::Lock).expect("lock").label, "Unlock");
    assert_eq!(
        locked.entry(Item::Lock).expect("lock").mark(),
        Mark::Icon(mappd_theme::Icon::Unlock)
    );
}

#[test]
fn mixed_lock_reads_as_lock() {
    let mut two = selection(&[ShapeKind::Rect, ShapeKind::Rect]);
    two.fields.insert(Field::Locked, FieldValue::Mixed);
    let menu = layout(Some(&two), None, OTHER);
    assert_eq!(menu.entry(Item::Lock).expect("lock").label, "Lock");
}

#[test]
fn edits_disable_when_read_only() {
    let menu = layout(Some(&selection(&[ShapeKind::Rect])), None, OTHER);
    assert!(menu.entry(Item::Cut).expect("cut").disabled(true));
    assert!(!menu.entry(Item::Copy).expect("copy").disabled(true));
    assert!(!menu.entry(Item::Zoom).expect("zoom").disabled(true));
    assert!(!menu.entry(Item::Cut).expect("cut").disabled(false));
}

fn points() -> PointsInfo {
    let mut info = PointsInfo {
        active: true,
        anchors: 1,
        mode: Some(NodeMode::Smooth),
        ..PointsInfo::default()
    };
    for edit in [
        PointEdit::Retract,
        PointEdit::Join,
        PointEdit::Close,
        PointEdit::Delete,
    ] {
        info.disabled
            .insert(PointAction::Edit(edit), format!("No {edit:?}"));
    }
    info.disabled
        .insert(PointAction::Continue, "Pick an end point".into());
    info
}

#[test]
fn point_menu_hides_disabled_extras_and_keeps_the_rest() {
    let info = points();
    let menu = layout(Some(&selection(&[ShapeKind::Path])), Some(&info), OTHER);
    assert_eq!(menu.title, Some("Point"));
    assert_eq!(
        items(&menu),
        vec![
            vec!["pt-corner", "pt-smooth", "pt-symmetric"],
            vec![
                "pt-add",
                "pt-curve",
                "pt-straighten",
                "pt-pull-in",
                "pt-pull-out",
                "pt-open",
                "pt-delete-segments"
            ],
            vec!["copyPath", "cutPath", "duplicatePath"],
            vec!["pt-delete", "deleteFit"],
            vec!["done"],
        ]
    );
    let smooth = menu.entry(Item::Point(PointEdit::Smooth)).expect("smooth");
    assert_eq!(smooth.checked, Some(true));
    assert_eq!(smooth.mark(), Mark::Radio(true));
    let corner = menu.entry(Item::Point(PointEdit::Corner)).expect("corner");
    assert_eq!(corner.checked, Some(false));
    assert_eq!(corner.mark(), Mark::Radio(false));
    let delete = menu.entry(Item::Point(PointEdit::Delete)).expect("delete");
    assert_eq!(delete.reason.as_deref(), Some("No Delete"));
    assert!(delete.danger());
    assert_eq!(delete.keys, vec!["Del"]);
    let fit = menu.entry(Item::DeleteFit).expect("delete fit");
    assert_eq!(fit.label, "Delete and fit…");
    assert_eq!(fit.keys, vec!["Shift", "Del"]);
    assert_eq!(menu.entry(Item::Done).expect("done").keys, vec!["Esc"]);
    assert_eq!(
        menu.entry(Item::Point(PointEdit::Straighten))
            .expect("straighten")
            .mark(),
        Mark::Blank
    );
}

#[test]
fn open_reads_break_path_on_breaks() {
    let mut info = points();
    info.breaks = true;
    let menu = layout(None, Some(&info), OTHER);
    assert_eq!(
        menu.entry(Item::Point(PointEdit::Open))
            .expect("open")
            .label,
        "Break path"
    );
}

#[test]
fn mac_keys_use_symbols() {
    let menu = layout(Some(&selection(&[ShapeKind::Rect])), None, Platform::Mac);
    assert_eq!(menu.entry(Item::Cut).expect("cut").keys, vec!["⌘", "X"]);
    assert_eq!(menu.entry(Item::Delete).expect("delete").keys, vec!["⌫"]);
}

#[test]
fn placement_clamps_and_flips_like_the_web() {
    let canvas = layout(None, None, OTHER);
    assert_eq!(canvas.tall(), 3.0 * 28.0 + 10.0 + 24.0);
    let rect = layout(Some(&selection(&[ShapeKind::Rect])), None, OTHER);
    assert_eq!(rect.tall(), 17.0 * 28.0 + 4.0 * 9.0 + 10.0);
    assert_eq!(canvas.place([100.0, 50.0], [1000.0, 800.0]), [100.0, 50.0]);
    assert_eq!(canvas.place([2.0, 50.0], [1000.0, 800.0]), [8.0, 50.0]);
    assert_eq!(
        canvas.place([990.0, 50.0], [1000.0, 800.0]),
        [1000.0 - WIDTH - 8.0, 50.0]
    );
    assert_eq!(
        canvas.place([100.0, 750.0], [1000.0, 800.0]),
        [100.0, 750.0 - canvas.tall()]
    );
    assert_eq!(rect.place([100.0, 300.0], [1000.0, 400.0]), [100.0, 8.0]);
}

#[test]
fn picks_map_to_engine_actions_and_app_moves() {
    let at = [40.0, 60.0];
    let engine = |item| match pick(item, at) {
        Pick::Engine(action) => action,
        other => panic!("{item:?} gave {other:?}"),
    };
    assert_eq!(engine(Item::Delete), Action::Remove);
    assert_eq!(engine(Item::CopyPath), Action::Copy);
    assert_eq!(engine(Item::Back), Action::Reorder(Reorder::Back));
    assert_eq!(engine(Item::SelectAll), Action::Select(SelectIntent::All));
    assert_eq!(
        engine(Item::SelectType),
        Action::Select(SelectIntent::Same(SameBy::Kind))
    );
    assert_eq!(
        engine(Item::RotateLeft),
        Action::Rotate {
            by: Some(-90.0),
            to: None,
            coalesce: None
        }
    );
    assert_eq!(
        engine(Item::ResetRotation),
        Action::Rotate {
            by: None,
            to: Some(0.0),
            coalesce: None
        }
    );
    assert_eq!(engine(Item::EditPoints), Action::EnterPoints(None));
    assert_eq!(engine(Item::DeleteFit), Action::OpenFit);
    assert_eq!(
        engine(Item::Point(PointEdit::PullIn)),
        Action::PointEdit(PointEdit::PullIn)
    );
    assert_eq!(engine(Item::Lock), Action::Toggle(Flag::Locked));
    assert_eq!(engine(Item::Hide), Action::Toggle(Flag::Visible));
    assert_eq!(pick(Item::Paste, at), Pick::Paste { at });
    assert_eq!(pick(Item::PointContinue, at), Pick::Pen);
    assert_eq!(pick(Item::Zoom, at), Pick::ZoomSelection);
    assert_eq!(pick(Item::Fit, at), Pick::Fit);
    assert_eq!(pick(Item::Reveal, at), Pick::Reveal);
}

#[test]
fn item_keys_match_the_web_ids() {
    assert_eq!(
        Item::Point(PointEdit::DeleteSegments).key(),
        "pt-delete-segments"
    );
    assert_eq!(Item::Point(PointEdit::PullOut).key(), "pt-pull-out");
    assert_eq!(Item::PointContinue.key(), "pt-continue");
    assert_eq!(Item::ResetRotation.key(), "resetRotation");
}

#[test]
fn bar_names_follow_the_web() {
    assert_eq!(selection_name(&selection(&[ShapeKind::Rect])), "Rectangle");
    assert_eq!(
        selection_name(&selection(&[ShapeKind::Rect, ShapeKind::Path])),
        "2 elements"
    );
    let mut info = points();
    assert_eq!(points_name(&info), "Point");
    info.anchors = 3;
    assert_eq!(points_name(&info), "3 points");
}
