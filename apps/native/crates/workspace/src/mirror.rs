use std::borrow::Cow;
use std::collections::HashMap;

use mappd_model::doc::{Document, Element, ElementId};
use mappd_model::engine::Engine;
use mappd_store::records::{Meta, RecordKey, Source, View};

use crate::codec::{ELEMENT, GRID, element_key, encode_block, encode_element, grid_keys, meta};

pub(crate) struct Mirror {
    document: Document,
    index: HashMap<String, usize>,
    revision: u64,
}

fn index_of(document: &Document) -> HashMap<String, usize> {
    document
        .elements
        .iter()
        .enumerate()
        .map(|(at, element)| (element.id.0.clone(), at))
        .collect()
}

pub(crate) fn changed_keys(last: &Document, next: &Document) -> Vec<RecordKey> {
    let before: HashMap<&str, &Element> = last
        .elements
        .iter()
        .map(|element| (element.id.0.as_str(), element))
        .collect();
    let mut keys: Vec<RecordKey> = next
        .elements
        .iter()
        .filter(|element| before.get(element.id.0.as_str()) != Some(element))
        .map(|element| element_key(&element.id))
        .collect();
    let after: HashMap<&str, &Element> = next
        .elements
        .iter()
        .map(|element| (element.id.0.as_str(), element))
        .collect();
    keys.extend(
        last.elements
            .iter()
            .filter(|element| !after.contains_key(element.id.0.as_str()))
            .map(|element| element_key(&element.id)),
    );
    if last.grid != next.grid {
        keys.extend(grid_keys(last.grid.rows.len(), next.grid.rows.len()));
    }
    keys
}

impl Mirror {
    pub(crate) fn new(document: Document, revision: u64) -> Mirror {
        let index = index_of(&document);
        Mirror {
            document,
            index,
            revision,
        }
    }

    pub(crate) fn rebase(&mut self, engine: &dyn Engine) -> Vec<RecordKey> {
        let snapshot = engine.snapshot();
        let keys = changed_keys(&self.document, &snapshot);
        self.index = index_of(&snapshot);
        self.document = snapshot;
        self.revision = engine.stamp().revision;
        keys
    }

    pub(crate) fn source(&self, view: View) -> MirrorSource<'_> {
        MirrorSource { mirror: self, view }
    }

    pub(crate) fn sync(&mut self, engine: &dyn Engine) -> Vec<RecordKey> {
        let revision = engine.stamp().revision;
        if revision == self.revision {
            return Vec::new();
        }
        let keys = match engine.edited_since(self.revision) {
            Some(edited) => {
                let mut keys = self.pull(engine, edited.elements);
                let info = engine.doc();
                self.document.name = info.name;
                self.document.canvas = info.canvas;
                if edited.grid {
                    let grid = engine.snapshot().grid;
                    if grid != self.document.grid {
                        keys.extend(grid_keys(self.document.grid.rows.len(), grid.rows.len()));
                        self.document.grid = grid;
                    }
                }
                keys
            }
            None => return self.rebase(engine),
        };
        self.revision = revision;
        keys
    }

    fn pull(&mut self, engine: &dyn Engine, ids: Vec<ElementId>) -> Vec<RecordKey> {
        let mut keys = Vec::with_capacity(ids.len());
        for id in ids {
            let at = self.index.get(id.0.as_str()).copied();
            match (engine.element(&id), at) {
                (Some(element), Some(at)) => {
                    if self.document.elements[at] == element {
                        continue;
                    }
                    self.document.elements[at] = element;
                }
                (Some(element), None) => {
                    self.index
                        .insert(id.0.clone(), self.document.elements.len());
                    self.document.elements.push(element);
                }
                (None, Some(at)) => self.remove(at),
                (None, None) => continue,
            }
            keys.push(element_key(&id));
        }
        keys
    }

    fn remove(&mut self, at: usize) {
        let gone = self.document.elements.swap_remove(at);
        self.index.remove(gone.id.0.as_str());
        if let Some(moved) = self.document.elements.get(at) {
            self.index.insert(moved.id.0.clone(), at);
        }
    }
}

pub(crate) struct MirrorSource<'a> {
    mirror: &'a Mirror,
    view: View,
}

impl Source for MirrorSource<'_> {
    fn record(&self, key: &RecordKey) -> Option<Cow<'_, [u8]>> {
        let document = &self.mirror.document;
        if key.kind == ELEMENT {
            let at = *self.mirror.index.get(key.id.as_str())?;
            Some(Cow::Owned(encode_element(&document.elements[at])))
        } else if key.kind == GRID {
            let block = key.id.parse().ok()?;
            encode_block(&document.grid, block).map(Cow::Owned)
        } else {
            None
        }
    }

    fn meta(&self) -> Meta {
        meta(&self.mirror.document, self.view)
    }
}
