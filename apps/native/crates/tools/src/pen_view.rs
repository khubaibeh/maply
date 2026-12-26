use std::f32::consts::TAU;

use kurbo::Point;
use mappd_model::engine::Engine;
use mappd_path::contours::Curve;
use mappd_stage::camera::View;
use mappd_theme::Theme;
use rune::shape::{LineCap, Path, Shape, StrokeStyle};
use rune::{Color, El, el};

use crate::create::{Axis, Guide};
use crate::pen::{CLOSE_PX, PenState, prefix_of, span_of};
use crate::pen_tool::{Aim, End, PEN_STROKE_WIDTH, PenTool};
use crate::style::CONTENT_STROKE;
use crate::view::{GUIDE_LINE, paint};

pub const PEN_KEY: &str = "tool-pen";
pub const KNOB_R: f32 = 3.5;
pub const ANCHOR_SIDE: f32 = 7.0;
pub const GHOST_SIDE: f32 = 6.0;
pub const ARM_ALPHA: f32 = 0.7;
pub const GHOST_ALPHA: f32 = 0.6;
pub const RING_WIDTH: f32 = 1.5;
pub const HOT_RING_WIDTH: f32 = 2.0;
pub const ANCHOR_LINE: f32 = 1.25;
pub const RING_DASH: [f32; 2] = [3.0, 2.0];
pub const FAR: f32 = 100_000.0;

struct Ink {
    accent: Color,
    raised: Color,
    view: View,
}

impl Ink {
    fn pt(&self, p: Point) -> [f32; 2] {
        let s = self.view.to_screen(p);
        [s.x as f32, s.y as f32]
    }

    fn segment(&self, path: Path, a: Point, span: Curve, end: Point) -> Path {
        let path = path.move_to(self.pt(a));
        match span {
            Curve::Cubic(c1, c2) => path.cubic_to(self.pt(c1), self.pt(c2), self.pt(end)),
            Curve::Quad(q) => path.quad_to(self.pt(q), self.pt(end)),
            Curve::Line | Curve::Close => path.line_to(self.pt(end)),
        }
    }

    fn ring(&self, shape: Shape, at: Point, width: f32, dashed: bool) -> Shape {
        let circle = Path::arc(self.pt(at), CLOSE_PX as f32, 0.0, TAU).close();
        if dashed {
            let style = StrokeStyle::new().with_dash_array(RING_DASH);
            shape.stroke_path_styled(&circle, width, &style, self.accent)
        } else {
            shape.stroke_path(&circle, width, LineCap::Round, self.accent)
        }
    }

    fn square(
        &self,
        shape: Shape,
        at: Point,
        side: f32,
        fill: Option<Color>,
        line: Color,
    ) -> Shape {
        let [x, y] = self.pt(at);
        let h = side / 2.0;
        let corners = [
            [x - h, y - h],
            [x + h, y - h],
            [x + h, y + h],
            [x - h, y + h],
        ];
        let shape = match fill {
            Some(color) => shape.rect([x - h, y - h, side, side], color),
            None => shape,
        };
        shape.stroke_path(
            &Path::new().polygon(corners),
            ANCHOR_LINE,
            LineCap::Butt,
            line,
        )
    }

    fn knob(&self, shape: Shape, at: Point) -> Shape {
        let circle = Path::arc(self.pt(at), KNOB_R, 0.0, TAU).close();
        shape.fill_path(&circle, self.raised).stroke_path(
            &circle,
            ANCHOR_LINE,
            LineCap::Round,
            self.accent,
        )
    }

    fn guide(&self, path: Path, g: &Guide) -> Path {
        let end = |v: f64, screen: f32, far: f32| if v.is_finite() { screen } else { far };
        let (from, to) = (end_of(g.from), end_of(g.to));
        match g.axis {
            Axis::X => {
                let [x, a] = self.pt(Point::new(g.at, from));
                let [_, b] = self.pt(Point::new(g.at, to));
                let (a, b) = (end(g.from, a, -FAR), end(g.to, b, FAR));
                path.move_to([x, a]).line_to([x, b])
            }
            Axis::Y => {
                let [a, y] = self.pt(Point::new(from, g.at));
                let [b, _] = self.pt(Point::new(to, g.at));
                let (a, b) = (end(g.from, a, -FAR), end(g.to, b, FAR));
                path.move_to([a, y]).line_to([b, y])
            }
        }
    }
}

fn end_of(v: f64) -> f64 {
    if v.is_finite() { v } else { 0.0 }
}

fn layer(shape: Shape) -> El {
    el().key(PEN_KEY)
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .shape(shape)
}

pub fn rings_view(t: &Theme, ends: &[End], hot: Option<End>, view: View) -> Vec<El> {
    if ends.is_empty() {
        return Vec::new();
    }
    let ink = Ink {
        accent: t.colors.accent,
        raised: t.colors.raised,
        view,
    };
    let shape = ends.iter().fold(Shape::new(), |shape, end| {
        if hot == Some(*end) {
            ink.ring(shape, end.at, HOT_RING_WIDTH, false)
        } else {
            ink.ring(shape, end.at, RING_WIDTH, true)
        }
    });
    vec![layer(shape)]
}

pub struct PenScene<'a> {
    pub state: &'a PenState,
    pub ghost: Option<Point>,
    pub aim: Aim,
    pub guides: &'a [Guide],
    pub lit: &'a [usize],
    pub stroke: Color,
    pub stroke_width: f64,
}

pub fn scene_view(t: &Theme, scene: &PenScene, view: View) -> Vec<El> {
    let ink = Ink {
        accent: t.colors.accent,
        raised: t.colors.raised,
        view,
    };
    let state = scene.state;
    let knots = &state.knots;
    let n = knots.len();
    let count = if state.closed { n } else { n.saturating_sub(1) };
    let part = |path: Path, i: usize| {
        ink.segment(
            path,
            knots[i].at,
            span_of(state, i, None),
            knots[(i + 1) % n].at,
        )
    };
    let body = (0..count).fold(Path::new(), part);
    let lit = scene
        .lit
        .iter()
        .filter(|i| **i < count)
        .fold(Path::new(), |path, i| part(path, *i));
    let width = (scene.stroke_width * view.zoom).max(1.0) as f32;
    let mut shape = Shape::new()
        .stroke_path(&body, width, LineCap::Round, scene.stroke)
        .stroke_path(&lit, 2.0, LineCap::Round, ink.accent);
    if let (Some(ghost), Some(last)) = (scene.ghost, knots.last()) {
        let rubber = ink.segment(
            Path::new(),
            last.at,
            span_of(state, n - 1, Some(ghost)),
            ghost,
        );
        shape = shape.stroke_path(&rubber, 1.0, LineCap::Round, ink.accent);
    }
    let guides = scene
        .guides
        .iter()
        .fold(Path::new(), |p, g| ink.guide(p, g));
    shape = shape.stroke_path(&guides, 1.0, LineCap::Butt, GUIDE_LINE.color());

    let mut arms = Path::new();
    let mut knobs: Vec<Point> = Vec::new();
    let mut handle = |p: Point, h: Option<Point>| {
        if let Some(h) = h
            && h != p
        {
            arms = std::mem::take(&mut arms)
                .move_to(ink.pt(p))
                .line_to(ink.pt(h));
            knobs.push(h);
        }
    };
    let prefix = prefix_of(state);
    if let Some(last) = knots.last() {
        if n - 1 >= prefix || prefix.checked_sub(1) == Some(n - 1) {
            handle(last.at, last.in_h);
            handle(last.at, last.out_h);
        }
        if n > 1 && n - 2 >= prefix.saturating_sub(1) {
            handle(knots[n - 2].at, knots[n - 2].out_h);
        }
        if scene.aim == Aim::Close || state.closed {
            handle(knots[0].at, knots[0].in_h);
            handle(knots[0].at, knots[0].out_h);
        }
    }
    shape = shape.stroke_path(&arms, 1.0, LineCap::Butt, ink.accent.alpha(ARM_ALPHA));

    for (i, knot) in knots.iter().enumerate() {
        if prefix > 0 && i > 0 && i < prefix - 1 {
            continue;
        }
        let fill = if i == 0 { ink.accent } else { Color::WHITE };
        shape = ink.square(shape, knot.at, ANCHOR_SIDE, Some(fill), ink.accent);
    }
    if let Some(ghost) = scene.ghost
        && n > 0
        && scene.aim == Aim::None
    {
        shape = ink.square(
            shape,
            ghost,
            GHOST_SIDE,
            None,
            ink.accent.alpha(GHOST_ALPHA),
        );
    }
    for knob in knobs {
        shape = ink.knob(shape, knob);
    }
    if scene.aim == Aim::Close
        && let Some(first) = knots.first()
    {
        shape = ink.ring(shape, first.at, RING_WIDTH, false);
    }
    vec![layer(shape)]
}

pub fn pen_view(t: &Theme, pen: &mut PenTool, engine: &dyn Engine, view: View) -> Vec<El> {
    if !pen.valid(engine) {
        let ends = pen.ring_ends(engine);
        let hot = pen.hot_ring(engine);
        return rings_view(t, &ends, hot, view);
    }
    let (stroke, stroke_width) = pen
        .base_style()
        .map_or((CONTENT_STROKE, PEN_STROKE_WIDTH), |p| {
            (p.stroke, p.stroke_width)
        });
    let aim = pen.aim(engine);
    let Some(draft) = pen.draft() else {
        return Vec::new();
    };
    let preview = draft.preview();
    let scene = PenScene {
        state: preview.state,
        ghost: preview.ghost,
        aim,
        guides: preview.guides,
        lit: &preview.lit,
        stroke: paint(stroke),
        stroke_width,
    };
    scene_view(t, &scene, view)
}
