use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_geom::num::{hypot, round};
use mappd_geom::rotation::{centre_of, turn_point};
use mappd_model::doc::ShapeKind;
use mappd_model::engine::Handle;

pub const HANDLE_REACH: f64 = 6.0;

pub const SIDE_HANDLE_MIN: f64 = 24.0;

pub const INNER_CORNER_MIN: f64 = 10.0;

pub const TURN_REACH: f64 = 18.0;

const CORNERS: [(Handle, f64, f64); 4] = [
    (Handle::Nw, 0.0, 0.0),
    (Handle::Ne, 1.0, 0.0),
    (Handle::Se, 1.0, 1.0),
    (Handle::Sw, 0.0, 1.0),
];

const RING: [Handle; 8] = [
    Handle::E,
    Handle::Se,
    Handle::S,
    Handle::Sw,
    Handle::W,
    Handle::Nw,
    Handle::N,
    Handle::Ne,
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SelectionBox {
    pub frame: Frame,
    pub angle: Option<f64>,
    pub locked: bool,
}

impl SelectionBox {
    fn local(&self, at: Point) -> Point {
        match self.angle {
            Some(angle) => turn_point(-angle, centre_of(self.frame), at),
            None => at,
        }
    }
}

pub fn turns_nothing(kinds: &[ShapeKind]) -> bool {
    kinds.is_empty() || kinds == [ShapeKind::Circle]
}

pub fn handle_at(selection: SelectionBox, zoom: f64, at: Point) -> Option<Handle> {
    if selection.locked {
        return None;
    }
    let b = selection.frame;
    let p = selection.local(at);
    let reach = HANDLE_REACH / zoom;
    let screen_w = b.width * zoom;
    let screen_h = b.height * zoom;
    let sides = screen_w >= SIDE_HANDLE_MIN && screen_h >= SIDE_HANDLE_MIN;
    let outside_only = screen_w < INNER_CORNER_MIN || screen_h < INNER_CORNER_MIN;
    let (x0, y0, x1, y1) = (b.x, b.y, b.x + b.width, b.y + b.height);
    for (handle, fx, fy) in CORNERS {
        let hx = x0 + b.width * fx;
        let hy = y0 + b.height * fy;
        if (p.x - hx).abs() > reach || (p.y - hy).abs() > reach {
            continue;
        }
        if outside_only {
            let out_x = if fx == 0.0 { p.x < x0 } else { p.x > x1 };
            let out_y = if fy == 0.0 { p.y < y0 } else { p.y > y1 };
            if !out_x && !out_y {
                continue;
            }
        }
        return Some(handle);
    }
    if !sides {
        return None;
    }
    let inside_x = p.x > x0 + reach && p.x < x1 - reach;
    let inside_y = p.y > y0 + reach && p.y < y1 - reach;
    if inside_x && (p.y - y0).abs() <= reach {
        Some(Handle::N)
    } else if inside_x && (p.y - y1).abs() <= reach {
        Some(Handle::S)
    } else if inside_y && (p.x - x0).abs() <= reach {
        Some(Handle::W)
    } else if inside_y && (p.x - x1).abs() <= reach {
        Some(Handle::E)
    } else {
        None
    }
}

pub fn turn_handle(handle: Handle, degrees: f64) -> Handle {
    let steps = round(degrees / 45.0) as i64;
    let index = match handle {
        Handle::E => 0,
        Handle::Se => 1,
        Handle::S => 2,
        Handle::Sw => 3,
        Handle::W => 4,
        Handle::Nw => 5,
        Handle::N => 6,
        Handle::Ne => 7,
    };
    RING[(index + steps).rem_euclid(8) as usize]
}

pub fn turn_at(
    selection: SelectionBox,
    kinds: &[ShapeKind],
    zoom: f64,
    at: Point,
) -> Option<Handle> {
    if selection.locked || turns_nothing(kinds) {
        return None;
    }
    let b = selection.frame;
    let p = selection.local(at);
    let (x0, y0, x1, y1) = (b.x, b.y, b.x + b.width, b.y + b.height);
    if p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 {
        return None;
    }
    let reach = TURN_REACH / zoom;
    let west = p.x < x0 + b.width / 2.0;
    let north = p.y < y0 + b.height / 2.0;
    let cx = if west { x0 } else { x1 };
    let cy = if north { y0 } else { y1 };
    if hypot(p.x - cx, p.y - cy) > reach {
        return None;
    }
    Some(match (north, west) {
        (true, true) => Handle::Nw,
        (true, false) => Handle::Ne,
        (false, true) => Handle::Sw,
        (false, false) => Handle::Se,
    })
}
