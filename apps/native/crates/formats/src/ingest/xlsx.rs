use std::collections::{BTreeMap, HashMap};
use std::sync::LazyLock;

use regex::bytes::Regex;

use super::js_date::{date_number, parse_date};
use super::js_number::{parse_float, parse_int, to_int32, to_string};
use super::markup::{
    Element, char_code, find, latin1, parse_bool, parse_tag, remove_between, remove_doctype,
    strip_ns, strip_tags, tags, trim, unescape, unescape_lines, utf8_read_bytes, utf8_read_text,
};
use super::package::Package;
use super::ssf::{self, DateSystem, FormatTable, Value};
use super::{BookSheet, Cells, WorkbookError};

const CONTENT_TYPES: &str = "http://schemas.openxmlformats.org/package/2006/content-types";
const MAIN: [&str; 4] = [
    "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "http://purl.oclc.org/ooxml/spreadsheetml/main",
    "http://schemas.microsoft.com/office/excel/2006/main",
    "http://schemas.microsoft.com/office/excel/2006/2",
];
const WORKBOOK_TYPES: [&str; 5] = [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
    "application/vnd.ms-excel.sheet.binary.macroEnabled.main",
    "application/vnd.ms-excel.addin.macroEnabled.main+xml",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml",
];
const STRING_TYPES: [&str; 2] = [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
    "application/vnd.ms-excel.sharedStrings",
];
const STYLE_TYPES: [&str; 2] = [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
    "application/vnd.ms-excel.styles",
];
const WORKSHEET_RELS: [&str; 2] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
    "http://purl.oclc.org/ooxml/officeDocument/relationships/worksheet",
];
const OTHER_SHEET_RELS: [&str; 3] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet",
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/dialogsheet",
    "http://schemas.microsoft.com/office/2006/relationships/xlMacrosheet",
];

fn pattern(text: &str) -> Regex {
    Regex::new(&format!("(?-u){text}")).expect("valid pattern")
}

static ROW_END: LazyLock<Regex> = LazyLock::new(|| pattern(r"</(?:[A-Za-z0-9_]+:)?row>"));
static CELL_START: LazyLock<Regex> = LazyLock::new(|| pattern(r"<(?:[A-Za-z0-9_]+:)?c[ />]"));
static REF: LazyLock<Regex> = LazyLock::new(|| pattern(r#"r=["']([^"']*)["']"#));
static ITEM_START: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"<(?:[A-Za-z0-9_]+:)?(?:si|sstItem)>"));
static ITEM_END: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"</(?:[A-Za-z0-9_]+:)?(?:si|sstItem)>"));
static PLAIN_TEXT: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^[\t\n\x0B\x0C\r \xA0]*<(?:[A-Za-z0-9_]+:)?t[^>]*>"));
static TEXT_END: LazyLock<Regex> = LazyLock::new(|| pattern(r"</(?:[A-Za-z0-9_]+:)?t>"));
static RUN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"<(?:[A-Za-z0-9_]+:)?r(?:[^A-Za-z0-9_<>][^<>]*)?>"));
static RUN_TEXT: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"<(?:[A-Za-z0-9_]+:)?t(?:[^A-Za-z0-9_<>][^<>]*)?>[^<]*</(?:[A-Za-z0-9_]+:)?t>")
});
static NAMESPACE_START: LazyLock<Regex> = LazyLock::new(|| pattern(r"<[A-Za-z0-9_]*:"));
static PREFIX: LazyLock<Regex> = LazyLock::new(|| pattern(r"<([A-Za-z0-9_]+):"));
static XL_PREFIX: LazyLock<Regex> = LazyLock::new(|| pattern(r"/?xl/"));
static RELS_TAIL: LazyLock<Regex> = LazyLock::new(|| pattern(r"_rels/[\s\S]*$"));

static SHEET_DATA: LazyLock<Element> = LazyLock::new(|| Element::new("sheetData"));
static VALUE: LazyLock<Element> = LazyLock::new(|| Element::new("v"));
static INLINE: LazyLock<Element> = LazyLock::new(|| Element::new("is"));
static SST: LazyLock<Element> = LazyLock::new(|| Element::new("sst"));
static PHONETIC: LazyLock<Element> = LazyLock::new(|| Element::new("rPh"));
static NUMBER_FORMATS: LazyLock<Element> = LazyLock::new(|| Element::new("numFmts"));
static CELL_FORMATS: LazyLock<Element> = LazyLock::new(|| Element::new("cellXfs"));

pub(super) enum Xlsx {
    Read(Vec<BookSheet>),
    Binary,
}

fn failed(reason: &str) -> WorkbookError {
    WorkbookError(reason.to_owned())
}

fn text_of(bytes: Option<&[u8]>) -> Option<String> {
    bytes.map(latin1)
}

fn strip_front_slash(path: &str) -> &str {
    path.strip_prefix('/').unwrap_or(path)
}

#[derive(Default)]
struct Directory {
    workbooks: Vec<String>,
    strings: Option<String>,
    styles: Option<String>,
}

fn parse_directory(data: &[u8]) -> Result<Directory, WorkbookError> {
    let mut directory = Directory::default();
    let mut namespace = None;
    for tag in tags(data) {
        let parsed = parse_tag(tag);
        let name = NAMESPACE_START.replace(&parsed.name, &b"<"[..]);
        match &name[..] {
            b"<Types" => {
                let prefix = PREFIX
                    .captures(&parsed.name)
                    .map(|found| latin1(&found[1]))
                    .unwrap_or_default();
                namespace = text_of(parsed.get(&format!("xmlns{prefix}")));
            }
            b"<Override" => {
                let kind = text_of(parsed.get("ContentType")).unwrap_or_default();
                let part = text_of(parsed.get("PartName")).unwrap_or_default();
                if WORKBOOK_TYPES.contains(&kind.as_str()) {
                    directory.workbooks.push(part);
                } else if STRING_TYPES.contains(&kind.as_str()) {
                    directory.strings.get_or_insert(part);
                } else if STYLE_TYPES.contains(&kind.as_str()) {
                    directory.styles.get_or_insert(part);
                }
            }
            _ => {}
        }
    }
    if namespace.as_deref() != Some(CONTENT_TYPES) {
        return Err(failed("unknown content types namespace"));
    }
    Ok(directory)
}

fn parse_item(item: &[u8]) -> Result<Option<String>, WorkbookError> {
    if item.is_empty() {
        return Ok(Some(String::new()));
    }
    if PLAIN_TEXT.is_match(item) {
        let open = find(item, b">", 0).map_or(0, |at| at + 1);
        let rest = &item[open..];
        let text = TEXT_END.find(rest).map_or(rest, |end| &rest[..end.start()]);
        return Ok(Some(unescape_lines(&utf8_read_bytes(text))));
    }
    if RUN.is_match(item) {
        let plain = PHONETIC
            .remove_all(item)
            .ok_or_else(|| failed("unclosed phonetic run"))?;
        let joined: Vec<u8> = RUN_TEXT
            .find_iter(&plain)
            .flat_map(|found| found.as_bytes().to_vec())
            .collect();
        let text = strip_tags(&joined);
        return Ok(Some(unescape_lines(&utf8_read_bytes(&text))));
    }
    Ok(None)
}

fn parse_strings(data: &[u8]) -> Result<Vec<Option<String>>, WorkbookError> {
    let Some((_, inner)) = SST.find(data) else {
        return Ok(Vec::new());
    };
    let flat = ITEM_START.replace_all(inner, &b""[..]);
    ITEM_END
        .split(&flat)
        .map(|item| parse_item(trim(item)))
        .collect()
}

struct Styles {
    table: FormatTable,
    cell_formats: Option<Vec<Option<f64>>>,
}

fn key(id: f64) -> i64 {
    id as i64
}

fn parse_number_formats(
    data: &[u8],
    table: &mut FormatTable,
) -> Result<BTreeMap<i64, String>, WorkbookError> {
    let mut known: BTreeMap<i64, String> = table
        .codes()
        .map(|(id, code)| (id, code.to_owned()))
        .collect();
    for tag in tags(data) {
        let parsed = parse_tag(tag);
        if strip_ns(&parsed.name) != b"<numFmt" {
            continue;
        }
        let raw = parsed
            .get("formatCode")
            .ok_or_else(|| failed("number format without code"))?;
        let code = unescape(&utf8_read_bytes(raw));
        let id = parse_int(&text_of(parsed.get("numFmtId")).unwrap_or_default());
        if id.is_nan() {
            continue;
        }
        let mut id = key(id);
        known.insert(id, code.clone());
        if id > 0 {
            if id > 0x188 {
                id = (0x3d..=0x188)
                    .rev()
                    .find(|slot| !known.contains_key(slot))
                    .unwrap_or(0x3c);
                known.insert(id, code.clone());
            }
            table.load(&code, id);
        }
    }
    Ok(known)
}

fn parse_cell_formats(data: &[u8], known: Option<&BTreeMap<i64, String>>) -> Vec<Option<f64>> {
    let mut formats = Vec::new();
    for tag in tags(data) {
        let parsed = parse_tag(tag);
        if !matches!(&strip_ns(&parsed.name)[..], b"<xf" | b"<xf/>" | b"<xf>") {
            continue;
        }
        let mut id = parsed
            .get("numFmtId")
            .filter(|raw| !raw.is_empty())
            .map(|raw| parse_int(&latin1(raw)));
        if let (Some(known), Some(value)) = (known, id)
            && value > 392.0
        {
            let wanted = known.get(&key(value));
            if let Some(slot) = (0x3d..=0x188).rev().find(|slot| known.get(slot) == wanted) {
                id = Some(slot as f64);
            }
        }
        formats.push(id);
    }
    formats
}

fn parse_styles(data: &[u8]) -> Result<Styles, WorkbookError> {
    let data = remove_doctype(&remove_between(data, b"<!--", b"-->"));
    let mut table = FormatTable::new();
    let known = match NUMBER_FORMATS.find(&data) {
        Some((whole, _)) => Some(parse_number_formats(whole, &mut table)?),
        None => None,
    };
    let cell_formats = CELL_FORMATS
        .find(&data)
        .map(|(whole, _)| parse_cell_formats(whole, known.as_ref()));
    Ok(Styles {
        table,
        cell_formats,
    })
}

struct SheetEntry {
    name: String,
    id: Option<Vec<u8>>,
}

struct Workbook {
    sheets: Vec<SheetEntry>,
    system: DateSystem,
}

fn parse_workbook(data: &[u8]) -> Result<Workbook, WorkbookError> {
    if data.is_empty() {
        return Err(failed("could not find workbook"));
    }
    let mut sheets = Vec::new();
    let mut system = DateSystem::Excel1900;
    let mut namespace = None;
    for tag in tags(data) {
        let parsed = parse_tag(tag);
        match &strip_ns(&parsed.name)[..] {
            b"<workbook" => {
                let attribute = match PREFIX.captures(tag) {
                    Some(found) if parsed.name.contains(&b':') => {
                        format!("xmlns{}", latin1(&found[1]))
                    }
                    _ => "xmlns".to_owned(),
                };
                namespace = text_of(parsed.get(&attribute));
            }
            b"<workbookPr" | b"<workbookPr/>" => {
                if let Some(flag) = parsed.get("date1904") {
                    system = if parse_bool(Some(flag)) {
                        DateSystem::Excel1904
                    } else {
                        DateSystem::Excel1900
                    };
                }
            }
            b"<sheet" => {
                let name = parsed
                    .get("name")
                    .ok_or_else(|| failed("sheet without name"))?;
                let id = parsed
                    .get("id")
                    .filter(|id| !id.is_empty())
                    .or_else(|| parsed.get("strRelID"))
                    .map(<[u8]>::to_vec);
                sheets.push(SheetEntry {
                    name: unescape(&utf8_read_bytes(name)),
                    id,
                });
            }
            _ => {}
        }
    }
    if !namespace.as_deref().is_some_and(|ns| MAIN.contains(&ns)) {
        return Err(failed("unknown workbook namespace"));
    }
    Ok(Workbook { sheets, system })
}

struct Relation {
    kind: Option<String>,
    target: String,
}

fn parse_relations(data: Option<&[u8]>) -> HashMap<Option<Vec<u8>>, Relation> {
    let mut relations = HashMap::new();
    for tag in data.map(tags).into_iter().flatten() {
        let parsed = parse_tag(tag);
        if parsed.name != b"<Relationship" {
            continue;
        }
        let target = unescape(&text_of(parsed.get("Target")).unwrap_or_else(|| "undefined".into()));
        relations.insert(
            parsed.get("Id").map(<[u8]>::to_vec),
            Relation {
                kind: text_of(parsed.get("Type")),
                target,
            },
        );
    }
    relations
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SheetKind {
    Work,
    Other,
    Unknown,
}

fn sheet_kind(kind: Option<&str>) -> SheetKind {
    match kind {
        Some(kind) if WORKSHEET_RELS.contains(&kind) => SheetKind::Work,
        Some(kind) if OTHER_SHEET_RELS.contains(&kind) => SheetKind::Other,
        Some(kind) if !kind.is_empty() => SheetKind::Unknown,
        _ => SheetKind::Work,
    }
}

fn decode_cell(reference: &[u8]) -> Option<(usize, usize)> {
    let (mut row, mut col) = (0.0f64, 0.0f64);
    for &byte in reference {
        match byte {
            b'0'..=b'9' => row = 10.0 * row + f64::from(byte - b'0'),
            b'A'..=b'Z' => col = 26.0 * col + f64::from(byte - 64),
            _ => {}
        }
    }
    let limit = 4_294_967_294.0;
    let (row, col) = (row - 1.0, col - 1.0);
    ((0.0..limit).contains(&row) && (0.0..limit).contains(&col))
        .then_some((row as usize, col as usize))
}

fn encode_cell(row: f64, col: f64) -> String {
    let mut letters: Vec<u16> = Vec::new();
    let mut col = col + 1.0;
    while col != 0.0 && !col.is_nan() {
        letters.insert(0, char_code((col - 1.0) % 26.0 + 65.0));
        col = f64::from(to_int32((col - 1.0) / 26.0));
    }
    String::from_utf16_lossy(&letters) + &to_string(row + 1.0)
}

enum Raw {
    Number(f64),
    Text(String),
    Bool(bool),
    Error(String),
    Missing,
}

fn display(raw: Raw, code: &str, system: DateSystem) -> String {
    let value = match &raw {
        Raw::Number(number) => Value::Number(*number),
        Raw::Text(text) => Value::Text(text),
        Raw::Bool(flag) => Value::Bool(*flag),
        Raw::Error(text) => return text.clone(),
        Raw::Missing => return String::new(),
    };
    ssf::format(code, value, system).unwrap_or_else(|_| match raw {
        Raw::Number(number) => to_string(number),
        Raw::Bool(flag) => flag.to_string(),
        Raw::Text(text) => text,
        Raw::Error(_) | Raw::Missing => String::new(),
    })
}

struct Context<'a> {
    strings: &'a [Option<String>],
    styles: Option<&'a Styles>,
    system: DateSystem,
}

impl Context<'_> {
    fn code(&self, style: Option<&[u8]>) -> &str {
        let Some(styles) = self.styles else {
            return "General";
        };
        let Some(formats) = &styles.cell_formats else {
            return "General";
        };
        let index = style
            .map(latin1)
            .filter(|text| text.parse::<usize>().is_ok_and(|n| n.to_string() == *text))
            .and_then(|text| text.parse::<usize>().ok());
        match index.and_then(|at| formats.get(at)).copied().flatten() {
            Some(id) if id.is_nan() || id == 0.0 => "General",
            Some(id) => styles.table.xlsx_code(key(id)),
            None => "General",
        }
    }

    fn raw(
        &self,
        kind: &[u8],
        value: Option<String>,
        content: &[u8],
    ) -> Result<Option<Raw>, WorkbookError> {
        Ok(Some(match kind {
            b"n" => match value {
                Some(text) if !text.is_empty() => Raw::Number(parse_float(&text)),
                _ => return Ok(None),
            },
            b"s" => {
                let Some(text) = value else {
                    return Ok(None);
                };
                let index = parse_int(&text);
                let entry = (index >= 0.0 && index.fract() == 0.0)
                    .then(|| self.strings.get(index as usize))
                    .flatten()
                    .ok_or_else(|| failed("missing shared string"))?;
                entry.clone().map_or(Raw::Missing, Raw::Text)
            }
            b"str" => Raw::Text(
                value.map_or_else(String::new, |text| unescape_lines(&utf8_read_text(&text))),
            ),
            b"inlineStr" => match INLINE.find(content) {
                Some((_, inner)) => parse_item(inner)?.map_or(Raw::Missing, Raw::Text),
                None => Raw::Text(String::new()),
            },
            b"b" => Raw::Bool(matches!(value.as_deref(), Some("1" | "true"))),
            b"d" => {
                let text = value.ok_or_else(|| failed("date cell without value"))?;
                Raw::Number(date_number(parse_date(&text, self.system), self.system))
            }
            b"e" => value.map_or(Raw::Missing, Raw::Error),
            b"z" => Raw::Missing,
            _ => value.map_or(Raw::Missing, Raw::Text),
        }))
    }

    fn read_cells(&self, data: &[u8]) -> Result<Cells, WorkbookError> {
        let mut cells = Cells::new();
        let Some((_, data)) = SHEET_DATA.find(data) else {
            return Ok(cells);
        };
        let mut row = 0.0f64;
        for chunk in ROW_END.split(data) {
            let chunk = trim(chunk);
            if chunk.is_empty() {
                continue;
            }
            let mut start = 0;
            let mut end = chunk.len();
            for (at, &byte) in chunk.iter().enumerate() {
                if byte == b'<' {
                    start = at;
                } else if byte == b'>' && (at == 0 || chunk[at - 1] != b'/') {
                    end = at + 1;
                    break;
                }
            }
            if start >= end {
                break;
            }
            let tag = parse_tag(&chunk[start..end]);
            row = match tag.get("r") {
                Some(raw) => parse_int(&latin1(raw)),
                None => row + 1.0,
            };
            let mut col = -1.0f64;
            let parts: Vec<&[u8]> = CELL_START.split(&chunk[end..]).collect();
            let skip = parts
                .iter()
                .position(|part| trim(part).first() != Some(&b'<'))
                .unwrap_or(parts.len());
            for part in &parts[skip..] {
                let part = trim(part);
                if part.is_empty() {
                    continue;
                }
                match REF.captures(part) {
                    Some(found) => {
                        let mut index = 0.0;
                        for &byte in &found[1] {
                            if !byte.is_ascii_uppercase() {
                                break;
                            }
                            index = 26.0 * index + f64::from(byte - 64);
                        }
                        col = index - 1.0;
                    }
                    None => col += 1.0,
                }
                let mut whole = b"<c ".to_vec();
                if part.first() == Some(&b'<') {
                    whole.push(b'>');
                }
                whole.extend_from_slice(part);
                let open = find(&whole, b">", 0).map_or(whole.len(), |at| at + 1);
                let cell = parse_tag(&whole[..open]);
                let content = &whole[open..];
                let value = VALUE
                    .find(content)
                    .filter(|(_, inner)| !inner.is_empty())
                    .map(|(_, inner)| unescape(&latin1(inner)));
                let kind = match cell.get("t") {
                    None if value.is_none() => continue,
                    None | Some(b"") => &b"n"[..],
                    Some(kind) => kind,
                };
                let Some(raw) = self.raw(kind, value, content)? else {
                    continue;
                };
                let text = display(raw, self.code(cell.get("s")), self.system);
                let reference = match cell.get("r").filter(|r| !r.is_empty()) {
                    Some(reference) => reference.to_vec(),
                    None => encode_cell(row - 1.0, col).into_bytes(),
                };
                if let Some(at) = decode_cell(&reference) {
                    cells.insert(at, text);
                }
            }
        }
        Ok(cells)
    }
}

fn workbook_path(
    directory: &Directory,
    package: &Package,
) -> Result<Option<String>, WorkbookError> {
    if let Some(first) = directory.workbooks.first() {
        return Ok((!first.ends_with("bin")).then(|| first.clone()));
    }
    if package
        .try_text("xl/workbook.xml")
        .is_some_and(|data| !data.is_empty())
    {
        return Ok(Some("xl/workbook.xml".into()));
    }
    if package
        .try_text("xl/workbook.bin")
        .is_some_and(|data| !data.is_empty())
    {
        return Ok(None);
    }
    Err(failed("could not find workbook"))
}

fn sheet_path(package: &Package, relation: &Relation, relations_file: &str) -> String {
    let target = &relation.target;
    let path = format!(
        "xl/{}",
        latin1(&XL_PREFIX.replace(target.as_bytes(), &b""[..]))
    );
    if package.has(&path) {
        return path;
    }
    if package.has(target) {
        return target.clone();
    }
    let base = latin1(&RELS_TAIL.replace(relations_file.as_bytes(), &b""[..]));
    format!("{base}{target}")
}

pub(super) fn read_xlsx(package: &Package) -> Result<Xlsx, WorkbookError> {
    let directory = parse_directory(&package.text("[Content_Types].xml")?)?;
    let Some(workbook_file) = workbook_path(&directory, package)? else {
        return Ok(Xlsx::Binary);
    };
    let strings = match &directory.strings {
        Some(path) if !path.is_empty() => package
            .text(strip_front_slash(path))
            .and_then(|data| parse_strings(&data))
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let styles = match &directory.styles {
        Some(path) if !path.is_empty() => {
            Some(parse_styles(&package.text(strip_front_slash(path))?)?)
        }
        _ => None,
    };
    let workbook = parse_workbook(&package.text(strip_front_slash(&workbook_file))?)?;

    let slash = workbook_file.rfind('/').map_or(0, |at| at + 1);
    let guess = format!(
        "{}_rels/{}.rels",
        &workbook_file[..slash],
        &workbook_file[slash..]
    );
    let mut relations_file = strip_front_slash(&guess).to_owned();
    if !package.has(&relations_file) {
        relations_file = "xl/_rels/workbook.xml.rels".into();
    }
    let relations = parse_relations(package.try_text(&relations_file).as_deref());
    let linked: Option<Vec<&Relation>> = workbook
        .sheets
        .iter()
        .map(|sheet| relations.get(&sheet.id))
        .collect::<Option<Vec<_>>>()
        .filter(|linked| !linked.is_empty());
    let numbers_mode = package
        .try_text("xl/worksheets/sheet.xml")
        .is_some_and(|data| !data.is_empty());

    let context = Context {
        strings: &strings,
        styles: styles.as_ref(),
        system: workbook.system,
    };
    let mut by_name: HashMap<String, Cells> = HashMap::new();
    for (index, sheet) in workbook.sheets.iter().enumerate() {
        let (path, kind) = match &linked {
            Some(linked) => (
                sheet_path(package, linked[index], &relations_file),
                sheet_kind(linked[index].kind.as_deref()),
            ),
            None => {
                let number = index + 1 - usize::from(numbers_mode);
                let path = format!("xl/worksheets/sheet{number}.xml").replace("sheet0.", "sheet.");
                (path, SheetKind::Work)
            }
        };
        let cells = match kind {
            SheetKind::Unknown => continue,
            SheetKind::Other => package.text(&path).map(|_| Cells::new()),
            SheetKind::Work => package
                .text(&path)
                .and_then(|data| context.read_cells(&data)),
        };
        if let Ok(cells) = cells {
            by_name.insert(sheet.name.clone(), cells);
        }
    }
    Ok(Xlsx::Read(
        workbook
            .sheets
            .iter()
            .map(|sheet| BookSheet {
                name: sheet.name.clone(),
                cells: by_name.get(&sheet.name).cloned().unwrap_or_default(),
            })
            .collect(),
    ))
}
