mod support;

use std::borrow::Cow;

use kurbo::{CubicBez, Point, Vec2};
use mappd_geom::bezier::cubic_at;
use mappd_geom::num::round;
use mappd_geom::path::Ends;
use mappd_model::doc::{PathData, Segment};
use mappd_path::build::PathBuilder;
use mappd_path::contours::{Rejoin, close_contour, delete_points, join_ends, open_at};
use mappd_path::edit::{Coupling, EditResult};
use mappd_path::meta::{ALIAS_BIT, MODE_BITS, Mode};
use mappd_path::nodes::{bend_segment, convert_nodes, insert_point, move_nodes};
use mappd_path::records::{MetaSource, editable_path, path_fault};
use mappd_path::repair::repair_modes;
use mappd_path::topology::{PathQuery, Topology};
use support::{changed, circle, close, pick, random, tags, valid};

#[test]
fn normalizes_legacy_data_only_when_needed() {
    let fine = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .line_to((5.0, 5.0), Mode::Corner)
        .build();
    assert!(
        matches!(editable_path(&fine, Ends::AsWritten), Cow::Borrowed(path) if std::ptr::eq(path, &fine))
    );
    let closed = editable_path(&fine, Ends::Closed);
    assert_eq!(
        tags(&closed),
        [Segment::Move, Segment::Line, Segment::Close]
    );
}

#[test]
fn opens_a_closed_contour_with_the_same_centerline_and_both_ends_selected() {
    let path = circle(100.0, Mode::Symmetric);
    let topo = Topology::new(&path);
    let out = changed(open_at(&topo, 2));
    let next = Topology::new(&out.path);
    assert_eq!(next.contours()[0].close, None);
    assert_eq!(next.nodes_of(&next.contours()[0]).len(), 5);
    close(next.point(0), topo.point(2), 9);
    close(next.point(4), topo.point(2), 9);
    assert_eq!(out.nodes.len(), 2);
    valid(&out.path);
}

#[test]
fn joins_distinct_ends_with_a_line_and_coincident_ends_with_a_merge() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .line_to((10.0, 0.0), Mode::Corner)
        .move_to((30.0, 0.0), Mode::Corner)
        .line_to((40.0, 0.0), Mode::Corner)
        .build();
    let bridged_path = changed(join_ends(&Topology::new(&path), 1, 2)).path;
    let bridged = Topology::new(&bridged_path);
    assert_eq!(bridged.contours().len(), 1);
    assert_eq!(bridged.nodes_of(&bridged.contours()[0]).len(), 4);
    let touching = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((5.0, -5.0), (10.0, -5.0), (10.0, 0.0), Mode::Smooth)
        .move_to((20.0, 0.0), Mode::Corner)
        .cubic_to((15.0, 5.0), (10.0, 5.0), (10.0, 0.0), Mode::Smooth)
        .build();
    let merged = changed(join_ends(&Topology::new(&touching), 1, 3));
    let view = Topology::new(&merged.path);
    assert_eq!(view.nodes_of(&view.contours()[0]).len(), 3);
    assert_eq!(view.mode(1), Mode::Smooth);
    assert_eq!(merged.nodes.len(), 1);
}

#[test]
fn keeps_the_shape_through_random_splits_and_restores_bytes_on_delete() {
    let mut rand = random(11);
    for _ in 0..40 {
        let c1 = Point::new(rand() * 100.0, rand() * 100.0 - 50.0);
        let c2 = Point::new(rand() * 100.0, rand() * 100.0 - 50.0);
        let curve = CubicBez::new(Point::ZERO, c1, c2, Point::new(100.0, 0.0));
        let path = PathBuilder::new()
            .move_to(curve.p0, Mode::Corner)
            .cubic_to(c1, c2, curve.p3, Mode::Corner)
            .build();
        let topo = Topology::new(&path);
        let t = 0.1 + rand() * 0.8;
        let split = changed(insert_point(&topo, 1, t));
        let next = Topology::new(&split.path);
        for i in 0..=10 {
            let u = f64::from(i) / 10.0;
            let want = cubic_at(&curve, u);
            let got = if u <= t {
                next.evaluate(1, u / t)
            } else {
                next.evaluate(2, (u - t) / (1.0 - t))
            };
            close(got.expect("segment"), want, 7);
        }
        if let EditResult::Changed(back) = delete_points(&next, &[1], Rejoin::Plain) {
            let restored = Topology::new(&back.path);
            close(restored.control(1, 0), topo.control(1, 0), 5);
        }
    }
}

#[test]
fn never_writes_a_structural_fault() {
    let mut rand = random(5);
    let mut path = circle(100.0, Mode::Symmetric);
    for _ in 0..60 {
        let topo = Topology::new(&path);
        let nodes = topo.all_nodes();
        let segments = topo.all_segments();
        if nodes.is_empty() {
            break;
        }
        let node = nodes[pick(&mut rand, nodes.len())];
        let segment = segments.get(pick(&mut rand, segments.len())).copied();
        let roll = rand();
        let result = match segment {
            Some(segment) if roll < 0.3 => insert_point(&topo, segment, 0.5),
            _ if roll < 0.45 => open_at(&topo, node),
            _ if roll < 0.6 => {
                let mode = [Mode::Corner, Mode::Smooth, Mode::Symmetric][pick(&mut rand, 3)];
                convert_nodes(&topo, &[node], mode, None)
            }
            _ if roll < 0.7 => {
                let rejoin = if rand() < 0.5 {
                    Rejoin::Fit
                } else {
                    Rejoin::Plain
                };
                delete_points(&topo, &[node], rejoin)
            }
            Some(segment) if roll < 0.8 => {
                let dx = rand() * 10.0;
                let dy = rand() * 10.0;
                let coupling = if rand() < 0.5 {
                    Coupling::Independent
                } else {
                    Coupling::Linked
                };
                bend_segment(&topo, segment, 0.5, Vec2::new(dx, dy), coupling)
            }
            _ if roll < 0.9 => close_contour(&topo, topo.contour_index(node).expect("contour")),
            _ => {
                let dx = rand() * 5.0;
                let dy = rand() * 5.0;
                move_nodes(&topo, &[node], Vec2::new(dx, dy))
            }
        };
        if let EditResult::Changed(next) = result {
            path = next.path;
            valid(&path);
            assert_eq!(repair_modes(&path).repaired, 0);
        }
    }
    assert!(
        path.nodes
            .iter()
            .all(|node| node.meta & !(ALIAS_BIT | MODE_BITS) == 0)
    );
}

const MODES: [Mode; 4] = [
    Mode::Unspecified,
    Mode::Corner,
    Mode::Smooth,
    Mode::Symmetric,
];

fn random_path(rand: &mut impl FnMut() -> f64) -> PathData {
    let mut builder = PathBuilder::new();
    let contours = 1 + pick(rand, 3);
    let at = |rand: &mut dyn FnMut() -> f64| round(rand() * 40.0) - 20.0;
    for _ in 0..contours {
        let (mut x, mut y) = (at(rand), at(rand));
        let (sx, sy) = (x, y);
        builder = builder.move_to((x, y), MODES[pick(rand, 4)]);
        let spans = pick(rand, 5);
        let ox = x + at(rand);
        let oy = y + at(rand);
        let mut last_out = Point::new(ox, oy);
        for _ in 0..spans {
            let nx = at(rand);
            let ny = at(rand);
            let kind = rand();
            let mirror = rand() < 0.5;
            let c1 = if mirror {
                last_out
            } else {
                let cx = x + at(rand);
                Point::new(cx, y + at(rand))
            };
            let cx = nx + at(rand);
            let c2 = Point::new(cx, ny + at(rand));
            builder = if kind < 0.3 {
                builder.line_to((nx, ny), MODES[pick(rand, 4)])
            } else if kind < 0.55 {
                builder.quad_to(c1, (nx, ny), MODES[pick(rand, 4)])
            } else {
                builder.cubic_to(c1, c2, (nx, ny), MODES[pick(rand, 4)])
            };
            last_out = Point::new(2.0 * nx - c2.x, 2.0 * ny - c2.y);
            x = nx;
            y = ny;
        }
        let end = rand();
        if spans > 0 && end < 0.3 {
            builder = builder.close();
        } else if spans > 0 && end < 0.6 {
            let hx = sx + at(rand);
            let c2 = Point::new(hx, sy + at(rand));
            builder = builder.cubic_home(last_out, c2, (sx, sy)).close();
        }
    }
    builder.build()
}

fn slow(path: &PathData) -> bool {
    let topo = Topology::new(path);
    topo.all_nodes()
        .into_iter()
        .any(|node| topo.fitted_mode(node) != topo.mode(node))
}

#[test]
fn mode_repair_agrees_with_the_topology_on_random_mixed_paths() {
    let mut rand = random(23);
    let mut needed = 0;
    for _ in 0..4000 {
        let path = random_path(&mut rand);
        assert_eq!(path_fault(&path, MetaSource::Stored), None);
        let needs = slow(&path);
        assert_eq!(repair_modes(&path).repaired > 0, needs);
        if needs {
            needed += 1;
        }
    }
    assert!(needed > 400, "{needed}");
    assert!(needed < 3600, "{needed}");
}
