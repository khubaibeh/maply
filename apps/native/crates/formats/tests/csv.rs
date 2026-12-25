use mappd_formats::csv::{
    FormulaGuard, MappingRow, MappingStatus, csv_file, encode_cell, encode_rows, mapping_csv,
    names_csv, to_tsv,
};

fn holders(key: &str) -> Vec<String> {
    match key {
        "door_1" => vec!["door_1".into()],
        "wall" => vec!["wall".into(), "wall".into()],
        _ => Vec::new(),
    }
}

fn binding(key: &str) -> MappingRow {
    let holders = holders(key);
    let status = match holders.len() {
        0 => MappingStatus::Missing,
        1 => MappingStatus::Bound,
        _ => MappingStatus::Conflict,
    };
    MappingRow { status, holders }
}

#[test]
fn writes_a_mapping_csv_with_guarded_formulas() {
    let headers = ["name", "note"];
    let rows = [["door_1", "=1+1"], ["wall", "a,b"], ["gate", "-5"]];
    assert_eq!(
        mapping_csv(&headers, &rows, binding),
        "\u{feff}name,note,Status,Elements\r\ndoor_1,'=1+1,Bound,door_1\r\nwall,\"a,b\",Conflict,wall;wall\r\ngate,'-5,Missing,\r\n"
    );
}

#[test]
fn pads_short_rows_and_drops_extra_cells() {
    let headers = ["name", "note"];
    let rows: [&[&str]; 3] = [&["wall"], &["door_1", "x", "extra"], &[]];
    assert_eq!(
        mapping_csv(&headers, &rows, binding),
        "\u{feff}name,note,Status,Elements\r\nwall,,Conflict,wall;wall\r\ndoor_1,x,Bound,door_1\r\n,,Missing,\r\n"
    );
}

#[test]
fn writes_a_names_csv() {
    assert_eq!(
        names_csv(["a", "@b", "c\"d"]),
        "\u{feff}name\r\na\r\n'@b\r\n\"c\"\"d\"\r\n"
    );
    assert_eq!(names_csv(Vec::<String>::new()), "\u{feff}name\r\n");
}

#[test]
fn quotes_and_guards_cells() {
    assert_eq!(encode_cell("plain", ',', FormulaGuard::Off), "plain");
    assert_eq!(encode_cell("=1", ',', FormulaGuard::Off), "=1");
    assert_eq!(encode_cell("=1", ',', FormulaGuard::On), "'=1");
    assert_eq!(encode_cell("+1", ',', FormulaGuard::On), "'+1");
    assert_eq!(encode_cell("@x", ',', FormulaGuard::On), "'@x");
    assert_eq!(encode_cell("\tx", ',', FormulaGuard::On), "'\tx");
    assert_eq!(encode_cell("\rx", ',', FormulaGuard::On), "\"'\rx\"");
    assert_eq!(encode_cell("a\nb", ',', FormulaGuard::Off), "\"a\nb\"");
    assert_eq!(encode_cell("a;b", ';', FormulaGuard::Off), "\"a;b\"");
    assert_eq!(encode_cell("a;b", ',', FormulaGuard::Off), "a;b");
    assert_eq!(
        encode_cell("say \"hi\"", ',', FormulaGuard::Off),
        "\"say \"\"hi\"\"\""
    );
    assert_eq!(encode_cell("", ',', FormulaGuard::On), "");
}

#[test]
fn joins_rows() {
    let rows = [vec!["a", "b\tc"], vec!["=d", ""]];
    assert_eq!(to_tsv(&rows), "a\t\"b\tc\"\n=d\t");
    assert_eq!(
        encode_rows(&rows, ',', FormulaGuard::On, "\r\n"),
        "a,b\tc\r\n'=d,"
    );
    assert_eq!(csv_file(&rows), "\u{feff}a,b\tc\r\n'=d,\r\n");
    assert_eq!(csv_file(&Vec::<Vec<String>>::new()), "\u{feff}\r\n");
}
