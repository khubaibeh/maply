use mappd_model::doc::Paint;
use mappd_model::engine::Engine;
use mappd_theme::Css;
use mappd_theme::layout::CssLayout;
use rune::{Color, Cursor, Drag, El, KeyEvent, Phase, PixelsWrap, PointerButton, Shadow, Tx, el};

use crate::stage::{PaperFill, Picture, PxRect, Stage};

pub const OUTSIDE_DIM: f32 = 0.55;

pub trait StageHost: 'static {
    fn stage(&self) -> &Stage;
    fn stage_parts(&mut self) -> (&mut Stage, &mut dyn Engine);
    fn tool_drag(&mut self, _drag: &Drag, _tx: &mut Tx) {}
    fn tool_hover(&mut self, _at: [f32; 2], _tx: &mut Tx) {}
    fn tool_key(&mut self, _event: &KeyEvent, _tx: &mut Tx) -> bool {
        false
    }
    fn tool_cursor(&self) -> Option<Cursor> {
        None
    }
}

fn css(color: Css) -> Color {
    color.color()
}

fn paint(paint: Paint) -> Color {
    match paint {
        Paint::None => Color::TRANSPARENT,
        Paint::Color(c) => Color::srgb(c.rgb).alpha(f32::from(c.alpha.unwrap_or(255)) / 255.0),
    }
}

struct Points(f64);

impl Points {
    fn of(&self, v: f64) -> f32 {
        (v / self.0) as f32
    }

    fn place(&self, el: El, r: PxRect) -> El {
        el.absolute(self.of(r.x0), self.of(r.y0))
            .size(self.of(r.width()), self.of(r.height()))
    }
}

fn picture(pt: &Points, index: usize, p: &Picture) -> El {
    let key = format!("stage-picture-{index}");
    match p.clip {
        None => pt.place(el().key(key), p.at).pixels(&p.pixels),
        Some(clip) => {
            let inner = PxRect {
                x0: p.at.x0 - clip.x0,
                y0: p.at.y0 - clip.y0,
                x1: p.at.x1 - clip.x0,
                y1: p.at.y1 - clip.y0,
            };
            pt.place(el().key(key), clip)
                .clip_rounded(0.0)
                .child(pt.place(el(), inner).pixels(&p.pixels))
        }
    }
}

fn dim(pt: &Points, paper: PxRect, width: f64, height: f64, color: Color) -> Vec<El> {
    if paper.x0 <= 0.0 && paper.y0 <= 0.0 && paper.x1 >= width && paper.y1 >= height {
        return Vec::new();
    }
    let top = paper.y0.clamp(0.0, height);
    let bottom = paper.y1.clamp(0.0, height);
    let left = paper.x0.clamp(0.0, width);
    let right = paper.x1.clamp(0.0, width);
    [
        PxRect {
            x0: 0.0,
            y0: 0.0,
            x1: width,
            y1: top,
        },
        PxRect {
            x0: 0.0,
            y0: bottom,
            x1: width,
            y1: height,
        },
        PxRect {
            x0: 0.0,
            y0: top,
            x1: left,
            y1: bottom,
        },
        PxRect {
            x0: right,
            y0: top,
            x1: width,
            y1: bottom,
        },
    ]
    .into_iter()
    .enumerate()
    .filter(|(_, r)| r.width() > 0.0 && r.height() > 0.0)
    .map(|(i, r)| pt.place(el().key(format!("stage-dim-{i}")), r).fill(color))
    .collect()
}

pub fn view<S: StageHost>(
    host: &S,
    window: (f32, f32),
    overlays: impl IntoIterator<Item = El>,
) -> El {
    let stage = host.stage();
    let frame = stage.frame();
    let look = stage.look();
    let patterns = stage.patterns();
    let dpr = frame.viewport.dpr;
    let pt = Points(dpr);
    let (width, height) = (frame.viewport.width * dpr, frame.viewport.height * dpr);
    let cell = pt.of(f64::from(patterns.dot_cell));
    let mut kids = vec![
        el().key("stage-backdrop")
            .absolute(0.0, 0.0)
            .w_full()
            .h_full()
            .pixels_wrap(&patterns.dots, [0.0, 0.0, cell, cell], PixelsWrap::Repeat),
    ];
    let p = frame.paper;
    kids.push(pt.place(el().key("stage-shadow"), p).box_shadow(Shadow {
        x: 0.0,
        y: 1.0,
        blur: 3.0,
        spread: 0.0,
        color: css(look.shadow),
        inset: false,
    }));
    let paper = pt.place(el().key("stage-paper"), p);
    kids.push(match frame.fill {
        PaperFill::Color(color) => paper.fill(paint(color)),
        PaperFill::Checker => {
            let c = pt.of(f64::from(patterns.checker_cell));
            paper.pixels_wrap(
                &patterns.checker,
                [-pt.of(p.x0), -pt.of(p.y0), c, c],
                PixelsWrap::Repeat,
            )
        }
    });
    kids.extend(
        frame
            .pictures
            .iter()
            .enumerate()
            .map(|(i, p)| picture(&pt, i, p)),
    );
    kids.extend(dim(
        &pt,
        p,
        width,
        height,
        css(look.background).alpha(look.background.alpha * OUTSIDE_DIM),
    ));
    let line = dpr.round().max(1.0);
    kids.push(
        pt.place(
            el().key("stage-edge"),
            PxRect {
                x0: p.x0 - line,
                y0: p.y0 - line,
                x1: p.x1 + line,
                y1: p.y1 + line,
            },
        )
        .css_border(pt.of(line), css(look.edge)),
    );
    kids.extend(overlays);
    let cursor = if stage.is_panning() {
        Some(Cursor::Grabbing)
    } else if stage.space() || stage.hand() {
        Some(Cursor::Grab)
    } else {
        host.tool_cursor()
    };
    let mut root = el()
        .key("stage-view")
        .w_full()
        .h_full()
        .fill(css(look.background))
        .clip_rounded(0.0)
        .focusable(true)
        .on_layout_tx(move |s: &mut S, [_, _, w, h], tx| {
            let (stage, engine) = s.stage_parts();
            let window = (f64::from(window.0), f64::from(window.1));
            stage.layout(
                engine,
                f64::from(w),
                f64::from(h),
                f64::from(tx.scale()),
                window,
            );
            tx.request_poll();
        })
        .on_wheel(|s: &mut S, event, _tx| {
            let (stage, engine) = s.stage_parts();
            stage.wheel(engine, &event)
        })
        .on_magnify(|s: &mut S, event, _tx| {
            let (stage, engine) = s.stage_parts();
            stage.magnify(engine, &event)
        })
        .pointer_buttons([PointerButton::Primary, PointerButton::Middle])
        .on_drag(|s: &mut S, drag: &mut Drag, tx| {
            let middle = tx.button() == PointerButton::Middle;
            let (x, y) = (f64::from(drag.x), f64::from(drag.y));
            let (stage, engine) = s.stage_parts();
            let panned = match drag.phase {
                Phase::Down if stage.wants_pan(middle) => {
                    stage.grab(x, y);
                    true
                }
                Phase::Down => false,
                Phase::Move => stage.drag_to(engine, x, y),
                Phase::Up => stage.release(),
            };
            if !panned && !middle {
                s.tool_drag(drag, tx);
            }
        })
        .on_pointer_move_local(|s: &mut S, p, tx| {
            if !p.pressing {
                s.tool_hover([p.x, p.y], tx);
            }
        })
        .on_key(|s: &mut S, event, tx| {
            if s.tool_key(event, tx) {
                return true;
            }
            let (stage, engine) = s.stage_parts();
            stage.key(engine, event)
        })
        .on_key_up(|s: &mut S, event, _tx| {
            let (stage, _) = s.stage_parts();
            stage.key_up(event)
        });
    if let Some(cursor) = cursor {
        root = root.cursor(cursor);
    }
    root.children(kids)
}
