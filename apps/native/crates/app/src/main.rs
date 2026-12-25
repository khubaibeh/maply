use mappd_app::shell::{self, App};
use mappd_fake_engine::FakeEngine;
use rune::prefs::Prefs;

fn main() {
    shell::spec()
        .with_init(|| App::new(Box::new(FakeEngine::sample()), Prefs::open(shell::APP_ID)))
        .run();
}
