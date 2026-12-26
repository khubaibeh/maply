use kurbo::{Point, Rect};
use mappd_geom::frame::Frame;
use mappd_geom::rotation::to_world;
use mappd_model::doc::{ElementId, Shape};
use mappd_model::engine::{EditResult, Engine, EngineMode};
use mappd_names::names::ElementKind;
use mappd_stage::camera::View;
use mappd_theme::Theme;
use rune::{Cursor, El, Phase};

use crate::create::{Board, Draft, Drag, Made, Mods};
use crate::engine::{canvas_of, snap_with};
use crate::names::Namer;
use crate::pen_bar::spoken;
use crate::pen_tool::{PenOut, PenStatus, PenTool};
use crate::pen_view::pen_view;
use crate::text::{Measure, TextTarget, Turn, Writing};
use crate::tool::Tool;
use crate::view::{Commit, FieldOf, draft_view, text_box};

#[derive(Debug)]
pub enum Out {
    Ran(EditResult),
    PlaceImage { rect: Option<Rect>, at: Point },
    Writing,
    Notice(String),
}

impl From<PenOut> for Out {
    fn from(out: PenOut) -> Self {
        match out {
            PenOut::Ran(result) => Out::Ran(result),
            PenOut::Notice(text) => Out::Notice(text),
        }
    }
}

#[derive(Debug, Default)]
pub struct Tools {
    tool: Tool,
    drag: Option<Drag>,
    writing: Option<Writing>,
    pen: PenTool,
    spoken: Option<&'static str>,
}

pub fn mods_of(mods: rune::Mods) -> Mods {
    Mods {
        shift: mods.shift,
        alt: mods.alt,
        mods: mods.cmd,
    }
}

fn name(engine: &dyn Engine) -> impl FnOnce(ElementKind) -> String + '_ {
    move |kind| Namer::new(engine).take(kind)
}

impl Tools {
    pub fn tool(&self) -> Tool {
        self.tool
    }

    pub fn set_tool(&mut self, engine: &mut dyn Engine, tool: Tool) -> Option<Out> {
        if tool == self.tool {
            return None;
        }
        self.pen.sync(engine);
        let out = if self.tool == Tool::Path {
            self.pen.leave(engine).map(Out::from)
        } else {
            None
        };
        self.drag = None;
        self.tool = tool;
        if tool == Tool::Path {
            self.pen.arm(engine);
        }
        out
    }

    pub fn pen(&self) -> &PenTool {
        &self.pen
    }

    pub fn pen_mut(&mut self) -> &mut PenTool {
        &mut self.pen
    }

    pub fn sync(&mut self, engine: &dyn Engine) {
        self.pen.sync(engine);
    }

    pub fn pen_status(&self, engine: &dyn Engine) -> Option<PenStatus> {
        (self.tool == Tool::Path).then(|| self.pen.status(engine))
    }

    pub fn pen_spoken(&mut self, engine: &dyn Engine) -> Option<&'static str> {
        let now = self.pen_status(engine).map(|status| spoken(&status));
        if now == self.spoken {
            return None;
        }
        self.spoken = now;
        now
    }

    pub fn finish_draft(&mut self, engine: &mut dyn Engine) -> Option<Out> {
        self.pen.finish_draft(engine).map(Out::from)
    }

    pub fn close_draft(&mut self, engine: &mut dyn Engine) -> Option<Out> {
        self.pen.close_draft(engine).map(Out::from)
    }

    pub fn set_independent(&mut self, engine: &dyn Engine, on: bool) {
        self.pen.set_independent(engine, on);
    }

    pub fn new_path(&mut self) {
        self.pen.new_path();
    }

    pub fn discard(&mut self) {
        self.pen.discard();
    }

    pub fn hover(&mut self, engine: &dyn Engine, at: Point, mods: Mods) {
        if self.tool == Tool::Path {
            self.pen.moved(engine, at, mods);
        }
    }

    pub fn stage_hover(&mut self, engine: &dyn Engine, view: View, at: [f32; 2], mods: rune::Mods) {
        let at = view.to_world(Point::new(f64::from(at[0]), f64::from(at[1])));
        self.hover(engine, at, mods_of(mods));
    }

    pub fn modifiers(&mut self, engine: &dyn Engine, mods: Mods) {
        if self.tool == Tool::Path {
            self.pen.modifiers(engine, mods);
        }
    }

    pub fn key(&mut self, engine: &mut dyn Engine, event: &rune::KeyEvent) -> Option<Option<Out>> {
        if self.tool != Tool::Path {
            return None;
        }
        if let rune::Key::Modifier { .. } = event.key {
            self.pen.modifiers(engine, mods_of(event.mods));
            return None;
        }
        self.pen.key(engine, event).map(|out| out.map(Out::from))
    }

    pub fn cursor(&self) -> Option<Cursor> {
        match self.tool {
            Tool::Rect | Tool::Circle | Tool::Image | Tool::Path => Some(Cursor::Crosshair),
            Tool::Text => Some(Cursor::Text),
            Tool::Select | Tool::Hand => None,
        }
    }

    pub fn overlays<S: 'static>(
        &self,
        t: &Theme,
        engine: &dyn Engine,
        view: View,
        measure: &mut dyn Measure,
        field: FieldOf<S>,
        commit: Commit<S>,
    ) -> Vec<El> {
        let mut out = self
            .draft(engine, view.zoom)
            .map(|draft| draft_view(t, &draft, view))
            .unwrap_or_default();
        if self.tool == Tool::Path {
            out.extend(pen_view(t, &self.pen, engine, view));
        }
        if let Some(writing) = &self.writing {
            let layout = writing.layout(canvas_of(engine), measure);
            out.push(text_box(t, writing, layout, view, field, commit));
        }
        out
    }

    pub fn busy(&self) -> bool {
        self.drag.is_some() || self.pen.drafting()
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

    pub fn stage_drag(
        &mut self,
        engine: &mut dyn Engine,
        view: View,
        drag: &rune::Drag,
        mods: rune::Mods,
    ) -> Option<Out> {
        let at = view.to_world(Point::new(f64::from(drag.x), f64::from(drag.y)));
        let mods = mods_of(mods);
        if self.tool == Tool::Path {
            return self.pen_drag(engine, at, drag, mods);
        }
        match drag.phase {
            Phase::Down => {
                self.down(engine, at, mods, view.zoom);
                None
            }
            Phase::Move => {
                self.moved(engine, at, mods, view.zoom);
                None
            }
            Phase::Up if drag.escaped => {
                self.cancel();
                None
            }
            Phase::Up => self.up(engine, view.zoom),
        }
    }

    fn pen_drag(
        &mut self,
        engine: &mut dyn Engine,
        at: Point,
        drag: &rune::Drag,
        mods: Mods,
    ) -> Option<Out> {
        match drag.phase {
            Phase::Down => {
                self.pen.touch = drag.touch;
                self.pen
                    .down(engine, at, mods, drag.clicks >= 2)
                    .map(Out::from)
            }
            Phase::Move => {
                self.pen.moved(engine, at, mods);
                None
            }
            Phase::Up if drag.escaped => {
                self.pen.cancel_press();
                None
            }
            Phase::Up => self.pen.up(engine).map(Out::from),
        }
    }

    pub fn cancel(&mut self) -> bool {
        let pressed = self.pen.cancel_press();
        self.drag.take().is_some() || pressed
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
