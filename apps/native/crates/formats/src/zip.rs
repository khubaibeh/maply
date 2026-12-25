use std::collections::HashMap;
use std::fmt;
use std::io::Write;

use flate2::write::DeflateEncoder;
use flate2::{Compression, Decompress, FlushDecompress, Status};

const LOCAL_SIGNATURE: u32 = 0x0403_4b50;
const CENTRAL_SIGNATURE: u32 = 0x0201_4b50;
const END_SIGNATURE: u32 = 0x0605_4b50;
const ZIP64_LOCATOR_SIGNATURE: u32 = 0x0706_4b50;
const VERSION: u16 = 20;
const UTF8_NAMES: u16 = 0x0800;
const DOS_DATE_1980_01_01: u16 = 0x21;
const U32_MAX: u64 = u32::MAX as u64;
const STORE: u16 = 0;
const DEFLATE: u16 = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZipFailure {
    NotZip,
    Zip64,
    Encrypted,
    Method,
    TooBig,
    TooMany,
    Duplicate,
    Crc,
    Truncated,
}

impl ZipFailure {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NotZip => "not-zip",
            Self::Zip64 => "zip64",
            Self::Encrypted => "encrypted",
            Self::Method => "method",
            Self::TooBig => "too-big",
            Self::TooMany => "too-many",
            Self::Duplicate => "duplicate",
            Self::Crc => "crc",
            Self::Truncated => "truncated",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZipError {
    pub reason: ZipFailure,
    pub detail: String,
}

impl ZipError {
    fn new(reason: ZipFailure, detail: impl Into<String>) -> Self {
        Self {
            reason,
            detail: detail.into(),
        }
    }
}

impl fmt::Display for ZipError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "zip {}: {}", self.reason.as_str(), self.detail)
    }
}

impl std::error::Error for ZipError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZipMethod {
    Store,
    Deflate,
}

#[derive(Debug, Clone, Copy)]
pub struct ZipInput<'a> {
    pub name: &'a str,
    pub data: &'a [u8],
    pub method: ZipMethod,
}

struct Written {
    name: Vec<u8>,
    method: u16,
    crc: u32,
    size: u32,
    packed: u32,
    offset: u32,
}

fn deflate(data: &[u8]) -> Vec<u8> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(data)
        .expect("writing to a Vec cannot fail");
    encoder.finish().expect("writing to a Vec cannot fail")
}

fn put_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn local_header(out: &mut Vec<u8>, entry: &Written) {
    put_u32(out, LOCAL_SIGNATURE);
    put_u16(out, VERSION);
    put_u16(out, UTF8_NAMES);
    put_u16(out, entry.method);
    put_u16(out, 0);
    put_u16(out, DOS_DATE_1980_01_01);
    put_u32(out, entry.crc);
    put_u32(out, entry.packed);
    put_u32(out, entry.size);
    put_u16(out, entry.name.len() as u16);
    put_u16(out, 0);
    out.extend_from_slice(&entry.name);
}

fn central_header(out: &mut Vec<u8>, entry: &Written) {
    put_u32(out, CENTRAL_SIGNATURE);
    put_u16(out, VERSION);
    put_u16(out, VERSION);
    put_u16(out, UTF8_NAMES);
    put_u16(out, entry.method);
    put_u16(out, 0);
    put_u16(out, DOS_DATE_1980_01_01);
    put_u32(out, entry.crc);
    put_u32(out, entry.packed);
    put_u32(out, entry.size);
    put_u16(out, entry.name.len() as u16);
    out.extend_from_slice(&[0; 12]);
    put_u32(out, entry.offset);
    out.extend_from_slice(&entry.name);
}

pub fn write_zip(entries: &[ZipInput<'_>]) -> Result<Vec<u8>, ZipError> {
    if entries.len() > 0xffff {
        return Err(ZipError::new(
            ZipFailure::TooMany,
            format!("{} entries", entries.len()),
        ));
    }
    let mut out = Vec::new();
    let mut written = Vec::with_capacity(entries.len());
    for input in entries {
        let deflated;
        let (method, data) = match input.method {
            ZipMethod::Store => (STORE, input.data),
            ZipMethod::Deflate => {
                deflated = deflate(input.data);
                (DEFLATE, deflated.as_slice())
            }
        };
        let offset = out.len() as u64;
        let fits = |value: u64| value <= U32_MAX;
        if !fits(input.data.len() as u64) || !fits(data.len() as u64) || !fits(offset) {
            return Err(ZipError::new(
                ZipFailure::TooBig,
                format!("{} needs zip64", input.name),
            ));
        }
        let entry = Written {
            name: input.name.as_bytes().to_vec(),
            method,
            crc: crc32fast::hash(input.data),
            size: input.data.len() as u32,
            packed: data.len() as u32,
            offset: offset as u32,
        };
        local_header(&mut out, &entry);
        out.extend_from_slice(data);
        written.push(entry);
    }
    let start = out.len() as u64;
    for entry in &written {
        central_header(&mut out, entry);
    }
    let end = out.len() as u64;
    if end > U32_MAX {
        return Err(ZipError::new(ZipFailure::TooBig, "archive needs zip64"));
    }
    put_u32(&mut out, END_SIGNATURE);
    put_u16(&mut out, 0);
    put_u16(&mut out, 0);
    put_u16(&mut out, written.len() as u16);
    put_u16(&mut out, written.len() as u16);
    put_u32(&mut out, (end - start) as u32);
    put_u32(&mut out, start as u32);
    put_u16(&mut out, 0);
    Ok(out)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ZipLimits {
    pub file_bytes: u64,
    pub entries: u64,
    pub entry_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZipEntry {
    pub name: String,
    pub method: u16,
    pub crc: u32,
    pub packed: u32,
    pub size: u32,
    offset: usize,
}

#[derive(Debug)]
pub struct ZipArchive<'a> {
    bytes: &'a [u8],
    entries: Vec<ZipEntry>,
    index: HashMap<String, usize>,
}

impl<'a> ZipArchive<'a> {
    pub fn entries(&self) -> &[ZipEntry] {
        &self.entries
    }

    pub fn entry(&self, name: &str) -> Option<&ZipEntry> {
        self.index.get(name).map(|&at| &self.entries[at])
    }

    pub fn read(&self, entry: &ZipEntry) -> Result<Vec<u8>, ZipError> {
        let data = &self.bytes[entry.offset..entry.offset + entry.packed as usize];
        let out = if entry.method == STORE {
            data.to_vec()
        } else {
            inflate(data, entry.size as usize)?
        };
        if out.len() != entry.size as usize {
            return Err(ZipError::new(
                ZipFailure::Truncated,
                format!("{} size mismatch", entry.name),
            ));
        }
        if crc32fast::hash(&out) != entry.crc {
            return Err(ZipError::new(ZipFailure::Crc, entry.name.clone()));
        }
        Ok(out)
    }
}

fn u16_at(bytes: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([bytes[at], bytes[at + 1]])
}

fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

fn find_end(bytes: &[u8]) -> Option<usize> {
    let stop = bytes.len().saturating_sub(22 + 0xffff);
    (stop..=bytes.len() - 22).rev().find(|&at| {
        u32_at(bytes, at) == END_SIGNATURE
            && at + 22 + u16_at(bytes, at + 20) as usize == bytes.len()
    })
}

fn ignored(name: &str) -> bool {
    name.ends_with('/') || name.starts_with("__MACOSX/")
}

fn fail<T>(reason: ZipFailure, detail: impl Into<String>) -> Result<T, ZipError> {
    Err(ZipError::new(reason, detail))
}

pub fn open_zip(bytes: &[u8], limits: ZipLimits) -> Result<ZipArchive<'_>, ZipError> {
    if bytes.len() as u64 > limits.file_bytes {
        return fail(ZipFailure::TooBig, format!("file is {} bytes", bytes.len()));
    }
    if bytes.len() < 22 {
        return fail(ZipFailure::NotZip, "file too short");
    }
    let Some(end) = find_end(bytes) else {
        return fail(ZipFailure::NotZip, "no end record");
    };
    if end >= 20 && u32_at(bytes, end - 20) == ZIP64_LOCATOR_SIGNATURE {
        return fail(ZipFailure::Zip64, "zip64 locator");
    }
    let count = u16_at(bytes, end + 10);
    let size = u32_at(bytes, end + 12);
    let start = u32_at(bytes, end + 16);
    if u16_at(bytes, end + 4) != 0 || u16_at(bytes, end + 6) != 0 || u16_at(bytes, end + 8) != count
    {
        return fail(ZipFailure::NotZip, "split archive");
    }
    if count == 0xffff || size == u32::MAX || start == u32::MAX {
        return fail(ZipFailure::Zip64, "zip64 end record");
    }
    if u64::from(count) > limits.entries {
        return fail(ZipFailure::TooMany, format!("{count} entries"));
    }
    let start = start as usize;
    if start + size as usize > end {
        return fail(ZipFailure::Truncated, "central directory out of range");
    }
    let mut entries = Vec::new();
    let mut index = HashMap::new();
    let mut total = 0u64;
    let mut at = start;
    for _ in 0..count {
        if at + 46 > end || u32_at(bytes, at) != CENTRAL_SIGNATURE {
            return fail(ZipFailure::Truncated, "bad central header");
        }
        let flags = u16_at(bytes, at + 8);
        let method = u16_at(bytes, at + 10);
        let crc = u32_at(bytes, at + 16);
        let packed = u32_at(bytes, at + 20);
        let unpacked = u32_at(bytes, at + 24);
        let name_length = u16_at(bytes, at + 28) as usize;
        let extra_length = u16_at(bytes, at + 30) as usize;
        let comment_length = u16_at(bytes, at + 32) as usize;
        let offset = u32_at(bytes, at + 42);
        if at + 46 + name_length > end {
            return fail(ZipFailure::Truncated, "bad central name");
        }
        let name = String::from_utf8_lossy(&bytes[at + 46..at + 46 + name_length]).into_owned();
        at += 46 + name_length + extra_length + comment_length;
        if packed == u32::MAX || unpacked == u32::MAX || offset == u32::MAX {
            return fail(ZipFailure::Zip64, name);
        }
        if index.contains_key(&name) {
            return fail(ZipFailure::Duplicate, name);
        }
        if ignored(&name) {
            continue;
        }
        if flags & 1 != 0 {
            return fail(ZipFailure::Encrypted, name);
        }
        if method != STORE && method != DEFLATE {
            return fail(ZipFailure::Method, format!("{name} uses method {method}"));
        }
        if u64::from(unpacked) > limits.entry_bytes {
            return fail(ZipFailure::TooBig, format!("{name} is {unpacked} bytes"));
        }
        total += u64::from(unpacked);
        if total > limits.total_bytes {
            return fail(ZipFailure::TooBig, "archive unpacks too big");
        }
        let offset = offset as usize;
        if offset + 30 > start || u32_at(bytes, offset) != LOCAL_SIGNATURE {
            return fail(ZipFailure::Truncated, format!("{name} has no local header"));
        }
        let data_at =
            offset + 30 + u16_at(bytes, offset + 26) as usize + u16_at(bytes, offset + 28) as usize;
        if data_at + packed as usize > start {
            return fail(ZipFailure::Truncated, format!("{name} runs past its end"));
        }
        if method == STORE && packed != unpacked {
            return fail(ZipFailure::Truncated, format!("{name} size mismatch"));
        }
        index.insert(name.clone(), entries.len());
        entries.push(ZipEntry {
            name,
            method,
            crc,
            packed,
            size: unpacked,
            offset: data_at,
        });
    }
    Ok(ZipArchive {
        bytes,
        entries,
        index,
    })
}

fn inflate(data: &[u8], cap: usize) -> Result<Vec<u8>, ZipError> {
    let mut inflater = Decompress::new(false);
    let mut out = Vec::with_capacity(cap.min(1 << 20) + 1);
    loop {
        if out.len() == out.capacity() {
            out.reserve(out.capacity().max(4096));
        }
        let read = inflater.total_in() as usize;
        let made = inflater.total_out();
        let status = inflater
            .decompress_vec(&data[read..], &mut out, FlushDecompress::None)
            .map_err(|error| ZipError::new(ZipFailure::Truncated, error.to_string()))?;
        if out.len() > cap {
            return fail(ZipFailure::TooBig, "entry unpacks past its size");
        }
        match status {
            Status::StreamEnd => {
                if (inflater.total_in() as usize) < data.len() {
                    return fail(ZipFailure::Truncated, "junk after the compressed data");
                }
                return Ok(out);
            }
            Status::Ok | Status::BufError => {
                if inflater.total_in() as usize == read && inflater.total_out() == made {
                    return fail(ZipFailure::Truncated, "compressed data ends early");
                }
            }
        }
    }
}
