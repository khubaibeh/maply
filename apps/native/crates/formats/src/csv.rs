#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FormulaGuard {
    Off,
    On,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MappingStatus {
    Missing,
    Bound,
    Conflict,
}

impl MappingStatus {
    pub fn word(self) -> &'static str {
        match self {
            MappingStatus::Missing => "Missing",
            MappingStatus::Bound => "Bound",
            MappingStatus::Conflict => "Conflict",
        }
    }
}

pub struct MappingRow {
    pub status: MappingStatus,
    pub holders: Vec<String>,
}

fn starts_formula(value: &str) -> bool {
    value.starts_with(['=', '+', '-', '@', '\t', '\r'])
}

pub fn encode_cell(value: &str, delimiter: char, guard: FormulaGuard) -> String {
    let safe = match guard {
        FormulaGuard::On if starts_formula(value) => format!("'{value}"),
        _ => value.to_string(),
    };
    if safe.contains([delimiter, '"', '\n', '\r']) {
        format!("\"{}\"", safe.replace('"', "\"\""))
    } else {
        safe
    }
}

pub fn encode_rows<R: AsRef<[S]>, S: AsRef<str>>(
    rows: &[R],
    delimiter: char,
    guard: FormulaGuard,
    end: &str,
) -> String {
    let separator = delimiter.to_string();
    rows.iter()
        .map(|row| {
            row.as_ref()
                .iter()
                .map(|value| encode_cell(value.as_ref(), delimiter, guard))
                .collect::<Vec<_>>()
                .join(&separator)
        })
        .collect::<Vec<_>>()
        .join(end)
}

pub fn to_tsv<R: AsRef<[S]>, S: AsRef<str>>(rows: &[R]) -> String {
    encode_rows(rows, '\t', FormulaGuard::Off, "\n")
}

pub fn csv_file<R: AsRef<[S]>, S: AsRef<str>>(rows: &[R]) -> String {
    format!(
        "\u{feff}{}\r\n",
        encode_rows(rows, ',', FormulaGuard::On, "\r\n")
    )
}

pub fn mapping_csv<R: AsRef<[S]>, S: AsRef<str>>(
    headers: &[S],
    rows: &[R],
    binding: impl Fn(&str) -> MappingRow,
) -> String {
    let width = headers.len();
    let mut table: Vec<Vec<String>> = Vec::with_capacity(rows.len() + 1);
    let mut head: Vec<String> = headers
        .iter()
        .map(|header| header.as_ref().to_string())
        .collect();
    head.push("Status".into());
    head.push("Elements".into());
    table.push(head);
    for row in rows {
        let row = row.as_ref();
        let key = row.first().map_or("", AsRef::as_ref);
        let found = binding(key);
        let mut out: Vec<String> = (0..width)
            .map(|col| row.get(col).map_or("", AsRef::as_ref).to_string())
            .collect();
        out.push(found.status.word().into());
        out.push(found.holders.join(";"));
        table.push(out);
    }
    csv_file(&table)
}

pub fn names_csv<S: AsRef<str>>(names: impl IntoIterator<Item = S>) -> String {
    let mut table: Vec<Vec<String>> = vec![vec!["name".into()]];
    table.extend(
        names
            .into_iter()
            .map(|name| vec![name.as_ref().to_string()]),
    );
    csv_file(&table)
}
