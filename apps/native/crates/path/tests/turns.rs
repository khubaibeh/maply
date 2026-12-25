mod support;

use kurbo::{BezPath, PathEl, Point};
use mappd_geom::path::Ends;
use mappd_geom::shape::{Fill, Paint, Shape};
use mappd_model::doc::{PathData, Segment};
use mappd_path::build::PathBuilder;
use mappd_path::meta::Mode;
use mappd_path::repair::repair_modes;
use support::close_to;

fn bez(path: &PathData) -> BezPath {
    let mut out = BezPath::new();
    for node in &path.nodes {
        let [p0, p1, p2] = node.points;
        out.push(match node.segment {
            Segment::Move => PathEl::MoveTo(p0),
            Segment::Line => PathEl::LineTo(p0),
            Segment::Cubic => PathEl::CurveTo(p0, p1, p2),
            Segment::Quad => PathEl::QuadTo(p0, p1),
            Segment::Close => PathEl::ClosePath,
        });
    }
    out
}

fn with_points(path: &PathData, turned: &BezPath) -> PathData {
    let mut out = path.clone();
    for (node, el) in out.nodes.iter_mut().zip(turned.elements()) {
        match *el {
            PathEl::MoveTo(p) | PathEl::LineTo(p) => node.points[0] = p,
            PathEl::CurveTo(p0, p1, p2) => node.points = [p0, p1, p2],
            PathEl::QuadTo(p0, p1) => {
                node.points[0] = p0;
                node.points[1] = p1;
            }
            PathEl::ClosePath => {}
        }
    }
    out
}

#[test]
fn keeps_smooth_and_symmetric_knots_inside_their_allowance_after_360_turns_of_1() {
    let mut path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((10.0, -10.0), (30.0, -10.0), (40.0, 0.0), Mode::Smooth)
        .cubic_to((50.0, 10.0), (70.0, 10.0), (80.0, 0.0), Mode::Symmetric)
        .cubic_to((90.0, -10.0), (110.0, -10.0), (120.0, 0.0), Mode::Corner)
        .build();
    let mut shape = Shape::Path {
        origin: Point::new(13.7, -4.1),
        path: bez(&path),
        ends: Ends::AsWritten,
        paint: Paint {
            fill: Fill::Empty,
            stroke: Some(1.0),
        },
    };
    for _ in 0..360 {
        shape = shape.turned(1.0, Point::new(73.3, 21.9));
        let Shape::Path { path: turned, .. } = &shape else {
            panic!("not a path")
        };
        path = with_points(&path, turned);
    }
    assert_eq!(repair_modes(&path).repaired, 0);
    close_to(shape.anchor().x, 13.7, 6);
    close_to(path.nodes[3].points[2].x, 120.0, 6);
}
