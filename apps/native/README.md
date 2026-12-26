# mappd native

`apps/native` holds the desktop port of the maply web app (`apps/web`). It is a Rust app on Anomaly's rune (rev `fe9b5cf`). The port matches the web app's behavior, look and file formats. Its code is idiomatic Rust, not a copy of the TypeScript structure.

## Commands

Run these from `apps/native`. The toolchain is pinned in `rust-toolchain.toml` (1.99.1).

| Task | Command |
| --- | --- |
| Build | `cargo build --workspace` |
| Lint | `cargo lint` (alias for `cargo clippy --workspace --all-targets -- -D warnings`) |
| Test | `cargo test --workspace` |
| Format | `cargo fmt --all` |
| Run | `cargo app` (opens the window) |
| Snapshot | `cargo snap out.png --scene light --scale 2` |
| List scenes | `cargo app --list-scenes` |

`--snap`, `--tree` and `--script` render headless and show no window. Use them, the headless `rune::Runtime`, or `cargo test` to check UI work. Do not open the app window from an agent or a test.

Scenes come in a `light` and a `dark` form: `light`, `light-panel-closed`, `light-boot`, `light-opening`, `light-importing`, `light-failed`, `light-toast`, `light-toast-bad`, `light-reader`, `light-removed`, `light-updating`, `light-names`, `light-project-menu`, `light-scheme-menu`, `light-rename`, `light-rect`, `light-text`, `light-mixed`, `light-picker`, `light-stage-menu`, `light-more-menu`, `light-assign`, and the same names with `dark`. Right panel snapshots live in `crates/app/tests/data`.

Build times on the dev machine, with rune already compiled:

- `cargo build --workspace` after a change in `mappd-model`: about 13 s.
- `cargo lint` after the same change: about 7 s.
- `cargo test --workspace` after the same change: about 50 s.
- The first build with a warm rune cache took 2 min 35 s. A cold rune build takes longer.

## SQLite

`mappd-store` does not compile SQLite on Windows. It links the official prebuilt SQLite 3.55.0 instead.

- Windows builds need `E:\dev\sqlite` (`sqlite3.dll`, `sqlite3.lib`, `sqlite3.def`). The cargo `[env]` table points `SQLITE3_LIB_DIR` at it. Without it, the store build script stops with an error.
- The build script copies `sqlite3.dll` next to the exes in the profile folder, for example `target/debug`. Tests and `cargo run` find it with no PATH change.
- The app ships with `sqlite3.dll` next to `mappd.exe`.
- Linux, macOS and WSL builds still compile SQLite through rusqlite's `bundled` feature.

## Crates

The workspace globs `crates/*`, so a new crate joins by its folder alone. Package names use the `mappd-` prefix.

| Crate | Package | Role |
| --- | --- | --- |
| `crates/theme` | `mappd-theme` | Design tokens, assets, icons, CSS-parity layout helpers |
| `crates/model` | `mappd-model` | Document types, wire constants, the engine API contract, count text |
| `crates/formats` | `mappd-formats` | Zip, XML, CSV, sheet ingest, image headers |
| `crates/transfer` | `mappd-transfer` | The one reader for projects, clips and SVG, plus their writers |
| `crates/fake-engine` | `mappd-fake-engine` | In-memory `Engine` over the sample project, for tests and `--snap` |
| `crates/app` | `mappd-app` | The `mappd` binary: shell, regions, feature modules |

Other ICs own these folders. Do not create them from this branch:

- `crates/engine` (`mappd-engine`): the real engine, which implements `mappd_model::engine::Engine`.
- `crates/geom`: geometry, bounds, rotation and bezier math on `kurbo`.
- `crates/names`: names, grid, reading, delimited parse, grid import.
- `crates/raster`: the tiny-skia tile renderer.
- `crates/store`: SQLite storage.
- `crates/cursors`: cursor rasterizing.
- `crates/index`: spatial and tree indexes.
- `crates/ui`: shared UI components.

## Module map

| Rust module | Web source |
| --- | --- |
| `mappd_theme` (`colors`, `shadow`, `typography`, `metrics`, `motion`) | `tailwind.css` `:root` vars, `@theme`, keyframes |
| `mappd_theme::Icon` | `components/Icon.ts` |
| `mappd_theme::CursorArt`, `LOGO_SVG`, `STARRY_NIGHT_DEMO` | `stage/cursors/*.svg`, `public/logo.svg`, `demos/starry-night.bin` |
| `mappd_theme::layout` | Tailwind utilities and CSS defaults that rune lacks |
| `mappd_model::doc` | `domain/model.ts`, `domain/path/path.ts` (data only), `domain/rotation.ts` (`normalize_angle`) |
| `mappd_model::wire::project` | `transfer/projectFile.ts` (format constants and `fileStem` only) |
| `mappd_model::wire::clip` | `stage/input/clipboard.ts` (the `Clip` type and its constants only) |
| `mappd_transfer` | `transfer/*`, `parseShape`, `stage/input/clipboard.ts` readers |
| `mappd_model::wire::demo` | `demos/starryNight.ts` (binary layout and marks) |
| `mappd_model::wire::json` | `JSON.stringify` number output |
| `mappd_model::engine` | `engine/access.ts`, `actions.ts`, `commands.ts`, `topics.ts`, `projections.ts`, `session.ts`, `queries/views.ts`, `components/engineAction.ts` |
| `mappd_fake_engine` | `engine/testing.ts` (role only) |
| `mappd_app::shell` | `App.ts` view (grid, panel column, menus, boot cover), `root.ts`, `main.ts`; scenes |
| `mappd_app::state` | `App.ts` model and updates (phase, boot hold, toast timer, view requests, rename, prefs) |
| `mappd_app::text` | `ui/text.ts` (storage, save, setup texts), `ui/keys.ts` combos, `zoomLabel` |
| `mappd_app::top_strip` | `components/TopStrip.ts`, `brand.ts` |
| `mappd_app::bottom_strip` | `components/BottomStrip.ts` |
| `mappd_app::covers` | `App.ts` opening, import, failed and boot covers |
| `mappd_app::toast` | `App.ts` toast |
| `mappd_app::stage` | `App.ts` stage wrap: canvas slot, updating pill, covers, names slot, toast |
| `mappd_app::slots` | Mount slots: left (`pkg-elements`), canvas (`pkg-stage`), names, right (A-14) |
| `mappd_app::rail` | `App.ts` tool rail |

Add new feature areas as one module each in `crates/app/src`. Planned names:

- `names`: `components/names/*`.
- `projects`: `components/projects/*`.
- `menus`: `MenuSelect.ts`, `menuIcons.ts`.
- `tips`: `Tips.ts`, `KeyChips.ts`.
- `shortcuts`: `shortcuts.ts`, `ui/keys.ts`.
- `notices`: the toasts in `App.ts`.

## Conventions

**Idiomatic Rust, exact behavior.** Match the web app's behavior, look and external data formats exactly. Do not copy the TypeScript structure. Use enums, traits and `Result`. Do not port Effect services, layers, topic bitmasks or string-keyed records unless that is also the natural Rust design.

**External formats are exact.** These read and write exactly what the web app does: the `.mappd` project file and zip, SVG, CSV, the clipboard payload, sheet import and the demo `.bin`. Keep internal types free and put `serde` renames at the boundary. `mappd_model::wire::json::to_js_string` prints numbers the way `JSON.stringify` does. The tests compare output byte for byte with files the web code wrote.

**One shape parser.** `mappd_transfer::shape::parse_shape` is the only shape reader, and it matches web `parseShape`. `mappd_transfer` reads every project, clip and SVG. `mappd_transfer` also owns the manifest, shape line and clip writers. `mappd_model` keeps the types, with a `Serialize` derive on shapes for `encode_shape`, and has no `Deserialize` for shapes.

**Every shape has a name.** `Base.name` is a `String`. Only the wire may lack a name. The project loader names each such shape with `NamePass` and reports the count in `ParsedProject.named`, as web `nameMissing` does. A single parsed shape, such as a clip element, takes the web `loadName` default.

**Geometry uses `kurbo`.** Internal types use `Point`, `Size`, `Rect`, `Vec2` and `Affine`. The wire keeps web field names through `#[serde(flatten)]`. For example, `RectShape` holds `origin: Point` and `size: Size`, and the wire still reads `x`, `y`, `width` and `height`. `Frame` is the web `{x, y, width, height}` box. Use `Frame::rect()` for a `kurbo::Rect`.

**UI code depends only on the `Engine` trait.** Views read `app.engine` (a `Box<dyn Engine>`) and never name a concrete engine. `main.rs` is the composition root and picks the engine: `mappd-engine`, built by `mappd_app::engine`. The window starts it empty and boots the store session into it. Headless runs and scenes load `fixtures/sample.mappd` into it with `engine::sample()`. `FakeEngine` serves the tests only.

**Tokens, not literals.** Take colors from `Theme::get(scheme).colors`, sizes from `mappd_theme::{shell, radius, border, z, opacity, blur, sp}`, and text styles from `mappd_theme::typography`. Use the token table below to map a web var or Tailwind class to its Rust name.

**rune is not CSS.** These traps differ from the browser:

- Flex items do not shrink by default. Use `.flex_item()`, or `.shrink()`, where CSS would shrink.
- Text stays on one line until `.wrap()`. Use `.paragraph()` for wrapping text capped to its parent.
- Borders take no layout space. Use `.css_border(w, c)` or `.css_border_sides([t, r, b, l], c)` for a CSS border.
- Content-hugging items need `.max_w_full()`.
- Gradients mix in OKLab.
- Shadow lists apply with `.shadows(&theme.shadows.pop)`.

**Dark mode.** `ThemeChoice` is `System`, `Light` or `Dark`. It is stored under the web keys `mappd:theme` (`light`/`dark`, absent for system) and `mappd:panel` (`closed`). `System` follows `Cx::system_dark()`. `shell::poll` passes the choice to the native chrome with `Tx::set_color_scheme`.

**Change notification.** The engine collects a `Changes` set of `Slice` values and keeps per-slice `Versions`. `shell::poll` calls `engine.take_changes()` once per frame and stores `engine.versions()` in `App::versions`. Use `versions.of(&[Slice::Rows, Slice::Selection])` as a memo key for views that read those slices.

**Errors are values.** Parsers return typed errors (`ProjectReadError`, `ClipRead`, `DemoError`, `PaintError`). Engine calls return `Result<_, EditError>`.

**Code style.** Write no code comments. Names use only letters, digits, `_` and `-`. Run `cargo fmt --all` and `cargo lint` before each commit.

**Tests.** Each crate keeps integration tests in its `tests/` folder:

- `crates/theme/tests/tokens.rs`: every color var in `apps/web/src/tailwind.css` has a token with the same light and dark value.
- `crates/model/tests/demo.rs`: the demo layout.
- `crates/model/tests/defaults.rs`: the untitled document and the history limits.
- `crates/model/tests/text.rs`: count grouping.
- `crates/transfer/tests/transfer`: byte-exact round trips of the sample project, both clips and the clip HTML.
- `crates/fake-engine/tests/contract.rs`: the fake satisfies `Engine`, pages rows, records actions and fires changes.
- `crates/app/tests/shell.rs`: headless shell tests: grid, panel delay, boot hold, covers, toast timer and undo, strip sizes, colors and text, rename, menus, locks and scenes.

## Fixtures

`fixtures/` holds data that the web code wrote:

- `sample.mappd`: a project file with 122 shapes (all five kinds, one turned rect, one image asset), a grid and a camera.
- `sample/mappd.json`, `sample/elements.jsonl`: the two text entries of that zip, extracted so crates without zip support can read them.
- `clip.json`, `clip.html`: a version 3 clip with a turned rect and an image asset.
- `clip-plain.json`: a version 2 clip with no assets.

Regenerate them from the repo root after `pnpm install`:

```sh
node apps/native/fixtures/generate.ts
```

`.gitattributes` marks `fixtures/**` as binary so line endings stay exact.

## Engine API

`mappd_model::engine` is the contract between the UI and the engine. The real engine lives in `crates/engine` and implements the `Engine` trait. The fake in `crates/fake-engine` implements the same trait for tests and `--snap`.

**Reads.** The UI reads typed views:

- `doc()` returns `DocInfo`.
- `selection()` returns `SelectionInfo`, with `FieldValue::Same` or `FieldValue::Mixed` per `Field`. It also carries `selection_revision` and the summary flag `summary_ready`.
- `points()` returns `PointsInfo`, with `editor_revision`.
- `camera()` returns `Camera`.
- `rows(filter, page)` returns `RowsPage`, `ROWS_PAGE` (64) rows per page.
- `selected_row(filter)` returns `SelectedRow`.
- `suggest_name`, `key_options` (up to `KEY_OPTION_LIMIT`, 8) and `key_plan` return name and key help.
- `grid()` returns `GridInfo`, and `grid_rows(query, page)` returns `GridPage`, `GRID_PAGE` (64) rows per page.
- `binding()` returns `BindingInfo`.
- `element(id)`, `paint_order(visit)` and `hovered()` give the stage its scene.
- `pick_at`, `pick_handle`, `pick_turn` and `query_rect` give it hit tests.
- `gesture()` returns `GestureInfo`: the gesture kind, the live box, the snap guides, the turned frame and the angle. `active()` tells if a gesture runs.
- `resources()` returns `ResourcesInfo`, which holds `Resources { fonts_ready, pending_images }`. The default is `fonts_ready: true` and `pending_images: 0`.
- `stamp()` returns the current `Stamp { generation, revision }`. Use it for the camera, hover and access reads, which return plain values.
- `document_assets()` lists the asset hashes in the document. `live_assets()` adds the hashes that history still pins.

**Versions.** Each slice carries `generation` and `revision`, as the web `Versioned` does: `DocInfo`, `SelectionInfo`, `PointsInfo`, `GestureInfo`, `RowsPage`, `GridInfo`, `GridPage` and `ResourcesInfo`. `generation` changes on each install. `revision` changes on each document edit.

**Actions.** The UI sends commands:

- `dispatch(Action)` covers every web `EngineAction` case, plus `Add`, `Paste` and `NudgePoints`. It returns `Outcome::Applied`, `Outcome::Unchanged` or `Outcome::Copied(Clip)`, or an `EditError`.
- `prepare(Document, Keep)` returns a `Box<dyn Prepared>`. Call `step(budget)` until it returns `true`, or `cancel()` it. `Keep::Session` keeps the selection; `Keep::Fresh` drops it.
- `install(Box<dyn Prepared>)` swaps in the prepared document, clears history and returns the new generation. It returns `Closed` after `close()`, `Busy` if the prepared value is not done or a gesture runs, `Stale` if the kept selection changed, and `Invalid(ForeignPrepare)` for a value from another engine. The camera is not part of install: call `move_camera` after it.
- `set_mode(EngineMode)` sets access and ends a gesture that the new mode forbids.
- `set_resources(Resources)` replaces the resources.
- `end_session()` clears history. `close()` closes access, ends the session and points, and clears history.
- `hover`, `move_camera`, `select_points` and `hover_point` update the session.
- `start_gesture`, `move_gesture`, `commit_gesture` and `cancel_gesture` drive pointer gestures. Each takes a `GestureIntent` and `GestureSample`s.

**Defaults and limits.** `Document::new_untitled()` gives the ENG-13 defaults: canvas `0,0,1920,1080`, color `#ffffff`, name `UNTITLED` ("Untitled") and grid `{headers: ["name"], rows: []}`. `HISTORY_ENTRIES` (200), `HISTORY_BYTES` (64 MiB) and `PAYLOAD_BYTES` (32 MiB) hold the ENG-09 limits. The real engine and the fake share them.

**Deferred by user.** `apply_remote(generation, patch)` and the `patch` prepare source serve shared tabs. The user deferred shared tabs, so the trait leaves them out.

**Trait changes in `pkg-model-fix`.**

- Added reads: `resources`, `stamp`, `document_assets`, `live_assets`.
- Added actions: `prepare`, `install`, `set_mode`, `set_resources`, `end_session`, `close`.
- Removed: `load(Document, Option<Camera>)`. Use `prepare`, `step`, `install` and then `move_camera`.
- Added types: `Keep`, `Prepared`, `Resources`, `ResourcesInfo`, `Stamp`.
- Added fields: `revision` on `DocInfo`, `RowsPage`, `GridInfo` and `GridPage`; `generation`, `revision` and `editor_revision` on `PointsInfo`; `selection_revision` and `summary_ready` on `SelectionInfo`.
- Changed meaning: `SelectionInfo.revision` is now the document revision. The old value moved to `selection_revision`.
- Moved: `FakeEngine::set_mode` is now the trait method.
- Changed type: `Base.name` is now `String`, not `Option<String>`.
- Removed readers: `Shape::from_value`, `Deserialize for Shape`, `ShapeError`, `PathError`, `Manifest::parse`, `parse_lines`, `ProjectError`, `Clip::parse`, `Clip::from_html`, `ClipError` and `is_hash`. Read through `mappd_transfer` instead.

**Trait changes in `pkg-engine-wire`.**

- Added read: `gesture() -> GestureInfo`. The fake returns `GestureInfo::default()`.
- Added types: `GestureInfo` (with `generation` and `revision`), `GestureKind`, `GuideLine`, `GuideAxis`, `TurnedBox`.
- Added `GestureIntent::kind()`, shared by the real engine and the fake.
- Added `impl mappd_index::order::JsOrder for ElementId` in `mappd-model`, so `pick` breaks ties by UTF-16 order, as JS does. `mappd-model` now depends on `mappd-index`.

**The real engine.** `crates/engine` ports `engine/session.ts`, `steps.ts`, `edits.ts`, `actions.ts`, `indexes/*` and the geometry parts of `domain`. It uses `mappd-index` for the spatial index, `mappd-steps` for gesture steps, `mappd-geom` for shape math and `mappd-names` for copy names.

- `edits.rs`: move, nudge, place, resize, rotate, align, order, duplicate, add and canvas edits. Each plan ends with the canvas confine step.
- `gesture.rs`: move, resize, rotate, marquee and style gestures, with snap targets, guides and the gesture slice.
- `engine.rs`: the trait, the gesture gate (`Busy` while a gesture runs), hit tests and the prepare and install life cycle.

**Timings.** `tests/starry.rs` loads the 200k-element demo and guards each step. The table gives two debug runs of the native engine and three Node runs of the web engine. Move and rotate run on the 54 443 elements of the marquee, since the full selection fills the canvas and cannot move.

| Step | Native debug (ms) | Web (ms) |
| --- | --- | --- |
| select all | 57–167 | 53–62 |
| selection | 39–51 | 27–29 |
| search | 165–189 | 44–56 |
| narrowed search | 41–45 | 12–15 |
| lock all | 2811–2922 | 423–727 |
| summary after edit | 42–51 | 77–110 |
| undo | 405–520 | 86–343 |
| pick | 0.09–0.15 | 0.3–4.8 |
| marquee | 173–190 | 189–480 |
| move | 1544–1864 | 17–59 |
| undo move | 268–369 | 22–49 |
| rotate | 1448–1628 | 819–1234 |
| undo rotate | 429–502 | 474–708 |

Debug builds run many times slower than release builds, so the guards allow 40 times the web upper bound in debug and 2 times in release.

**Changes.** `take_changes()` returns the `Changes` since the last call. `versions()` returns a counter per `Slice`.

**Status.** `SaveState`, `LockState` and `ProjectInfo` describe storage and tab state. The store IC provides them. They are not part of `Engine`.

**The fake engine.** `FakeEngine::sample()` reads `fixtures/sample.mappd` through `mappd_transfer::project::parse_project`, which gives each element an id `e{index}`. It serves counts, rows, selection and the grid. It applies `Select`, `Toggle`, `RenameProject` and `Snap`, and runs the prepare, install, mode, resources and close life cycle. It records every call in `calls()` and reports changes. It refuses edits in read-only mode. It has no undo, names, keys or geometry edits.

## Token table

Every web token maps to a Rust name in `mappd_theme`. `colors` is `Theme::get(scheme).colors`, a `Palette<rune::Color>`. `Theme::get(scheme).raw` holds the same values as `Css` (hex and alpha).

### Colors (71)

| Web | Rust |
| --- | --- |
| `white` (Tailwind built-in) | `colors.white` |
| `black` (Tailwind built-in) | `colors.black` |
| `--chrome` | `colors.chrome` |
| `--bg` | `colors.bg` |
| `--stage` | `colors.stage` |
| `--stage-dot` | `colors.stage_dot` |
| `--paper-edge` | `colors.paper_edge` |
| `--paper-shadow` | `colors.paper_shadow` |
| `--surface` | `colors.surface` |
| `--raised` | `colors.raised` |
| `--field` | `colors.field` |
| `--hover` | `colors.hover` |
| `--active` | `colors.active` |
| `--border` | `colors.border` |
| `--border-strong` | `colors.border_strong` |
| `--text` | `colors.text` |
| `--text-2` | `colors.text_2` |
| `--muted` | `colors.muted` |
| `--faint` | `colors.faint` |
| `--accent` | `colors.accent` |
| `--accent-soft` | `colors.accent_soft` |
| `--select` | `colors.select` |
| `--on-accent` | `colors.on_accent` |
| `--sw-edge` | `colors.sw_edge` |
| `--sw-shine` | `colors.sw_shine` |
| `--sw-lift` | `colors.sw_lift` |
| `--sw-ring-top` | `colors.sw_ring_top` |
| `--sw-ring-bot` | `colors.sw_ring_bot` |
| `--ring` | `colors.ring` |
| `--ink` | `colors.ink` |
| `--ink-hover` | `colors.ink_hover` |
| `--ink-text` | `colors.ink_text` |
| `--ok` | `colors.ok` |
| `--warn` | `colors.warn` |
| `--warn-soft` | `colors.warn_soft` |
| `--bad` | `colors.bad` |
| `--bad-soft` | `colors.bad_soft` |
| `--tip` | `colors.tip` |
| `--tip-text` | `colors.tip_text` |
| `--scrim` | `colors.scrim` |
| `--art` | `colors.art` |
| `--veil` | `colors.veil` |
| `--ink-top` | `colors.ink_top` |
| `--ink-bot` | `colors.ink_bot` |
| `--knob-a` | `colors.knob_a` |
| `--knob-b` | `colors.knob_b` |
| `--knob-on-a` | `colors.knob_on_a` |
| `--knob-on-b` | `colors.knob_on_b` |
| `--on-top` | `colors.on_top` |
| `--on-bot` | `colors.on_bot` |
| `--edge-key` | `colors.edge_key` |
| `--lo` | `colors.lo` |
| `--kbd-face` | `colors.kbd_face` |
| `--key-top` | `colors.key_top` |
| `--key-bot` | `colors.key_bot` |
| `--pop-top` | `colors.pop_top` |
| `--pop-bot` | `colors.pop_bot` |
| `--fface` | `colors.fface` |
| `--f-top` | `colors.f_top` |
| `--f-bot` | `colors.f_bot` |
| `--f-in` | `colors.f_in` |
| `--ff-line` | `colors.ff_line` |
| `--ff-ring` | `colors.ff_ring` |
| `--fe-line` | `colors.fe_line` |
| `--fe-ring` | `colors.fe_ring` |
| `--cell-line` | `colors.cell_line` |
| `--cell-sel` | `colors.cell_sel` |
| `--cell-rng` | `colors.cell_rng` |
| `--tray` | `colors.tray` |
| `--tray-edge` | `colors.tray_edge` |
| `--seg-on-border` | `colors.seg_on_border` |

### Shadows (5)

| Web | Rust |
| --- | --- |
| `--sh-pop` | `shadows.pop` |
| `--sh-dlg` | `shadows.dialog` |
| `--shade` | `shadows.shade` |
| `--seg-on-shadow` | `shadows.segment_on` |
| `shadow-sm` | `shadows.small` |
| `--seg-on`, `--seg-bw` | `theme.segment_on` (`SegmentOn::Gradient` or `SegmentOn::Framed`) |
| `--drop-icon` | `theme.drop_icon_svg()` |

### Type

| Web | Rust |
| --- | --- |
| `--sans`, `font-sans` | `typography::FAMILY`, `typography::FONT_FILE` |
| `font-feature-settings: "cv11"` | `typography::FEATURES` |
| `tabular-nums` with `zero` | `typography::NUMERIC_FEATURES`, `typography::numeric(size, weight)` |
| `text-xs` (11px) | `typography::XS`, `typography::size::XS` |
| `text-sm` (12px) | `typography::SM`, `typography::size::SM` |
| `text-base` (13px) | `typography::BASE`, `typography::size::BASE` |
| `text-lg` (15px) | `typography::LG`, `typography::size::LG` |
| `font-normal`, `font-medium`, `font-semibold` | `typography::weight::{NORMAL, MEDIUM, SEMIBOLD}` |
| `leading-none`, `1.3`, `1.4`, root 1.45, `1.5`, `16px`, `20px` | `typography::leading::{NONE, TIGHT_130, SNUG_140, ROOT, NORMAL_150, PX_16, PX_20}` |
| `tracking-[.05em]` | `typography::tracking::CAPS_EM` |
| any size and weight | `typography::style(size, weight)` |

### Space and shape

| Web | Rust |
| --- | --- |
| `--spacing` (4px), `p-N`, `gap-N`, `m-N` | `SPACING`, `sp(N)` |
| `--top`, `--bottom`, `--left`, `--right` | `shell::{TOP, BOTTOM, LEFT, RIGHT}` |
| `mx-1.5` shell gutter | `shell::GUTTER` |
| `rounded-xs` … `rounded-2xl` | `radius::{XS, SM, MD, LG, XL, XXL}` |
| `rounded-full`, pill | `radius::{FULL, PILL}` |
| `border`, `1.5px`, `2px`, `3px` | `border::{HAIRLINE, FOCUS, THICK, CORNER}` |
| `:focus-visible` outline | `border::{FOCUS_OUTLINE, FOCUS_OFFSET}` with `colors.ff_line` |
| scrollbar | `scrollbar::{SIZE, THUMB_INSET, THUMB_MIN, THUMB_RADIUS}` |
| `backdrop-blur-[12px] saturate-[1.4]`, `1.5px`, `blur-[8px]` | `blur::{RAIL, RAIL_SATURATE, VEIL, SOFT}` |
| `opacity-0` … `opacity-100` | `opacity::{O0 … O100}` |
| `z-1` … `z-100` | `z::{Z1 … Z100}` |
| icon size and stroke | `shell::{ICON, ICON_STROKE, ICON_VIEW_BOX}` |
| too-small screen (1100×660) | `window::MIN_SIZE` |

### Motion

| Web | Rust |
| --- | --- |
| `--ease` | `motion::ease::OUT_QUINT` |
| `--ease-in-out` | `motion::ease::IN_OUT` |
| `--ease-drawer` | `motion::ease::DRAWER` |
| CSS `ease`, `ease-out`, `ease-in-out`, `linear` | `motion::ease::{CSS_EASE, CSS_EASE_OUT, CSS_EASE_IN_OUT, LINEAR}` |
| Tailwind default transition | `motion::ease::TAILWIND_DEFAULT`, `motion::dur::TAILWIND_DEFAULT` |
| `--dur-pop`, `--dur-pop-out`, `--dur-slide` | `motion::dur::{POP, POP_OUT, SLIDE}` |
| `--dur-drawer`, `--dur-drawer-out`, `--dur-toggle` | `motion::dur::{DRAWER, DRAWER_OUT, TOGGLE}` |
| `tip-in`, `fade-in`, `pop-in`, `float-in`, `float-up` | `motion::{TIP_IN, FADE_IN, POP_IN, FLOAT_IN, FLOAT_UP}` |
| `updating-in`, `spin`, `pulse`, `slide` | `motion::{UPDATING_IN, SPIN, PULSE, SLIDE}` |

### Controls

`controls` is `mappd_theme::controls`. Web names come from `ui/styles.ts`, `components/Tips.ts`, `components/brand.ts` and the Tailwind classes there.

| Web | Rust |
| --- | --- |
| `btn` `h-7`, small `h-6`, small icon `size-[22px]` | `controls::btn::{H, H_SM, ICON_SM}` |
| `btn` `px-2.5`, small `px-2`, `gap-1.5`, small `gap-[5px]`, `border` | `controls::btn::{PX, PX_SM, GAP, GAP_SM, BORDER}` |
| `solidFull` light, dark | `controls::btn::{SOLID_LIGHT, SOLID_DARK}` (`Raised` with rest and hover `Face`, text, shadow) |
| `outlineFull` light, dark | `controls::btn::{OUTLINE_LIGHT, OUTLINE_DARK}` |
| `dangerFull` light, dark | `controls::btn::{DANGER_LIGHT, DANGER_DARK}` |
| tip `gap` 6, window `margin` 8 | `controls::tip::{GAP, MARGIN}` |
| tip `min-h-[26px]`, `max-w-[260px]`, `px-2`, `py-1`, `gap-2`, keys `gap-[3px]`, `leading-[1.4]` | `controls::tip::{MIN_H, MAX_W, PX, PY, GAP_INNER, KEYS_GAP, LEADING}` |
| tip arrow `size-2`, `rounded-[1px]`, `-3px`, clamp 10 | `controls::tip::{ARROW, ARROW_RADIUS, ARROW_OUT, ARROW_EDGE}` |
| tip delay 450ms, warm 300ms | `controls::tip::{DELAY_SECS, WARM_SECS}` |
| tip `shadow-[0_4px_12px_-2px_rgba(0,0,0,.25)]` | `controls::tip::SHADOW` |
| tip kbd `rgba(255,255,255,.05)`, edge `.26` to `.03` | `controls::tip::{KEY_FACE, KEY_TOP, KEY_BOT}` |
| `kbd` `h-[18px]`, `min-w-[18px]`, `px-[5px]`, `rounded-[4px]`, `gap-[3px]` | `controls::kbd::{SIZE, PX, RADIUS, GAP}` |
| `segmented` `p-[3px]`, `rounded-[9px]`, `h-6`, arrows `h-[26px]` | `controls::seg::{TRAY_PAD, TRAY_RADIUS, H, ARROW_H}` |
| `chip` `h-6`, `min-w-[26px]` | `controls::chip::{H, MIN_W}` |
| `switch` `w-[30px]`, `h-[18px]`, knob 14, inset 2, travel 12 | `controls::switch::{W, H, KNOB, INSET, TRAVEL}` |
| switch knob `0_1px_2px_rgba(0,0,0,.25)` | `controls::switch::KNOB_SHADOW` |
| `field` `h-[26px]`, ring 3, scrub 2px, tag `w-[42px]`, `min-w-[10px]` | `controls::field::{H, RING, SCRUB_PX, TAG_WIDE, TAG_MIN}` |
| area `min-h-[48px]`, key list `min-w-[160px]`, `max-h-[320px]`, gap 2, dashed 3 | `controls::field::{AREA_MIN_H, LIST_MIN_W, LIST_MAX_H, LIST_GAP, DASH}` |
| `search` `h-[26px]`, tall `h-[30px]` | `controls::search::{H, H_TALL}` |
| `projectInput` `h-6`, `min-w-[48px]`, `max-w-[320px]` | `controls::search::{PROJECT_H, PROJECT_MIN_W, PROJECT_MAX_W}` |
| `menuPopup` `min-w-[230px]`, select `max-h-[320px]` `max-w-[320px]`, item `h-7`, check `size-3.5`, window margin 8 | `controls::menu::{MIN_W, SELECT_MAX_H, SELECT_MAX_W, ITEM_H, CHECK, MARGIN}` |
| top strip menu `sideOffset` 6, select `sideOffset` 4, pop scale .96 | `controls::menu::{SIDE_OFFSET, SELECT_OFFSET, POP_SCALE}` |
| menu header `p-[6px_8px_4px]` | `controls::menu::{HEADER_PT, HEADER_PB}` |
| `dialog` `w-[720px]`, `rounded-[14px]`, `px-6`, `py-12`, pop scale .97 | `controls::dialog::{W, RADIUS, PX, PY, POP_SCALE}` |
| `spinner`, `pulse`, `progress` | `controls::status::{SPINNER, PULSE, PULSE_SM, BAR_W, BAR_H}` |
| `notice` `h-[30px]`, `btnNotice` `h-[22px]`, `badge` `h-[18px]` | `controls::status::{NOTICE_H, NOTICE_BTN_H, BADGE_H}` |
| `listEmpty` icon 36, `rounded-[9px]`, text `max-w-[240px]`, `suggest` `h-[22px]` | `controls::status::{EMPTY_ICON, EMPTY_ICON_RADIUS, EMPTY_TEXT_W, SUGGEST_H}` |
| brand `w-[22px]`, `viewBox 0 0 512 512` | `controls::brand::{SIZE, VIEW}` |
| brand `tints` | `controls::brand::TINTS` |
| brand flap `#ececec`, sticker `#fff`, read `fill-opacity` .28, shadow `fill-opacity` .3 | `controls::brand::{FLAP, STICKER, READ_OPACITY, SHADOW_OPACITY}` |
| `.brand-turn` `rotate(-8deg)` to `translateY(-23px) rotate(-2deg) scale(1.08)` | `controls::brand::{TILT_DEG, LIFT_Y, LIFT_TILT_DEG, LIFT_SCALE}` |
| `.brand-shadow` `translate(14 26)` to `translate(24px,58px)`, `opacity-80` | `controls::brand::{SHADOW_AT, SHADOW_LIFT_AT, SHADOW_LIFT_OPACITY}` |
| peel `clip-path` at 64% | `controls::brand::PEEL_AT` |

### Assets

| Web | Rust |
| --- | --- |
| `Icon(h, name)` (82 icons) | `mappd_theme::Icon`, drawn with `layout::icon(icon, size, color)` |
| `stage/cursors/*.svg` (12) | `CursorArt::svg()`, `CursorArt::hotspot()` |
| `public/logo.svg` | `LOGO_SVG` |
| `demos/starry-night.bin` | `STARRY_NIGHT_DEMO`, parsed by `mappd_model::wire::demo::Demo` |

## Known gaps

- Compact moves are not ported. The web shifts 2048 or more members through drifting anchors in the index core, with no change per element. The native engine writes one change per element, so large moves and their undo run far slower.
- `Prepared::step` in the real engine does all its work in the first call and ignores the budget.
- Point mode (ENG-10) and name and grid edits (ENG-12) are not in the real engine. Point intents return `Invalid(Edit("not-editing"))`.
- The web stage "settle before busy" step (`attachStage`) is not ported.

- The right drawer slides in and out, but it also slides after a keyboard toggle. The web turns the slide off under keyboard input.
- Menu items, buttons and lock actions with no owner yet render disabled: import SVG, export SVG, help, take over, cancel, save as new and reload. The panel's Export names event does nothing yet.
- The app window boots through `mappd_workspace::session::Session` on the store under `default_root()`. It opens the last project, and the project menu and the projects dialog create, open, rename and delete stored projects. `--snap`, `--tree`, `--script` and the tests without a session open an untitled document instead, and the store items stay disabled.
- `mappd-engine` still stubs point mode and the clipboard. The stage menu shows Edit points, Cut, Copy and Paste as disabled, and the inspector shows Edit points as disabled, with the tip "Not available yet". The `-points` scenes are gone until point mode lands. Grid edits wait on pkg-engine-grid.
- The session saves in the background. The bottom strip shows its save state, as web `saveStateOf` does, and the window close and the app quit write the open project. Mod+S (web `SaveNow` and its toast) waits on the app key map. Download skips the web `settle` step, because the native stage commits each gesture on release and has no crop mode. Project dates use UTC, because the app reads no time zone.
- The Assign keys panel (A-15) summary is not an `aria-live` region, and Mod+Z in the start field does nothing. The stage preview names use a rune text stroke for the web `paint-order: stroke` halo.
- The canvas hosts the `mappd-stage` view. The zoom, fit and open view requests move its camera, and cameras save in the app prefs until the store lands. Selection overlays (A-04) do not show yet.
- The tool rail and the `mappd-tools` drafts and text box run on the stage. The rail has no hover fade and no backdrop blur. Tool keys (V, H, R, O, P, T, I) and double-click text edits do not work yet. The image tool has no file picker, so its drop only resets the tool to Select. The path tool draws nothing yet.
- A right click picks at 4 / zoom and selects the hit, or clears the selection on a miss outside the selection box. The engine contract has no selection ids, so a hit inside the box of a multi-selection keeps that selection. In point mode the click does not mark the part under the pointer yet, because the contract has no point pick.
- Paste and Continue path store `App::paste` and `App::pen` requests for the clipboard (STG-15) and the pen tool. Continue path also picks the path tool. Nothing reads the requests yet.
- Grid coercion is strict. The web app turns odd grid cells into text; `NameGrid` rejects them.
- Path normalizing, path repair and the meta fault check belong to `crates/geom`.
- The color picker pad and hue bar blend in sRGB, not OKLab (rune gap G8). The pad uses nine sampled white-to-hue stops under a clear-to-black overlay. The hue bar uses 13 stops, one per 30 degrees.
- Rune has no screen color sampling, so the picker eyedropper stays disabled with the web tip "This browser can't pick from the screen" (WEB-01h).
- The color picker is a rune modal. A press outside closes it and does not reach the element under the pointer, and focus stays inside it.
- The panel scrollbar shows (rune gap G7).
- The panel queues the Continue, Assign keys, Replace image and Crop image requests in `Inspector::take_requests`. No screen reads them yet. "Show row" switches to the Names screen.
- `color.ts` has no web tests. The Rust color tests use values from running the web `color.ts` under Node.
