use mappd_formats::zip::{ZipInput, ZipMethod, write_zip};
use mappd_model::engine::PAYLOAD_BYTES;
use mappd_transfer::open::{OpenedFile, open_file};
use mappd_transfer::project::{ProjectFailure, ProjectFileError};
use mappd_transfer::shape::{KeepModes, ShapeTooBig};
use mappd_transfer::svg_import::{SvgFailure, SvgImportError};
use mappd_transfer::text::{TransferError, missing_images_text, transfer_text};

fn opened(name: &str, bytes: &[u8]) -> String {
    let error = open_file(
        &OpenedFile {
            name,
            mime: "",
            bytes,
        },
        |_| false,
        &KeepModes,
    )
    .expect_err("fails");
    transfer_text(&error.into())
}

fn too_big(bytes: usize) -> String {
    transfer_text(&TransferError::ShapeTooBig(ShapeTooBig {
        name: "rect_1".into(),
        bytes,
        limit: PAYLOAD_BYTES,
    }))
}

#[test]
fn words_each_project_failure() {
    let cases = [
        (
            ProjectFailure::NotProject,
            "This file is not a mappd project.",
        ),
        (
            ProjectFailure::Newer,
            "This file comes from a newer version of mappd. Update mappd to open it.",
        ),
        (
            ProjectFailure::Broken,
            "This file is damaged, so mappd can't open it.",
        ),
        (ProjectFailure::TooBig, "This file is too big to open."),
    ];
    for (reason, text) in cases {
        let error = ProjectFileError {
            reason,
            detail: String::new(),
        };
        assert_eq!(transfer_text(&error.into()), text);
    }
}

#[test]
fn words_each_svg_failure() {
    let cases = [
        (SvgFailure::Foreign, "This SVG was not exported from mappd."),
        (
            SvgFailure::Changed,
            "This SVG changed after export, so mappd can't read it.",
        ),
        (
            SvgFailure::Newer,
            "This SVG comes from a newer version of mappd. Update mappd to open it.",
        ),
        (SvgFailure::TooBig, "This SVG is too big to open."),
    ];
    for (reason, text) in cases {
        let error = SvgImportError {
            reason,
            detail: String::new(),
        };
        assert_eq!(transfer_text(&error.into()), text);
    }
}

#[test]
fn words_failures_from_opened_files() {
    assert_eq!(
        opened("plan.mappd", b"not a zip"),
        "This file is not a mappd project."
    );
    assert_eq!(
        opened("plan.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"),
        "This SVG was not exported from mappd."
    );
}

#[test]
fn words_an_export_that_does_not_fit_one_zip() {
    let names: Vec<String> = (0..0x1_0000).map(|i| format!("{i}")).collect();
    let inputs: Vec<ZipInput<'_>> = names
        .iter()
        .map(|name| ZipInput {
            name,
            data: b"",
            method: ZipMethod::Store,
        })
        .collect();
    let error = write_zip(&inputs).expect_err("too many entries");
    assert_eq!(
        transfer_text(&error.into()),
        "Export failed. The project is too big for one file."
    );
}

#[test]
fn words_an_oversized_shape_in_megabytes_like_the_web() {
    assert_eq!(
        too_big(33_554_433),
        "“rect_1” holds 32 MB. The limit for one shape is 32 MB."
    );
    let cases = [
        (0, "0"),
        (1, "0"),
        (52_428, "0"),
        (52_429, "0.1"),
        (262_144, "0.3"),
        (786_432, "0.8"),
        (1_048_576, "1"),
        (1_101_004, "1"),
        (1_153_434, "1.1"),
        (1_572_864, "1.5"),
        (5_242_880_000, "5,000"),
        (1_099_511_627_776, "1,048,576"),
    ];
    for (bytes, megabytes) in cases {
        assert_eq!(
            too_big(bytes),
            format!("“rect_1” holds {megabytes} MB. The limit for one shape is 32 MB."),
            "{bytes}"
        );
    }
}

#[test]
fn lists_three_missing_images_and_counts_the_rest() {
    assert_eq!(missing_images_text::<&str>(&[]), None);
    assert_eq!(
        missing_images_text(&["a"]).as_deref(),
        Some("No image data for “a”. They show as grey boxes.")
    );
    assert_eq!(
        missing_images_text(&["a", "b", "c"]).as_deref(),
        Some("No image data for “a”, “b”, “c”. They show as grey boxes.")
    );
    assert_eq!(
        missing_images_text(&["a", "b", "c", "d"]).as_deref(),
        Some("No image data for “a”, “b”, “c” and 1 more. They show as grey boxes.")
    );
    let many: Vec<String> = (0..1_237).map(|i| format!("photo_{i}")).collect();
    assert_eq!(
        missing_images_text(&many).as_deref(),
        Some(
            "No image data for “photo_0”, “photo_1”, “photo_2” and 1,234 more. They show as grey boxes."
        )
    );
}
