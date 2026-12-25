use std::borrow::Cow;

use crate::ids::BlobHash;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct RecordKind(u16);

impl RecordKind {
    pub const fn new(kind: u16) -> Self {
        Self(kind)
    }

    pub const fn get(self) -> u16 {
        self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct RecordKey {
    pub kind: RecordKind,
    pub id: String,
}

impl RecordKey {
    pub fn new(kind: RecordKind, id: impl Into<String>) -> Self {
        Self {
            kind,
            id: id.into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub key: RecordKey,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Meta {
    pub name: String,
    pub count: u64,
    pub assets: Vec<BlobHash>,
    pub view: View,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Contents {
    pub meta: Meta,
    pub records: Vec<Record>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Corrupt(pub String);

pub trait Source {
    fn record(&self, key: &RecordKey) -> Option<Cow<'_, [u8]>>;
    fn meta(&self) -> Meta;
}
