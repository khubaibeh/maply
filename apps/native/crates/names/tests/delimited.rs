use mappd_names::delimited::{
    DelimitedProblem, Delimiter, FormulaGuard, LineEnd, TableLimits, csv_file, detect_delimiter,
    encode_cell, encode_rows, from_tsv, parse_delimited, read_table, square_rows, to_tsv,
};

fn rows(values: &[&[&str]]) -> Vec<Vec<String>> {
    values
        .iter()
        .map(|row| row.iter().map(|value| (*value).to_owned()).collect())
        .collect()
}

#[test]
fn reads_quotes_doubled_quotes_line_breaks_in_cells_a_bom_and_ragged_rows() {
    assert_eq!(
        parse_delimited(
            "\u{feff}name,label\r\n\"a,1\",\"say \"\"hi\"\"\"\n\"two\r\nlines\"\nlast",
            Delimiter::Comma
        ),
        Ok(rows(&[
            &["name", "label"],
            &["a,1", "say \"hi\""],
            &["two\nlines", ""],
            &["last", ""]
        ]))
    );
    assert_eq!(
        parse_delimited("a,b\n", Delimiter::Comma),
        Ok(rows(&[&["a", "b"]]))
    );
    assert_eq!(parse_delimited("", Delimiter::Comma), Ok(rows(&[])));
    assert_eq!(
        parse_delimited("a,\"\"", Delimiter::Comma),
        Ok(rows(&[&["a", ""]]))
    );
}

#[test]
fn writes_cells_that_round_trip_and_guards_formulas_on_request() {
    let table = rows(&[
        &["name", "note"],
        &["a,b", "say \"hi\""],
        &["two\nlines", "=1+1"],
    ]);
    let text = encode_rows(&table, Delimiter::Comma, FormulaGuard::Off, LineEnd::Lf);
    assert_eq!(parse_delimited(&text, Delimiter::Comma), Ok(table));
    assert_eq!(
        encode_cell("=SUM(A1)", Delimiter::Comma, FormulaGuard::On),
        "'=SUM(A1)"
    );
    assert_eq!(encode_cell("+1", Delimiter::Comma, FormulaGuard::On), "'+1");
    assert_eq!(encode_cell("-1", Delimiter::Comma, FormulaGuard::On), "'-1");
    assert_eq!(encode_cell("@x", Delimiter::Comma, FormulaGuard::On), "'@x");
    assert_eq!(
        encode_cell("plain", Delimiter::Comma, FormulaGuard::On),
        "plain"
    );
    assert_eq!(encode_cell("=x", Delimiter::Comma, FormulaGuard::Off), "=x");
    assert_eq!(
        encode_rows(
            &[["a"], ["b"]],
            Delimiter::Comma,
            FormulaGuard::Off,
            LineEnd::CrLf
        ),
        "a\r\nb"
    );
}

#[test]
fn reads_an_open_quote_at_the_end_as_text() {
    assert_eq!(
        parse_delimited("a,\"b,c\nd", Delimiter::Comma),
        Ok(rows(&[&["a", "\"b", "c"], &["d", "", ""]]))
    );
    assert_eq!(
        parse_delimited("\"a\"b,\"c\"\"", Delimiter::Comma),
        Ok(rows(&[&["ab", "\"c\"\""]]))
    );
    assert_eq!(
        parse_delimited("x\r\ry", Delimiter::Comma),
        Ok(rows(&[&["x"], &[""], &["y"]]))
    );
    assert_eq!(
        parse_delimited("\"a\rb\"", Delimiter::Comma),
        Ok(rows(&[&["a\nb"]]))
    );
    assert_eq!(
        parse_delimited("é;ü", Delimiter::Semicolon),
        Ok(rows(&[&["é", "ü"]]))
    );
}

#[test]
fn refuses_rows_past_the_grid_limits() {
    let wide = vec!["a"; 51].join(",");
    assert_eq!(
        parse_delimited(&wide, Delimiter::Comma).err(),
        Some(DelimitedProblem::Columns)
    );
    let tall = "a,b\n".repeat(500_001);
    assert_eq!(
        parse_delimited(&tall, Delimiter::Comma).err(),
        Some(DelimitedProblem::Cells)
    );
    let ragged = format!("{}\n{}", vec!["a"; 50].join(","), "a\n".repeat(20_000));
    assert_eq!(
        parse_delimited(&ragged, Delimiter::Comma).err(),
        Some(DelimitedProblem::Cells)
    );
}

#[test]
fn detects_the_delimiter_from_the_first_records() {
    assert_eq!(detect_delimiter("a;b;c\n1;2;3"), Delimiter::Semicolon);
    assert_eq!(detect_delimiter("a\tb\n1\t2"), Delimiter::Tab);
    assert_eq!(detect_delimiter("plain"), Delimiter::Comma);
    assert_eq!(detect_delimiter(""), Delimiter::Comma);
    assert_eq!(
        detect_delimiter("\u{feff}\"a;b\",c\n\"x;y\",z"),
        Delimiter::Comma
    );
    assert_eq!(detect_delimiter("a,b;c;d\ne,f;g;h"), Delimiter::Semicolon);
    assert_eq!(detect_delimiter("a,b\n\n\nc;d\ne;f"), Delimiter::Semicolon);
}

#[test]
fn reads_a_table_within_limits_and_counts_cut_cells() {
    let limits = TableLimits {
        rows: 2,
        columns: 2,
    };
    let table = read_table("a,b,c,\nd,,e\nf,g\n,,\n", Delimiter::Comma, limits);
    assert_eq!(table.rows, rows(&[&["a", "b"], &["d", ""]]));
    assert_eq!(table.cut, 4);
    let squared = read_table(
        "a,,\n,\n\n",
        Delimiter::Comma,
        TableLimits {
            rows: 10,
            columns: 10,
        },
    );
    assert_eq!(squared.rows, rows(&[&["a"]]));
    assert_eq!(squared.cut, 0);
}

#[test]
fn squares_rows_like_the_web() {
    let mut table = rows(&[&["a", "", ""], &["b", "c"], &["", ""], &[]]);
    square_rows(&mut table);
    assert_eq!(table, rows(&[&["a", ""], &["b", "c"]]));
    let mut blank = rows(&[&["", ""], &[""]]);
    square_rows(&mut blank);
    assert!(blank.is_empty());
}

#[test]
fn copies_tsv_and_writes_csv_files() {
    let table = rows(&[&["a", "b\tc"], &["=1", ""]]);
    let text = to_tsv(&table);
    assert_eq!(text, "a\t\"b\tc\"\n=1\t");
    assert_eq!(from_tsv(&format!("{text}\r\n")), table);
    assert_eq!(from_tsv("x\ty\n"), rows(&[&["x", "y"]]));
    let wide = vec!["a"; 51].join("\t");
    assert_eq!(
        from_tsv(&format!("{wide}\rb")),
        vec![vec!["a".to_owned(); 51], vec!["b".to_owned()]]
    );
    assert_eq!(
        csv_file(&rows(&[&["name", "=x"], &["a", "b"]])),
        "\u{feff}name,'=x\r\na,b\r\n"
    );
}

#[test]
fn quotes_and_guards_single_cells() {
    let on = |value| encode_cell(value, Delimiter::Comma, FormulaGuard::On);
    let off = |value| encode_cell(value, Delimiter::Comma, FormulaGuard::Off);
    assert_eq!(on("\tx"), "'\tx");
    assert_eq!(on("\rx"), "\"'\rx\"");
    assert_eq!(on(""), "");
    assert_eq!(off("a\nb"), "\"a\nb\"");
    assert_eq!(off("say \"hi\""), "\"say \"\"hi\"\"\"");
    assert_eq!(
        encode_cell("a;b", Delimiter::Semicolon, FormulaGuard::Off),
        "\"a;b\""
    );
    assert_eq!(off("a;b"), "a;b");
}

#[test]
fn joins_rows_and_writes_an_empty_csv_file() {
    let table = rows(&[&["a", "b\tc"], &["=d", ""]]);
    assert_eq!(
        encode_rows(&table, Delimiter::Comma, FormulaGuard::On, LineEnd::CrLf),
        "a,b\tc\r\n'=d,"
    );
    assert_eq!(csv_file(&table), "\u{feff}a,b\tc\r\n'=d,\r\n");
    assert_eq!(csv_file(&Vec::<Vec<String>>::new()), "\u{feff}\r\n");
}
