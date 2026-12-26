use std::time::Duration;

use mappd_fake_engine::FakeEngine;
use mappd_model::doc::{Document, ElementId};
use mappd_model::engine::{Action, Edited, Engine, Flag, Keep, SelectIntent};

fn first_ids(fake: &FakeEngine, count: usize) -> Vec<ElementId> {
    fake.snapshot()
        .elements
        .into_iter()
        .take(count)
        .map(|element| element.id)
        .collect()
}

#[test]
fn the_fake_lists_the_elements_each_edit_touched() {
    let mut fake = FakeEngine::sample();
    let start = fake.stamp().revision;
    let mut picked = first_ids(&fake, 2);
    fake.dispatch(Action::Select(SelectIntent::Set(picked.clone())))
        .expect("select");
    fake.dispatch(Action::Toggle(Flag::Locked)).expect("lock");
    let locked = fake.stamp().revision;
    fake.dispatch(Action::RenameProject("Plan C".to_owned()))
        .expect("rename");
    picked.sort();
    let mut edited = fake.edited_since(start).expect("logged");
    edited.elements.sort();
    assert_eq!(
        edited,
        Edited {
            elements: picked,
            grid: false,
        }
    );
    assert_eq!(fake.edited_since(locked), Some(Edited::default()));
}

#[test]
fn a_new_document_forgets_the_old_edits() {
    let mut fake = FakeEngine::sample();
    let start = fake.stamp().revision;
    let picked = first_ids(&fake, 1);
    fake.dispatch(Action::Select(SelectIntent::Set(picked)))
        .expect("select");
    fake.dispatch(Action::Toggle(Flag::Locked)).expect("lock");
    let mut prepared = fake.prepare(Document::new_untitled(), Keep::Fresh);
    assert!(prepared.step(Duration::from_millis(8)));
    fake.install(prepared).expect("install");
    assert_eq!(fake.edited_since(start), None);
    assert_eq!(
        fake.edited_since(fake.stamp().revision),
        Some(Edited::default())
    );
}
