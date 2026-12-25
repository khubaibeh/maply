use mappd_names::delimited::csv_file;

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
