use kurbo::{Point, Rect};
use mappd_geom::frame::Frame;
use mappd_geom::rotation::to_world;
use mappd_model::doc::{ElementId, Shape};
use mappd_model::engine::{EditResult, Engine, EngineMode};
use mappd_names::names::ElementKind;

use crate::create::{Board, Draft, Drag, Made, Mods};
use crate::engine::{canvas_of, snap_with};
use crate::names::Namer;
use crate::text::{Measure, TextTarget, Turn, Writing};
use crate::tool::Tool;

#[derive(Debug)]
pub enum Out {
    Ran(EditResult),
    PlaceImage { rect: Option<Rect>, at: Point },
    Writing,
}

#[derive(Debug, Default)]
pub struct Tools {
    tool: Tool,
    drag: Option<Drag>,
    writing: Option<Writing>,
}

fn name(engine: &dyn Engine) -> impl FnOnce(ElementKind) -> String + '_ {
    move |kind| Namer::new(engine).take(kind)
}

impl Tools {
    pub fn tool(&self) -> Tool {
        self.tool
    }

    pub fn set_tool(&mut self, tool: Tool) {
        if tool != self.tool {
            self.drag = None;
            self.tool = tool;
        }
    }

    pub fn busy(&self) -> bool {
        self.drag.is_some()
    }

    pub fn writing(&self) -> Option<&Writing> {
        self.writing.as_ref()
    }

    pub fn writing_mut(&mut self) -> Option<&mut Writing> {
        self.writing.as_mut()
    }

    pub fn draft(&self, engine: &dyn Engine, zoom: f64) -> Option<Draft> {
        let snap = snap_with(engine, zoom);
        let board = Board {
            canvas: canvas_of(engine),
            zoom,
            snap: Some(&snap),
        };
        self.drag.as_ref()?.draft(&board)
    }

    pub fn down(&mut self, engine: &dyn Engine, at: Point, mods: Mods, zoom: f64) -> bool {
        if !self.tool.creating() || self.tool == Tool::Path || engine.mode() != EngineMode::Ready {
            return false;
        }
        let snap = snap_with(engine, zoom);
        let board = Board {
            canvas: canvas_of(engine),
            zoom,
            snap: Some(&snap),
        };
        self.drag = Some(Drag::press(self.tool, at, mods, &board));
        true
    }

    pub fn moved(&mut self, engine: &dyn Engine, at: Point, mods: Mods, zoom: f64) -> bool {
        let Some(drag) = self.drag.as_mut() else {
            return false;
        };
        let snap = snap_with(engine, zoom);
        let board = Board {
            canvas: canvas_of(engine),
            zoom,
            snap: Some(&snap),
        };
        drag.drag(at, mods, &board);
        true
    }

    pub fn up(&mut self, engine: &mut dyn Engine, zoom: f64) -> Option<Out> {
        let drag = self.drag.take()?;
        let canvas = canvas_of(engine);
        let made = {
            let snap = snap_with(engine, zoom);
            let board = Board {
                canvas,
                zoom,
                snap: Some(&snap),
            };
            drag.release(&board, name(engine))
        };
        match made {
            Made::Nothing => None,
            Made::PlaceImage { rect, at } => Some(Out::PlaceImage { rect, at }),
            Made::StartText { at, width } => {
                self.writing = Some(Writing::new(TextTarget::fresh(at, width), false));
                Some(Out::Writing)
            }
            add @ Made::Add { .. } => add.action().map(|action| Out::Ran(engine.dispatch(action))),
        }
    }

    pub fn cancel(&mut self) -> bool {
        self.drag.take().is_some()
    }

    pub fn edit_text(&mut self, engine: &dyn Engine, id: &ElementId) -> bool {
        if engine.mode() != EngineMode::Ready {
            return false;
        }
        let Some(element) = engine.element(id) else {
            return false;
        };
        let Shape::Text(text) = &element.shape else {
            return false;
        };
        if text.base.locked {
            return false;
        }
        let turn = text.rotation.map(|angle| Turn {
            angle,
            pin: turned_corner(text.origin, text.size, angle),
        });
        self.writing = Some(Writing::new(
            TextTarget {
                id: Some(id.clone()),
                at: text.origin,
                width: Some(text.size.width),
                font_size: text.font_size,
                text: text.text.clone(),
                fill: text.fill,
                turn,
            },
            true,
        ));
        true
    }

    pub fn commit_text(
        &mut self,
        engine: &mut dyn Engine,
        measure: &mut dyn Measure,
    ) -> Option<EditResult> {
        let writing = self.writing.take()?;
        if let Some(id) = &writing.target().id
            && engine.element(id).is_none()
        {
            return None;
        }
        let canvas = canvas_of(engine);
        let done = writing.commit(canvas, measure, name(engine));
        done.action().map(|action| engine.dispatch(action))
    }

    pub fn cancel_text(&mut self) -> bool {
        self.writing.take().is_some()
    }
}

pub fn turned_corner(origin: Point, size: kurbo::Size, angle: f64) -> Point {
    let frame = Frame::new(origin.x, origin.y, size.width, size.height);
    to_world(frame, Some(angle), origin)
}
