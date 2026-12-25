use mappd_store::catalog::ProjectSummary;
use mappd_store::ids::ProjectId;
use mappd_workspace::notice::grouped;

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub project: ProjectId,
    pub name: String,
    pub saved_at: i64,
    pub count: u64,
    pub current: bool,
}

pub fn rows_of(list: Vec<ProjectSummary>, current: Option<&ProjectId>) -> Vec<Row> {
    let mut rows: Vec<Row> = list
        .into_iter()
        .map(|entry| Row {
            current: current == Some(&entry.project),
            project: entry.project,
            name: entry.name,
            saved_at: entry.saved_at,
            count: entry.count,
        })
        .collect();
    rows.sort_by_key(|row| std::cmp::Reverse(row.saved_at));
    rows
}

pub fn with_live_name(rows: &[Row], current: Option<(&ProjectId, &str)>) -> Vec<Row> {
    rows.iter()
        .map(|row| match current {
            Some((project, name)) if row.project == *project && row.name != name => Row {
                name: name.to_owned(),
                ..row.clone()
            },
            _ => row.clone(),
        })
        .collect()
}

pub fn match_projects(rows: Vec<Row>, search: &str) -> Vec<Row> {
    let needle = search.trim().to_lowercase();
    if needle.is_empty() {
        return rows;
    }
    rows.into_iter()
        .filter(|row| row.name.to_lowercase().contains(&needle))
        .collect()
}

pub fn project_count(shown: usize, total: usize) -> String {
    let noun = if total == 1 { "project" } else { "projects" };
    if shown == total {
        format!("{} {noun}", grouped(total))
    } else {
        format!("{} of {} {noun}", grouped(shown), grouped(total))
    }
}

pub fn shape_count(count: u64) -> String {
    match count {
        1 => "1 shape".to_owned(),
        _ => format!("{} shapes", grouped(count as usize)),
    }
}

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

fn round_div(value: i64, by: i64) -> i64 {
    (value as f64 / by as f64).round() as i64
}

fn month_day(days: i64) -> (usize, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (month as usize - 1, day)
}

pub fn ago(at_ms: i64, now_ms: i64, offset_ms: i64) -> String {
    let seconds = round_div(now_ms - at_ms, 1000).max(0);
    if seconds < 60 {
        return "just now".to_owned();
    }
    let minutes = round_div(seconds, 60);
    if minutes < 60 {
        return format!("{minutes} min ago");
    }
    let hours = round_div(minutes, 60);
    if hours < 24 {
        return format!("{hours} h ago");
    }
    let (month, day) = month_day((at_ms + offset_ms).div_euclid(86_400_000));
    format!("{} {day}", MONTHS[month])
}
