use std::collections::HashMap;
use std::sync::Arc;

use cosmic_text::{
    Attrs, Buffer, CacheKey, CacheKeyFlags, Command, Family, FontSystem, Metrics, Shaping,
    SwashCache, Wrap,
};

const FAMILY: &str = "Segoe UI";
const CACHE_LIMIT: usize = 2000;
const OS2: u32 = u32::from_be_bytes(*b"OS/2");

fn typo_metrics(os2: &[u8]) -> Option<(f32, f32)> {
    let at = |i: usize| {
        os2.get(i..i + 2)
            .map(|b| f32::from(i16::from_be_bytes([b[0], b[1]])))
    };
    let (ascender, descender) = (at(68)?, at(70)?);
    (ascender - descender > 0.0).then_some((ascender, -descender))
}

pub struct Fonts {
    locale: String,
    db: cosmic_text::fontdb::Database,
}

impl Fonts {
    pub fn load_system() -> Self {
        let (locale, db) = FontSystem::new().into_locale_and_db();
        Self { locale, db }
    }
}

pub(crate) struct Line {
    pub path: Option<tiny_skia::Path>,
}

pub struct Typesetter {
    fonts: FontSystem,
    glyphs: SwashCache,
    buffer: Buffer,
    wraps: HashMap<(u64, i64, Arc<str>), Arc<[String]>>,
    lines: HashMap<(u64, String), Arc<Line>>,
}

impl Typesetter {
    pub fn new(fonts: &Fonts) -> Self {
        let mut system = FontSystem::new_with_locale_and_db(fonts.locale.clone(), fonts.db.clone());
        let mut buffer = Buffer::new(&mut system, Metrics::new(16.0, 20.0));
        buffer.set_wrap(Wrap::None);
        Self {
            fonts: system,
            glyphs: SwashCache::new(),
            buffer,
            wraps: HashMap::new(),
            lines: HashMap::new(),
        }
    }

    fn shape(&mut self, text: &str, size: f32) {
        self.buffer.set_metrics(Metrics::new(size, size * 1.25));
        self.buffer.set_text(
            text,
            &Attrs::new().family(Family::Name(FAMILY)),
            Shaping::Advanced,
            None,
        );
        self.buffer.shape_until_scroll(&mut self.fonts, false);
    }

    fn measure(&mut self, text: &str, size: f32) -> f32 {
        self.shape(text, size);
        self.buffer
            .layout_runs()
            .map(|run| run.line_w)
            .fold(0.0, f32::max)
    }

    pub(crate) fn wrap(&mut self, text: &Arc<str>, width: f64, size: f64) -> Arc<[String]> {
        let key = (size.to_bits(), width.round() as i64, text.clone());
        if let Some(lines) = self.wraps.get(&key) {
            return lines.clone();
        }
        let mut lines = Vec::new();
        for paragraph in text.split('\n') {
            let mut line = String::new();
            for word in paragraph.split(' ') {
                let next = if line.is_empty() {
                    word.to_string()
                } else {
                    format!("{line} {word}")
                };
                if !line.is_empty() && f64::from(self.measure(&next, size as f32)) > width {
                    lines.push(std::mem::replace(&mut line, word.to_string()));
                } else {
                    line = next;
                }
            }
            lines.push(line);
        }
        if self.wraps.len() > CACHE_LIMIT {
            self.wraps.clear();
        }
        let lines: Arc<[String]> = lines.into();
        self.wraps.insert(key, lines.clone());
        lines
    }

    pub fn measure_box(&mut self, text: &str, size: f64, wrap: Option<f64>) -> kurbo::Size {
        let step = size * 1.25;
        let height = |lines: usize| (lines.max(1) as f64 * step).ceil();
        match wrap {
            Some(width) => {
                let lines = self.wrap(&Arc::from(text), width, size);
                kurbo::Size::new(width, height(lines.len()))
            }
            None => {
                let lines: Vec<&str> = text.split('\n').collect();
                let widest = lines
                    .iter()
                    .map(|line| f64::from(self.measure(line, size as f32)))
                    .fold(0.0, f64::max);
                kurbo::Size::new((widest.ceil() + 2.0).max(1.0), height(lines.len()))
            }
        }
    }

    pub(crate) fn line(&mut self, text: &str, size: f64) -> Arc<Line> {
        let key = (size.to_bits(), text.to_string());
        if let Some(line) = self.lines.get(&key) {
            return line.clone();
        }
        let line = Arc::new(self.build_line(text, size as f32));
        if self.lines.len() > CACHE_LIMIT {
            self.lines.clear();
        }
        self.lines.insert(key, line.clone());
        line
    }

    fn build_line(&mut self, text: &str, size: f32) -> Line {
        self.shape(text, size);
        let mut placed = Vec::new();
        for run in self.buffer.layout_runs() {
            for glyph in run.glyphs {
                placed.push((
                    glyph.font_id,
                    glyph.glyph_id,
                    glyph.font_weight,
                    glyph.x + glyph.font_size * glyph.x_offset,
                    glyph.font_size * glyph.y_offset,
                ));
            }
        }
        let ascent = placed
            .first()
            .and_then(|&(font_id, _, weight, _, _)| self.fonts.get_font(font_id, weight))
            .and_then(|font| {
                let swash = font.as_swash();
                swash.table(OS2).and_then(typo_metrics).or_else(|| {
                    let metrics = swash.metrics(&[]);
                    (metrics.ascent + metrics.descent > 0.0)
                        .then_some((metrics.ascent, metrics.descent))
                })
            })
            .map_or(size * 0.8, |(ascent, descent)| {
                size * ascent / (ascent + descent)
            });
        let mut builder = tiny_skia::PathBuilder::new();
        for (font_id, glyph_id, weight, gx, gy) in placed {
            let (key, _, _) = CacheKey::new(
                font_id,
                glyph_id,
                size,
                (0.0, 0.0),
                weight,
                CacheKeyFlags::DISABLE_HINTING,
            );
            let Some(commands) = self.glyphs.get_outline_commands(&mut self.fonts, key) else {
                continue;
            };
            let at = |x: f32, y: f32| (gx + x, ascent - gy - y);
            for command in commands {
                match *command {
                    Command::MoveTo(p) => {
                        let (x, y) = at(p.x, p.y);
                        builder.move_to(x, y);
                    }
                    Command::LineTo(p) => {
                        let (x, y) = at(p.x, p.y);
                        builder.line_to(x, y);
                    }
                    Command::CurveTo(a, b, p) => {
                        let (ax, ay) = at(a.x, a.y);
                        let (bx, by) = at(b.x, b.y);
                        let (x, y) = at(p.x, p.y);
                        builder.cubic_to(ax, ay, bx, by, x, y);
                    }
                    Command::QuadTo(a, p) => {
                        let (ax, ay) = at(a.x, a.y);
                        let (x, y) = at(p.x, p.y);
                        builder.quad_to(ax, ay, x, y);
                    }
                    Command::Close => builder.close(),
                }
            }
        }
        Line {
            path: builder.finish(),
        }
    }
}
