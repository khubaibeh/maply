use mappd_projects_dialog::rows::{
    Row, ago, match_projects, project_count, rows_of, shape_count, with_live_name,
};

use crate::support::{id, summary};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const DAY: i64 = 24 * HOUR;

fn names(rows: &[Row]) -> Vec<&str> {
    rows.iter().map(|row| row.name.as_str()).collect()
}

#[test]
fn rows_sort_newest_first_and_mark_the_current_project() {
    let rows = rows_of(
        vec![
            summary("p_a", "Old", 10, 1),
            summary("p_b", "New", 30, 2),
            summary("p_c", "Mid", 20, 3),
        ],
        Some(&id("p_c")),
    );
    assert_eq!(names(&rows), ["New", "Mid", "Old"]);
    assert_eq!(
        rows.iter().map(|row| row.current).collect::<Vec<_>>(),
        [false, true, false]
    );
}

#[test]
fn the_live_name_replaces_the_saved_name_of_the_current_project() {
    let rows = rows_of(
        vec![
            summary("p_a", "Saved", 10, 1),
            summary("p_b", "Other", 5, 1),
        ],
        Some(&id("p_a")),
    );
    let project = id("p_a");
    let live = with_live_name(&rows, Some((&project, "Live")));
    assert_eq!(names(&live), ["Live", "Other"]);
}

#[test]
fn search_ignores_case_and_outer_spaces() {
    let rows = rows_of(
        vec![
            summary("p_a", "Harbor map", 2, 1),
            summary("p_b", "Town", 1, 1),
        ],
        None,
    );
    assert_eq!(
        names(&match_projects(rows.clone(), "  HARB ")),
        ["Harbor map"]
    );
    assert_eq!(names(&match_projects(rows.clone(), "   ")).len(), 2);
    assert!(match_projects(rows, "zzz").is_empty());
}

#[test]
fn counts_read_as_plain_text() {
    assert_eq!(project_count(1, 1), "1 project");
    assert_eq!(project_count(3, 3), "3 projects");
    assert_eq!(project_count(2, 1200), "2 of 1,200 projects");
    assert_eq!(shape_count(0), "0 shapes");
    assert_eq!(shape_count(1), "1 shape");
    assert_eq!(shape_count(50_000), "50,000 shapes");
}

#[test]
fn ago_steps_from_seconds_to_a_date() {
    let now = 40 * DAY;
    assert_eq!(ago(now - 59_000, now, 0), "just now");
    assert_eq!(ago(now + 5_000, now, 0), "just now");
    assert_eq!(ago(now - 5 * MIN, now, 0), "5 min ago");
    assert_eq!(ago(now - 3 * HOUR, now, 0), "3 h ago");
    assert_eq!(ago(0, now, 0), "Jan 1");
    assert_eq!(ago(0, now, -HOUR), "Dec 31");
    assert_eq!(ago(59 * DAY, 90 * DAY, 0), "Mar 1");
}
