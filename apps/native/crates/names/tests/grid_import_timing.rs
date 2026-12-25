use std::collections::HashSet;
use std::time::{Duration, Instant};

use mappd_names::delimited::{Delimiter, TableLimits, read_table};
use mappd_names::grid::{MAX_CELLS, MAX_COLUMNS, NameGrid};
use mappd_names::import::{
    FirstRow, guess_first_row, guess_key_column, incoming_grid, key_stats, merge_grid,
};

fn timed<T>(label: &str, run: impl FnOnce() -> T) -> (T, Duration) {
    let start = Instant::now();
    let out = run();
    let spent = start.elapsed();
    println!("{label}: {:.1} ms", spent.as_secs_f64() * 1000.0);
    (out, spent)
}

#[test]
fn reads_plans_and_merges_100k_rows_of_5_columns() {
    let mut lines = vec!["floor;code;label;area;note".to_owned()];
    lines.extend((0..100_000).map(|i| format!("{};rect_{i};\"Room {i}\";{},5;x", i % 9, i % 50)));
    let text = lines.join("\r\n");
    let names: HashSet<String> = (0..50_000).map(|i| format!("rect_{}", i * 2)).collect();
    let is_name = |key: &str| names.contains(key);
    let (rows, read) = timed("read 100k rows", || {
        read_table(
            &text,
            Delimiter::Semicolon,
            TableLimits {
                rows: MAX_CELLS + 1,
                columns: MAX_COLUMNS,
            },
        )
        .rows
    });
    let (key_col, guess) = timed("guess header and key", || {
        guess_key_column(&rows, guess_first_row(&rows), is_name)
    });
    assert_eq!(key_col, 1);
    let incoming = incoming_grid(&rows, FirstRow::Header, key_col);
    let current = NameGrid {
        headers: vec!["name".to_owned(), "Floor".to_owned()],
        rows: (0..50_000)
            .map(|i| vec![format!("rect_{}", i * 3), "0".to_owned()])
            .collect(),
    };
    let (added, plan) = timed("stats and merge", || {
        key_stats(&incoming, is_name);
        merge_grid(&current, &incoming).added
    });
    assert_eq!(added, 100_000 - 100_000_usize.div_ceil(3));
    let scale = if cfg!(debug_assertions) { 8 } else { 1 };
    assert!(read < Duration::from_millis(200) * scale);
    assert!(guess < Duration::from_millis(100) * scale);
    assert!(plan < Duration::from_millis(300) * scale);
}
