use kurbo::{Point, Rect};
use mappd_model::doc::Camera;

pub const ZOOM_MIN: f64 = 0.02;
pub const ZOOM_MAX: f64 = 64.0;
pub const ZOOM_LADDER: [f64; 15] = [
    0.02, 0.05, 0.1, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 8.0, 16.0, 32.0, 64.0,
];
pub const LINE_HEIGHT_PX: f64 = 20.0;
pub const WHEEL_STEP_LIMIT: f64 = 1.2;
pub const KEEP_VISIBLE: f64 = 96.0;
pub const EDGE_PAN_ZONE: f64 = 24.0;
pub const EDGE_PAN_SPEED: f64 = 18.0;
pub const FIT_PAD: f64 = 1.1;
pub const FIT_MAX_ZOOM: f64 = 64.0;
pub const FIT_SELECTION_PAD: f64 = 1.6;
pub const FIT_SELECTION_MAX_ZOOM: f64 = 8.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl View {
    pub fn of(camera: Camera) -> View {
        View {
            x: camera.pan.x,
            y: camera.pan.y,
            zoom: camera.zoom,
        }
    }

    pub fn camera(self) -> Camera {
        Camera {
            pan: Point::new(self.x, self.y),
            zoom: self.zoom,
        }
    }

    pub fn to_screen(self, world: Point) -> Point {
        Point::new(
            (world.x - self.x) * self.zoom,
            (world.y - self.y) * self.zoom,
        )
    }

    pub fn to_world(self, screen: Point) -> Point {
        Point::new(self.x + screen.x / self.zoom, self.y + screen.y / self.zoom)
    }

    pub fn panned(self, dx: f64, dy: f64) -> View {
        View {
            x: self.x - dx / self.zoom,
            y: self.y - dy / self.zoom,
            zoom: self.zoom,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    In,
    Out,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum WheelMode {
    Pixels,
    Lines,
    Pages(f64),
}

pub fn clamp_zoom(zoom: f64) -> f64 {
    zoom.clamp(ZOOM_MIN, ZOOM_MAX)
}

pub fn next_zoom(current: f64, direction: Direction) -> f64 {
    match direction {
        Direction::In => ZOOM_LADDER
            .iter()
            .copied()
            .find(|&step| step > current * 1.001)
            .unwrap_or(ZOOM_MAX),
        Direction::Out => ZOOM_LADDER
            .iter()
            .rev()
            .copied()
            .find(|&step| step < current / 1.001)
            .unwrap_or(ZOOM_MIN),
    }
}

pub fn wheel_pixels(delta: f64, mode: WheelMode) -> f64 {
    match mode {
        WheelMode::Pixels => delta,
        WheelMode::Lines => delta * LINE_HEIGHT_PX,
        WheelMode::Pages(page) => delta * page,
    }
}

pub fn wheel_zoom_factor(delta_px: f64) -> f64 {
    (-delta_px * 0.01)
        .exp()
        .clamp(1.0 / WHEEL_STEP_LIMIT, WHEEL_STEP_LIMIT)
}

pub fn zoom_at(view: View, next: f64, sx: f64, sy: f64) -> View {
    let zoom = clamp_zoom(next);
    let ax = view.x + sx / view.zoom;
    let ay = view.y + sy / view.zoom;
    View {
        x: ax - sx / zoom,
        y: ay - sy / zoom,
        zoom,
    }
}

pub fn clamp_view(view: View, width: f64, height: f64, world: Rect) -> View {
    let zoom = view.zoom;
    let keep_x = KEEP_VISIBLE.min(width / 2.0).min(world.width() * zoom) / zoom;
    let keep_y = KEEP_VISIBLE.min(height / 2.0).min(world.height() * zoom) / zoom;
    let min_x = world.x0 + keep_x - width / zoom;
    let max_x = world.x1 - keep_x;
    let min_y = world.y0 + keep_y - height / zoom;
    let max_y = world.y1 - keep_y;
    View {
        x: view.x.max(min_x).min(max_x),
        y: view.y.max(min_y).min(max_y),
        zoom,
    }
}

pub fn same_view(a: View, b: View) -> bool {
    (a.zoom - b.zoom).abs() <= b.zoom * 1e-6
        && (a.x - b.x).abs() * b.zoom < 0.5
        && (a.y - b.y).abs() * b.zoom < 0.5
}

pub fn fit_rect(rect: Rect, width: f64, height: f64, pad: f64, max_zoom: f64) -> View {
    let w = rect.width().max(1.0);
    let h = rect.height().max(1.0);
    let zoom = clamp_zoom(max_zoom.min(width / (w * pad)).min(height / (h * pad)));
    View {
        x: rect.x0 + rect.width() / 2.0 - width / 2.0 / zoom,
        y: rect.y0 + rect.height() / 2.0 - height / 2.0 / zoom,
        zoom,
    }
}

pub fn union_rect(a: Rect, b: Option<Rect>) -> Rect {
    b.map_or(a, |b| a.union(b))
}

pub fn edge_pan(x: f64, y: f64, width: f64, height: f64) -> (f64, f64) {
    let push = |at: f64, size: f64| {
        if at < EDGE_PAN_ZONE {
            -(((EDGE_PAN_ZONE - at.max(-EDGE_PAN_ZONE)) / EDGE_PAN_ZONE) * EDGE_PAN_SPEED).ceil()
        } else if at > size - EDGE_PAN_ZONE {
            (((at.min(size + EDGE_PAN_ZONE) - (size - EDGE_PAN_ZONE)) / EDGE_PAN_ZONE)
                * EDGE_PAN_SPEED)
                .ceil()
        } else {
            0.0
        }
    };
    (push(x, width), push(y, height))
}

pub fn zoom_label(zoom: f64) -> String {
    let percent = zoom * 100.0;
    if percent < 10.0 {
        format!("{}%", (percent * 10.0).round() / 10.0)
    } else {
        format!("{}%", percent.round())
    }
}
