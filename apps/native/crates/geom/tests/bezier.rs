mod support;

use kurbo::{CubicBez, Point, Vec2};
use mappd_geom::bezier::{
    Budget, FitInput, NEAREST_BUDGET, Sample, cubic_at, cubic_box, empty_box, fit_fixed_tangents,
    inverse_cubic, nearest_on_cubic, split_cubic,
};
use mappd_geom::num::hypot;
use support::{close, random};

fn cubic(k: [f64; 8]) -> CubicBez {
    CubicBez::new((k[0], k[1]), (k[2], k[3]), (k[4], k[5]), (k[6], k[7]))
}

fn curves() -> [(&'static str, CubicBez); 5] {
    [
        (
            "arch",
            cubic([0.0, 0.0, 30.0, -60.0, 90.0, -60.0, 120.0, 0.0]),
        ),
        (
            "s-curve",
            cubic([0.0, 0.0, 100.0, -80.0, 0.0, 80.0, 100.0, 0.0]),
        ),
        (
            "loop",
            cubic([0.0, 0.0, 150.0, 100.0, -50.0, 100.0, 100.0, 0.0]),
        ),
        (
            "cusp",
            cubic([0.0, 0.0, 100.0, 100.0, 0.0, 100.0, 100.0, 0.0]),
        ),
        (
            "collinear overshoot",
            cubic([0.0, 0.0, 200.0, 0.0, -100.0, 0.0, 100.0, 0.0]),
        ),
    ]
}

fn dense(c: &CubicBez, n: usize) -> Vec<Point> {
    (0..=n).map(|i| cubic_at(c, i as f64 / n as f64)).collect()
}

#[test]
fn split_keeps_each_shape_at_dense_samples() {
    for (_, c) in curves() {
        for t in [0.13, 0.5, 0.91] {
            let (a, b) = split_cubic(&c, t);
            for i in 0..=50 {
                let s = i as f64 / 50.0;
                let left = cubic_at(&a, s);
                let want = cubic_at(&c, s * t);
                close(left.x, want.x, 9);
                close(left.y, want.y, 9);
                let right = cubic_at(&b, s);
                let other = cubic_at(&c, t + s * (1.0 - t));
                close(right.x, other.x, 9);
                close(right.y, other.y, 9);
            }
        }
    }
}

#[test]
fn tight_bounds_match_dense_sampling() {
    for (_, c) in curves() {
        let b = cubic_box(&c, empty_box());
        let points = dense(&c, 2000);
        let min_x = points.iter().map(|p| p.x).fold(f64::INFINITY, f64::min);
        let max_x = points.iter().map(|p| p.x).fold(f64::NEG_INFINITY, f64::max);
        let min_y = points.iter().map(|p| p.y).fold(f64::INFINITY, f64::min);
        let max_y = points.iter().map(|p| p.y).fold(f64::NEG_INFINITY, f64::max);
        close(b.x0, min_x, 4);
        close(b.x1, max_x, 4);
        close(b.y0, min_y, 4);
        close(b.y1, max_y, 4);
        assert!(b.x0 <= min_x + 1e-9);
        assert!(b.y1 >= max_y - 1e-9);
    }
}

#[test]
fn nearest_point_stays_within_tolerance_at_both_zooms() {
    for (name, c) in curves() {
        for zoom in [1.0, 64.0] {
            let tolerance = 4.0 / zoom;
            let mut rand = random(7);
            let points = dense(&c, 4000);
            for _ in 0..30 {
                let px = -20.0 + rand() * 160.0;
                let py = -80.0 + rand() * 160.0;
                let p = Point::new(px, py);
                let near = nearest_on_cubic(
                    &c,
                    p,
                    f64::INFINITY,
                    tolerance,
                    &mut Budget::new(NEAREST_BUDGET),
                );
                let best = points
                    .iter()
                    .map(|q| hypot(q.x - px, q.y - py))
                    .fold(f64::INFINITY, f64::min);
                assert!(near.resolved, "{name} at zoom {zoom}");
                assert!(
                    near.distance <= best + tolerance / 4.0 + 1e-6,
                    "{name} at zoom {zoom}"
                );
            }
        }
    }
}

#[test]
fn inverse_split_rebuilds_the_source_from_both_halves() {
    let c = cubic([0.0, 0.0, 30.0, -60.0, 90.0, -60.0, 120.0, 0.0]);
    let (a, b) = split_cubic(&c, 0.37);
    let (back, _) = inverse_cubic(&a, &b).expect("halves rejoin");
    for (got, want) in [back.p0, back.p1, back.p2, back.p3]
        .into_iter()
        .zip([c.p0, c.p1, c.p2, c.p3])
    {
        close(got.x, want.x, 9);
        close(got.y, want.y, 9);
    }
}

#[test]
fn fit_restores_a_semicircle_closely_and_repeats() {
    let k = 0.5522847498;
    let r = 100.0;
    let quarter_a = cubic([-r, 0.0, -r, -k * r, -k * r, -r, 0.0, -r]);
    let quarter_b = cubic([0.0, -r, k * r, -r, r, -k * r, r, 0.0]);
    let ts: Vec<f64> = (0..12).map(|i| (i + 1) as f64 / 13.0).collect();
    let points: Vec<Point> = ts
        .iter()
        .map(|&t| cubic_at(&quarter_a, t))
        .chain([cubic_at(&quarter_a, 1.0)])
        .chain(ts.iter().map(|&t| cubic_at(&quarter_b, t)))
        .collect();
    let count = points.len() as f64;
    let samples: Vec<Sample> = points
        .into_iter()
        .enumerate()
        .map(|(i, point)| Sample {
            t: (i + 1) as f64 / (count + 1.0),
            point,
        })
        .collect();
    let input = FitInput {
        samples: &samples,
        start: Point::new(-r, 0.0),
        end: Point::new(r, 0.0),
        start_tangent: Some(Vec2::new(0.0, -1.0)),
        end_tangent: Some(Vec2::new(0.0, -1.0)),
        bound: hypot(2.0 * r, r),
    };
    let fit = fit_fixed_tangents(&input).expect("fit");
    assert_eq!(fit_fixed_tangents(&input), Some(fit));
    let top = cubic_at(&fit, 0.5);
    assert!((top.y + r).abs() < r * 0.1);
}
