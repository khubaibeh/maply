use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::time::{SystemTime, UNIX_EPOCH};

use mappd_engine::engine::{Engine, Ids, Options};
use mappd_model::engine::{Engine as Contract, EngineMode};
use mappd_transfer::project::parse_project;
use mappd_transfer::shape::KeepModes;
use mappd_workspace::install::{camera_view, install};

pub const SAMPLE: &[u8] = include_bytes!("../../../fixtures/sample.mappd");
pub const SCENE_IDS: &str = "s";
pub const UNBUILT: &str = "Not available yet";

pub fn empty(base: &str) -> Engine {
    Engine::new(Options {
        ids: Ids::new(base),
    })
}

pub fn sample() -> Engine {
    let mut engine = empty(SCENE_IDS);
    match parse_project(SAMPLE, |_| false, &KeepModes) {
        Ok(parsed) => {
            if let Err(error) =
                install(&mut engine, parsed.document, parsed.camera.map(camera_view))
            {
                eprintln!("mappd: the sample did not install: {}", error.detail);
            }
        }
        Err(error) => eprintln!("mappd: the sample did not parse: {error}"),
    }
    engine.set_mode(EngineMode::Ready);
    engine
}

pub fn id_base() -> String {
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u128(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos()),
    );
    let mut seed = hasher.finish();
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut base = String::with_capacity(6);
    for _ in 0..6 {
        base.push(char::from(digits[(seed % 36) as usize]));
        seed /= 36;
    }
    base
}
