pub mod create;
pub mod engine;
pub mod names;
pub mod pen;
pub mod pen_bar;
pub mod pen_tool;
pub mod pen_view;
pub mod place;
pub mod style;
pub mod text;
pub mod tool;
pub mod tools;
pub mod view;

pub(crate) fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}
