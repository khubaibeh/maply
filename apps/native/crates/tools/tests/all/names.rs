use kurbo::{Point, Size};
use mappd_fake_engine::FakeEngine;
use mappd_model::doc::{
    Base, Canvas, Document, Element, ElementId, Frame, NameGrid, Paint, RectShape, Shape,
};
use mappd_names::names::ElementKind;
use mappd_tools::names::Namer;

fn rect(i: usize, name: &str) -> Element {
    Element {
        id: ElementId(format!("e{i}")),
        order_key: format!("{i:08}"),
        shape: Shape::Rect(RectShape {
            base: Base {
                name: name.to_owned(),
                locked: false,
                visible: true,
            },
            origin: Point::new(0.0, 0.0),
            size: Size::new(8.0, 8.0),
            fill: Paint::None,
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }),
    }
}

#[test]
fn new_names_skip_names_in_the_document_and_each_other() {
    let document = Document {
        name: "names".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, 100.0, 100.0),
            color: Paint::rgb(0xffffff),
        },
        grid: NameGrid::default(),
        elements: vec![rect(0, "rect_1"), rect(1, "rect_2"), rect(2, "txt_1")],
    };
    let engine = FakeEngine::new(document, None);
    let mut namer = Namer::new(&engine);
    assert_eq!(namer.take(ElementKind::Rect), "rect_3");
    assert_eq!(namer.take(ElementKind::Rect), "rect_4");
    assert_eq!(namer.take(ElementKind::Text), "txt_2");
    assert_eq!(namer.take(ElementKind::Circle), "circle_1");
}
