mod support {
    pub mod edited;
    pub mod record;
}

use kurbo::{Point, Rect, Size};
use mappd_model::doc::{
    Base, Canvas, Document, Element, ElementId, Frame, NameGrid, Paint, RectShape, Shape,
};
use mappd_raster::{BOX_LIMIT, Change, Chunk, Damage};
use mappd_stage::mirror::{ID_CHUNK, Mirror, PUT_CHUNK, Synced};
use mappd_stage::port::{Mode, Received};
use support::edited::Edited;
use support::record::{Sent, port};

fn rect(i: usize, x: f64, fill: u32) -> Element {
    Element {
        id: ElementId(format!("e{i}")),
        order_key: format!("{i:08}"),
        shape: Shape::Rect(RectShape {
            base: Base {
                name: String::new(),
                locked: false,
                visible: true,
            },
            origin: Point::new(x + (i % 100) as f64 * 10.0, (i / 100) as f64 * 10.0),
            size: Size::new(8.0, 8.0),
            fill: Paint::rgb(fill),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }),
    }
}

fn doc(count: usize, x: f64, fill: u32) -> Document {
    Document {
        name: "grid".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, 1000.0, 1000.0),
            color: Paint::rgb(0xffffff),
        },
        grid: NameGrid::default(),
        elements: (0..count).map(|i| rect(i, x, fill)).collect(),
    }
}

fn applies(sent: &[Sent]) -> Vec<(u64, Chunk, usize, usize, usize)> {
    sent.iter()
        .filter_map(|s| match s {
            Sent::Apply(a) => Some((
                a.revision,
                a.chunk,
                a.put.len(),
                a.remove.len(),
                a.translate.as_ref().map_or(0, |t| t.ids.len()),
            )),
            _ => None,
        })
        .collect()
}

fn edit(synced: Synced) -> (u64, Damage, usize) {
    match synced {
        Synced::Change(Change::Edit(e)) => (e.revision, e.damage, e.ids.len()),
        other => panic!("not an edit: {other:?}"),
    }
}

fn loaded(count: usize) -> (Edited, Mirror) {
    let engine = Edited::new(doc(count, 0.0, 0x112233));
    let mut mirror = Mirror::new();
    assert_eq!(
        mirror.sync(&engine),
        Synced::Change(Change::Load { generation: 1 })
    );
    (engine, mirror)
}

fn pump(mirror: &mut Mirror) -> Vec<Sent> {
    let (mut port, log) = port(false);
    while !mirror.is_idle() {
        mirror.pump(&mut port, &mut || true);
    }
    log.borrow().sent.clone()
}

#[test]
fn snapshots_chunk_puts_and_mark_the_last() {
    let (_, mut mirror) = loaded(PUT_CHUNK * 2 + 500);
    let sent = pump(&mut mirror);
    assert_eq!(
        sent[0],
        Sent::Reset {
            generation: 1,
            revision: 0
        }
    );
    assert_eq!(
        applies(&sent),
        vec![
            (0, Chunk::More, PUT_CHUNK, 0, 0),
            (0, Chunk::More, PUT_CHUNK, 0, 0),
            (0, Chunk::Last, 500, 0, 0),
        ]
    );
    assert_eq!(mirror.content(), Some(Rect::new(0.0, 0.0, 998.0, 448.0)));
}

#[test]
fn unchanged_documents_sync_to_nothing() {
    let (engine, mut mirror) = loaded(10);
    pump(&mut mirror);
    assert_eq!(mirror.sync(&engine), Synced::Same);
    assert!(mirror.is_idle());
}

#[test]
fn edits_send_puts_and_removes() {
    let (mut engine, mut mirror) = loaded(10);
    pump(&mut mirror);
    let mut next = doc(9, 0.0, 0x112233);
    next.elements[0] = rect(0, 0.0, 0xff0000);
    engine.edit(next);
    let (revision, damage, ids) = edit(mirror.sync(&engine));
    assert_eq!((revision, ids), (1, 2));
    assert!(matches!(damage, Damage::Boxes(ref b) if b.len() == 3));
    assert_eq!(applies(&pump(&mut mirror)), vec![(1, Chunk::Last, 1, 1, 0)]);
}

#[test]
fn big_edits_chunk_with_the_base_revision_first() {
    let (mut engine, mut mirror) = loaded(PUT_CHUNK + 10);
    pump(&mut mirror);
    engine.edit(doc(PUT_CHUNK + 10, 0.0, 0xff0000));
    let (revision, damage, _) = edit(mirror.sync(&engine));
    assert_eq!(revision, 1);
    assert_eq!(damage, Damage::Everything);
    assert_eq!(
        applies(&pump(&mut mirror)),
        vec![
            (0, Chunk::More, PUT_CHUNK, 0, 0),
            (1, Chunk::Last, 10, 0, 0)
        ]
    );
}

#[test]
fn small_moves_damage_each_box() {
    let (mut engine, mut mirror) = loaded(3);
    pump(&mut mirror);
    engine.edit(doc(3, 5.0, 0x112233));
    let (_, damage, ids) = edit(mirror.sync(&engine));
    assert_eq!(ids, 3);
    assert!(matches!(damage, Damage::Boxes(ref b) if b.len() == 6));
    assert_eq!(applies(&pump(&mut mirror)), vec![(1, Chunk::Last, 0, 0, 3)]);
    assert_eq!(mirror.content(), Some(Rect::new(5.0, 0.0, 33.0, 8.0)));
}

#[test]
fn big_moves_damage_two_shifted_boxes() {
    let count = BOX_LIMIT + 100;
    let (mut engine, mut mirror) = loaded(count);
    pump(&mut mirror);
    engine.edit(doc(count, 5.0, 0x112233));
    let (_, damage, _) = edit(mirror.sync(&engine));
    match damage {
        Damage::Boxes(b) => {
            assert_eq!(b.len(), 2);
            assert!((b[1].x0 - b[0].x0 - 5.0).abs() < 1e-6);
            assert!((b[1].y0 - b[0].y0).abs() < 1e-6);
        }
        other => panic!("not shifted boxes: {other:?}"),
    }
    assert_eq!(
        applies(&pump(&mut mirror)),
        vec![(1, Chunk::Last, 0, 0, count)]
    );
}

#[test]
fn moves_with_a_canvas_change_do_not_shift() {
    let count = BOX_LIMIT + 100;
    let (mut engine, mut mirror) = loaded(count);
    pump(&mut mirror);
    let mut next = doc(count, 5.0, 0x112233);
    next.canvas.color = Paint::rgb(0);
    engine.edit(next);
    let (_, damage, _) = edit(mirror.sync(&engine));
    assert_eq!(damage, Damage::Everything);
}

#[test]
fn huge_moves_chunk_ids() {
    let count = ID_CHUNK + 5;
    let (mut engine, mut mirror) = loaded(count);
    pump(&mut mirror);
    engine.edit(doc(count, 5.0, 0x112233));
    edit(mirror.sync(&engine));
    assert_eq!(
        applies(&pump(&mut mirror)),
        vec![(0, Chunk::More, 0, 0, ID_CHUNK), (1, Chunk::Last, 0, 0, 5)]
    );
}

#[test]
fn revisions_follow_the_engine() {
    let (mut engine, mut mirror) = loaded(3);
    pump(&mut mirror);
    engine.edit(doc(3, 5.0, 0x112233));
    engine.edit(doc(3, 9.0, 0x112233));
    let (revision, _, _) = edit(mirror.sync(&engine));
    assert_eq!(revision, 2);
    assert_eq!(mirror.revision(), 2);
    assert_eq!(applies(&pump(&mut mirror)), vec![(2, Chunk::Last, 0, 0, 3)]);
    assert_eq!(engine.load(doc(3, 0.0, 0x112233)), 2);
    assert_eq!(
        mirror.sync(&engine),
        Synced::Change(Change::Load { generation: 2 })
    );
    let sent = pump(&mut mirror);
    assert_eq!(
        sent[0],
        Sent::Reset {
            generation: 2,
            revision: 0
        }
    );
    assert_eq!(applies(&sent), vec![(2, Chunk::Last, 3, 0, 0)]);
}

#[test]
fn resyncs_end_at_the_current_revision() {
    let (mut engine, mut mirror) = loaded(3);
    pump(&mut mirror);
    engine.edit(doc(3, 5.0, 0x112233));
    edit(mirror.sync(&engine));
    pump(&mut mirror);
    mirror.snapshot();
    let sent = pump(&mut mirror);
    assert_eq!(
        sent[0],
        Sent::Reset {
            generation: 1,
            revision: 0
        }
    );
    assert_eq!(applies(&sent), vec![(1, Chunk::Last, 3, 0, 0)]);
}

#[test]
fn pool_failure_falls_back_then_stops() {
    let (mut port, log) = port(false);
    assert_eq!(port.mode(), Mode::Pool);
    log.borrow_mut().fail_next = true;
    assert!(matches!(port.receive().as_slice(), [Received::Resync]));
    assert_eq!(port.mode(), Mode::Single);
    assert_eq!(log.borrow().made, vec![Mode::Pool, Mode::Single]);
    log.borrow_mut().fail_next = true;
    assert!(matches!(port.receive().as_slice(), [Received::Failed]));
    assert!(port.is_broken());
    let before = log.borrow().sent.len();
    port.reset(1, 0);
    port.overview(mappd_raster::Job(1), 64);
    assert_eq!(log.borrow().sent.len(), before);
    assert_eq!(port.in_flight(), 0);
    assert!(port.receive().is_empty());
}
