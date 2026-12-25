use mappd_names::names::{IssueLevel, NameIssue, NameIssues, clean_name};

const KNOWN: [NameIssue; 7] = [
    NameIssue::Empty,
    NameIssue::Spaces,
    NameIssue::Reserved,
    NameIssue::Duplicate,
    NameIssue::StartsWithNumber,
    NameIssue::StartsWithHyphen,
    NameIssue::InvalidSymbols,
];

fn parse(key: &str) -> Option<NameIssue> {
    KNOWN.into_iter().find(|issue| issue.key() == key)
}

pub fn issue_text(issue: NameIssue) -> &'static str {
    match issue {
        NameIssue::Empty => "Name is empty",
        NameIssue::Spaces => "Name has spaces",
        NameIssue::Reserved => "Names that start with mappd- are kept for the app",
        NameIssue::Duplicate => "Another element has this name",
        NameIssue::StartsWithNumber => "Tip: some tools skip ids that start with a number",
        NameIssue::StartsWithHyphen => "Tip: some tools skip ids that start with a hyphen",
        NameIssue::InvalidSymbols => {
            "Tip: symbols other than letters, digits, _ and - can trip up some tools"
        }
    }
}

pub fn describe<S: AsRef<str>>(issues: &[S]) -> String {
    issues
        .iter()
        .map(|issue| {
            let key = issue.as_ref();
            match parse(key) {
                Some(known) => issue_text(known).to_owned(),
                None => key.to_owned(),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Split {
    pub errors: Vec<String>,
    pub notes: Vec<String>,
}

pub fn split(issues: &[String]) -> Split {
    let mut out = Split::default();
    for issue in issues {
        let note = parse(issue).is_some_and(|i| i.level() == IssueLevel::Note);
        match note {
            true => out.notes.push(issue.clone()),
            false => out.errors.push(issue.clone()),
        }
    }
    out
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DraftCheck {
    pub invalid: bool,
    pub issues: Vec<String>,
    pub suggestion: Option<String>,
    pub tip: Option<String>,
}

pub fn check_draft(draft: &str, suggestion: Option<String>) -> DraftCheck {
    let clean = clean_name(draft);
    let own = match clean.is_empty() {
        true => NameIssues::NONE,
        false => NameIssues::of(&clean),
    };
    let suggestion = suggestion.filter(|_| !clean.is_empty());
    let invalid = own.has_error() || suggestion.is_some();
    let all = match suggestion.is_some() && !own.has_error() {
        true => own.with_duplicate(),
        false => own,
    };
    let issues: Vec<String> = all.iter().map(|i| i.key().to_owned()).collect();
    let tip = match (issues.is_empty(), &suggestion) {
        (true, _) => None,
        (false, None) => Some(describe(&issues)),
        (false, Some(name)) => Some(format!("{}\nSuggested: {name}", describe(&issues))),
    };
    DraftCheck {
        invalid,
        issues,
        suggestion,
        tip,
    }
}
