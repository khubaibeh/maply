# Rune: framework survey for the native port

Phase 0 survey. It records what rune can and cannot do for a 1-1 port of `apps/web`.

## Identity

| Item | Value |
| --- | --- |
| Name | Rune, "Native UI framework" |
| Owner | Anomaly (the opencode team), GitHub org `anomalyco` |
| Repo | https://github.com/anomalyco/rune |
| Default branch | `dev` (the README says `dev` is never rewritten) |
| Commit studied | `fe9b5cfd5409a32d66958d3ecad4645197ae2c75` (2026-12-23) |
| Releases | None. `CHANGELOG.md` says consumers pin `dev` revs. |
| Crate | `rune` 0.0.1, git only. Dev snapshots also exist on crates.io as `rune-ui` 0.0.0-dev.N. |
| License | MIT, © Anomaly (`LICENSE`, `README.md:106`) |
| Docs | `README.md`, `ARCHITECTURE.md`, `crates/rune/README.md`, `docs/api-index.md`, `examples/README.md`. No hosted API docs. Live component gallery at https://anoma.ly/rune/components/. |
| Toolchain | `rust-toolchain.toml` pins `1.99.1`. Edition 2024. |

Evidence that this is the right framework:

- The `anomalyco` org owns the repo. The org also owns `opencode`, `opentui` and `models.dev`.
- The README opens: "A native GPU-rendered Rust UI framework for macOS, Windows, Linux, iOS, Android and the web" (`README.md:3`).
- Sibling repos in the org build on it: `opencode-rune`, `graft` ("GitHub Desktop rebuilt 1:1 in Rust with Rune"), `anomaly-rune-ui`, `hokum`, `clip`.
- It has no link to the rune-rs scripting language. The crate comes from git, not crates.io `rune`.

Clone: `E:\scratch\rune-src` at the commit above. All `file:line` refs below are paths in that clone.

## Hello-world on this machine

Result: **pass**. The build took 5m 37s cold. The window opened with title `Hello` and stayed responsive. A headless `--snap` also rendered a correct PNG.

Project: `E:\scratch\rune-hello`, a copy of `examples/hello/src/main.rs`.

```toml
[package]
name = "rune-hello"
version = "0.0.1"
edition = "2024"

[dependencies]
rune = { git = "https://github.com/anomalyco/rune", rev = "fe9b5cfd5409a32d66958d3ecad4645197ae2c75" }
```

```toml
[toolchain]
channel = "1.99.1"
```

Setup notes:

- Toolchain: `1.99.1-x86_64-pc-windows-msvc`. Rustup installed it from `rust-toolchain.toml`.
- MSVC target needs only the Visual Studio C++ build tools (`README.md:58`). The GNU target also needs MinGW binutils. Use MSVC.
- Default features were enough. No system packages, no env vars.
- The debug exe is 93 MB. The window held 172 MB working set in debug.
- Headless check: `rune-hello.exe --snap hello-on.png --scene on --scale 2`. GPU init took 382 ms.
- Optional features we will need: `native-file-dialog` (not default) and `windows-system-material` (only for Mica).

## 1. App structure

Rune uses plain Rust state and a pure view function. The view returns an `El` tree. Handlers get `&mut S` and queue changes between frames. Rune then re-runs the view and diffs it against a retained tree (`ARCHITECTURE.md`, "One frame").

```rust
use rune::{AppSpec, Cx, El, col, el, text};

#[derive(Default)]
struct State { count: u32 }

fn view(s: &State, _: &mut Cx<State>) -> El {
    col().w_full().h_full().center()
        .child(text(format!("{}", s.count)))
        .child(el().key("inc").size(80.0, 28.0).on_press(|s: &mut State| s.count += 1))
}

fn main() {
    rune::run(AppSpec::new("App", (1280.0, 800.0), State::default, view));
}
```

- Entry: `rune::run(AppSpec)` (`crates/rune-host/src/app/start.rs:20`). `App<S>` is the full builder (`crates/rune-host/src/app.rs:143`).
- `AppSpec` fields: `title`, `size`, `min_size`, `init`, `view`, `scenes`, `fonts`, `families`, `setup`, `poll`, `on_key` (`crates/rune-host/src/app/spec.rs:9`).
- Lifecycle hooks: `App::on_ready` runs after frame 1 (`crates/rune-host/src/app/hooks.rs:671`). `App::on_close_request` (`hooks.rs:245`) and `App::on_quit_request` (`crates/rune-host/src/app/quit_request.rs:102`) can veto a close.
- State model: one state struct per window. `Tracked<T>` records reads (`crates/rune-core/src/tracked.rs:195`). `Selector<T>` caches derived data (`crates/rune-core/src/selector.rs:133`).
- Update model: the view runs only on commits. Hover, press, springs, scroll and `Live<T>` values animate without a view run (`ARCHITECTURE.md`, "Single-thread frame model").
- Components: plain functions that return `El`. Stable `.key("...")` strings keep identity across commits. `memo(id, version, build)` (`crates/rune-el/src/memo.rs:693`) and `region(id, build)` (`crates/rune-el/src/memo/region.rs:32`) skip unchanged subtrees.
- Modal flows: `rune::machine` gives `step(state, event) -> Effects` state machines (`crates/rune-core/src/machine.rs`).
- Component kit: `rune-kit` (`crates/rune-kit`) has themed buttons, sliders, menus, markdown and more. Its look is opencode's, not ours.

## 2. Windows

- Size and min size: `AppSpec::size` and `AppSpec::min_size` in points (`crates/rune-host/src/app/spec.rs:9`). Min size defaults to 420×400. `Tx::set_window_size_limits` changes it at run time (`crates/rune-el/src/el/tx/window.rs:453`).
- Title: `AppSpec::title`, `Tx::set_title` (`window.rs:152`).
- Title bar: the OS title bar by default. `App::titlebar(Titlebar)` lets the view draw it, with the OS caption buttons on top (`crates/rune-host/src/app/options/window_policy.rs:135`, `crates/rune-el/src/window/titlebar.rs:32`). `El::window_drag` makes any element a drag handle (`crates/rune-el/src/el/layout/pointer.rs:44`).
- Native menus: `App::menu_item(MenuItem)` (`crates/rune-host/src/app/menu.rs:17`). Windows has a Win32 backend (`crates/rune/src/native_menu/win32_tests.rs`). Context menus: `Tx::popup_menu` (`crates/rune-el/src/popup_menu/mod.rs:98`).
- Multiple windows: `App::window(WindowSpec<T>)` for a new state type (`crates/rune-host/src/app.rs:582`). `App::shared_window` shares the main state (`app.rs:598`). `rune::run_windows` starts many at once (`start.rs:32`).
- Placement: `App::window_placement` restores saved geometry (`crates/rune-host/src/window/placement.rs:246`).
- DPI: per-monitor v2 awareness and `WM_DPICHANGED` (`crates/rune-window/src/win32/dpi.rs:1`). Layout is in points. `Tx::scale` gives device pixels per point (`crates/rune-el/src/el/tx.rs:551`). `Cx::zoom` gives a page-zoom factor (`crates/rune-el/src/runtime/cx.rs:633`).
- Single instance: `rune::single_instance(id)` (`crates/rune-shell/src/open_url/instance.rs:73`).

## 3. Layout

- Engine: `rune-layout`, its own Flexbox, CSS Grid and Block engine (`crates/rune-layout`).
- Defaults differ from CSS (`crates/rune/README.md:155`):
  - every element is `display: flex`, `position: relative`, `box-sizing: border-box`;
  - `flex-shrink` is **0**, not 1;
  - text stays on one line until `.wrap()`;
  - borders take 0 layout width unless `.border_layout()`.
- Builders: `row()`, `col()`, `el()`, `text()`. Sizing: `.w()`, `.h()`, `.size()`, `.w_full()`, `.grow()`, `.shrink()`, `.min_w()`, `.max_w_full()`. Spacing: `.gap()`, `.p()`, `.px()`, `.mt()`.
- Grid: `.grid_columns(&[GridTrack])` (`crates/rune-el/src/el/layout/place.rs:319`), `.grid_place()`.
- Absolute: `.absolute(left, top)` (`place.rs:388`), `.absolute_frac()` (`place.rs:401`).
- Scroll: `.scroll(ScrollSpec)` (`crates/rune-el/src/el/scroll.rs:35`), `.scroll_x()` (`scroll.rs:60`). Rune draws its own scroll bars and follows the OS "show scroll bars" setting (`Cx::scroll_bars`, `crates/rune-el/src/runtime/cx.rs:762`).
- Clip: `.clip_rounded(r)` (`crates/rune-el/src/el/visuals/paint.rs:550`), `.clip_soft(fade)` (`paint.rs:24`).
- Z-order: `.paint_order(i16)` acts like CSS `z-index` among siblings (`crates/rune-el/src/el/motion.rs:369`).
- Popovers and menus: `.anchored(key, side, align, gap)` flips and clamps inside the window (`crates/rune-el/src/el/anchor.rs:107`). `.anchored_fit` also clamps height (`anchor.rs:136`). `.above(key, gutter)` (`anchor.rs:94`).
- Modals: `.modal(click_outside, dismiss)` traps focus (`crates/rune-el/src/el/focus/modal.rs:71`). `.on_escape` closes the top surface (`modal.rs:91`).
- Tooltips: `.help(text)` (`crates/rune-el/src/el/help.rs:289`).
- Big lists: `.virtual_rows(count, est_height, key, build)` (`crates/rune-el/src/el/virtual_list`), plus `virtual_grid` and `virtual_items` (`crates/rune-el/src/el/items.rs:110`).
- Container size: `.on_layout(|s, rect| ..)` reports a rect (`crates/rune-el/src/el/layout_watch.rs:375`). It plays the role of `ResizeObserver`.

## 4. Styling

Styles are builder calls in Rust. There is no CSS. Values are points and `Color`.

```rust
el().fill(Color::srgb(0xffffff)).border(1.0, Color::srgb(0xe6e6e6)).radius(8.0)
    .box_shadow(Shadow { y: 1.0, blur: 2.0, color: Color::srgba(0x0000000d), ..Shadow::default() })
    .box_shadow(Shadow { y: 4.0, blur: 12.0, spread: -4.0, color: Color::srgba(0x0000001f), ..Shadow::default() })
    .hover(Color::srgb(0xefefef)).motion(Spring::new(0.18, 0.0))
```

- Colors: `Color::srgb(0xRRGGBB)` and `Color::srgba(0xRRGGBBAA)` (`crates/rune-core/src/color.rs:309`), `hex("#..")` (`color.rs:526`), `oklch`. Colors animate in premultiplied OKLab.
- Fill and border: `.fill`, `.border(width, c)` (`paint.rs:18`), `.border_sides([t, r, b, l], c)` (`paint.rs:345`), `.border_gradient(w, top, bottom)` (`paint.rs:375`), `.border_dash(dash, gap)` (`paint.rs:101`).
- Radii: `.radius(r)`, per-corner radii, and squircle corners.
- Shadows: `.shadow(y, blur, c)` (`paint.rs:112`), `.box_shadow(Shadow)` with x, y, blur, spread and inset (`paint.rs:121`, `crates/rune-el/src/el/visuals/mod.rs:33`). Each call adds one layer, like a CSS shadow list. Also `.drop_shadow(x, y, blur, c)` (`paint.rs:129`), `.text_shadow` (`crates/rune-el/src/el/text/effects.rs:141`). Blur follows CSS (`blur = 2σ`).
- Gradients: `.gradient(top, bottom)` (`paint.rs:144`), `.linear_gradient(angle, stops)` (`paint.rs:167`), `.radial_gradient` (`paint.rs:152`). Gradients interpolate in OKLab, not sRGB like CSS.
- Opacity: `.opacity(o)` per element (`paint.rs:22`). `.layer_opacity(a)` fades a whole subtree as one layer, like CSS `opacity` (`paint.rs:497`).
- Filters: `.grayscale`, `.hue_rotate`, `.color_matrix` (`crates/rune-el/src/el/visuals/color_filter.rs:68`). Backdrop blur: `.backdrop_blur` (`crates/rune-el/src/el/backdrop.rs:261`).
- Hover and press: `.hover(c)` (`crates/rune-el/src/el/visuals/interaction.rs:8`), `.hover_fill`, `.press_fill` (`interaction.rs:53`), `.hover_border`, `.press_scale`. These change without a view run.
- Theme tokens: `tok::theme(dark)` gives rune's own palette (`crates/rune-core/src/tok.rs:229`). We will define our own token struct with the web values instead.
- Light and dark: `Cx::system_dark()` reads the OS setting (`crates/rune-el/src/runtime/cx.rs:638`). A change re-runs the view. `Tx::set_color_scheme` and `App::color_scheme` set the native chrome (`crates/rune-el/src/el/tx/window.rs:174`, `crates/rune-host/src/app/options/window_policy.rs:86`).
- Motion:
  - springs: `.motion(Spring::new(duration, bounce))` (`crates/rune-motion/src/spring.rs:46`, `crates/rune-el/src/el/motion.rs:340`);
  - timed curves: `Curve::tween(duration, Easing::cubic(x1, y1, x2, y2))` matches CSS `cubic-bezier` (`crates/rune-motion/src/curve.rs:23`, `crates/rune-motion/src/easing.rs:41`);
  - enter and exit: `.transition_motion(enter, exit)` (`crates/rune-el/src/el/motion.rs:482`), `Transition` (`motion.rs:461`);
  - keyframes and loops: `Keyframes` (`crates/rune-motion/src/keyframes.rs:31`), `Sequence::repeating`;
  - reduced motion: rune swaps spatial travel for a fade.

## 5. Text

- Shaping: Parley, with a two-tier shape and line-break cache (`crates/rune/README.md:268`). Windows rasterizes with `WindfoilChromium` by default, a GPU outline path with Skia text gamma. `DirectWrite` and `ClearType` modes also exist (`App::font_smoothing`).
- Built-in font: **Inter** Regular, Medium and SemiBold (`crates/rune-text-fonts/assets/`). The web app uses Inter 400, 500, 600 and 700, so we must ship a Bold face.
- Custom fonts: `AppSpec::fonts: &[&'static [u8]]` replaces the built-in Inter (`crates/rune-host/src/app/spec.rs:9`). `Tx::add_font(bytes)` adds TTF, OTF or variable fonts at run time (`crates/rune-el/src/el/tx/appearance.rs:180`).
- `TextStyle` (`crates/rune-core/src/tok.rs:93`) has `size`, `weight`, `family`, `line_height` (points, 0 means 1.25 × size), `tracking` (letter spacing in points), `variations`, `features` and `italic`.
- OpenType features: `TextStyle::features` or `.font_features([(*b"cv11", 1)])` (`crates/rune-el/src/el/text/spans.rs:685`). The web sets `font-feature-settings: "cv11"`.
- Layout: `.wrap()` (`crates/rune-el/src/el/text/wrap.rs:38`), `.max_lines(n)` (`wrap.rs:377`), `.truncate()` (`wrap.rs:95`), `.line_height_mode` (`crates/rune-el/src/el/text.rs:418`).
- Editing: `text_input(&TextEdit, style)` (`crates/rune-el/src/el/input.rs:101`) with `.on_edit(|s| &mut s.field)` (`crates/rune-el/src/el/text/selection/field.rs:162`). `TextEdit` lives in `crates/rune-edit`. It has undo, multi-caret, rich marks and HTML clipboard.
- Selection: `.selectable(true)` on read-only text (`crates/rune-el/src/el/text/selection.rs:22`).
- IME: Windows IMM32 with clauses and reconversion (`crates/rune/README.md:277`).
- Clipboard: `Tx::copy(text)` (`crates/rune-el/src/clipboard/tx.rs:166`), `Tx::copy_image` (`tx.rs:303`), `Tx::copy_formats` for custom MIME types (`tx.rs:391`), `Tx::read_clipboard` (`tx.rs:477`), `Tx::read_clipboard_format(mime)` (`tx.rs:515`). `ClipboardContent` carries text, HTML, RTF, PNG, files and URL (`crates/rune-transfer/src/clipboard/content.rs:84`).

## 6. Input

- Press and drag: `.on_press`, `.on_double_press` (`crates/rune-el/src/el/handlers/press_drag.rs:109`), `.on_secondary_press` (`press_drag.rs:181`), `.on_drag(|s, drag, tx| ..)` with pointer capture (`press_drag.rs:223`). `.pointer_buttons([..])` picks buttons (`crates/rune-el/src/input/canvas_input.rs:661`). `.on_button` handles extra buttons (`canvas_input.rs:688`).
- Hover and move: `.on_hover` (`crates/rune-el/src/el/layout/pointer.rs:253`), `.on_pointer_move` (`pointer.rs:204`), `.on_hover_change`.
- Wheel and gestures: `.on_wheel(|s, WheelEvent, tx| -> bool)` (`canvas_input.rs:523`), `.on_magnify` for pinch (`canvas_input.rs:581`), `.on_rotate` (`canvas_input.rs:633`), `.on_touch` (`canvas_input.rs:726`).
- Keyboard: `App::on_key_capture` is a window-wide keymap that runs first (`crates/rune-host/src/app/options.rs:182`). `.on_key` bubbles from focus (`crates/rune-el/src/el/focus.rs:257`). `.on_key_up` (`canvas_input.rs:783`). `.key_layer` routes keys to an open popup (`modal.rs:152`). `Mods::cmd` maps to Ctrl on Windows. The full order has 13 steps (`crates/rune/README.md:303`).
- Focus: `.focusable(true)` (`focus.rs:765`), `Tx::focus(key, ring)` (`crates/rune-el/src/el/tx/focus.rs:54`), focus groups and Tab order are built in.
- Cursors: `.cursor(Cursor)` (`pointer.rs:10`), `Tx::set_cursor` (`crates/rune-el/src/el/tx/window.rs:627`). The `Cursor` enum has Default, Pointer, Text, Grab, Grabbing, NotAllowed, Move, AllScroll and many resize shapes (`crates/rune-el/src/input/cursor.rs:31`). Custom cursors: `CursorImage::png(bytes, hot)` (`cursor.rs:525`) or `CursorImage::rgba(w, h, rgba, hot, scale)` (`cursor.rs:547`), up to 256 px a side. No SVG cursor input.
- File drop: `.on_drop_files(|s, &[PathBuf], tx| ..)` (`crates/rune-el/src/el/drop.rs:476`), `.accepts_drag` (`drop.rs:569`), `.on_drop_hover` (`drop.rs:581`), `.on_drop_text`. Drag out: `.drag_out` with `DragItem`.
- Paste with no field focused: `.on_paste` on the root (`crates/rune-el/src/el/handlers/text.rs:300`).

## 7. 2D drawing

Rune has no immediate-mode canvas like Canvas 2D. Drawing goes through retained vector `Shape` values, element transforms, raw pixel buffers, or a custom GPU compositor.

```rust
let path = Path::new().move_to([4.0, 50.0])
    .cubic_to([40.0, -20.0], [80.0, 120.0], [116.0, 50.0])
    .quad_to([150.0, 0.0], [186.0, 50.0]).close();
let style = StrokeStyle::new();
let shape = Shape::new()
    .fill_path(&path, fill)
    .stroke_path_styled(&path, 2.0, &style, stroke)
    .view_box(200.0, 100.0);
canvas(shape).key("art").size(200.0, 100.0).rotate(0.3)
```

- `Shape` (`crates/rune-shape/src/lib.rs:164`): `fill`, `stroke`, `line`, `rect`, `rounded_rect`, `fill_path`, `fill_path_with(FillRule)`, `stroke_path`, `fill_svg`, `stroke_svg`, `triangles` and `view_box`. Gradients: `push_gradient` (`lib.rs:208`).
- Styled strokes: `stroke_path_styled(path, width, &StrokeStyle, color)` (`crates/rune-shape/src/stroke.rs:247`). `LineJoin` is Miter, Round or Bevel (`stroke.rs:56`). Dashes follow SVG 2 / Chromium. `LineCap` is in `lib.rs:55`.
- `Path` (`crates/rune-shape/src/path.rs:93`): `move_to`, `line_to`, `quad_to`, `cubic_to`, `arc`, `close`, `polygon`, `rotated(rad, pivot)` (`path.rs:294`), `bounds` (`path.rs:312`), `length`, `sample_at`, `from_svg(d)` (`path.rs:177`).
- Show a shape: `canvas(shape)` (`crates/rune-el/src/el.rs:530`) or `.shape(shape)` on any element (`crates/rune-el/src/el/visuals/paint.rs:456`).
- Transforms on elements: `.rotate(rad)` (`crates/rune-el/src/el/visuals/motion.rs:143`), `.scale(k)` (`motion.rs:22`), `.skew_xy` (`motion.rs:76`), `.transform_4x4(m)` (`motion.rs:283`), `.origin(x, y)` (`motion.rs:364`). A transform applies to the whole subtree, text included.
- Pan and zoom without view runs: `.live_offset(Live<[f32; 2]>)` (`crates/rune-el/src/el.rs:588`), `.live_scale(Live<f32>)` (`el.rs:598`), `.live_rotation` (`el.rs:640`) with `Tx::live_only()` (`crates/rune-el/src/el/tx.rs:613`).
- Hit testing: rune hit-tests element rects in paint order. It does not hit-test inside a `Shape`. `Area::contains(p)` exists for filled areas (`crates/rune-shape/src/area.rs:351`). Path hit tests stay in our own geometry code, as in the web app today.
- Raster images: `ImageCache::load(bytes)` decodes off the UI thread (`crates/rune-image/src/cache/load.rs:77`). PNG, JPEG, WebP, GIF, BMP and ICO are default features. `load_scaled` and `load_resized` exist (`load.rs:253`, `load.rs:333`). Draw with `.pixels(&Pixels)` (`crates/rune-el/src/el/visuals/image.rs:11`) or `.pixels_fit(&Pixels, SurfaceFit)` (`image.rs:27`). `.image_filter` picks sampling (`image.rs:128`). `crop_and_encode`, `to_png` and `encode_png_rgba8` come from `rune::image` (`crates/rune/src/lib.rs:487`).
- Dynamic pixels: `Pixels::from_rgba(w, h, rgba)` (`crates/rune-image/src/pixels.rs:370`). `ImageCache::rgba_into(&target, w, h, bytes)` swaps contents without a view run (`crates/rune-image/src/cache.rs:443`). This suits CPU-drawn tiles.
- SVG: `ImageCache::svg(bytes, size_pt, scale)` rasterizes an SVG (`load.rs:389`), with the first-party `rune-svg` crate. `svg` and `svg-raster` are default features. `svg-text` is opt-in.
- Custom GPU: `App::compositor` with a `Compositor<S>` and `.effect(mark)` slots gives raw wgpu passes inside rune's frame (`crates/rune/src/compose.rs`, `examples/gpu-compute`).
- A full Skia-style canvas is an open umbrella issue, not a feature (anomalyco/rune#10338).

## 8. Async

- Rune has no async runtime. Work runs on threads.
- `rune::task::spawn(name, work)` runs a job on a shared pool (`crates/rune-core/src/task.rs:173`). `task::spawn_background` is for low-priority jobs. `task::serve` runs a long-lived service thread (`task.rs:231`).
- `rune::Latest<T>` runs debounced latest-wins queries and drops stale answers (`crates/rune-core/src/latest.rs:202`).
- Results reach the UI in three ways:
  - `AppHandle::update(|s, tx| ..)` from any thread (`crates/rune-host/src/app/handle.rs:260`); get it from `App::handle` (`crates/rune-host/src/app.rs:709`);
  - a `Waker` from `AppSpec::setup` wakes `poll`, which drains a channel (`spec.rs:9`);
  - `Tx::read_clipboard` and the file dialogs call back on the UI thread.
- Timers: `Tx::wake_after(Duration)` (`crates/rune-el/src/el/tx.rs:409`), `Tx::wake_at(t)` (`tx.rs:568`), `Tx::request_poll` (`tx.rs:440`).
- Any channel crate works, for example `std::sync::mpsc` or `crossbeam-channel`. Tokio also works on its own threads.

## 9. File dialogs

Needs the `native-file-dialog` feature. It is not on by default (`crates/rune/Cargo.toml:176`).

```rust
let opts = FileDialogOptions {
    title: "Open project".into(),
    filters: vec![("Mappd".into(), vec!["mappd".into()])],
    ..Default::default()
};
tx.open_file(opts, |s: &mut State, picked, tx| { });
```

- `FileDialogOptions` has `title`, `directory`, `file_name`, `filters: Vec<(name, Vec<ext>)>` and `add_to_recent` (`crates/rune-el/src/file_dialog.rs:15`).
- Open: `Tx::open_file`, `Tx::open_files` (`crates/rune-el/src/file_dialog/tx.rs:132`).
- Save: `Tx::save_file` (`tx.rs:151`), `Tx::save_file_with_filter` returns the chosen filter (`tx.rs:167`).
- Folders: `Tx::open_folder` (`tx.rs:196`).
- Handle based: `Tx::pick_file`, `pick_files`, `pick_save_file` (`tx.rs:254`, `tx.rs:269`, `tx.rs:288`).
- Message boxes: `MessageDialog` (`crates/rune/src/message_dialog.rs`).
- Reveal and open: `Tx::open_path`, `Tx::reveal_path`.

## 10. Storage

- App paths: `AppDirs::new(app_id)` gives `config`, `data`, `cache`, `state`, `logs`, `home` and `downloads` (`crates/rune-core/src/dirs.rs:181`).
- Preferences: `Prefs::open(app_id)` is a small persistent key-value store with `get` and `set` (`crates/rune-core/src/prefs.rs:115`, `prefs.rs:211`, `prefs.rs:218`). It suits theme choice and window placement.
- Files: plain `std::fs`. `rune-fs-watch` watches folders.
- Secrets: `rune::credentials`.
- No database. Rune has nothing like IndexedDB. We bring our own store (see Gaps).

## 11. Testing

- Headless runtime: `Runtime::new(state, view, size, Env)` (`crates/rune-runtime/src/runtime.rs:448`). Drive it with `rt.frame(dt)` (`crates/rune-runtime/src/runtime/api/frame.rs:51`).
- Input: `pointer_down`, `pointer_up` (`crates/rune-runtime/src/runtime/input/api.rs:98`), `wheel` (`api.rs:157`), `key(KeyEvent)` (`api.rs:303`), `drop_files` (`crates/rune-runtime/src/runtime/input/api/surfaces.rs:30`).
- Queries: `find(key)` (`crates/rune-runtime/src/runtime/api/elements.rs:34`), `presented(key)` (`elements.rs:230`), `focus_by_role` (`elements.rs:214`), `accessibility_json` (`crates/rune-runtime/src/runtime/api/a11y.rs:137`), `rt.state`.
- Whole app: `App::headless_runtime(size, env)` (`crates/rune-host/src/app/headless.rs:25`).
- CLI on every debug build: `--snap out.png`, `--tree tree.json`, `--script steps.json`, `--strip`, `--video`, `--scene NAME` (`crates/rune/README.md:425`).
- `examples/hello/src/main.rs` has a full test that clicks a switch and checks a spring.
- Logic tests stay plain `cargo test`. No display server is needed.

## 12. Maturity

- Version 0.0.1. No releases. Pin a `dev` rev. The API moves fast: `CHANGELOG.md` has 8,040 lines.
- 14.5k GitHub stars. 417 open issues on 2026-12-25. The team takes no pull requests, only issues (`README.md:100`).
- Windows is a first-class target: D3D12 through wgpu with WARP fallback, precompiled DXBC shaders, CPU-first frame 1, UI Automation, IMM32, Win32 menus, toasts and Mica.
- opencode desktop 2.6.0 ships on rune, so the Windows path sees real use.
- Open issues that touch us:
  - #9142: Windows text renders about 2.6% heavier than Electron and ClearType. This affects a pixel match.
  - #11769: opening a second window overflows the main-thread stack in debug builds.
  - #11896: the mouse wheel stops after the user returns to a window by keyboard.
  - #11873: custom-titlebar caption buttons slide on maximize and restore.
  - #11886: the slow shader compiler runs even after `set_dxc_path`.
  - #11073: 305 compiler warnings on `cargo check`.
  - #10338: no Skia-style canvas yet.

## Web needs mapped to rune

Sources: `apps/web/docs/*.md`, `apps/web/package.json`, `apps/web/src`, `apps/web/src/tailwind.css`, `apps/web/src/app.css`, `apps/web/index.html`. A separate inventory is in progress; check this table against it.

Confidence: **H** means a direct feature with a source ref. **M** means it works with some glue or needs a check. **L** means a gap with a workaround.

| Web need | Rune feature | Conf. | Gap notes |
| --- | --- | --- | --- |
| App shell: top strip, left and right panels, stage, tool rail, bottom strip (`docs/app.md`) | `row`/`col` flex, fixed widths (`--left: 250px`, `--right: 268px`, `--top: 44px`, `--bottom: 34px`) | H | Mind `flex-shrink: 0` default. |
| Right panel hides with a drawer ease (`--ease-drawer`, 300/200 ms) | `.transition_motion`, `Curve::tween` + `Easing::cubic` (`crates/rune-motion/src/easing.rs:41`) | H | |
| "Too small" screen below 1100×660 (`app.css`) | `AppSpec::min_size` = (1100, 660) | H | Native min size replaces the CSS screen. |
| Light and dark themes with system default and override (`tailwind.css` `:root`, `data-theme`, `localStorage mappd:theme`) | `Cx::system_dark`, own token struct, `Prefs` for the override, `Tx::set_color_scheme` | H | Port each CSS var to a Rust const per theme. |
| Inter 400/500/600/700 with `cv11` (`index.html`, `tailwind.css`) | Built-in Inter 400/500/600, `AppSpec::fonts`, `.font_features` | M | The bundled Inter faces carry a `cv11` tag. Ship Inter Bold too, since `AppSpec::fonts` replaces the whole built-in set. |
| Type scale 11/12/13/15 px, line height 1.45 | `TextStyle::new(size, weight).lh(..)` | H | |
| Radii 3 to 12 px, borders, layered shadows (`--sh-pop`, `--sh-dlg`, `--shade`) | `.radius`, `.border`, `.box_shadow` (one call per layer), `.shadow_outside` | H | Shadows stack and use CSS blur. Check spread by eye. |
| Inset shadows and gradient faces on keys and segments (`--seg-on`, `--seg-on-shadow`, `--key-top/bot`) | `.box_shadow` with inset, `.gradient`, `.border_gradient` | M | OKLab gradients differ a little from CSS sRGB gradients. Use two close stops if needed. |
| Hover, active and focus-visible ring (`:focus-visible` 1.5 px outline, offset 2) | `.hover`, `.press_fill`, focus ring options | M | Check the ring offset and width options. |
| Keyframe animations: pop-in, float-in, fade, spin, pulse, slide (`app.css`) | `.transition_motion`, `Keyframes`, `Sequence::repeating`, `.rotate` | H | |
| Tooltips (`[data-tip]`, `Tips.ts`) | `.help(text)` or own `anchored` popover | M | Use our own popover to match the look. |
| Menus and selects (`MenuSelect.ts`, `StageMenu.ts`, `rowMenu.ts`) | `.anchored`, `.anchored_fit`, `.key_layer`, `.on_escape` | H | Draw them ourselves, not native menus. |
| Dialogs: projects, import (`ProjectsDialog.ts`, `ImportDialog.ts`) | `.modal`, `.on_escape`, `--scrim` fill | H | |
| Custom scroll bars (10 px, round thumb, `--border-strong`) | Rune's own scroll bars | M | Styling hooks are thin. Match may need our own bar drawn over `on_scroll_offset`. |
| Element list with virtual scroll, search, drag to restack, rename (`LeftPanel.ts`, `rowDrag.ts`) | `.virtual_rows`, `text_input`, `.on_drag`, `.paint_order` | H | |
| Names view: key grid with sort, filter, keyboard nav (`NamesView.ts`, `gridKeys.ts`) | `virtual_grid`, `.on_key`, focus groups, `text_input` | H | |
| Text fields everywhere (`Field.ts`, `pointInput.ts`, `textEditor.ts`) | `text_input` + `TextEdit` | H | |
| Color picker (`ColorPicker.ts`) | `.linear_gradient`, `.on_drag`, `Shape` | H | |
| Stage: draw rect, circle, text, pen paths with Béziers, fill, stroke, opacity (`raster/draw.ts`) | `Shape` + `Path` (`cubic_to`, `quad_to`), `stroke_path_styled` (miter/round join, caps), `.opacity` | M | No dashes needed today. Retained `Shape` per element may cost too much at demo scale; see Gaps G1. |
| Stage: rotate elements (`draw.ts` transform, `domain/rotation.ts`) | `.rotate` on the element, or `Path::rotated` | H | |
| Stage: text elements wrapped to a box (`draw.ts` `measureText` wrap) | `text().wrap()` in an absolute box with `.rotate` | M | Parley line breaks may differ from Chrome `measureText`. See G4. |
| Stage: images with crop and smoothing (`cropper.ts`, `imagePlace.ts`) | `ImageCache::load`, `.pixels_fit`, `.clip_rounded`, `crop_and_encode`, `.image_filter` | H | |
| Stage: camera pan and zoom, wheel and pinch (`camera.ts`, `stageInput.ts`) | `.live_offset`, `.live_scale`, `Tx::live_only`, `.on_wheel`, `.on_magnify` | H | |
| Stage: dot grid background (`--stage-dot`) | `Shape` dots or a tiled `Pixels` (`.pixels_tile`) | H | |
| Stage: selection boxes, handles, point overlay, frame label (`overlays/`, `points/`) | Absolute elements and `Shape` over the canvas | H | |
| Stage: hit testing and snapping (`engine/indexes/spatial.ts`) | Own geometry code (port as is) | H | Rune does not hit-test inside shapes; we never relied on that. |
| Stage: raster worker with tiles and drag layers (`docs/stage.md`, `raster.worker.ts`) | `task::spawn` + CPU raster + `ImageCache::rgba_into`, or plain GPU `Shape`s | M | See G1. |
| Custom SVG cursors with hot spots (`stage/cursors/*.svg`) | `CursorImage::rgba` from SVG rasterized at 2× by `ImageCache::svg`, or PNGs made at build time | M | No SVG input to cursors. See G3. |
| Keyboard shortcuts and key chips (`shortcuts.ts`, `ui/keys.ts`) | `App::on_key_capture`, `Mods::cmd`, `.on_key` | H | |
| Pointer capture, double click, context menu (`pointer.ts`) | `.on_drag`, `.on_double_press`, `.on_secondary_press` | H | |
| Copy and paste of shapes and images (`stage/input/clipboard.ts`) | `Tx::copy_formats` (custom MIME), `Tx::read_clipboard`, `Tx::read_clipboard_format`, PNG in `ClipboardContent` | H | |
| File drop on stage and import (`"drop"` handlers) | `.on_drop_files`, `.accepts_drag`, `.on_drop_hover` | H | |
| Open file (`DrawStage.ts` file input), save (`showSaveFilePicker`, download links) | `native-file-dialog`: `Tx::open_file`, `Tx::save_file` with filters | H | Turn on the feature. |
| Persistence in IndexedDB with pages, change log, blobs (`docs/persistence.md`) | `AppDirs::data` + own store | L | See G2. |
| Multi-tab owner, read-only, takeover (`docs/tabs.md`, `BroadcastChannel`, `navigator.locks`) | `rune::single_instance`, `App::shared_window` | L | No tabs on desktop. See G5. |
| Background workers for ingest and raster (`ingest.worker.ts`, `raster.worker.ts`) | `task::spawn`, `AppHandle::update`, `Waker` | H | |
| `.mappd` zip, SVG import and export, CSV/TSV, Excel (`transfer/`, `xlsx`) | None built in | L | Use crates. See G6. |
| SHA-256 of image blobs (`crypto.subtle`) | None public | L | Use the `sha2` crate. |
| Compression streams (`CompressionStream`) | None public | L | Use `flate2` or the `zip` crate. |
| Undo and redo, engine, history (`engine/`) | Plain Rust | H | Pure logic. |
| Unit and play tests (`*.test.ts`, `*.play.test.ts`, e2e via Playwright) | `cargo test`, `Runtime`, `App::headless_runtime`, `--script`, `--snap` | H | |
| Demo projects (`demos/starry-night.bin`, 2 MB) | `include_bytes!` | H | Also a load test for G1. |

## Gaps and workarounds

| Id | Gap | Workaround | Blocks 1-1? |
| --- | --- | --- | --- |
| G1 | No immediate-mode 2D canvas. A retained `Shape` per element may cost too much CPU on commit for big scenes such as the starry-night demo. | Plan A: one `canvas(Shape)` per visible element with `memo` keyed by element version, inside a `.live_offset`/`.live_scale` camera. Plan B: keep the web design. Rasterize tiles off-thread with `tiny-skia` (Canvas-2D-like paths, joins, caps, transforms), push them through `ImageCache::rgba_into`, and draw text into tiles with `cosmic-text` or `swash`. Plan C: a `Compositor` with `vello`. Benchmark A against the demo first. | No, if A or B meets frame budget. Flag as **high risk** until a benchmark runs. |
| G2 | No IndexedDB or built-in database. | Store projects under `AppDirs::data`. Use SQLite (`rusqlite` with `bundled`) for pages, change log and grid blocks, and content-addressed blob files for images. Keep the page and log record layout from `persistence/format`. | No. |
| G3 | Cursors take PNG or RGBA only, not SVG with CSS `image-set`. | Rasterize each `stage/cursors/*.svg` at 1× and 2× with `ImageCache::svg` or `resvg` at start up, then build `CursorImage::rgba` with the same hot spots. | No. |
| G4 | Text layout uses Parley and Windfoil, not Chrome. Line breaks and glyph weight may differ by a pixel or a word (#9142). | Wrap stage text with rune's layout everywhere, so measure and draw agree. Try `FontSmoothing::DirectWrite` or `ClearType` for weight. Accept small sub-pixel drift. | Partly. An exact pixel match of text is not reachable. Layout and function can match. |
| G5 | No browser tabs, so no owner, read-only or takeover flow. | Use `rune::single_instance` so a second launch focuses the first. The user chose single instance for now and will add a multi-tab or multi-window flow later. Items in area A-18 are deferred by user. | No. Deferred by user. |
| G6 | No zip, CSV, Excel, XML or SHA-256 helpers in the public API. | `zip`, `csv`, `calamine` (read Excel), `quick-xml`, `sha2`, `serde_json`. | No. |
| G7 | Scroll bar styling hooks are thin. | Hide the system bar where needed and draw our own thin bar from `on_scroll_offset` and `ScrollPos`. | No. |
| G8 | Gradients mix in OKLab, not sRGB. | Add a mid stop computed in sRGB where a gradient looks off. | No. |
| G9 | Pre-release API with no releases. | Pin one rev for the whole port. Bump on purpose, with `scripts/check_rune_pins.py`. | No. |
| G10 | rune commits no view after a key or wheel handler that returns false, so a tooltip that such an event hides stays drawn. | `mappd-ui` puts the tip layer in a `RetainedRegion` and calls `Tx::invalidate_region` when a passed-through key or wheel hides a tip. | No. |

Gaps that could block a 1-1 match: **G1** (until a benchmark proves a plan) and **G4** (exact text pixels). All others have direct workarounds.
