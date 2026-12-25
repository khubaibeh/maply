use super::WorkbookError;

const END: u32 = 0xffff_fffe;
const ENTRY: usize = 128;

fn failed(reason: &str) -> WorkbookError {
    WorkbookError(reason.to_owned())
}

fn u16_at(bytes: &[u8], at: usize) -> u16 {
    bytes
        .get(at..at + 2)
        .map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> u32 {
    bytes
        .get(at..at + 4)
        .map_or(END, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

struct Compound<'a> {
    bytes: &'a [u8],
    sector: usize,
    fat: Vec<u32>,
}

impl Compound<'_> {
    fn sector_bytes(&self, index: u32) -> &[u8] {
        let start = (index as usize + 1).saturating_mul(self.sector);
        let end = start.saturating_add(self.sector).min(self.bytes.len());
        self.bytes.get(start..end).unwrap_or(&[])
    }

    fn chain(&self, first: u32, table: &[u32]) -> Vec<u32> {
        let mut seen = vec![false; table.len()];
        let mut out = Vec::new();
        let mut at = first as usize;
        while at < table.len() && !seen[at] {
            seen[at] = true;
            out.push(at as u32);
            at = table[at] as usize;
        }
        out
    }

    fn read_chain(&self, first: u32) -> Vec<u8> {
        self.chain(first, &self.fat)
            .into_iter()
            .flat_map(|index| self.sector_bytes(index).to_vec())
            .collect()
    }
}

fn table_of(bytes: &[u8]) -> Vec<u32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| u32::from_le_bytes(*b))
        .collect()
}

struct Entry {
    name: String,
    kind: u8,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: usize,
}

fn entries(directory: &[u8]) -> Vec<Entry> {
    directory
        .as_chunks::<ENTRY>()
        .0
        .iter()
        .map(|raw| {
            let length = usize::from(u16_at(raw, 0x40)).min(64);
            let units: Vec<u16> = raw[..length]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes(*b))
                .take_while(|&unit| unit != 0)
                .collect();
            Entry {
                name: String::from_utf16_lossy(&units),
                kind: raw[0x42],
                left: u32_at(raw, 0x44),
                right: u32_at(raw, 0x48),
                child: u32_at(raw, 0x4c),
                start: u32_at(raw, 0x74),
                size: u32_at(raw, 0x78) as usize,
            }
        })
        .collect()
}

fn top_level(list: &[Entry]) -> Vec<usize> {
    let mut out = Vec::new();
    let mut pending = vec![list.first().map_or(END, |root| root.child)];
    while let Some(at) = pending.pop() {
        let index = at as usize;
        if index >= list.len() || out.contains(&index) {
            continue;
        }
        out.push(index);
        pending.push(list[index].left);
        pending.push(list[index].right);
    }
    out
}

pub(super) struct Streams {
    named: Vec<(String, Vec<u8>)>,
}

impl Streams {
    pub(super) fn find(&self, name: &str) -> Option<&[u8]> {
        self.named
            .iter()
            .find(|(found, _)| found.to_uppercase() == name.to_uppercase())
            .map(|(_, data)| data.as_slice())
    }
}

pub(super) fn open_compound(bytes: &[u8]) -> Result<Streams, WorkbookError> {
    if bytes.len() < 512 || !bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) {
        return Err(failed("not a compound file"));
    }
    let shift = u16_at(bytes, 0x1e);
    if !(7..=16).contains(&shift) {
        return Err(failed("bad compound sector size"));
    }
    let sector = 1usize << shift;
    let mini_shift = u16_at(bytes, 0x20).min(16);
    let mut file = Compound {
        bytes,
        sector,
        fat: Vec::new(),
    };
    let mut fat_sectors: Vec<u32> = (0..109).map(|k| u32_at(bytes, 0x4c + 4 * k)).collect();
    let mut difat = u32_at(bytes, 0x44);
    let mut seen = 0;
    while difat < END - 3 && seen < bytes.len() / sector {
        let raw = file.sector_bytes(difat);
        let mut links = table_of(raw);
        difat = links.pop().unwrap_or(END);
        fat_sectors.extend(links);
        seen += 1;
    }
    file.fat = fat_sectors
        .into_iter()
        .filter(|&index| index < END - 3)
        .flat_map(|index| table_of(file.sector_bytes(index)))
        .collect();
    let list = entries(&file.read_chain(u32_at(bytes, 0x30)));
    let root = list
        .first()
        .ok_or_else(|| failed("compound file has no root"))?;
    let mini_stream = file.read_chain(root.start);
    let mini_fat = table_of(&file.read_chain(u32_at(bytes, 0x3c)));
    let cutoff = u32_at(bytes, 0x38) as usize;
    let mini = 1usize << mini_shift;
    let named = top_level(&list)
        .into_iter()
        .filter(|&index| list[index].kind == 2)
        .map(|index| {
            let entry = &list[index];
            let mut data: Vec<u8> = if entry.size < cutoff {
                file.chain(entry.start, &mini_fat)
                    .into_iter()
                    .flat_map(|at| {
                        let start = (at as usize).saturating_mul(mini);
                        let end = start.saturating_add(mini).min(mini_stream.len());
                        mini_stream.get(start..end).unwrap_or(&[]).to_vec()
                    })
                    .collect()
            } else {
                file.read_chain(entry.start)
            };
            data.truncate(entry.size);
            (entry.name.clone(), data)
        })
        .collect();
    Ok(Streams { named })
}
