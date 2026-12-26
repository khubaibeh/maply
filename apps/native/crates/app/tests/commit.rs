use mappd_app::inspector::commit::{ColorTarget, Target, color_key, commit, scrub_key};
use mappd_model::doc::Paint;
use mappd_model::engine::{Action, Coalesce, Patch, PointTarget};

fn paint(hex: &str) -> Paint {
    hex.parse().expect("paint parses")
}

fn patch(patch: Patch, label: &str, coalesce: Option<Coalesce>) -> Option<Action> {
    Some(Action::Patch {
        ids: None,
        patch,
        label: label.to_owned(),
        coalesce,
    })
}

#[test]
fn names_trim_and_skip_empty() {
    assert_eq!(
        commit(Target::Name, "  road_1 ", None),
        patch(
            Patch {
                name: Some("road_1".into()),
                ..Patch::default()
            },
            "Rename",
            None
        )
    );
    assert_eq!(commit(Target::Name, "   ", None), None);
}

#[test]
fn text_keeps_the_raw_value() {
    assert_eq!(
        commit(Target::Text, " hi ", None),
        patch(
            Patch {
                text: Some(" hi ".into()),
                ..Patch::default()
            },
            "Edit text",
            None
        )
    );
}

#[test]
fn colors_patch_fill_stroke_and_canvas() {
    assert_eq!(
        commit(Target::Fill, "#ABC", None),
        patch(
            Patch {
                fill: Some(paint("#aabbcc")),
                ..Patch::default()
            },
            "Fill",
            None
        )
    );
    assert_eq!(
        commit(Target::Stroke, "none", None),
        patch(
            Patch {
                stroke: Some(Paint::None),
                ..Patch::default()
            },
            "Stroke",
            None
        )
    );
    assert_eq!(
        commit(Target::CanvasColor, "ffffff", None),
        Some(Action::Canvas {
            width: None,
            height: None,
            color: Some(paint("#ffffff")),
        })
    );
    assert_eq!(commit(Target::Fill, "red", None), None);
}

#[test]
fn numbers_evaluate_then_dispatch() {
    let key = Some(scrub_key(Target::X, 2));
    assert_eq!(key, Some(Coalesce("scrub-x-2".into())));
    assert_eq!(
        commit(Target::X, "10+5", key.clone()),
        Some(Action::Place {
            x: Some(15.0),
            y: None,
            coalesce: key,
        })
    );
    assert_eq!(
        commit(Target::Y, "-4", None),
        Some(Action::Place {
            x: None,
            y: Some(-4.0),
            coalesce: None,
        })
    );
    assert_eq!(
        commit(Target::Width, "12", None),
        Some(Action::Resize {
            width: Some(12.0),
            height: None,
            coalesce: None,
        })
    );
    assert_eq!(commit(Target::Height, "0", None), None);
    assert_eq!(commit(Target::Width, "oops", None), None);
}

#[test]
fn style_numbers_clamp() {
    assert_eq!(
        commit(Target::StrokeWidth, "-3", None),
        patch(
            Patch {
                stroke_width: Some(0.0),
                ..Patch::default()
            },
            "Stroke width",
            None
        )
    );
    assert_eq!(
        commit(Target::FontSize, "5000", None),
        patch(
            Patch {
                font_size: Some(999.0),
                ..Patch::default()
            },
            "Font size",
            None
        )
    );
    assert_eq!(
        commit(Target::FontSize, "0.2", None),
        patch(
            Patch {
                font_size: Some(1.0),
                ..Patch::default()
            },
            "Font size",
            None
        )
    );
}

#[test]
fn canvas_size_rounds_and_needs_room() {
    assert_eq!(
        commit(Target::CanvasWidth, "640.5", None),
        Some(Action::Canvas {
            width: Some(641.0),
            height: None,
            color: None,
        })
    );
    assert_eq!(
        commit(Target::CanvasHeight, "480.4", None),
        Some(Action::Canvas {
            width: None,
            height: Some(480.0),
            color: None,
        })
    );
    assert_eq!(commit(Target::CanvasWidth, "-1", None), None);
}

#[test]
fn rotation_and_points_dispatch_their_targets() {
    assert_eq!(
        commit(Target::Rotation, "45", None),
        Some(Action::Rotate {
            by: None,
            to: Some(45.0),
            coalesce: None,
        })
    );
    assert_eq!(
        commit(Target::PointX, "3", None),
        Some(Action::PointField {
            target: PointTarget::Point,
            x: Some(3.0),
            y: None,
            scrub: None,
        })
    );
    assert_eq!(
        commit(Target::HandleY, "7", None),
        Some(Action::PointField {
            target: PointTarget::Handle,
            x: None,
            y: Some(7.0),
            scrub: None,
        })
    );
}

#[test]
fn color_drags_share_one_undo_key() {
    assert_eq!(
        color_key(ColorTarget::Canvas, 3, 1),
        Coalesce("color-canvasColor-3-1".into())
    );
}
