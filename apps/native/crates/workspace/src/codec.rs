use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use mappd_model::doc::{Canvas, Document, Element, ElementId, MetaRule, NameGrid, Shape};
use mappd_store::ids::BlobHash;
use mappd_store::records::{Contents, Corrupt, Meta, Record, RecordKey, RecordKind, Source, View};
use mappd_transfer::grid::normalize_grid;
use mappd_transfer::shape::{ModeRepair, encode_shape, parse_shape};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::notice::grid_notice_text;

pub const ELEMENT: RecordKind = RecordKind::new(1);
pub const GRID: RecordKind = RecordKind::new(2);
pub const GRID_BLOCK: usize = 256;

#[derive(Serialize, Deserialize)]
struct Head {
    canvas: Canvas,
    headers: Vec<String>,
    blocks: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Loaded {
    pub document: Document,
    pub view: Option<View>,
    pub repaired: usize,
    pub notes: Vec<String>,
}

impl Loaded {
    pub fn notice(&self) -> Option<String> {
        crate::notice::load_notice(self.repaired, &self.notes)
    }
}

pub fn element_key(id: &ElementId) -> RecordKey {
    RecordKey::new(ELEMENT, id.0.clone())
}

pub fn grid_key(block: usize) -> RecordKey {
    RecordKey::new(GRID, format!("{block:06}"))
}

pub fn grid_keys(rows_before: usize, rows_after: usize) -> Vec<RecordKey> {
    (0..block_count(rows_before.max(rows_after)))
        .map(grid_key)
        .collect()
}

fn block_count(rows: usize) -> usize {
    rows.div_ceil(GRID_BLOCK)
}

pub fn encode_element(element: &Element) -> Vec<u8> {
    let mut data = element.order_key.clone().into_bytes();
    data.push(b'\n');
    data.extend_from_slice(encode_shape(&element.shape).as_bytes());
    data
}

pub(crate) fn encode_block(grid: &NameGrid, block: usize) -> Option<Vec<u8>> {
    let start = block * GRID_BLOCK;
    let rows = grid
        .rows
        .get(start..grid.rows.len().min(start + GRID_BLOCK))?;
    if rows.is_empty() {
        return None;
    }
    Some(serde_json::to_vec(rows).expect("rows serialize"))
}

pub fn assets(document: &Document) -> Vec<BlobHash> {
    let mut seen = HashSet::new();
    document
        .elements
        .iter()
        .filter_map(|element| match &element.shape {
            Shape::Image(image) => image.asset_id.as_deref().and_then(BlobHash::parse),
            _ => None,
        })
        .filter(|hash| seen.insert(hash.clone()))
        .collect()
}

pub fn meta(document: &Document, view: View) -> Meta {
    let head = Head {
        canvas: document.canvas.clone(),
        headers: document.grid.headers.clone(),
        blocks: block_count(document.grid.rows.len()),
    };
    Meta {
        name: document.name.clone(),
        count: document.elements.len() as u64,
        assets: assets(document),
        view,
        data: serde_json::to_vec(&head).expect("meta serializes"),
    }
}

pub fn encode(document: &Document, view: View) -> Contents {
    let elements = document.elements.iter().map(|element| Record {
        key: element_key(&element.id),
        data: encode_element(element),
    });
    let blocks = (0..block_count(document.grid.rows.len())).filter_map(|block| {
        encode_block(&document.grid, block).map(|data| Record {
            key: grid_key(block),
            data,
        })
    });
    Contents {
        meta: meta(document, view),
        records: elements.chain(blocks).collect(),
    }
}

fn corrupt(detail: impl Into<String>) -> Corrupt {
    Corrupt(detail.into())
}

fn decode_element(record: &Record, repairer: &dyn ModeRepair) -> Result<(Element, usize), Corrupt> {
    let text = std::str::from_utf8(&record.data)
        .map_err(|_| corrupt(format!("{} is not text", record.key.id)))?;
    let (order_key, json) = text
        .split_once('\n')
        .ok_or_else(|| corrupt(format!("{} has no order key", record.key.id)))?;
    let value: Value = serde_json::from_str(json)
        .map_err(|_| corrupt(format!("{} is not JSON", record.key.id)))?;
    let shape = parse_shape(&value, MetaRule::Required)
        .ok_or_else(|| corrupt(format!("{} is not a shape", record.key.id)))?;
    let (shape, repaired) = repair(shape, repairer);
    Ok((
        Element {
            id: ElementId(record.key.id.clone()),
            order_key: order_key.to_owned(),
            shape,
        },
        repaired,
    ))
}

fn repair(shape: Shape, repairer: &dyn ModeRepair) -> (Shape, usize) {
    match shape {
        Shape::Path(mut path) => match repairer.repair_modes(&path.path) {
            Some((fixed, count)) if count > 0 => {
                path.path = fixed;
                (Shape::Path(path), count)
            }
            _ => (Shape::Path(path), 0),
        },
        other => (other, 0),
    }
}

pub fn decode(contents: &Contents, repairer: &dyn ModeRepair) -> Result<Loaded, Corrupt> {
    let head: Head = serde_json::from_slice(&contents.meta.data)
        .map_err(|_| corrupt("the project head is not readable"))?;
    let mut elements = Vec::new();
    let mut blocks = Vec::new();
    let mut repaired = 0;
    for record in &contents.records {
        if record.key.kind == ELEMENT {
            let (element, fixed) = decode_element(record, repairer)?;
            repaired += fixed;
            elements.push(element);
        } else if record.key.kind == GRID {
            let block: usize = record
                .key
                .id
                .parse()
                .map_err(|_| corrupt(format!("grid block {} has a bad id", record.key.id)))?;
            let rows: Vec<Vec<String>> = serde_json::from_slice(&record.data)
                .map_err(|_| corrupt(format!("grid block {block} is not readable")))?;
            blocks.push((block, rows));
        }
    }
    elements.sort_by(|a, b| a.order_key.cmp(&b.order_key).then_with(|| a.id.cmp(&b.id)));
    blocks.sort_by_key(|(block, _)| *block);
    let rows = blocks
        .into_iter()
        .take_while(|(block, _)| *block < head.blocks)
        .flat_map(|(_, rows)| rows)
        .collect();
    let normal = normalize_grid(NameGrid {
        headers: head.headers,
        rows,
    });
    Ok(Loaded {
        document: Document {
            name: contents.meta.name.clone(),
            canvas: head.canvas,
            grid: normal.grid,
            elements,
        },
        view: Some(contents.meta.view),
        repaired,
        notes: normal.notices.into_iter().map(grid_notice_text).collect(),
    })
}

pub struct DocumentSource<'a> {
    document: &'a Document,
    view: View,
    index: HashMap<&'a str, usize>,
}

impl<'a> DocumentSource<'a> {
    pub fn new(document: &'a Document, view: View) -> Self {
        let index = document
            .elements
            .iter()
            .enumerate()
            .map(|(at, element)| (element.id.0.as_str(), at))
            .collect();
        Self {
            document,
            view,
            index,
        }
    }
}

impl Source for DocumentSource<'_> {
    fn record(&self, key: &RecordKey) -> Option<Cow<'_, [u8]>> {
        if key.kind == ELEMENT {
            let at = *self.index.get(key.id.as_str())?;
            Some(Cow::Owned(encode_element(&self.document.elements[at])))
        } else if key.kind == GRID {
            let block = key.id.parse().ok()?;
            encode_block(&self.document.grid, block).map(Cow::Owned)
        } else {
            None
        }
    }

    fn meta(&self) -> Meta {
        meta(self.document, self.view)
    }
}
