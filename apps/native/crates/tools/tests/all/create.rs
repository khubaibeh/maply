use kurbo::{Point, Rect};
use mappd_model::doc::Shape;
use mappd_tools::create::{Axis, Board, Drag, Made, Mods, Snapped};
use mappd_tools::style::{CONTENT_FILL, CONTENT_STROKE};
use mappd_tools::tool::Tool;

const CANVAS: Rect = Rect::new(0.0, 0.0, 400.0, 300.0);

fn board(zoom: f64) -> Board<'static> {
    Board {
        canvas: CANVAS,
        zoom,
        snap: None,
    }
}

fn none() -> Mods {
    Mods::default()
}

fn drawn(tool: Tool, from: Point, to: Point, mods: Mods, board: &Board) -> Drag {
    let mut drag = Drag::press(tool, from, mods, board);
    drag.drag(to, mods, board);
    drag
}

fn named(kind: mappd_names::names::ElementKind) -> String {
    kind.default_name()
}

#[test]
fn clicks_add_a_default_rect_at_the_press() {
    let b = board(1.0);
    let drag = Drag::press(Tool::Rect, Point::new(20.4, 30.6), none(), &b);
    let Made::Add { shape, label } = drag.release(&b, named) else {
        panic!("no shape");
    };
    assert_eq!(label, "Add");
    let Shape::Rect(rect) = shape else {
        panic!("not a rect");
    };
    assert_eq!(rect.base.name, "rect_1");
    assert_eq!(rect.origin, Point::new(20.0, 31.0));
    assert_eq!((rect.size.width, rect.size.height), (100.0, 100.0));
    assert_eq!(
        (rect.fill, rect.stroke, rect.stroke_width),
        (CONTENT_FILL, CONTENT_STROKE, 1.0)
    );
    assert!(rect.bindable);
}

#[test]
fn drags_draw_a_box_from_the_press() {
    let b = board(1.0);
    let drag = drawn(
        Tool::Rect,
        Point::new(60.0, 40.0),
        Point::new(10.0, 10.0),
        none(),
        &b,
    );
    assert!(drag.moved());
    assert_eq!(drag.rect(&b), Rect::new(10.0, 10.0, 60.0, 40.0));
}

#[test]
fn shift_draws_a_square_and_alt_draws_from_the_center() {
    let b = board(1.0);
    let shift = Mods {
        shift: true,
        ..none()
    };
    let square = drawn(
        Tool::Rect,
        Point::new(100.0, 100.0),
        Point::new(150.0, 120.0),
        shift,
        &b,
    );
    assert_eq!(square.rect(&b), Rect::new(100.0, 100.0, 150.0, 150.0));
    let alt = Mods {
        alt: true,
        ..none()
    };
    let centred = drawn(
        Tool::Rect,
        Point::new(100.0, 100.0),
        Point::new(130.0, 110.0),
        alt,
        &b,
    );
    assert_eq!(centred.rect(&b), Rect::new(70.0, 90.0, 130.0, 110.0));
}

#[test]
fn drags_stay_on_the_canvas() {
    let b = board(1.0);
    let drag = drawn(
        Tool::Rect,
        Point::new(350.0, 250.0),
        Point::new(900.0, 900.0),
        none(),
        &b,
    );
    assert_eq!(drag.rect(&b), Rect::new(350.0, 250.0, 400.0, 300.0));
    let square = drawn(
        Tool::Rect,
        Point::new(350.0, 100.0),
        Point::new(500.0, 160.0),
        Mods {
            shift: true,
            ..none()
        },
        &b,
    );
    assert_eq!(square.rect(&b), Rect::new(350.0, 100.0, 400.0, 150.0));
}

#[test]
fn drags_count_after_three_screen_pixels() {
    let near = drawn(
        Tool::Rect,
        Point::new(10.0, 10.0),
        Point::new(12.0, 12.0),
        none(),
        &board(1.0),
    );
    assert!(!near.moved());
    let zoomed = drawn(
        Tool::Rect,
        Point::new(10.0, 10.0),
        Point::new(12.0, 12.0),
        none(),
        &board(2.0),
    );
    assert!(zoomed.moved());
    let b = board(1.0);
    assert!(
        matches!(near.release(&b, named), Made::Add { shape: Shape::Rect(r), .. } if r.size.width == 100.0)
    );
}

#[test]
fn circles_draw_round_inside_the_box() {
    let b = board(1.0);
    let drag = drawn(
        Tool::Circle,
        Point::new(0.0, 0.0),
        Point::new(80.0, 40.0),
        none(),
        &b,
    );
    let draft = drag.draft(&b).expect("draft");
    assert!(draft.round && draft.sized);
    assert_eq!(draft.rect, Rect::new(20.0, 0.0, 60.0, 40.0));
    let Made::Add {
        shape: Shape::Circle(circle),
        ..
    } = drag.release(&b, named)
    else {
        panic!("not a circle");
    };
    assert_eq!(circle.base.name, "circle_1");
    assert_eq!((circle.center, circle.r), (Point::new(40.0, 20.0), 20.0));
}

#[test]
fn text_drags_set_a_wrap_width_and_clicks_start_auto_width() {
    let b = board(1.0);
    let wide = drawn(
        Tool::Text,
        Point::new(10.0, 10.0),
        Point::new(90.0, 40.0),
        none(),
        &b,
    );
    assert!(!wide.draft(&b).expect("draft").sized);
    assert_eq!(
        wide.release(&b, named),
        Made::StartText {
            at: Point::new(10.0, 10.0),
            width: Some(80.0)
        }
    );
    let click = Drag::press(Tool::Text, Point::new(10.6, 20.3), none(), &b);
    assert_eq!(
        click.release(&b, named),
        Made::StartText {
            at: Point::new(11.0, 20.3),
            width: None
        }
    );
}

#[test]
fn image_tools_hand_the_box_to_the_picker() {
    let b = board(1.0);
    let click = Drag::press(Tool::Image, Point::new(5.0, 6.0), none(), &b);
    assert_eq!(
        click.release(&b, named),
        Made::PlaceImage {
            rect: None,
            at: Point::new(5.0, 6.0)
        }
    );
    let drag = drawn(
        Tool::Image,
        Point::new(5.0, 6.0),
        Point::new(55.0, 66.0),
        none(),
        &b,
    );
    assert_eq!(
        drag.release(&b, named),
        Made::PlaceImage {
            rect: Some(Rect::new(5.0, 6.0, 55.0, 66.0)),
            at: Point::new(5.0, 6.0)
        }
    );
}

#[test]
fn select_and_path_tools_make_nothing() {
    let b = board(1.0);
    for tool in [Tool::Select, Tool::Hand, Tool::Path] {
        let drag = drawn(
            tool,
            Point::new(0.0, 0.0),
            Point::new(50.0, 50.0),
            none(),
            &b,
        );
        assert!(drag.draft(&b).is_none());
        assert_eq!(drag.release(&b, named), Made::Nothing);
    }
}

#[test]
fn snapped_edges_draw_guides_and_mod_skips_snap() {
    let snap = |at: Point| {
        if (at.x - 100.0).abs() < 6.0 {
            Snapped {
                at: Point::new(100.0, at.y),
                x: true,
                y: false,
            }
        } else {
            Snapped::free(at)
        }
    };
    let b = Board {
        canvas: CANVAS,
        zoom: 1.0,
        snap: Some(&snap),
    };
    let drag = drawn(
        Tool::Rect,
        Point::new(20.0, 20.0),
        Point::new(97.0, 60.0),
        none(),
        &b,
    );
    let draft = drag.draft(&b).expect("draft");
    assert_eq!(draft.rect, Rect::new(20.0, 20.0, 100.0, 60.0));
    assert_eq!(draft.guides.len(), 1);
    assert_eq!((draft.guides[0].axis, draft.guides[0].at), (Axis::X, 100.0));
    assert_eq!((draft.guides[0].from, draft.guides[0].to), (20.0, 60.0));
    let held = Mods {
        mods: true,
        ..none()
    };
    let free = drawn(
        Tool::Rect,
        Point::new(20.0, 20.0),
        Point::new(97.0, 60.0),
        held,
        &b,
    );
    let draft = free.draft(&b).expect("draft");
    assert_eq!(draft.rect, Rect::new(20.0, 20.0, 97.0, 60.0));
    assert!(draft.guides.is_empty());
}

#[test]
fn tool_keys_match_the_web() {
    let keys: Vec<&str> = Tool::ALL.iter().map(|t| t.key()).collect();
    assert_eq!(
        keys,
        ["select", "hand", "rect", "circle", "path", "text", "image"]
    );
    assert!(!Tool::Select.creating() && !Tool::Hand.creating() && Tool::Image.creating());
}

#[test]
fn made_shapes_become_add_actions() {
    let b = board(1.0);
    let made = Drag::press(Tool::Rect, Point::new(1.0, 2.0), none(), &b).release(&b, named);
    let Some(mappd_model::engine::Action::Add { shapes, label }) = made.action() else {
        panic!("no add");
    };
    assert_eq!((shapes.len(), label.as_str()), (1, "Add"));
    let text = Drag::press(Tool::Text, Point::new(1.0, 2.0), none(), &b).release(&b, named);
    assert!(text.action().is_none());
}
