use mappd_transfer::open::{OpenError, OpenedFile, is_project_name, is_svg_file, open_file};
use mappd_transfer::project::ProjectFailure;
use mappd_transfer::shape::KeepModes;
use mappd_transfer::svg_import::SvgFailure;

use crate::common::{data, text};

#[test]
fn knows_project_and_svg_names() {
    assert!(is_project_name("plan.MAPPD"));
    assert!(!is_project_name("plan.mappd.zip"));
    assert!(is_svg_file("plan.SVG", ""));
    assert!(is_svg_file("plan", "image/svg+xml"));
    assert!(!is_svg_file("plan.mappd", "application/zip"));
}

#[test]
fn opens_a_project_or_an_svg_into_one_shape() {
    let bytes = data("project.mappd");
    let project = open_file(
        &OpenedFile {
            name: "plan.mappd",
            mime: "",
            bytes: &bytes,
        },
        |_| false,
        &KeepModes,
    )
    .expect("opens");
    assert_eq!(project.document.name, "Plan B");
    assert!(project.camera.is_some());
    let svg = text("svg-five.svg");
    let opened = open_file(
        &OpenedFile {
            name: "plan.svg",
            mime: "",
            bytes: svg.as_bytes(),
        },
        |_| false,
        &KeepModes,
    )
    .expect("opens");
    assert_eq!(opened.document.grid.headers, vec!["name".to_owned()]);
    assert!(opened.document.grid.rows.is_empty());
    assert_eq!(opened.camera, None);
    assert_eq!((opened.named, opened.grid_notices.len()), (0, 0));
    let ids: Vec<&str> = opened
        .document
        .elements
        .iter()
        .map(|element| element.id.0.as_str())
        .collect();
    assert_eq!(ids, ["e0", "e1", "e2", "e3", "e4"]);
}

#[test]
fn routes_errors_by_file_kind() {
    let as_project = open_file(
        &OpenedFile {
            name: "x.mappd",
            mime: "",
            bytes: b"<svg/>",
        },
        |_| false,
        &KeepModes,
    );
    assert!(
        matches!(as_project, Err(OpenError::Project(mappd_transfer::project::ProjectReadError::File(error))) if error.reason == ProjectFailure::NotProject)
    );
    let as_svg = open_file(
        &OpenedFile {
            name: "x.svg",
            mime: "",
            bytes: b"<svg/>",
        },
        |_| false,
        &KeepModes,
    );
    assert!(
        matches!(as_svg, Err(OpenError::Svg(mappd_transfer::svg_import::SvgReadError::Svg(error))) if error.reason == SvgFailure::Foreign)
    );
}
