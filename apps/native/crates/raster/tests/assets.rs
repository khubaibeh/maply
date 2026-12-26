use std::time::Duration;

use mappd_raster::{ASSET_RETRY, AssetFeed, AssetId, AssetProblem, Image, ImageError, Settled};

#[test]
fn drops_a_load_that_lands_after_forget_and_loads_again() {
    let mut feed = AssetFeed::new();
    let a = AssetId::new("a");
    let first = feed.sync([&a], Duration::ZERO);
    assert_eq!(first.len(), 1);
    feed.forget();
    let second = feed.sync([&a], Duration::ZERO);
    assert_eq!(second.len(), 1);
    let stale = first.into_iter().next().expect("first load");
    assert_eq!(feed.settle(stale, Ok(()), Duration::ZERO), Settled::Quiet);
    let fresh = second.into_iter().next().expect("second load");
    assert_eq!(
        feed.settle(fresh, Ok(()), Duration::ZERO),
        Settled::Deliver(a.clone())
    );
    assert!(feed.sync([&a], Duration::ZERO).is_empty());
}

#[test]
fn reports_a_failure_once_and_retries_after_the_wait() {
    let mut feed = AssetFeed::new();
    let a = AssetId::new("a");
    let load = feed.sync([&a], Duration::ZERO).remove(0);
    assert_eq!(
        feed.settle(load, Err(AssetProblem::Missing), Duration::ZERO),
        Settled::Report(a.clone(), AssetProblem::Missing)
    );
    assert!(
        feed.sync([&a], ASSET_RETRY - Duration::from_millis(1))
            .is_empty()
    );
    let again = feed.sync([&a], ASSET_RETRY).remove(0);
    assert_eq!(
        feed.settle(again, Err(AssetProblem::Missing), ASSET_RETRY),
        Settled::Quiet
    );
}

#[test]
fn checks_image_byte_length() {
    assert_eq!(
        Image::from_rgba(2, 2, &[0; 15]).unwrap_err(),
        ImageError::WrongLength {
            expected: 16,
            actual: 15
        }
    );
    assert_eq!(Image::from_rgba(0, 0, &[]).unwrap_err(), ImageError::Empty);
}
