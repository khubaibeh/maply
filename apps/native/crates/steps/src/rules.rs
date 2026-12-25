use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_geom::hit::Marquee;
use mappd_geom::rotation::quarter_turn;
use mappd_model::doc::ShapeKind;
use mappd_model::engine::{GestureIntent, GestureSample};

pub const RATIO_CIRCLE_CAP: usize = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Need {
    Select,
    Edit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pick {
    Replace,
    Add,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MarqueeStep {
    pub rect: Frame,
    pub mode: Marquee,
    pub pick: Pick,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Member {
    pub kind: ShapeKind,
    pub angle: f64,
}

pub fn need_of(intent: &GestureIntent) -> Need {
    match intent {
        GestureIntent::Marquee { .. } | GestureIntent::PointMarquee { .. } => Need::Select,
        _ => Need::Edit,
    }
}

pub fn snaps_for(intent: &GestureIntent) -> bool {
    matches!(
        intent,
        GestureIntent::Move { .. }
            | GestureIntent::Resize { .. }
            | GestureIntent::Anchors { .. }
            | GestureIntent::PointBox { .. }
    )
}

pub fn marquee_step(at: Point, sample: &GestureSample) -> MarqueeStep {
    MarqueeStep {
        rect: Frame::from_corners(at, sample.at),
        mode: if sample.alt {
            Marquee::Touch
        } else {
            Marquee::Inside
        },
        pick: if sample.shift {
            Pick::Add
        } else {
            Pick::Replace
        },
    }
}

pub fn marquee_initial(at: Point) -> MarqueeStep {
    MarqueeStep {
        rect: Frame::new(at.x, at.y, 0.0, 0.0),
        mode: Marquee::Inside,
        pick: Pick::Replace,
    }
}

pub fn keeps_ratio(members: &[Member]) -> bool {
    let circles = !members.is_empty()
        && members.len() <= RATIO_CIRCLE_CAP
        && members.iter().all(|m| m.kind == ShapeKind::Circle);
    circles
        || members
            .iter()
            .any(|m| m.kind == ShapeKind::Image || !quarter_turn(m.angle))
}

pub fn keeps_ratio_of_kinds(size: usize, kinds: &[ShapeKind]) -> bool {
    if size == 0 {
        return false;
    }
    kinds.contains(&ShapeKind::Image) || (size <= RATIO_CIRCLE_CAP && kinds == [ShapeKind::Circle])
}
