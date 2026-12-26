use mappd_model::doc::{Canvas, Document, Frame, NameGrid, ShapeKind};
use mappd_transfer::project::parse_project;
use mappd_transfer::save::{
    PROJECT_FILTER, SAVE_FAILED, project_file_name, save_project, saved_notice, saved_text,
};
use mappd_transfer::shape::KeepModes;

use crate::common::{elements, shapes_of, text};

fn document() -> Document {
    Document {
        name: "Plan B".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, 800.0, 600.0),
            color: "#fafafa".parse().expect("paint"),
        },
        grid: NameGrid {
            headers: vec!["name".to_owned()],
            rows: Vec::new(),
        },
        elements: elements(shapes_of(&text("project.jsonl"))),
    }
}

fn image_names(document: &Document) -> Vec<String> {
    document
        .elements
        .iter()
        .filter(|element| element.shape.kind() == ShapeKind::Image)
        .map(|element| element.shape.base().name.clone())
        .collect()
}

#[test]
fn the_file_name_comes_from_the_project_name() {
    assert_eq!(project_file_name("Plan B"), "Plan_B.mappd");
    assert_eq!(project_file_name("  "), "mappd-project.mappd");
    assert_eq!(PROJECT_FILTER.mime, "application/zip");
    assert_eq!(PROJECT_FILTER.extension, ".mappd");
}

#[test]
fn the_notice_names_the_file_and_the_images_without_data() {
    assert_eq!(saved_text("Plan_B.mappd"), "Saved “Plan_B.mappd”.");
    assert_eq!(saved_notice::<&str>("a.mappd", &[]), "Saved “a.mappd”.");
    assert_eq!(
        saved_notice("a.mappd", &["logo"]),
        "Saved “a.mappd”. No image data for “logo”. They show as grey boxes."
    );
}

#[test]
fn a_saved_project_reads_back_and_reports_the_missing_images() {
    let document = document();
    let mut saved = Vec::new();
    let notice = save_project(
        &document,
        None,
        "Plan_B.mappd",
        |_| None,
        |bytes| {
            saved = bytes.to_vec();
            Ok::<(), ()>(())
        },
    )
    .expect("saves");
    assert_eq!(
        notice,
        saved_notice("Plan_B.mappd", &image_names(&document))
    );
    let parsed = parse_project(&saved, |_| false, &KeepModes).expect("reads");
    assert_eq!(parsed.document.name, "Plan B");
    assert_eq!(parsed.document.elements.len(), document.elements.len());
}

#[test]
fn a_failed_write_keeps_the_work_and_says_so() {
    let empty = Document {
        elements: Vec::new(),
        ..document()
    };
    let notice = save_project(&empty, None, "Plan_B.mappd", |_| None, |_| Err(()));
    assert_eq!(notice, Err(SAVE_FAILED.to_owned()));
    assert_eq!(SAVE_FAILED, "Save failed. Your work is still here.");
}
