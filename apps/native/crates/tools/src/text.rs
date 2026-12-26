use kurbo::{Point, Rect, Size};
use mappd_geom::rotation::cos_sin;
use mappd_model::doc::{Base, ElementId, NotBindable, Paint, Shape, TextShape};
use mappd_names::names::ElementKind;
use rune::TextEdit;

use crate::js_round;
use crate::style::CONTENT_TEXT;

pub const LINE_STEP: f64 = 1.25;
pub const NEW_TEXT_SIZE: f64 = 24.0;
pub const TEXT_LABEL: &str = "Text on the canvas";
pub const ADD_TEXT: &str = "Add text";
pub const EDIT_TEXT: &str = "Edit text";

pub trait Measure {
    fn measure(&mut self, text: &str, size: f64, wrap: Option<f64>) -> Size;
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Turn {
    pub angle: f64,
    pub pin: Point,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TextTarget {
    pub id: Option<ElementId>,
    pub at: Point,
    pub width: Option<f64>,
    pub font_size: f64,
    pub text: String,
    pub fill: Paint,
    pub turn: Option<Turn>,
}

impl TextTarget {
    pub fn fresh(at: Point, width: Option<f64>) -> TextTarget {
        let y = match width {
            None => js_round(at.y - NEW_TEXT_SIZE * 0.625),
            Some(_) => js_round(at.y),
        };
        TextTarget {
            id: None,
            at: Point::new(at.x, y),
            width,
            font_size: NEW_TEXT_SIZE,
            text: String::new(),
            fill: CONTENT_TEXT,
            turn: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextLayout {
    pub top: f64,
    pub wrap: Option<f64>,
    pub size: Size,
}

pub fn layout_text(
    text: &str,
    target: &TextTarget,
    frame: Option<Rect>,
    measure: &mut dyn Measure,
) -> TextLayout {
    let mut wrap = target.width;
    let mut size = measure.measure(text, target.font_size, wrap);
    let x = target.at.x;
    let Some(frame) = frame.filter(|f| x >= f.x0 && x < f.x1) else {
        return TextLayout {
            top: target.at.y,
            wrap,
            size,
        };
    };
    let room = frame.x1 - x;
    if size.width > room + 1e-6 && room >= target.font_size {
        wrap = Some(room);
        size = measure.measure(text, target.font_size, wrap);
    }
    let y = target.at.y;
    let top = if y + size.height > frame.y1 && y >= frame.y0 {
        frame.y0.max(frame.y1 - size.height)
    } else {
        y
    };
    TextLayout { top, wrap, size }
}

pub fn pinned_spot(turn: Turn, width: f64, height: f64) -> Point {
    let (c, s) = cos_sin(turn.angle);
    Point::new(
        turn.pin.x + c * width / 2.0 - s * height / 2.0 - width / 2.0,
        turn.pin.y + s * width / 2.0 + c * height / 2.0 - height / 2.0,
    )
}

#[derive(Clone, Debug, PartialEq)]
pub enum TextDone {
    Nothing,
    Add {
        shape: Shape,
        label: String,
    },
    Edit {
        id: ElementId,
        text: String,
        top: f64,
        size: Size,
        label: String,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Writing {
    target: TextTarget,
    pub field: TextEdit,
}

impl Writing {
    pub fn new(target: TextTarget, select_all: bool) -> Writing {
        let mut field = TextEdit::new(&target.text);
        let end = field.text.len();
        if select_all {
            field.set_selection(0, end);
        } else {
            field.set_caret(end);
        }
        Writing { target, field }
    }

    pub fn target(&self) -> &TextTarget {
        &self.target
    }

    pub fn text(&self) -> &str {
        &self.field.text
    }

    pub fn set_text(&mut self, text: impl Into<String>) {
        self.field = TextEdit::new(text.into());
        let end = self.field.text.len();
        self.field.set_caret(end);
    }

    pub fn untouched(&self) -> bool {
        self.target.id.is_some() && self.field.text == self.target.text
    }

    fn frame(&self, canvas: Rect) -> Option<Rect> {
        self.target.turn.is_none().then_some(canvas)
    }

    pub fn layout(&self, canvas: Rect, measure: &mut dyn Measure) -> TextLayout {
        let shown = if self.field.text.is_empty() {
            " "
        } else {
            &self.field.text
        };
        layout_text(shown, &self.target, self.frame(canvas), measure)
    }

    pub fn commit(
        self,
        canvas: Rect,
        measure: &mut dyn Measure,
        name: impl FnOnce(ElementKind) -> String,
    ) -> TextDone {
        let blank = self.field.text.trim().is_empty();
        let layout = (!blank)
            .then(|| layout_text(&self.field.text, &self.target, self.frame(canvas), measure));
        let Writing { target, field } = self;
        let text = field.text.clone();
        match (target.id, layout) {
            (None, None) => TextDone::Nothing,
            (None, Some(layout)) => TextDone::Add {
                shape: Shape::Text(TextShape {
                    base: Base {
                        name: name(ElementKind::Text),
                        locked: false,
                        visible: true,
                    },
                    origin: Point::new(target.at.x, layout.top),
                    size: layout.size,
                    text,
                    font_size: target.font_size,
                    fill: target.fill,
                    bindable: NotBindable,
                    rotation: None,
                }),
                label: ADD_TEXT.to_owned(),
            },
            (Some(id), None) => TextDone::Edit {
                id,
                text: String::new(),
                top: target.at.y,
                size: Size::ZERO,
                label: EDIT_TEXT.to_owned(),
            },
            (Some(id), Some(layout)) => TextDone::Edit {
                id,
                text,
                top: layout.top,
                size: layout.size,
                label: EDIT_TEXT.to_owned(),
            },
        }
    }
}
