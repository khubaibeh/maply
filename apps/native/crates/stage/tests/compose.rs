use kurbo::Affine;
use mappd_raster::Variant;
use mappd_stage::compose::{
    ComposeInput, Composition, CoverFrom, Hold, Plan, TransformPreview, choose_composition,
    layer_offset,
};

const LIFT: Variant = Variant(7);

fn yes() -> bool {
    true
}

fn no() -> bool {
    false
}

fn input<'a>() -> ComposeInput<'a> {
    ComposeInput {
        plan: Plan::None,
        lift_variant: Variant::BASE,
        lift_has_edited: false,
        transform: None,
        hold: None,
        live: false,
        edited: false,
        layer: None,
        cover: None,
        edits_alone: &no,
        lift_ready: &yes,
    }
}

fn moving(dx: f64, dy: f64) -> TransformPreview {
    TransformPreview::of(Affine::translate((dx, dy)), false)
}

fn hold(plan: Plan, live: bool) -> Hold {
    Hold {
        dx: 3.0,
        dy: 4.0,
        plan,
        variant: LIFT,
        revision: 1,
        live,
    }
}

#[test]
fn idle_stage_shows_tiles() {
    assert_eq!(choose_composition(&input()), Composition::Tiles);
}

#[test]
fn lone_edits_draw_alone() {
    let edits_alone = || true;
    let mut i = input();
    i.edits_alone = &edits_alone;
    assert_eq!(choose_composition(&i), Composition::Alone);
}

#[test]
fn whole_document_moves_shift_the_tiles() {
    let mut i = input();
    i.plan = Plan::All;
    i.transform = Some(moving(5.0, 6.0));
    assert_eq!(
        choose_composition(&i),
        Composition::Moved { dx: 5.0, dy: 6.0 }
    );
    i.transform = None;
    i.hold = Some(hold(Plan::All, false));
    assert_eq!(
        choose_composition(&i),
        Composition::Moved { dx: 3.0, dy: 4.0 }
    );
    i.hold = Some(hold(Plan::All, true));
    i.live = true;
    assert_eq!(choose_composition(&i), Composition::Live { matrix: None });
}

#[test]
fn lifted_drags_use_the_layer() {
    let mut i = input();
    i.plan = Plan::Lift;
    i.lift_variant = LIFT;
    i.transform = Some(moving(5.0, 6.0));
    i.layer = Some(LIFT);
    assert_eq!(
        choose_composition(&i),
        Composition::LiftLayer {
            offset: Affine::translate((5.0, 6.0))
        }
    );
    i.layer = None;
    assert_eq!(choose_composition(&i), Composition::LiftTiles);
    i.live = true;
    assert_eq!(
        choose_composition(&i),
        Composition::LiftLive {
            matrix: Some(Affine::translate((5.0, 6.0)))
        }
    );
}

#[test]
fn unready_lifts_cover_with_live_items() {
    let mut i = input();
    i.plan = Plan::Lift;
    i.lift_variant = LIFT;
    i.transform = Some(moving(1.0, 2.0));
    i.live = true;
    i.lift_ready = &no;
    assert_eq!(
        choose_composition(&i),
        Composition::Cover {
            from: CoverFrom::Live,
            keep: true,
            matrix: Some(Affine::translate((1.0, 2.0)))
        }
    );
}

#[test]
fn copies_draw_live_over_tiles() {
    let mut i = input();
    i.transform = Some(TransformPreview::of(Affine::translate((1.0, 1.0)), true));
    i.live = true;
    assert_eq!(
        choose_composition(&i),
        Composition::TilesLive {
            matrix: Affine::translate((1.0, 1.0))
        }
    );
}

#[test]
fn layer_offset_prefers_the_gesture() {
    assert_eq!(
        layer_offset(Some(moving(1.0, 2.0)), Some(hold(Plan::Lift, false))),
        Some(Affine::translate((1.0, 2.0)))
    );
    assert_eq!(
        layer_offset(None, Some(hold(Plan::Lift, false))),
        Some(Affine::translate((3.0, 4.0)))
    );
    assert_eq!(layer_offset(None, Some(hold(Plan::Lift, true))), None);
    let turn = TransformPreview::of(Affine::rotate(0.5), false);
    assert!(!turn.moves);
    assert_eq!(layer_offset(Some(turn), None), None);
}
