mod support;

use kurbo::{Affine, BezPath, Point};
use mappd_geom::affine::{Reflection, ScaleProblem, scale_problem};
use mappd_geom::frame::Frame;
use mappd_geom::hit::{PICK_BUDGET, hit_shape};
use mappd_geom::shape::Skew;
use support::{close, path_shape, rect_shape};

const CHUNK_SEGMENTS: usize = 16_384 / 50;

#[test]
fn path_bounds_use_curve_extrema_not_control_hull() {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.curve_to((0.0, -100.0), (100.0, -100.0), (100.0, 0.0));
    let rect = path_shape(path).shape_rect();
    close(rect.y, -75.0, 9);
    close(rect.height, 75.0, 9);
}

#[test]
fn path_bounds_stay_tight_past_a_chunk_seam() {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    for i in 1..CHUNK_SEGMENTS {
        path.line_to((i as f64 * 0.001, 0.0));
    }
    path.curve_to((1.0, -100.0), (2.0, -100.0), (3.0, 0.0));
    close(path_shape(path).shape_rect().y, -75.0, 6);
}

#[test]
fn transform_rejects_zero_axis_singular_scale_and_shear() {
    let m = |a, b| Affine::new([a, b, 0.0, 1.0, 0.0, 0.0]);
    assert_eq!(
        scale_problem(m(0.0, 0.0), Reflection::Allow, 0.0),
        Some(ScaleProblem::ZeroAxis)
    );
    assert_eq!(
        scale_problem(m(1e-12, 0.0), Reflection::Allow, 0.0),
        Some(ScaleProblem::Singular)
    );
    assert_eq!(
        scale_problem(m(1.0, 0.2), Reflection::Allow, 0.0),
        Some(ScaleProblem::Shear)
    );
    assert_eq!(
        scale_problem(m(-1.0, 0.0), Reflection::Refuse, 0.0),
        Some(ScaleProblem::Reflection)
    );
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.curve_to((10.0, -20.0), (40.0, -20.0), (50.0, 0.0));
    assert!(path_shape(path).transformed(m(1.0, 0.2)).is_ok());
    let rect = rect_shape(Frame::new(10.0, 10.0, 30.0, 20.0), None);
    assert_eq!(rect.transformed(m(1.0, 0.2)), Err(Skew));
}

#[test]
fn path_hit_reaches_last_curve_past_the_pick_budget() {
    let curves = PICK_BUDGET as usize + 5000;
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    for i in 0..curves {
        let i = i as f64;
        path.curve_to((i + 0.3, 1.0), (i + 0.6, 1.0), (i + 1.0, 0.0));
    }
    let shape = path_shape(path);
    let end = curves as f64;
    assert!(hit_shape(&shape, Point::new(end - 0.5, 0.75), 1.0));
    assert!(!hit_shape(&shape, Point::new(end - 0.5, 10.0), 1.0));
}
