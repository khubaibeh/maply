use kurbo::{Point, Rect};
use mappd_geom::frame::{Aspect, Frame, scale_into};
use mappd_model::doc::{Base, CircleShape, RectShape, Shape};
use mappd_names::names::ElementKind;

use crate::js_round;
use crate::style::{CONTENT_FILL, CONTENT_STROKE, CONTENT_STROKE_WIDTH, DEFAULT_SIDE};
use crate::tool::Tool;

pub const DRAG_PX: f64 = 3.0;
pub const WRAP_MIN: f64 = 8.0;
pub const ADD_LABEL: &str = "Add";

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Mods {
    pub shift: bool,
    pub alt: bool,
    pub mods: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Snapped {
    pub at: Point,
    pub x: bool,
    pub y: bool,
}

impl Snapped {
    pub fn free(at: Point) -> Snapped {
        Snapped {
            at,
            x: false,
            y: false,
        }
    }
}

pub type SnapFn<'a> = &'a dyn Fn(Point) -> Snapped;

#[derive(Clone, Copy)]
pub struct Board<'a> {
    pub canvas: Rect,
    pub zoom: f64,
    pub snap: Option<SnapFn<'a>>,
}

impl Board<'_> {
    pub fn in_frame(&self, at: Point) -> Point {
        let c = self.canvas;
        Point::new(at.x.max(c.x0).min(c.x1), at.y.max(c.y0).min(c.y1))
    }

    pub fn snapped(&self, raw: Point, mods: bool) -> Snapped {
        let at = self.in_frame(raw);
        let Some(snap) = self.snap.filter(|_| !mods) else {
            return Snapped::free(at);
        };
        let hit = snap(at);
        let kept = self.in_frame(hit.at);
        Snapped {
            at: kept,
            x: hit.x && kept.x == hit.at.x,
            y: hit.y && kept.y == hit.at.y,
        }
    }

    fn frame(&self) -> Frame {
        let c = self.canvas;
        Frame::new(c.x0, c.y0, c.width(), c.height())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Axis {
    X,
    Y,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Guide {
    pub axis: Axis,
    pub at: f64,
    pub from: f64,
    pub to: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Draft {
    pub rect: Rect,
    pub round: bool,
    pub guides: Vec<Guide>,
    pub sized: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Made {
    Nothing,
    Add { shape: Shape, label: String },
    PlaceImage { rect: Option<Rect>, at: Point },
    StartText { at: Point, width: Option<f64> },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Drag {
    tool: Tool,
    from: Point,
    mods: bool,
    start: Snapped,
    end: Snapped,
    shift: bool,
    alt: bool,
    moved: bool,
}

impl Drag {
    pub fn press(tool: Tool, at: Point, mods: Mods, board: &Board) -> Drag {
        let start = board.snapped(at, mods.mods);
        Drag {
            tool,
            from: at,
            mods: mods.mods,
            start,
            end: Snapped::free(start.at),
            shift: mods.shift,
            alt: mods.alt,
            moved: false,
        }
    }

    pub fn tool(&self) -> Tool {
        self.tool
    }

    pub fn moved(&self) -> bool {
        self.moved
    }

    pub fn start(&self) -> Point {
        self.start.at
    }

    pub fn drag(&mut self, at: Point, mods: Mods, board: &Board) {
        self.start = board.snapped(self.from, self.mods);
        self.end = board.snapped(at, mods.mods);
        self.shift = mods.shift;
        self.alt = mods.alt;
        let (a, b) = (self.start.at, self.end.at);
        if (b.x - a.x).abs() * board.zoom > DRAG_PX || (b.y - a.y).abs() * board.zoom > DRAG_PX {
            self.moved = true;
        }
    }

    pub fn rect(&self, board: &Board) -> Rect {
        let o = self.start.at;
        let mut dx = self.end.at.x - o.x;
        let mut dy = self.end.at.y - o.y;
        if self.shift {
            let side = dx.abs().max(dy.abs());
            dx = sign(dx) * side;
            dy = sign(dy) * side;
        }
        let edges = if self.alt {
            Rect::new(
                o.x - dx.abs(),
                o.y - dy.abs(),
                o.x + dx.abs(),
                o.y + dy.abs(),
            )
        } else {
            Rect::new(
                o.x.min(o.x + dx),
                o.y.min(o.y + dy),
                o.x.max(o.x + dx),
                o.y.max(o.y + dy),
            )
        };
        let aspect = if self.shift {
            Aspect::Uniform
        } else {
            Aspect::Free
        };
        let edges = scale_into(edges, board.frame(), o, aspect);
        let c = board.canvas;
        let x0 = js_round(c.x0.max(edges.x0));
        let y0 = js_round(c.y0.max(edges.y0));
        let x1 = js_round(c.x1.min(edges.x1));
        let y1 = js_round(c.y1.min(edges.y1));
        Rect::new(x0, y0, x0 + (x1 - x0).max(1.0), y0 + (y1 - y0).max(1.0))
    }

    pub fn draft(&self, board: &Board) -> Option<Draft> {
        if !self.moved
            || !matches!(
                self.tool,
                Tool::Rect | Tool::Circle | Tool::Text | Tool::Image
            )
        {
            return None;
        }
        let rect = self.rect(board);
        let round = self.tool == Tool::Circle;
        let mut guides = Vec::new();
        let xs = [
            self.start.x.then(|| js_round(self.start.at.x)),
            self.end.x.then(|| js_round(self.end.at.x)),
        ];
        let ys = [
            self.start.y.then(|| js_round(self.start.at.y)),
            self.end.y.then(|| js_round(self.end.at.y)),
        ];
        for (i, at) in xs.iter().enumerate() {
            let Some(at) = *at else { continue };
            if (i == 1 && xs[0] == Some(at)) || (at != rect.x0 && at != rect.x1) {
                continue;
            }
            guides.push(Guide {
                axis: Axis::X,
                at,
                from: rect.y0,
                to: rect.y1,
            });
        }
        for (i, at) in ys.iter().enumerate() {
            let Some(at) = *at else { continue };
            if (i == 1 && ys[0] == Some(at)) || (at != rect.y0 && at != rect.y1) {
                continue;
            }
            guides.push(Guide {
                axis: Axis::Y,
                at,
                from: rect.x0,
                to: rect.x1,
            });
        }
        Some(Draft {
            rect: if round { circle_box(rect) } else { rect },
            round,
            guides,
            sized: self.tool != Tool::Text,
        })
    }

    pub fn release(self, board: &Board, name: impl FnOnce(ElementKind) -> String) -> Made {
        let rect = self.moved.then(|| self.rect(board));
        let at = self.start.at;
        match self.tool {
            Tool::Select | Tool::Hand | Tool::Path => Made::Nothing,
            Tool::Image => Made::PlaceImage { rect, at },
            Tool::Text => match rect {
                Some(r) if r.width() >= WRAP_MIN => Made::StartText {
                    at: r.origin(),
                    width: Some(r.width()),
                },
                _ => Made::StartText {
                    at: Point::new(js_round(at.x), at.y),
                    width: None,
                },
            },
            Tool::Rect | Tool::Circle => {
                let rect = rect.unwrap_or_else(|| {
                    let o = Point::new(js_round(at.x), js_round(at.y));
                    Rect::new(o.x, o.y, o.x + DEFAULT_SIDE, o.y + DEFAULT_SIDE)
                });
                let round = self.tool == Tool::Circle;
                let kind = if round {
                    ElementKind::Circle
                } else {
                    ElementKind::Rect
                };
                Made::Add {
                    shape: shape_for(round, rect, name(kind)),
                    label: ADD_LABEL.to_owned(),
                }
            }
        }
    }
}

fn sign(value: f64) -> f64 {
    if value == 0.0 { 1.0 } else { value.signum() }
}

pub fn circle_box(rect: Rect) -> Rect {
    let side = rect.width().min(rect.height());
    let x0 = rect.x0 + (rect.width() - side) / 2.0;
    let y0 = rect.y0 + (rect.height() - side) / 2.0;
    Rect::new(x0, y0, x0 + side, y0 + side)
}

pub fn shape_for(round: bool, rect: Rect, name: String) -> Shape {
    let base = Base {
        name,
        locked: false,
        visible: true,
    };
    if round {
        return Shape::Circle(CircleShape {
            base,
            center: rect.center(),
            r: (rect.width().min(rect.height()) / 2.0).max(1.0),
            fill: CONTENT_FILL,
            stroke: CONTENT_STROKE,
            stroke_width: CONTENT_STROKE_WIDTH,
            bindable: true,
        });
    }
    Shape::Rect(RectShape {
        base,
        origin: rect.origin(),
        size: rect.size(),
        fill: CONTENT_FILL,
        stroke: CONTENT_STROKE,
        stroke_width: CONTENT_STROKE_WIDTH,
        bindable: true,
        rotation: None,
    })
}
