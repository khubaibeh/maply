use kurbo::{Point, Rect, Size, Vec2};
use mappd_geom::frame::{Frame, clamp_shift};

use crate::js_round;

pub const IMAGE_GAP: f64 = 16.0;
pub const VIEW_MARGIN: f64 = 32.0;

pub fn room_of(canvas: Rect, view: Rect, margin: f64) -> Rect {
    let x0 = canvas.x0.max(view.x0);
    let y0 = canvas.y0.max(view.y0);
    let x1 = canvas.x1.min(view.x1);
    let y1 = canvas.y1.min(view.y1);
    if x1 - x0 <= 0.0 || y1 - y0 <= 0.0 {
        return canvas;
    }
    let mx = margin.min((x1 - x0) / 4.0);
    let my = margin.min((y1 - y0) / 4.0);
    Rect::new(x0 + mx, y0 + my, x1 - mx, y1 - my)
}

fn contain_in(size: Size, area: Rect) -> Rect {
    let s = (area.width() / size.width).min(area.height() / size.height);
    let width = js_round(size.width * s).max(1.0);
    let height = js_round(size.height * s).max(1.0);
    let x = js_round(area.x0 + (area.width() - width) / 2.0);
    let y = js_round(area.y0 + (area.height() - height) / 2.0);
    Rect::new(x, y, x + width, y + height)
}

fn frame(r: Rect) -> Frame {
    Frame::new(r.x0, r.y0, r.width(), r.height())
}

pub fn place_images(
    sizes: &[Size],
    rect: Option<Rect>,
    at: Option<Point>,
    canvas: Rect,
    room: Rect,
) -> Vec<Rect> {
    if let ([size], Some(rect)) = (sizes, rect)
        && rect.width() > 1.0
        && rect.height() > 1.0
    {
        return vec![contain_in(*size, rect)];
    }
    if sizes.is_empty() {
        return Vec::new();
    }
    let gaps = IMAGE_GAP * (sizes.len() - 1) as f64;
    let natural: f64 = sizes.iter().map(|s| s.width).sum();
    let tallest = sizes.iter().map(|s| s.height).fold(0.0, f64::max);
    let s = 1f64
        .min((room.width() - gaps) / natural)
        .min(room.height() / tallest)
        .min((canvas.width() - gaps) / natural)
        .min(canvas.height() / tallest);
    let scaled: Vec<Size> = sizes
        .iter()
        .map(|size| {
            Size::new(
                js_round(size.width * s).max(1.0),
                js_round(size.height * s).max(1.0),
            )
        })
        .collect();
    let total = scaled.iter().map(|s| s.width).sum::<f64>() + gaps;
    let high = scaled.iter().map(|s| s.height).fold(0.0, f64::max);
    let centre = at.unwrap_or_else(|| room.center());
    let left = js_round(centre.x - total / 2.0);
    let top = js_round(centre.y - high / 2.0);
    let shift = clamp_shift(
        Frame::new(left, top, total, high),
        frame(canvas),
        Vec2::ZERO,
    );
    let mut x = left + js_round(shift.x);
    scaled
        .into_iter()
        .map(|size| {
            let y = js_round(centre.y - size.height / 2.0 + shift.y);
            let placed = Rect::new(x, y, x + size.width, y + size.height);
            x += size.width + IMAGE_GAP;
            placed
        })
        .collect()
}
