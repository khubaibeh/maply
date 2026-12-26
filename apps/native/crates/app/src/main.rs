use std::time::Duration;

use mappd_app::shell::{self, App, ThemeChoice};
use mappd_fake_engine::FakeEngine;
use rune::prefs::Prefs;

fn main() {
    let prefs = Prefs::open(shell::APP_ID);
    let theme = ThemeChoice::load(&prefs);
    let app = shell::spec()
        .with_init(move || App::new(Box::new(FakeEngine::sample()), prefs))
        .settle_ready(Duration::from_secs(120), |s: &App| {
            s.view_settled() && s.stage.is_settled()
        });
    app.handle().set_color_scheme(theme.color_scheme());
    app.run();
}
