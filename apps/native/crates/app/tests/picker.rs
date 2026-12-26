use mappd_app::inspector::color::ColorMode;
use mappd_app::inspector::commit::ColorTarget;
use mappd_app::inspector::picker::{Area, DragPhase, Emit, Picker, PickerProps};
use rune::Key;

fn props(value: Option<&str>) -> PickerProps {
    PickerProps {
        value: value.map(str::to_owned),
        allow_none: true,
        disabled: false,
        label: "Fill",
    }
}

fn picked(value: &str, session: Option<u32>) -> Option<Emit> {
    Some(Emit::Picked {
        value: value.to_owned(),
        session,
    })
}

#[test]
fn drags_share_a_session_until_release() {
    let props = props(Some("#88aaff"));
    let mut picker = Picker::new(ColorTarget::Fill, &props);
    assert_eq!(
        picker.dragged(&props, Area::Pad, 1.0, 0.0, DragPhase::Start),
        picked("#0049ff", Some(0))
    );
    assert_eq!(picker.dragging(), Some(Area::Pad));
    assert_eq!(
        picker.dragged(&props, Area::Pad, 0.25, 0.5, DragPhase::End),
        picked("#606980", Some(0))
    );
    assert_eq!(picker.dragging(), None);
    assert_eq!(
        picker.dragged(&props, Area::Hue, 0.5, 0.0, DragPhase::Start),
        picked("#88ffff", Some(1))
    );
}

#[test]
fn alpha_drag_and_field_write_eight_digits() {
    let props = props(Some("#88aaff"));
    let mut picker = Picker::new(ColorTarget::Fill, &props);
    assert_eq!(
        picker.dragged(&props, Area::Alpha, 0.25, 0.0, DragPhase::End),
        picked("#88aaff40", Some(0))
    );
    assert_eq!(picker.alpha_text(&props), "100");
    picker.update_alpha("50%".into());
    assert_eq!(picker.alpha_text(&props), "50%");
    assert_eq!(picker.commit_alpha(&props), picked("#88aaff80", None));
    picker.update_alpha("150".into());
    assert_eq!(picker.commit_alpha(&props), None);
    assert_eq!(picker.cancel_alpha(), Some(Emit::Close));
}

#[test]
fn arrows_nudge_by_one_or_ten() {
    let props = props(Some("#88aaff"));
    let mut picker = Picker::new(ColorTarget::Fill, &props);
    assert_eq!(
        picker.nudge(&props, Area::Hue, &Key::Right, true),
        picked("#8896ff", Some(0))
    );
    assert_eq!(
        picker.nudge(&props, Area::Pad, &Key::Up, false),
        picked("#88aaff", Some(0))
    );
    assert_eq!(
        picker.nudge(&props, Area::Pad, &Key::Left, false),
        picked("#8bacff", Some(0))
    );
    assert_eq!(picker.nudge(&props, Area::Pad, &Key::Enter, false), None);
}

#[test]
fn typed_text_commits_or_flags_an_error() {
    let props = props(Some("#88aaff"));
    let mut picker = Picker::new(ColorTarget::Fill, &props);
    assert_eq!(picker.text(&props), "88aaff");
    picker.pick_mode(ColorMode::Rgb);
    assert_eq!(picker.text(&props), "136, 170, 255");
    picker.pick_mode(ColorMode::Hsl);
    assert_eq!(picker.text(&props), "223, 100%, 77%");
    picker.pick_mode(ColorMode::Hex);
    picker.update_draft("zz".into());
    assert_eq!(picker.commit_draft(&props), None);
    assert!(picker.error());
    assert_eq!(picker.text(&props), "zz");
    assert_eq!(picker.cancel_draft(), None);
    assert!(!picker.error());
    assert_eq!(picker.cancel_draft(), Some(Emit::Close));
    picker.update_draft("#ABC".into());
    assert_eq!(picker.commit_draft(&props), picked("#aabbcc", None));
    picker.update_draft("  ".into());
    assert_eq!(picker.commit_draft(&props), None);
    assert!(!picker.error());
}

#[test]
fn swatches_keep_alpha_and_none_clears() {
    let props = props(Some("#88aaff80"));
    let mut picker = Picker::new(ColorTarget::Fill, &props);
    assert_eq!(picker.swatch(&props, "#1d4ed8"), picked("#1d4ed880", None));
    assert_eq!(picker.no_color(&props), picked("none", None));
    let none = self::props(Some("none"));
    assert_eq!(picker.no_color(&none), None);
}

#[test]
fn empty_values_start_from_the_fallback_hue() {
    let props = props(Some("none"));
    let mut picker = Picker::new(ColorTarget::Stroke, &props);
    assert_eq!(picker.text(&props), "");
    assert_eq!(picker.alpha_text(&props), "");
    assert_eq!(
        picker.dragged(&props, Area::Pad, 0.5, 0.5, DragPhase::End),
        picked("#405580", Some(0))
    );
}

#[test]
fn disabled_pickers_emit_nothing() {
    let props = PickerProps {
        disabled: true,
        ..props(Some("#88aaff"))
    };
    let mut picker = Picker::new(ColorTarget::Fill, &props);
    assert_eq!(
        picker.dragged(&props, Area::Pad, 1.0, 0.0, DragPhase::End),
        None
    );
    assert_eq!(picker.nudge(&props, Area::Hue, &Key::Right, false), None);
    assert_eq!(picker.swatch(&props, "#000000"), None);
    assert_eq!(picker.no_color(&props), None);
}
