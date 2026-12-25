use std::env;
use std::fs;
use std::path::{Path, PathBuf};

const DLL: &str = "sqlite3.dll";
const LIB_DIR: &str = "SQLITE3_LIB_DIR";

fn main() {
    println!("cargo:rerun-if-env-changed={LIB_DIR}");
    if env::var_os("CARGO_CFG_WINDOWS").is_none() {
        return;
    }
    let Some(dir) = env::var_os(LIB_DIR).map(PathBuf::from) else {
        panic!(
            "{LIB_DIR} is not set. Windows builds link the prebuilt SQLite in E:\\dev\\sqlite; set {LIB_DIR} = 'E:\\dev\\sqlite' in the cargo [env] table."
        );
    };
    let source = dir.join(DLL);
    if !source.is_file() {
        panic!(
            "{} is missing. Windows builds need sqlite3.dll, sqlite3.lib and sqlite3.def in E:\\dev\\sqlite.",
            source.display()
        );
    }
    println!("cargo:rerun-if-changed={}", source.display());
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    copy(&source, &out);
    println!("cargo:rustc-link-search=native={}", out.display());
    if let Some(profile) = profile_dir(&out) {
        copy(&source, &profile);
        copy(&source, &profile.join("deps"));
        copy(&source, &profile.join("examples"));
    }
}

fn profile_dir(out: &Path) -> Option<PathBuf> {
    out.ancestors()
        .find(|dir| dir.file_name().is_some_and(|name| name == "build"))
        .and_then(Path::parent)
        .map(Path::to_path_buf)
}

fn copy(source: &Path, dir: &Path) {
    fs::create_dir_all(dir)
        .unwrap_or_else(|error| panic!("cannot create {}: {error}", dir.display()));
    let target = dir.join(DLL);
    let same = fs::metadata(&target)
        .ok()
        .zip(fs::metadata(source).ok())
        .is_some_and(|(have, want)| {
            have.len() == want.len() && have.modified().ok() >= want.modified().ok()
        });
    if !same {
        fs::copy(source, &target).unwrap_or_else(|error| {
            panic!(
                "cannot copy {} to {}: {error}",
                source.display(),
                target.display()
            )
        });
    }
}
