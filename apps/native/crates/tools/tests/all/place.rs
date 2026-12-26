use kurbo::{Point, Rect, Size};
use mappd_tools::place::{IMAGE_GAP, VIEW_MARGIN, place_images, room_of};

const CANVAS: Rect = Rect::new(0.0, 0.0, 1000.0, 800.0);

#[test]
fn one_image_fits_inside_a_drawn_box() {
    let placed = place_images(
        &[Size::new(200.0, 100.0)],
        Some(Rect::new(10.0, 10.0, 110.0, 110.0)),
        Some(Point::new(10.0, 10.0)),
        CANVAS,
        CANVAS,
    );
    assert_eq!(placed, [Rect::new(10.0, 35.0, 110.0, 85.0)]);
}

#[test]
fn many_images_line_up_centred_on_the_press() {
    let placed = place_images(
        &[Size::new(100.0, 50.0), Size::new(60.0, 80.0)],
        None,
        Some(Point::new(500.0, 400.0)),
        CANVAS,
        CANVAS,
    );
    let total = 100.0 + IMAGE_GAP + 60.0;
    let left = (500.0 - total / 2.0_f64 + 0.5).floor();
    assert_eq!(placed[0], Rect::new(left, 375.0, left + 100.0, 425.0));
    assert_eq!(placed[1].x0, left + 100.0 + IMAGE_GAP);
    assert_eq!((placed[1].y0, placed[1].height()), (360.0, 80.0));
}

#[test]
fn rows_scale_down_to_the_room_and_stay_on_the_canvas() {
    let room = room_of(CANVAS, Rect::new(0.0, 0.0, 400.0, 300.0), VIEW_MARGIN);
    assert_eq!(room, Rect::new(32.0, 32.0, 368.0, 268.0));
    let placed = place_images(
        &[Size::new(672.0, 100.0)],
        None,
        Some(Point::new(0.0, 0.0)),
        CANVAS,
        room,
    );
    assert_eq!(placed[0].width(), 336.0);
    assert_eq!((placed[0].x0, placed[0].y0), (0.0, 0.0));
}

#[test]
fn rooms_fall_back_to_the_canvas_when_the_view_misses_it() {
    let room = room_of(
        CANVAS,
        Rect::new(2000.0, 2000.0, 2100.0, 2100.0),
        VIEW_MARGIN,
    );
    assert_eq!(room, CANVAS);
    let small = room_of(CANVAS, Rect::new(0.0, 0.0, 40.0, 80.0), VIEW_MARGIN);
    assert_eq!(small, Rect::new(10.0, 20.0, 30.0, 60.0));
}
