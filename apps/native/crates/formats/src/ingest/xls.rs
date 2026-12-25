use std::collections::{BTreeMap, HashMap};

use super::compound::open_compound;
use super::js_number::to_string;
use super::ssf::{self, DateSystem, FormatTable, Value};
use super::{BookSheet, Cells, WorkbookError};

const CONTINUE: [u16; 5] = [0x003c, 0x043c, 0x0812, 0x0875, 0x087f];
const BOF: [u16; 4] = [0x0009, 0x0209, 0x0409, 0x0809];

fn failed(reason: &str) -> WorkbookError {
    WorkbookError(reason.to_owned())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Biff {
    Five,
    Eight,
}

struct Reader<'a> {
    data: &'a [u8],
    at: usize,
    lens: &'a [usize],
}

impl Reader<'_> {
    fn bytes(&mut self, count: usize) -> Result<&[u8], WorkbookError> {
        let slice = self
            .data
            .get(self.at..self.at + count)
            .ok_or_else(|| failed("truncated xls record"))?;
        self.at += count;
        Ok(slice)
    }

    fn u8(&mut self) -> Result<u8, WorkbookError> {
        Ok(self.bytes(1)?[0])
    }

    fn u16(&mut self) -> Result<u16, WorkbookError> {
        let b = self.bytes(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn u32(&mut self) -> Result<u32, WorkbookError> {
        let b = self.bytes(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f64(&mut self) -> Result<f64, WorkbookError> {
        let b = self.bytes(8)?;
        Ok(f64::from_le_bytes(b.try_into().expect("eight bytes")))
    }

    fn skip(&mut self, count: usize) {
        self.at += count;
    }

    fn chars(&mut self, count: usize, wide: bool) -> Result<String, WorkbookError> {
        let mut units: Vec<u16> = Vec::with_capacity(count);
        let mut wide = wide;
        let mut index = 0;
        while index < count {
            if self.lens.contains(&self.at) {
                wide = self.u8()? != 0;
            }
            if wide {
                units.push(self.u16()?);
            } else {
                units.push(u16::from(self.u8()?));
            }
            index += 1;
        }
        Ok(String::from_utf16_lossy(&units))
    }

    fn string_body(&mut self, count: usize, biff: Biff) -> Result<String, WorkbookError> {
        match biff {
            Biff::Five => self.chars(count, false),
            Biff::Eight => {
                let wide = self.u8()? != 0;
                self.chars(count, wide)
            }
        }
    }

    fn string(&mut self, biff: Biff) -> Result<String, WorkbookError> {
        let count = usize::from(self.u16()?);
        if count == 0 {
            self.skip(1);
            return Ok(String::new());
        }
        self.string_body(count, biff)
    }

    fn short_string(&mut self, biff: Biff) -> Result<String, WorkbookError> {
        let count = usize::from(self.u8()?);
        let wide = match biff {
            Biff::Eight => self.u8()? != 0,
            Biff::Five => false,
        };
        if count == 0 {
            return Ok(String::new());
        }
        self.chars(count, wide)
    }

    fn format_string(&mut self, biff: Biff) -> Result<String, WorkbookError> {
        match biff {
            Biff::Eight => self.string(biff),
            Biff::Five => {
                let count = usize::from(self.u8()?);
                if count == 0 {
                    self.skip(1);
                    return Ok(String::new());
                }
                self.chars(count, false)
            }
        }
    }

    fn rich_string(&mut self) -> Result<String, WorkbookError> {
        let count = usize::from(self.u16()?);
        let flags = self.u8()?;
        let runs = if flags & 0x8 != 0 { self.u16()? } else { 0 };
        let extra = if flags & 0x4 != 0 { self.u32()? } else { 0 };
        let text = if count == 0 {
            String::new()
        } else {
            self.chars(count, flags & 0x1 != 0)?
        };
        self.skip(4 * usize::from(runs));
        self.skip(extra as usize);
        Ok(text)
    }

    fn cell(&mut self) -> Result<(usize, usize, usize), WorkbookError> {
        let row = usize::from(self.u16()?);
        let col = usize::from(self.u16()?);
        let style = usize::from(self.u16()?);
        Ok((row, col, style))
    }

    fn rk(&mut self) -> Result<f64, WorkbookError> {
        let b = self.bytes(4)?;
        let hundredths = b[0] & 1 != 0;
        let number = if b[0] & 2 == 0 {
            let high = u32::from_le_bytes([b[0] & 0xfc, b[1], b[2], b[3]]);
            f64::from_bits(u64::from(high) << 32)
        } else {
            f64::from(i32::from_le_bytes([b[0], b[1], b[2], b[3]]) >> 2)
        };
        Ok(if hundredths { number / 100.0 } else { number })
    }
}

enum Raw {
    Number(f64),
    Text(String),
    Bool(bool),
    Error(u8),
    Missing,
}

fn error_text(code: u8) -> Option<&'static str> {
    Some(match code {
        0x00 => "#NULL!",
        0x07 => "#DIV/0!",
        0x0f => "#VALUE!",
        0x17 => "#REF!",
        0x1d => "#NAME?",
        0x24 => "#NUM!",
        0x2a => "#N/A",
        0x2b => "#GETTING_DATA",
        0xff => "#WTF?",
        _ => return None,
    })
}

fn put(cells: &mut Cells, depth: i32, row: usize, col: usize, text: String) {
    if depth <= 1 {
        cells.insert((row, col), text);
    }
}

fn plain(raw: Raw) -> String {
    match raw {
        Raw::Number(number) => to_string(number),
        Raw::Text(text) => text,
        Raw::Bool(flag) => flag.to_string(),
        Raw::Error(code) => code.to_string(),
        Raw::Missing => String::new(),
    }
}

struct Book {
    table: FormatTable,
    styles: Vec<u16>,
    system: DateSystem,
}

impl Book {
    fn display(&self, raw: Raw, format: Option<u16>) -> String {
        let Some(id) = format else {
            return plain(raw);
        };
        let value = match &raw {
            Raw::Error(code) => return error_text(*code).map_or_else(|| plain(raw), str::to_owned),
            Raw::Missing => return String::new(),
            Raw::Number(number) => Value::Number(*number),
            Raw::Text(text) => Value::Text(text),
            Raw::Bool(flag) => Value::Bool(*flag),
        };
        let code = if id == 0 {
            "General"
        } else {
            self.table.xls_code(i64::from(id))
        };
        ssf::format(code, value, self.system).unwrap_or_else(|_| plain(raw))
    }

    fn style(&self, index: usize) -> Option<u16> {
        self.styles.get(index).copied()
    }
}

struct Record {
    kind: u16,
    start: usize,
    data: Vec<u8>,
    lens: Vec<usize>,
}

fn u16_at(stream: &[u8], at: usize) -> Option<u16> {
    stream
        .get(at..at + 2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
}

fn records(stream: &[u8]) -> Result<Vec<Record>, WorkbookError> {
    let mut out = Vec::new();
    let mut at = 0;
    let mut last = 0u16;
    let mut depth = 0i32;
    while at + 1 < stream.len() {
        let start = at;
        let kind = u16_at(stream, at).unwrap_or(0);
        at += 2;
        if kind == 0 && last == 0x000a {
            break;
        }
        let length = if at == stream.len() {
            0
        } else {
            usize::from(u16_at(stream, at).unwrap_or(0))
        };
        at += 2;
        if depth == 0 && !BOF.contains(&kind) {
            break;
        }
        last = kind;
        let mut data = stream[at.min(stream.len())..(at + length).min(stream.len())].to_vec();
        if data.len() < length {
            return Err(failed("truncated xls record"));
        }
        at += length;
        let mut lens = vec![0];
        while let Some(next) = u16_at(stream, at).filter(|next| CONTINUE.contains(next)) {
            let size = usize::from(u16_at(stream, at + 2).unwrap_or(0));
            let skip = match next {
                0x0812 => 4,
                0x0875 | 0x087f => 12,
                _ => 0,
            };
            let from = (at + 4 + skip).min(stream.len());
            let to = (at + 4 + size).min(stream.len()).max(from);
            lens.push(data.len());
            data.extend_from_slice(&stream[from..to]);
            at += 4 + size;
        }
        match kind {
            0x0009 | 0x0209 | 0x0409 | 0x0809 => depth += 1,
            0x000a => depth -= 1,
            _ => {}
        }
        out.push(Record {
            kind,
            start,
            data,
            lens,
        });
    }
    Ok(out)
}

fn biff_of(version: u16) -> Result<Biff, WorkbookError> {
    match version {
        0x0600 | 0x0000 => Ok(Biff::Eight),
        0x0500 => Ok(Biff::Five),
        _ => Err(failed("unsupported biff version")),
    }
}

fn read_stream(bytes: &[u8]) -> Result<Vec<u8>, WorkbookError> {
    let streams = open_compound(bytes)?;
    if streams.find("encryption").is_some() {
        return Err(failed("file is password-protected"));
    }
    streams
        .find("Workbook")
        .or_else(|| streams.find("Book"))
        .map(<[u8]>::to_vec)
        .ok_or_else(|| failed("cannot find workbook stream"))
}

pub(super) fn read_xls(bytes: &[u8]) -> Result<Vec<BookSheet>, WorkbookError> {
    let stream = read_stream(bytes)?;
    let mut book = Book {
        table: FormatTable::new(),
        styles: Vec::new(),
        system: DateSystem::Excel1900,
    };
    let mut biff: Option<Biff> = None;
    let mut directory: BTreeMap<u32, String> = BTreeMap::new();
    let mut sheets: HashMap<String, Cells> = HashMap::new();
    let mut strings: Vec<String> = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    let mut cells = Cells::new();
    let mut formula: Option<(usize, usize, usize)> = None;
    for record in records(&stream)? {
        let version = biff.unwrap_or(Biff::Eight);
        let mut reader = Reader {
            data: &record.data,
            at: 0,
            lens: &record.lens,
        };
        match record.kind {
            0x0009 | 0x0209 | 0x0409 | 0x0809 => {
                let version = reader.u16()?;
                if biff.is_none() {
                    biff = Some(biff_of(version)?);
                }
                depth += 1;
                if depth > 1 {
                    continue;
                }
                cells = Cells::new();
                current = u32::try_from(record.start)
                    .ok()
                    .and_then(|start| directory.get(&start))
                    .cloned()
                    .unwrap_or_default();
            }
            0x000a => {
                depth -= 1;
                if depth != 0 {
                    continue;
                }
                let done = std::mem::take(&mut cells);
                if !current.is_empty() {
                    sheets.insert(current.clone(), done);
                }
            }
            0x002f => return Err(failed("file is password-protected")),
            0x0022 => {
                let flag = if record.data.len() >= 2 {
                    reader.u16()?
                } else {
                    u16::from(reader.u8().unwrap_or(0))
                };
                book.system = if flag == 1 {
                    DateSystem::Excel1904
                } else {
                    DateSystem::Excel1900
                };
            }
            0x0085 => {
                let position = reader.u32()?;
                reader.skip(2);
                let mut name = reader.short_string(version)?;
                if name.is_empty() {
                    name = "Sheet1".into();
                }
                directory.insert(position, name);
            }
            0x00e0 => {
                reader.skip(2);
                book.styles.push(reader.u16()?);
            }
            0x041e => {
                let id = reader.u16()?;
                let code = reader.format_string(version)?;
                book.table.load(&code, i64::from(id));
            }
            0x00fc => {
                reader.skip(4);
                let unique = reader.u32()?;
                strings.clear();
                let mut index = 0;
                while index != unique && reader.at < record.data.len() {
                    strings.push(reader.rich_string()?);
                    index += 1;
                }
            }
            0x0203 => {
                let (row, col, style) = reader.cell()?;
                let number = reader.f64()?;
                let format = Some(book.style(style).unwrap_or(0));
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(Raw::Number(number), format),
                );
            }
            0x027e => {
                let (row, col, style) = reader.cell()?;
                let number = reader.rk()?;
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(Raw::Number(number), book.style(style)),
                );
            }
            0x00bd => {
                let row = usize::from(reader.u16()?);
                let first = usize::from(reader.u16()?);
                let target = record.data.len().saturating_sub(2);
                let mut values = Vec::new();
                while reader.at < target {
                    let style = usize::from(reader.u16()?);
                    values.push((style, reader.rk()?));
                }
                if reader.at != target {
                    return Err(failed("mulrk read error"));
                }
                let last = usize::from(reader.u16()?);
                if values.len() + first != last + 1 {
                    return Err(failed("mulrk length mismatch"));
                }
                for (offset, (style, number)) in values.into_iter().enumerate() {
                    put(
                        &mut cells,
                        depth,
                        row,
                        first + offset,
                        book.display(Raw::Number(number), book.style(style)),
                    );
                }
            }
            0x0205 => {
                let (row, col, style) = reader.cell()?;
                let value = reader.u8()?;
                let raw = if reader.u8()? == 1 {
                    Raw::Error(value)
                } else {
                    Raw::Bool(value == 1)
                };
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(raw, book.style(style)),
                );
            }
            0x0006 => {
                let cell = reader.cell()?;
                let value = reader.bytes(8)?.to_vec();
                formula = Some(cell);
                let raw = if value[6..8] != [0xff, 0xff] {
                    Raw::Number(f64::from_le_bytes(value.try_into().expect("eight bytes")))
                } else {
                    match value[0] {
                        0x00 => continue,
                        0x01 => Raw::Bool(value[2] == 1),
                        0x02 => Raw::Error(value[2]),
                        0x03 => Raw::Text(String::new()),
                        _ => Raw::Missing,
                    }
                };
                let (row, col, style) = cell;
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(raw, book.style(style)),
                );
            }
            0x0207 => {
                let (row, col, style) = formula
                    .take()
                    .ok_or_else(|| failed("string record expects formula"))?;
                let text = reader.string(version)?;
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(Raw::Text(text), book.style(style)),
                );
            }
            0x00fd => {
                let (row, col, style) = reader.cell()?;
                let index = reader.u32()? as usize;
                let text = strings
                    .get(index)
                    .cloned()
                    .ok_or_else(|| failed("missing shared string"))?;
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(Raw::Text(text), book.style(style)),
                );
            }
            0x0204 => {
                let (row, col, style) = reader.cell()?;
                let text = reader.string(version)?;
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(Raw::Text(text), book.style(style)),
                );
            }
            0x00d6 => {
                let (row, col, style) = reader.cell()?;
                let count = usize::from(reader.u16()?);
                let text = reader.string_body(count, version)?;
                put(
                    &mut cells,
                    depth,
                    row,
                    col,
                    book.display(Raw::Text(text), book.style(style)),
                );
            }
            _ => {}
        }
    }
    Ok(directory
        .into_values()
        .map(|name| BookSheet {
            cells: sheets.get(&name).cloned().unwrap_or_default(),
            name,
        })
        .collect())
}
