use rune::{Color, El, LineCap, LineJoin, Path, Shape, StrokeStyle, TextStyle, el, text};

use crate::{Icon, ShadowLayer, shell};

pub trait CssLayout: Sized {
    fn flex_item(self) -> Self;
    fn css_border(self, width: f32, color: Color) -> Self;
    fn css_border_sides(self, widths: [f32; 4], color: Color) -> Self;
    fn shadows(self, layers: &[ShadowLayer]) -> Self;
    fn paragraph(self) -> Self;
}

impl CssLayout for El {
    fn flex_item(self) -> Self {
        self.shrink()
    }

    fn css_border(self, width: f32, color: Color) -> Self {
        self.border(width, color).border_layout()
    }

    fn css_border_sides(self, widths: [f32; 4], color: Color) -> Self {
        self.border_sides(widths, color).border_layout()
    }

    fn shadows(self, layers: &[ShadowLayer]) -> Self {
        layers
            .iter()
            .fold(self, |el, layer| el.box_shadow(layer.shadow()))
    }

    fn paragraph(self) -> Self {
        self.wrap().max_w_full()
    }
}

pub fn label(content: impl Into<String>, style: TextStyle, color: Color) -> El {
    text(content.into()).font(style).color(color).flex_item()
}

pub fn icon(icon: Icon, size: f32, color: Color) -> El {
    let stroke = StrokeStyle::new()
        .with_cap(LineCap::Round)
        .with_join(LineJoin::Round);
    let shape = icon.paths().iter().fold(
        Shape::new().view_box(shell::ICON_VIEW_BOX, shell::ICON_VIEW_BOX),
        |shape, d| shape.stroke_path_styled(&Path::from_svg(d), shell::ICON_STROKE, &stroke, color),
    );
    rune::canvas(shape).size(size, size)
}

pub fn spacer() -> El {
    el().grow(1.0)
}
