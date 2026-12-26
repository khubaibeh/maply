use kurbo::{Point, Size};
use mappd_model::doc::{
    Base, Canvas, CircleShape, Document, Frame, NameGrid, Paint, PathShape, RectShape, Shape,
};
use mappd_model::wire::demo::{Demo, DemoError, SEAM};
use mappd_transfer::project::with_ids;

use crate::path::smooth_curve;

pub const STARRY_NIGHT_NAME: &str = "starry-night";

fn base(name: String) -> Base {
    Base {
        name,
        locked: false,
        visible: true,
    }
}

pub fn starry_night(packed: &[u8]) -> Result<Document, DemoError> {
    let demo = Demo::parse(packed)?;
    let cell = f64::from(demo.cell);
    let width = f64::from(demo.width);
    let height = f64::from(demo.height);
    let mut shapes = Vec::with_capacity(demo.rects + demo.marks);
    for i in 0..demo.rects {
        let (row, col) = (i / demo.cols, i % demo.cols);
        let (x, y) = (col as f64 * cell, row as f64 * cell);
        let seam_x = if x + cell < width { SEAM } else { 0.0 };
        let seam_y = if y + cell < height { SEAM } else { 0.0 };
        shapes.push(Shape::Rect(RectShape {
            base: base(format!("base_r{row}_c{col}")),
            origin: Point::new(x, y),
            size: Size::new(cell.min(width - x) + seam_x, cell.min(height - y) + seam_y),
            fill: demo.base_fill(i),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }));
    }
    let mut dabs = [0usize; 32];
    let mut strokes = [0usize; 32];
    for mark in demo.marks() {
        let layer = usize::from(mark.layer);
        if mark.knots.is_empty() {
            dabs[layer] += 1;
            shapes.push(Shape::Circle(CircleShape {
                base: base(format!("dab_l{layer}_{}", dabs[layer])),
                center: mark.start,
                r: mark.radius,
                fill: mark.fill,
                stroke: Paint::None,
                stroke_width: 0.0,
                bindable: true,
            }));
            continue;
        }
        strokes[layer] += 1;
        let points: Vec<Point> = std::iter::once(Point::ZERO)
            .chain(mark.knots.iter().copied())
            .collect();
        shapes.push(Shape::Path(PathShape {
            base: base(format!("stroke_l{layer}_{}", strokes[layer])),
            origin: mark.start,
            path: smooth_curve(&points, false),
            closed: false,
            fill: Paint::None,
            stroke: mark.fill,
            stroke_width: mark.radius * 2.0,
            bindable: true,
        }));
    }
    Ok(Document {
        name: STARRY_NIGHT_NAME.to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, width, height),
            color: demo.background,
        },
        grid: NameGrid::standard(),
        elements: with_ids(shapes),
    })
}
