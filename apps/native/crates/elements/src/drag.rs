use mappd_model::engine::Side;

pub const DRAG_START: f32 = 4.0;
pub const SCROLL_EDGE: f32 = 28.0;
pub const SCROLL_STEP: f32 = 18.0;
pub const MOVING_OPACITY: f32 = 0.45;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Gap {
    pub target: usize,
    pub side: Side,
    pub y: f32,
}

pub fn drop_gap(y: f32, count: usize, row: f32) -> Option<Gap> {
    if count == 0 {
        return None;
    }
    let hit = ((y / row).floor().max(0.0) as usize).min(count - 1);
    let top = hit as f32 * row;
    let gap = match y < top + row / 2.0 {
        true => hit,
        false => hit + 1,
    };
    let line = gap as f32 * row;
    Some(match gap < count {
        true => Gap {
            target: gap,
            side: Side::Above,
            y: line,
        },
        false => Gap {
            target: gap - 1,
            side: Side::Below,
            y: line,
        },
    })
}

pub fn edge_speed(y: f32, top: f32, bottom: f32) -> f32 {
    if y < top + SCROLL_EDGE {
        -(((top + SCROLL_EDGE - y) / SCROLL_EDGE) * SCROLL_STEP).ceil()
    } else if y > bottom - SCROLL_EDGE {
        (((y - bottom + SCROLL_EDGE) / SCROLL_EDGE) * SCROLL_STEP).ceil()
    } else {
        0.0
    }
}
