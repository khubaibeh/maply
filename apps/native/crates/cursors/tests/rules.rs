use std::sync::Arc;

use mappd_cursors::{Cursors, Fallback, Handle, Kind, Scale};

fn scale(factor: f32) -> Scale {
    Scale::parse(factor).expect("valid scale")
}

#[test]
fn hotspots_match_the_web_table() {
    for kind in Kind::ALL {
        let expected = match kind {
            Kind::Default => [5.0, 1.0],
            Kind::Pen | Kind::PenClose | Kind::PenContinue | Kind::PenLast => [0.0, 0.0],
            Kind::Hand => [10.0, 8.0],
            _ => [10.0, 10.0],
        };
        assert_eq!(kind.hotspot(), expected, "{kind:?}");
    }
}

#[test]
fn hotspots_scale_to_pixels() {
    let mut cursors = Cursors::new();
    let cases = [
        (Kind::Default, 1.0, [5, 1], 24),
        (Kind::Default, 1.5, [8, 2], 36),
        (Kind::Default, 2.0, [10, 2], 48),
        (Kind::Hand, 1.0, [10, 8], 24),
        (Kind::Hand, 1.5, [15, 12], 36),
        (Kind::Hand, 2.0, [20, 16], 48),
        (Kind::Plus, 1.25, [13, 13], 30),
        (Kind::Pen, 2.0, [0, 0], 48),
        (Kind::TurnSe, 3.0, [30, 30], 72),
    ];
    for (kind, factor, hot, side) in cases {
        let bitmap = cursors.bitmap(kind, scale(factor));
        assert_eq!(bitmap.hot, hot, "{kind:?} at {factor}");
        assert_eq!(
            (bitmap.width, bitmap.height),
            (side, side),
            "{kind:?} at {factor}"
        );
        assert_eq!(bitmap.rgba.len(), (side * side * 4) as usize);
        assert_eq!(bitmap.scale, factor);
    }
}

#[test]
fn fallbacks_match_the_web_table() {
    let expected = [
        (Kind::Default, Fallback::Default),
        (Kind::Plus, Fallback::Crosshair),
        (Kind::Pen, Fallback::Crosshair),
        (Kind::PenClose, Fallback::Pointer),
        (Kind::PenContinue, Fallback::Pointer),
        (Kind::PenLast, Fallback::Move),
        (Kind::Text, Fallback::Text),
        (Kind::Hand, Fallback::Grab),
        (Kind::Grabbing, Fallback::Grabbing),
        (Kind::AllScroll, Fallback::AllScroll),
        (Kind::ResizeHorizontal, Fallback::ResizeEw),
        (Kind::ResizeVertical, Fallback::ResizeNs),
        (Kind::ResizeDiagonalDown, Fallback::ResizeNwse),
        (Kind::ResizeDiagonalUp, Fallback::ResizeNesw),
        (Kind::TurnNw, Fallback::Alias),
        (Kind::TurnNe, Fallback::Alias),
        (Kind::TurnSw, Fallback::Alias),
        (Kind::TurnSe, Fallback::Alias),
    ];
    assert_eq!(expected.len(), Kind::ALL.len());
    for (kind, fallback) in expected {
        assert_eq!(kind.fallback(), fallback, "{kind:?}");
    }
}

#[test]
fn resize_kind_without_angle() {
    let cases = [
        (Handle::E, Kind::ResizeHorizontal),
        (Handle::W, Kind::ResizeHorizontal),
        (Handle::N, Kind::ResizeVertical),
        (Handle::S, Kind::ResizeVertical),
        (Handle::Nw, Kind::ResizeDiagonalDown),
        (Handle::Se, Kind::ResizeDiagonalDown),
        (Handle::Ne, Kind::ResizeDiagonalUp),
        (Handle::Sw, Kind::ResizeDiagonalUp),
    ];
    for (handle, kind) in cases {
        assert_eq!(Kind::resize(handle, 0.0), kind, "{handle:?}");
    }
}

#[test]
fn handles_turn_in_45_degree_steps() {
    assert_eq!(Handle::E.turned(45.0), Handle::Se);
    assert_eq!(Handle::E.turned(90.0), Handle::S);
    assert_eq!(Handle::E.turned(-45.0), Handle::Ne);
    assert_eq!(Handle::Ne.turned(45.0), Handle::E);
    assert_eq!(Handle::N.turned(180.0), Handle::S);
    assert_eq!(Handle::Nw.turned(360.0), Handle::Nw);
    assert_eq!(Handle::Nw.turned(-720.0 - 90.0), Handle::Sw);
    assert_eq!(Handle::W.turned(1_000_000.0 * 45.0 + 45.0), Handle::Nw);
}

#[test]
fn turn_snaps_like_math_round() {
    assert_eq!(Handle::E.turned(22.4), Handle::E);
    assert_eq!(Handle::E.turned(22.5), Handle::Se);
    assert_eq!(Handle::E.turned(67.4), Handle::Se);
    assert_eq!(Handle::E.turned(67.5), Handle::S);
    assert_eq!(Handle::E.turned(-22.5), Handle::E);
    assert_eq!(Handle::E.turned(-22.6), Handle::Ne);
    assert_eq!(Handle::E.turned(-67.5), Handle::Ne);
    assert_eq!(Handle::E.turned(-67.6), Handle::N);
}

#[test]
fn resize_kind_follows_the_shape_angle() {
    assert_eq!(Kind::resize(Handle::E, 30.0), Kind::ResizeDiagonalDown);
    assert_eq!(Kind::resize(Handle::E, 90.0), Kind::ResizeVertical);
    assert_eq!(Kind::resize(Handle::N, 45.0), Kind::ResizeDiagonalUp);
    assert_eq!(Kind::resize(Handle::Nw, 45.0), Kind::ResizeVertical);
    assert_eq!(Kind::resize(Handle::Se, -45.0), Kind::ResizeHorizontal);
    assert_eq!(Kind::resize(Handle::S, 22.5), Kind::ResizeDiagonalUp);
    assert_eq!(Kind::resize(Handle::S, -22.5), Kind::ResizeVertical);
}

#[test]
fn turn_kind_by_quadrant() {
    assert_eq!(Kind::turn(-1.0, -1.0), Kind::TurnNw);
    assert_eq!(Kind::turn(1.0, -1.0), Kind::TurnNe);
    assert_eq!(Kind::turn(-1.0, 1.0), Kind::TurnSw);
    assert_eq!(Kind::turn(1.0, 1.0), Kind::TurnSe);
    assert_eq!(Kind::turn(0.0, 0.0), Kind::TurnSe);
    assert_eq!(Kind::turn(-0.0, -0.0), Kind::TurnSe);
    assert_eq!(Kind::turn(0.0, -1.0), Kind::TurnNe);
    assert_eq!(Kind::turn(-1.0, 0.0), Kind::TurnSw);
}

#[test]
fn scale_parse_rejects_bad_factors() {
    for bad in [0.0, -1.0, f32::NAN, f32::INFINITY, Scale::MAX + 0.01] {
        assert!(Scale::parse(bad).is_none(), "{bad}");
    }
    for good in [0.5, 1.0, 1.5, 2.0, Scale::MAX] {
        assert_eq!(Scale::parse(good).map(Scale::get), Some(good));
    }
}

#[test]
fn largest_scale_fits_rune_limit() {
    let bitmap = Cursors::new().bitmap(Kind::Hand, scale(Scale::MAX));
    assert_eq!(bitmap.width, 256);
}

#[test]
fn cache_returns_the_same_bitmap() {
    let mut cursors = Cursors::new();
    let first = cursors.bitmap(Kind::Hand, scale(2.0));
    let again = cursors.bitmap(Kind::Hand, scale(2.0));
    assert!(Arc::ptr_eq(&first, &again));
}

#[test]
fn cache_keys_on_kind_and_scale() {
    let mut cursors = Cursors::new();
    let hand = cursors.bitmap(Kind::Hand, scale(2.0));
    assert!(!Arc::ptr_eq(&hand, &cursors.bitmap(Kind::Hand, scale(1.0))));
    assert!(!Arc::ptr_eq(
        &hand,
        &cursors.bitmap(Kind::Grabbing, scale(2.0))
    ));
}

#[test]
fn cache_shares_one_bitmap_across_snapped_angles() {
    let mut cursors = Cursors::new();
    let a = cursors.bitmap(Kind::resize(Handle::E, 10.0), scale(1.5));
    let b = cursors.bitmap(Kind::resize(Handle::W, -20.0), scale(1.5));
    let c = cursors.bitmap(Kind::resize(Handle::N, 90.0), scale(1.5));
    assert!(Arc::ptr_eq(&a, &b));
    assert!(Arc::ptr_eq(&a, &c));
}
