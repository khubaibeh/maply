use mappd_model::doc::Paint;
use mappd_model::engine::{Action, Coalesce, Patch, PointTarget};
use mappd_names::names::clean_name;
use mappd_ui::field::eval_number;

use super::color::parse_color;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Target {
    X,
    Y,
    Width,
    Height,
    Name,
    Fill,
    Stroke,
    StrokeWidth,
    Text,
    FontSize,
    CanvasWidth,
    CanvasHeight,
    CanvasColor,
    PointX,
    PointY,
    HandleX,
    HandleY,
    Rotation,
}

impl Target {
    pub fn key(self) -> &'static str {
        match self {
            Target::X => "x",
            Target::Y => "y",
            Target::Width => "width",
            Target::Height => "height",
            Target::Name => "name",
            Target::Fill => "fill",
            Target::Stroke => "stroke",
            Target::StrokeWidth => "strokeWidth",
            Target::Text => "text",
            Target::FontSize => "fontSize",
            Target::CanvasWidth => "canvasWidth",
            Target::CanvasHeight => "canvasHeight",
            Target::CanvasColor => "canvasColor",
            Target::PointX => "pointX",
            Target::PointY => "pointY",
            Target::HandleX => "handleX",
            Target::HandleY => "handleY",
            Target::Rotation => "rotation",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ColorTarget {
    Fill,
    Stroke,
    Canvas,
}

impl ColorTarget {
    pub fn key(self) -> &'static str {
        match self {
            ColorTarget::Fill => "fill",
            ColorTarget::Stroke => "stroke",
            ColorTarget::Canvas => "canvasColor",
        }
    }

    pub fn target(self) -> Target {
        match self {
            ColorTarget::Fill => Target::Fill,
            ColorTarget::Stroke => Target::Stroke,
            ColorTarget::Canvas => Target::CanvasColor,
        }
    }
}

pub fn paint_action(target: ColorTarget, paint: Paint, coalesce: Option<Coalesce>) -> Action {
    match target {
        ColorTarget::Canvas => Action::Canvas {
            width: None,
            height: None,
            color: Some(paint),
        },
        ColorTarget::Fill => Action::Patch {
            ids: None,
            patch: Patch {
                fill: Some(paint),
                ..Patch::default()
            },
            label: "Fill".to_owned(),
            coalesce,
        },
        ColorTarget::Stroke => Action::Patch {
            ids: None,
            patch: Patch {
                stroke: Some(paint),
                ..Patch::default()
            },
            label: "Stroke".to_owned(),
            coalesce,
        },
    }
}

fn patch(patch: Patch, label: &str, coalesce: Option<Coalesce>) -> Action {
    Action::Patch {
        ids: None,
        patch,
        label: label.to_owned(),
        coalesce,
    }
}

fn point(target: PointTarget, x: Option<f64>, y: Option<f64>, scrub: Option<Coalesce>) -> Action {
    Action::PointField {
        target,
        x,
        y,
        scrub,
    }
}

pub fn commit(target: Target, raw: &str, coalesce: Option<Coalesce>) -> Option<Action> {
    let color =
        |target: ColorTarget| parse_color(raw).map(|paint| paint_action(target, paint, None));
    match target {
        Target::Name => {
            let name = clean_name(raw);
            (!name.is_empty()).then(|| {
                patch(
                    Patch {
                        name: Some(name),
                        ..Patch::default()
                    },
                    "Rename",
                    None,
                )
            })
        }
        Target::Text => Some(patch(
            Patch {
                text: Some(raw.to_owned()),
                ..Patch::default()
            },
            "Edit text",
            None,
        )),
        Target::Fill => color(ColorTarget::Fill),
        Target::Stroke => color(ColorTarget::Stroke),
        Target::CanvasColor => color(ColorTarget::Canvas),
        _ => number(target, eval_number(raw)?, coalesce),
    }
}

fn number(target: Target, value: f64, coalesce: Option<Coalesce>) -> Option<Action> {
    let positive = value > 0.0;
    match target {
        Target::X => Some(Action::Place {
            x: Some(value),
            y: None,
            coalesce,
        }),
        Target::Y => Some(Action::Place {
            x: None,
            y: Some(value),
            coalesce,
        }),
        Target::Width => positive.then_some(Action::Resize {
            width: Some(value),
            height: None,
            coalesce,
        }),
        Target::Height => positive.then_some(Action::Resize {
            width: None,
            height: Some(value),
            coalesce,
        }),
        Target::StrokeWidth => Some(patch(
            Patch {
                stroke_width: Some(value.max(0.0)),
                ..Patch::default()
            },
            "Stroke width",
            coalesce,
        )),
        Target::FontSize => Some(patch(
            Patch {
                font_size: Some(value.clamp(1.0, 999.0)),
                ..Patch::default()
            },
            "Font size",
            coalesce,
        )),
        Target::CanvasWidth => positive.then(|| Action::Canvas {
            width: Some(super::color::js_round(value)),
            height: None,
            color: None,
        }),
        Target::CanvasHeight => positive.then(|| Action::Canvas {
            width: None,
            height: Some(super::color::js_round(value)),
            color: None,
        }),
        Target::Rotation => Some(Action::Rotate {
            by: None,
            to: Some(value),
            coalesce,
        }),
        Target::PointX => Some(point(PointTarget::Point, Some(value), None, coalesce)),
        Target::PointY => Some(point(PointTarget::Point, None, Some(value), coalesce)),
        Target::HandleX => Some(point(PointTarget::Handle, Some(value), None, coalesce)),
        Target::HandleY => Some(point(PointTarget::Handle, None, Some(value), coalesce)),
        Target::Name | Target::Text | Target::Fill | Target::Stroke | Target::CanvasColor => None,
    }
}

pub fn scrub_key(target: Target, session: u32) -> Coalesce {
    Coalesce(format!("scrub-{}-{session}", target.key()))
}

pub fn color_key(target: ColorTarget, opens: u32, session: u32) -> Coalesce {
    Coalesce(format!("color-{}-{opens}-{session}", target.key()))
}
