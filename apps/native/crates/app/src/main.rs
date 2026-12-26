use std::time::Duration;

use mappd_app::engine;
use mappd_app::shell::{self, App, ThemeChoice};
use mappd_store::paths::default_root;
use mappd_theme::STARRY_NIGHT_DEMO;
use mappd_workspace::session::Session;
use rune::prefs::Prefs;

const HEADLESS: [&str; 3] = ["--snap", "--tree", "--script"];

fn main() {
    let prefs = Prefs::open(shell::APP_ID);
    let theme = ThemeChoice::load(&prefs);
    let headless = std::env::args().any(|arg| HEADLESS.contains(&arg.as_str()));
    let session = (!headless)
        .then(default_root)
        .and_then(Result::ok)
        .map(|root| Session::start(root, STARRY_NIGHT_DEMO));
    let app = shell::spec()
        .with_init(move || match session {
            Some(session) => {
                let engine = Box::new(engine::empty(&engine::id_base()));
                App::with_session(engine, prefs, session)
            }
            None if headless => App::new(Box::new(engine::sample()), prefs),
            None => App::new(Box::new(engine::empty(&engine::id_base())), prefs),
        })
        .settle_ready(Duration::from_secs(120), |s: &App| {
            s.view_settled() && s.stage.is_settled()
        })
        .on_close(|s: &mut App, _| s.quit())
        .on_quit(|s: &mut App, _| s.quit());
    app.handle().set_color_scheme(theme.color_scheme());
    app.run();
}
