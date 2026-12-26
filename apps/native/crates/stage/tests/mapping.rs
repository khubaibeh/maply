use kurbo::{Point, Rect, Size};
use mappd_model::doc::{
    Base, CircleShape, Element, ElementId, Paint, RectShape, Rgba, Shape, TextShape,
};
use mappd_raster as raster;
use mappd_stage::bounds::ContentBounds;
use mappd_stage::mapping::{color, item_of, shape_rect};

fn base(visible: bool) -> Base {
    Base {
        name: String::new(),
        locked: false,
        visible,
    }
}

fn element(shape: Shape) -> Element {
    Element {
        id: ElementId("e1".to_owned()),
        order_key: "a0".to_owned(),
        shape,
    }
}

fn rect(rotation: Option<f64>) -> Element {
    element(Shape::Rect(RectShape {
        base: base(true),
        origin: Point::new(10.0, 20.0),
        size: Size::new(40.0, 20.0),
        fill: Paint::rgb(0x336699),
        stroke: Paint::None,
        stroke_width: 0.0,
        bindable: true,
        rotation,
    }))
}

#[test]
fn colors_keep_alpha() {
    assert_eq!(color(Paint::None), None);
    assert_eq!(
        color(Paint::rgb(0x112233)),
        Some(raster::Color::rgba(0x11, 0x22, 0x33, 255))
    );
    let faint = Paint::Color(Rgba {
        rgb: 0xff0000,
        alpha: Some(64),
    });
    assert_eq!(color(faint), Some(raster::Color::rgba(255, 0, 0, 64)));
}

#[test]
fn rects_map_to_items() {
    let item = item_of(&rect(None)).expect("visible rect maps");
    assert_eq!(item.id, raster::ItemId::new("e1"));
    match item.shape {
        raster::Shape::Rect {
            rect, fill, stroke, ..
        } => {
            assert_eq!(
                (rect.x, rect.y, rect.width, rect.height),
                (10.0, 20.0, 40.0, 20.0)
            );
            assert_eq!(fill, Some(raster::Color::rgba(0x33, 0x66, 0x99, 255)));
            assert_eq!(stroke, None);
        }
        other => panic!("not a rect: {other:?}"),
    }
}

#[test]
fn hidden_and_unfilled_text_map_to_nothing() {
    let mut hidden = rect(None);
    if let Shape::Rect(s) = &mut hidden.shape {
        s.base.visible = false;
    }
    assert!(item_of(&hidden).is_none());
    assert!(shape_rect(&hidden).is_none());
    let text = element(Shape::Text(TextShape {
        base: base(true),
        origin: Point::ZERO,
        size: Size::new(10.0, 10.0),
        text: "hi".to_owned(),
        font_size: 12.0,
        fill: Paint::None,
        bindable: Default::default(),
        rotation: None,
    }));
    assert!(item_of(&text).is_none());
    assert!(shape_rect(&text).is_some());
}

#[test]
fn shape_rects_turn_with_rotation() {
    assert_eq!(
        shape_rect(&rect(None)),
        Some(Rect::new(10.0, 20.0, 50.0, 40.0))
    );
    assert_eq!(
        shape_rect(&rect(Some(90.0))),
        Some(Rect::new(20.0, 10.0, 40.0, 50.0))
    );
    assert_eq!(
        shape_rect(&rect(Some(180.0))),
        Some(Rect::new(10.0, 20.0, 50.0, 40.0))
    );
    let circle = element(Shape::Circle(CircleShape {
        base: base(true),
        center: Point::new(5.0, 5.0),
        r: 2.0,
        fill: Paint::rgb(0),
        stroke: Paint::None,
        stroke_width: 0.0,
        bindable: true,
    }));
    assert_eq!(shape_rect(&circle), Some(Rect::new(3.0, 3.0, 7.0, 7.0)));
}

#[test]
fn content_bounds_grow_and_ask_for_rescans() {
    let mut bounds = ContentBounds::scan([
        Rect::new(0.0, 0.0, 10.0, 10.0),
        Rect::new(5.0, 5.0, 20.0, 20.0),
    ]);
    assert_eq!(bounds.rect(), Some(Rect::new(0.0, 0.0, 20.0, 20.0)));
    assert!(bounds.place(None, Some(Rect::new(-5.0, 0.0, 1.0, 1.0))));
    assert_eq!(bounds.rect(), Some(Rect::new(-5.0, 0.0, 20.0, 20.0)));
    assert!(bounds.place(
        Some(Rect::new(1.0, 1.0, 2.0, 2.0)),
        Some(Rect::new(3.0, 3.0, 4.0, 4.0))
    ));
    assert!(!bounds.place(
        Some(Rect::new(5.0, 5.0, 20.0, 20.0)),
        Some(Rect::new(5.0, 5.0, 19.0, 19.0))
    ));
    assert!(!bounds.place(Some(Rect::new(-5.0, 0.0, 1.0, 1.0)), None));
    assert_eq!(ContentBounds::scan([]).rect(), None);
}
