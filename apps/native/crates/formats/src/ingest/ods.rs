use std::collections::HashMap;
use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::js_date::{date_number, parse_date};
use super::js_number::{is_js_space, parse_float, parse_int, parse_number, to_string};
use super::markup::{
    Tag, parse_bool, parse_tag, raw_attribute, remove_between, remove_doctype, unescape,
    utf8_read_bytes,
};
use super::package::Package;
use super::ssf::DateSystem;
use super::{BookSheet, Cells, WorkbookError};

const ERRORS: [&str; 9] = [
    "#NULL!",
    "#DIV/0!",
    "#VALUE!",
    "#REF!",
    "#NAME?",
    "#NUM!",
    "#N/A",
    "#GETTING_DATA",
    "#WTF?",
];
const PURE: [&str; 9] = [
    "document",
    "document-content",
    "电子表格文档",
    "spreadsheet",
    "主体",
    "scripts",
    "styles",
    "font-face-decls",
    "master-styles",
];
const IGNORED: [&str; 17] = [
    "meta",
    "元数据",
    "settings",
    "config-item-set",
    "config-item-map-indexed",
    "config-item-map-entry",
    "config-item-map-named",
    "shapes",
    "frame",
    "text-box",
    "image",
    "data-pilot-tables",
    "list-style",
    "form",
    "dde-links",
    "event-listeners",
    "chart",
];
const LOCKED: [&str; 4] = [
    "encryption-data",
    "algorithm",
    "start-key-generation",
    "key-derivation",
];
const SPREADSHEET: &str = "application/vnd.oasis.opendocument.spreadsheet";

static ELEMENT: LazyLock<Regex> = LazyLock::new(|| {
    let space = r"\t\n\x0B\x0C\r \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";
    Regex::new(&format!(
        r#"<([/]?)([^{space}?><!/:"]*:|)([^{space}?<>:/"]+)(?:[{space}]+[^<>=?"'{space}]+="[^"]*?")*[{space}]*[/]?>"#
    ))
    .expect("valid pattern")
});
static BREAKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\t\r\n]").expect("valid pattern"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r" +").expect("valid pattern"));
static COUNTED_SPACE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"<text:s text:c="([0-9]+)"/>"#).expect("valid pattern"));
static TAB: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<text:tab[^<>]*/>").expect("valid pattern"));
static ANY_TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^<>]*>").expect("valid pattern"));
static DURATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"P([0-9.]+Y)?([0-9.]+M)?([0-9.]+D)?T([0-9.]+H)?([0-9.]+M)?([0-9.]+S)?")
        .expect("valid pattern")
});

fn failed(reason: &str) -> WorkbookError {
    WorkbookError(reason.to_owned())
}

fn text_of(tag: &Tag, key: &str) -> Option<String> {
    tag.get(key)
        .map(|raw| String::from_utf8_lossy(raw).into_owned())
}

fn value_type(tag: &Tag) -> Option<String> {
    text_of(tag, "数据类型")
        .filter(|kind| !kind.is_empty())
        .or_else(|| text_of(tag, "value-type"))
}

fn columns(tag: &Tag) -> f64 {
    parse_int(&text_of(tag, "number-columns-repeated").unwrap_or_else(|| "1".into()))
}

fn columns_or_one(tag: &Tag) -> i64 {
    let count = columns(tag);
    if count.is_nan() || count == 0.0 {
        1
    } else {
        count as i64
    }
}

fn text_p(text: &str) -> String {
    let fixed = BREAKS.replace_all(text, " ");
    let fixed = SPACES
        .replace_all(fixed.trim_matches(is_js_space), " ")
        .replace("<text:s/>", " ");
    let fixed = COUNTED_SPACE.replace_all(&fixed, |found: &Captures| {
        let count = parse_int(&found[1]);
        " ".repeat(if count.is_finite() { count as usize } else { 0 })
    });
    let fixed = TAB
        .replace_all(&fixed, "\t")
        .replace("<text:line-break/>", "\n");
    unescape(&ANY_TAG.replace_all(&fixed, ""))
}

fn duration(text: &str) -> Result<f64, WorkbookError> {
    let found = DURATION
        .captures(text)
        .ok_or_else(|| failed("bad iso duration"))?;
    let mut seconds = 0.0;
    for index in 1..found.len() {
        let Some(part) = found.get(index) else {
            continue;
        };
        let part = part.as_str();
        let scale = match part.as_bytes()[part.len() - 1] {
            b'H' => 3600.0,
            b'M' if index > 3 => 60.0,
            b'S' => 1.0,
            _ => return Err(failed("unsupported iso duration field")),
        };
        seconds += scale * parse_int(part);
    }
    Ok(seconds)
}

enum Raw {
    Bool(bool),
    Number(f64),
    Text,
    Undefined,
}

fn check_manifest(data: &[u8]) -> Result<(), WorkbookError> {
    let text = String::from_utf8_lossy(data);
    for found in ELEMENT.captures_iter(&text) {
        let local = &found[3];
        if LOCKED.contains(&local) {
            return Err(failed("unsupported ods encryption"));
        }
        if local == "file-entry" {
            let tag = parse_tag(found[0].as_bytes());
            if tag.get("path") == Some(b"/") && tag.get("type") != Some(SPREADSHEET.as_bytes()) {
                return Err(failed("this opendocument is not a spreadsheet"));
            }
        }
    }
    Ok(())
}

fn put(cells: &mut Cells, row: i64, col: i64, text: String) {
    if row >= 0 && col >= 0 {
        cells.insert((row as usize, col as usize), text);
    }
}

struct Reader<'a> {
    text: &'a str,
    system: DateSystem,
    state: Vec<String>,
    sheets: HashMap<String, Cells>,
    names: Vec<String>,
    table: Option<String>,
    cells: Cells,
    row: i64,
    col: i64,
    rows: i64,
    cell: Option<Tag>,
    error: bool,
    raw: Raw,
    paragraph: String,
    paragraph_at: usize,
    saved: (String, usize),
}

impl Reader<'_> {
    fn new(text: &str) -> Reader<'_> {
        Reader {
            text,
            system: DateSystem::Excel1900,
            state: Vec::new(),
            sheets: HashMap::new(),
            names: Vec::new(),
            table: None,
            cells: Cells::new(),
            row: -1,
            col: -1,
            rows: 1,
            cell: None,
            error: false,
            raw: Raw::Undefined,
            paragraph: String::new(),
            paragraph_at: 0,
            saved: (String::new(), 0),
        }
    }

    fn enter(
        &mut self,
        local: &str,
        closing: bool,
        selfclosing: bool,
    ) -> Result<(), WorkbookError> {
        if closing {
            match self.state.pop() {
                Some(top) if top == local => {}
                _ => return Err(failed("bad state")),
            }
        } else if !selfclosing {
            self.state.push(local.to_owned());
        }
        Ok(())
    }

    fn open_cell(&mut self, whole: &str) -> Result<(), WorkbookError> {
        self.col += 1;
        self.paragraph.clear();
        self.paragraph_at = 0;
        self.saved = (String::new(), 0);
        let tag = parse_tag(whole.as_bytes());
        self.error = raw_attribute(whole.as_bytes(), b"calcext:value-type") == Some(b"error");
        self.raw = match value_type(&tag).as_deref() {
            Some("boolean") => {
                let number = text_of(&tag, "boolean-value").map_or(f64::NAN, |v| parse_number(&v));
                Raw::Bool(parse_bool(tag.get("boolean-value")) || number >= 1.0)
            }
            Some("float" | "percentage" | "currency") => {
                Raw::Number(parse_float(&text_of(&tag, "value").unwrap_or_default()))
            }
            Some("date") => {
                let text =
                    text_of(&tag, "date-value").ok_or_else(|| failed("date cell without value"))?;
                Raw::Number(date_number(parse_date(&text, self.system), self.system))
            }
            Some("time") => {
                let text =
                    text_of(&tag, "time-value").ok_or_else(|| failed("time cell without value"))?;
                Raw::Number(duration(&text)? / 86_400.0)
            }
            Some("number") => {
                Raw::Number(parse_float(&text_of(&tag, "数据数值").unwrap_or_default()))
            }
            None | Some("" | "string" | "text") => {
                if let Some(text) = text_of(&tag, "string-value") {
                    self.paragraph = unescape(&text);
                }
                Raw::Text
            }
            Some(_) => return Err(failed("unsupported value type")),
        };
        self.cell = Some(tag);
        Ok(())
    }

    fn close_cell(&mut self) {
        let error = self.error && ERRORS.contains(&self.paragraph.as_str());
        let raw = std::mem::replace(&mut self.raw, Raw::Undefined);
        let stub = matches!(raw, Raw::Text) && !error && self.paragraph_at == 0;
        let text = if !self.paragraph.is_empty() {
            self.paragraph.clone()
        } else {
            match raw {
                Raw::Bool(flag) => flag.to_string(),
                Raw::Number(number) => to_string(number),
                Raw::Text => String::new(),
                Raw::Undefined => "undefined".to_owned(),
            }
        };
        let count = self.cell.as_ref().map_or(1.0, columns);
        if !stub {
            for offset in 0..self.rows.max(0) {
                put(&mut self.cells, self.row + offset, self.col, text.clone());
                let mut extra = count;
                loop {
                    extra -= 1.0;
                    if extra.is_nan() || extra <= 0.0 {
                        break;
                    }
                    put(
                        &mut self.cells,
                        self.row + offset,
                        self.col + extra as i64,
                        text.clone(),
                    );
                }
            }
        }
        if count.is_finite() {
            self.col += count as i64 - 1;
        }
        self.error = false;
        self.paragraph.clear();
    }

    fn step(&mut self, found: &Captures, at: usize, end: usize) -> Result<(), WorkbookError> {
        let whole = &found[0];
        let closing = &found[1] == "/";
        let selfclosing = whole.ends_with("/>");
        let local = found[3].split('_').next().unwrap_or_default();
        match local {
            "table" | "工作表" => {
                if closing {
                    let name = self
                        .table
                        .clone()
                        .ok_or_else(|| failed("table closed before open"))?;
                    self.names.push(name.clone());
                    self.sheets.insert(name, self.cells.clone());
                } else if !selfclosing {
                    let tag = parse_tag(whole.as_bytes());
                    let name = text_of(&tag, "名称")
                        .filter(|name| !name.is_empty())
                        .or_else(|| text_of(&tag, "name"))
                        .unwrap_or_else(|| "undefined".into());
                    self.table = Some(name);
                    self.row = -1;
                    self.col = -1;
                    self.cells = Cells::new();
                }
            }
            "table-row" | "行" => {
                if closing {
                    self.row += self.rows;
                    self.rows = 1;
                } else {
                    let tag = parse_tag(whole.as_bytes());
                    if let Some(number) = text_of(&tag, "行号").filter(|n| !n.is_empty()) {
                        self.row = (parse_number(&number) - 1.0) as i64;
                    } else if self.row == -1 {
                        self.row = 0;
                    }
                    let rows = text_of(&tag, "number-rows-repeated")
                        .map_or(f64::NAN, |n| parse_number(&n));
                    self.rows = if rows.is_nan() || rows == 0.0 {
                        1
                    } else {
                        rows as i64
                    };
                    self.col = -1;
                }
            }
            "covered-table-cell" => {
                if !closing {
                    let tag = parse_tag(whole.as_bytes());
                    self.col += columns_or_one(&tag);
                    self.cell = Some(tag);
                }
                self.paragraph.clear();
            }
            "table-cell" | "数据" => {
                if selfclosing {
                    let tag = parse_tag(whole.as_bytes());
                    self.col += 1;
                    if value_type(&tag).as_deref() == Some("string") {
                        let text = unescape(&text_of(&tag, "string-value").unwrap_or_default());
                        put(&mut self.cells, self.row, self.col, text);
                    }
                    self.col += columns_or_one(&tag) - 1;
                    self.cell = Some(tag);
                } else if !closing {
                    self.open_cell(whole)?;
                } else {
                    self.close_cell();
                }
            }
            "annotation" => {
                self.enter(local, closing, selfclosing)?;
                if closing {
                    (self.paragraph, self.paragraph_at) = std::mem::take(&mut self.saved);
                } else if !selfclosing {
                    self.saved = (std::mem::take(&mut self.paragraph), self.paragraph_at);
                    self.paragraph_at = 0;
                }
            }
            "p" | "文本串" => {
                let top = self
                    .state
                    .last()
                    .ok_or_else(|| failed("paragraph outside a document"))?;
                if top == "master-styles" {
                    return Ok(());
                }
                let has_value = self
                    .cell
                    .as_ref()
                    .and_then(|tag| tag.get("string-value"))
                    .is_some_and(|value| !value.is_empty());
                if closing && !has_value {
                    let piece = text_p(self.text.get(self.paragraph_at..at).unwrap_or_default());
                    if !self.paragraph.is_empty() {
                        self.paragraph.push('\n');
                    }
                    self.paragraph.push_str(&piece);
                } else if selfclosing {
                    self.paragraph.push('\n');
                } else {
                    self.paragraph_at = end;
                }
            }
            "text" => {
                if closing && !selfclosing && self.state.is_empty() {
                    return Err(failed("number text outside a style"));
                }
            }
            "null-date" => {
                if parse_tag(whole.as_bytes()).get("date-value") == Some(b"1904-01-01") {
                    self.system = DateSystem::Excel1904;
                }
            }
            _ if PURE.contains(&local) => self.enter(local, closing, selfclosing)?,
            _ if IGNORED.contains(&local) => {
                self.enter(local, closing, selfclosing)?;
                self.paragraph.clear();
                self.paragraph_at = 0;
            }
            _ => {}
        }
        Ok(())
    }
}

pub(super) fn read_ods(package: &Package) -> Result<Vec<BookSheet>, WorkbookError> {
    if package.has("META-INF/manifest.xml") {
        check_manifest(&package.text("META-INF/manifest.xml")?)?;
    }
    package.text("styles.xml")?;
    let content = package.try_text("content.xml").unwrap_or_default();
    if content.is_empty() {
        return Err(failed("missing content.xml in ods file"));
    }
    let decoded = utf8_read_bytes(&content);
    let cleaned = remove_doctype(&remove_between(decoded.as_bytes(), b"<!--", b"-->"));
    let text = String::from_utf8_lossy(&cleaned).into_owned();
    let mut reader = Reader::new(&text);
    for found in ELEMENT.captures_iter(&text) {
        let whole = found.get(0).expect("whole match");
        reader.step(&found, whole.start(), whole.end())?;
    }
    let Reader { sheets, names, .. } = reader;
    Ok(names
        .into_iter()
        .map(|name| BookSheet {
            cells: sheets.get(&name).cloned().unwrap_or_default(),
            name,
        })
        .collect())
}
