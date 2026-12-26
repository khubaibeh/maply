use mappd_model::engine::LockState;
use mappd_theme::controls::field::RING;
use mappd_theme::controls::search::{PROJECT_H, PROJECT_MAX_W, PROJECT_MIN_W};
use mappd_theme::layout::{CssLayout, spacer};
use mappd_theme::{Icon, Theme, border, radius, shell, typography};
use mappd_ui::bits::{Lead, Tone, notice, notice_button_size, sep};
use mappd_ui::brand::{Access, brand};
use mappd_ui::button::{Button, Look, Size};
use mappd_ui::focus::FocusRing;
use mappd_ui::menu::{ItemTone, Mark, Menu, MenuItem, Place};
use mappd_ui::segment::{Kind, Segment, Segmented};
use mappd_ui::tip::{Tip, TipSide};
use rune::{Color, El, Key, Shadow, Tx, row, text, text_input};

use crate::state::{App, NAME_LIMIT, Phase, Request, Screen, ThemeChoice, TopMenu};
use crate::text::{OPENING, combo, mod_key, shift_key};

pub const NAME_PAD_X: f32 = 6.0;
pub const TRIGGER_SHIFT: f32 = -2.0;
pub const BRAND_PULL: f32 = -4.0;
pub const TOOLS_GAP: f32 = 2.0;
pub const TOOLS_SEP_X: f32 = 6.0;
pub const CENTER_GAP: f32 = 8.0;
pub const PROJECT_TRIGGER: &str = "project-trigger";
pub const BRAND: &str = "brand";
pub const SCHEME_TRIGGER: &str = "scheme-trigger";
pub const NAME_INPUT: &str = "project-input";

fn start_rename(s: &mut App, tx: &mut Tx) {
    if s.start_rename() {
        tx.focus(NAME_INPUT, false);
    }
}

fn project_name(app: &App, t: &Theme) -> El {
    let c = &t.colors;
    let name = app.doc_name();
    let editable = app.can_rename();
    let label = name.clone().unwrap_or_else(|| OPENING.to_owned());
    let tip = if editable {
        "Rename project".to_owned()
    } else {
        label.clone()
    };
    let enabled = editable || name.is_some();
    let button = row()
        .key("project-name")
        .role("button")
        .label(label.clone())
        .h(PROJECT_H)
        .min_w(PROJECT_MIN_W)
        .max_w(PROJECT_MAX_W)
        .px(NAME_PAD_X + border::HAIRLINE)
        .items_center()
        .justify_start()
        .radius(radius::MD)
        .fill(Color::TRANSPARENT)
        .focus_ring_web(t)
        .child(
            text(label)
                .font(typography::style(
                    typography::size::BASE,
                    typography::weight::MEDIUM,
                ))
                .color(c.text)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .tip(&tip);
    if enabled {
        button
            .hover_fill(c.hover)
            .press_fill(c.active)
            .focusable(true)
            .press_on_return()
            .on_press(start_rename)
    } else {
        button.disabled(true)
    }
}

fn rename_input(t: &Theme, edit: &rune::TextEdit) -> El {
    let c = &t.colors;
    let inner = NAME_PAD_X + border::HAIRLINE;
    let input = text_input(
        edit,
        typography::style(typography::size::BASE, typography::weight::MEDIUM),
    )
    .key(NAME_INPUT)
    .label("Project name")
    .single_line()
    .max_len(NAME_LIMIT)
    .color(c.text)
    .min_w(PROJECT_MIN_W - 2.0 * inner)
    .max_w(PROJECT_MAX_W - 2.0 * inner)
    .on_edit_opt(|s: &mut App| s.rename.as_mut())
    .on_submit(|s: &mut App, _: &mut Tx| s.commit_rename())
    .on_key(|s: &mut App, event, _| {
        if event.key == Key::Escape {
            s.cancel_rename();
            true
        } else {
            false
        }
    })
    .on_focus_change(|s: &mut App, focused, _| {
        if !focused {
            s.commit_rename();
        }
    });
    row()
        .key("project-field")
        .h(PROJECT_H)
        .items_center()
        .px(inner)
        .radius(radius::MD)
        .fill(c.fface)
        .css_border(border::HAIRLINE, c.ff_line)
        .box_shadow(Shadow {
            x: 0.0,
            y: 0.0,
            blur: 0.0,
            spread: RING,
            color: c.ff_ring,
            inset: false,
        })
        .child(input)
}

fn project(app: &App, t: &Theme) -> El {
    let name = match &app.rename {
        Some(edit) => rename_input(t, edit),
        None => project_name(app, t),
    };
    let trigger = Button::icon(PROJECT_TRIGGER, Icon::Chevron, "Project menu")
        .size(Size::Small)
        .on_press(|s: &mut App, _: &mut Tx| s.toggle_menu(TopMenu::Project))
        .build(t)
        .ml(TRIGGER_SHIFT);
    row()
        .key("project")
        .items_center()
        .min_w(0.0)
        .shrink()
        .child(name)
        .child(trigger)
}

pub fn project_menu(app: &App, t: &Theme) -> El {
    let opening = app.phase == Phase::Opening;
    let editable = app.can_rename();
    let has_doc = !opening;
    let item = |key: &str, label: &str, icon: Icon| {
        MenuItem::<App>::new(key, label).mark(Mark::Icon(icon))
    };
    let stored = app.has_session();
    let ask = |item: MenuItem<App>, request: Request, off: bool| {
        let press = request.clone();
        item.disabled(off || !request.ready())
            .on_press(move |s: &mut App, tx: &mut Tx| s.request(press.clone(), tx))
    };
    Menu::new(
        "project-menu",
        "Project menu",
        Place::Under {
            anchor: PROJECT_TRIGGER.into(),
        },
        |s: &mut App, _: &mut Tx| s.close_menu(),
    )
    .item(
        item("pm-rename", "Rename", Icon::Pencil)
            .disabled(!editable)
            .on_press(start_rename),
    )
    .item(ask(
        item("pm-new", "New project", Icon::FilePlus),
        Request::NewProject,
        !stored,
    ))
    .item(ask(
        item("pm-all", "All projects", Icon::Folder),
        Request::AllProjects,
        !stored,
    ))
    .sep()
    .item(ask(
        item("pm-demo", "New 50k demo", Icon::Shapes).hint("50,000"),
        Request::NewDemo,
        !stored,
    ))
    .item(ask(
        item("pm-starry", "Starry Night demo", Icon::Star).hint("200,000"),
        Request::NewStarryNight,
        !stored,
    ))
    .sep()
    .item(ask(
        item("pm-open", "Open file", Icon::Upload).hint(".mappd, .svg"),
        Request::OpenFile,
        opening || !stored,
    ))
    .item(ask(
        item("pm-import", "Import SVG", Icon::Image),
        Request::ImportSvg,
        !editable || app.reader(),
    ))
    .item(ask(
        item("pm-download", "Download project", Icon::Download),
        Request::DownloadProject,
        !has_doc || app.store_busy(),
    ))
    .item(ask(
        item("pm-export", "Export SVG", Icon::Download),
        Request::ExportSvg,
        !has_doc,
    ))
    .sep()
    .item(ask(
        item("pm-delete", "Delete project", Icon::Trash).tone(ItemTone::Danger),
        Request::DeleteProject,
        !stored || !has_doc || app.project.id.is_none(),
    ))
    .build(t)
}

pub fn scheme_menu(app: &App, t: &Theme) -> El {
    ThemeChoice::ALL
        .into_iter()
        .fold(
            Menu::new(
                "scheme-menu",
                "Color scheme",
                Place::Under {
                    anchor: SCHEME_TRIGGER.into(),
                },
                |s: &mut App, _: &mut Tx| s.close_menu(),
            ),
            |menu, choice| {
                let mark = if app.theme == choice {
                    Mark::Check
                } else {
                    Mark::Blank
                };
                menu.item(
                    MenuItem::new(
                        format!("scheme-{}", choice.label().to_lowercase()),
                        choice.label(),
                    )
                    .mark(mark)
                    .on_press(move |s: &mut App, tx: &mut Tx| {
                        s.set_theme(choice, tx);
                    }),
                )
            },
        )
        .build(t)
}

fn screen_tabs(app: &App, t: &Theme) -> El {
    let tab = |screen: Screen, key: &str, label: &str| {
        Segment::new(key, label)
            .tip(format!("{label}  N"))
            .on_press(move |s: &mut App, _: &mut Tx| s.set_screen(screen))
    };
    Segmented::new("screen-tabs", "Screen")
        .kind(Kind::Tabs)
        .segment(tab(Screen::Canvas, "tab-canvas", "Canvas"))
        .segment(tab(Screen::Names, "tab-names", "Names"))
        .selected(Some(match app.screen {
            Screen::Canvas => 0,
            Screen::Names => 1,
        }))
        .build(t)
        .on_key(|s: &mut App, event, _| {
            if matches!(event.key, Key::Left | Key::Right) {
                s.set_screen(s.screen.other());
                true
            } else {
                false
            }
        })
}

struct LockNotice {
    lead: Lead,
    message: &'static str,
    tone: Tone,
    action: &'static str,
    solid: bool,
    request: Request,
}

fn lock_notice(lock: LockState) -> Option<LockNotice> {
    let notice = |lead, message, tone, action, solid, request| LockNotice {
        lead,
        message,
        tone,
        action,
        solid,
        request,
    };
    match lock {
        LockState::Reader => Some(notice(
            Lead::Icon(Icon::Lock),
            "Open in another tab. You can look but not edit.",
            Tone::Plain,
            "Take over",
            true,
            Request::TakeOver,
        )),
        LockState::Waiting => Some(notice(
            Lead::Pulse,
            "Asking the other tab to let go…",
            Tone::Plain,
            "Cancel",
            false,
            Request::CancelTakeover,
        )),
        LockState::Moved => Some(notice(
            Lead::Icon(Icon::Tab),
            "Editing moved to another tab.",
            Tone::Plain,
            "Take back",
            true,
            Request::TakeOver,
        )),
        LockState::Removed => Some(notice(
            Lead::Icon(Icon::Trash),
            "Another tab deleted this project.",
            Tone::Warn,
            "Save as new",
            true,
            Request::SaveCopy,
        )),
        LockState::Behind => Some(notice(
            Lead::Icon(Icon::Tab),
            "Could not read the other tab's changes.",
            Tone::Warn,
            "Reload",
            true,
            Request::Reload,
        )),
        LockState::Closed => Some(notice(
            Lead::Icon(Icon::Tab),
            "A newer mappd opened in another tab.",
            Tone::Warn,
            "Reload",
            true,
            Request::Reload,
        )),
        LockState::Owner | LockState::None => None,
    }
}

pub fn lock_text(lock: LockState) -> Option<&'static str> {
    lock_notice(lock).map(|notice| notice.message)
}

fn center(app: &App, t: &Theme) -> El {
    let area = row()
        .key("top-center")
        .items_center()
        .gap(CENTER_GAP)
        .min_w(0.0)
        .shrink();
    match lock_notice(app.lock()) {
        Some(lock) => {
            let button = Button::text("lock-action", lock.action)
                .look(if lock.solid { Look::Solid } else { Look::Plain })
                .disabled(!lock.request.ready())
                .build(t);
            area.child(
                notice(t, Some(lock.lead), lock.message, lock.tone)
                    .key("lock-notice")
                    .child(notice_button_size(button)),
            )
        }
        None => area,
    }
}

fn tools(app: &App, t: &Theme) -> El {
    let doc = app.engine.doc();
    let blocked = app.reader();
    let undo_keys = combo(&[mod_key(), "Z"]);
    let redo_keys = combo(&[shift_key(), mod_key(), "Z"]);
    let with_label = |verb: &str, label: &Option<String>, keys: &str| match label {
        Some(label) => format!("{verb} {label}  {keys}"),
        None => format!("{verb}  {keys}"),
    };
    let undo = Button::icon(
        "undo",
        Icon::Undo,
        with_label("Undo", &doc.undo, &undo_keys),
    )
    .disabled(doc.undo.is_none() || blocked)
    .on_press(|s: &mut App, _: &mut Tx| s.undo())
    .build(t);
    let redo = Button::icon(
        "redo",
        Icon::Redo,
        with_label("Redo", &doc.redo, &redo_keys),
    )
    .disabled(doc.redo.is_none() || blocked)
    .on_press(|s: &mut App, _: &mut Tx| s.redo())
    .build(t);
    let scheme_icon = match app.theme {
        ThemeChoice::System => Icon::Monitor,
        ThemeChoice::Light => Icon::Sun,
        ThemeChoice::Dark => Icon::Moon,
    };
    let panel_tip = if app.panel_open {
        "Hide panel"
    } else {
        "Show panel"
    };
    row()
        .key("top-tools")
        .items_center()
        .gap(TOOLS_GAP)
        .child(undo)
        .child(redo)
        .child(sep(t).mx(TOOLS_SEP_X))
        .child(
            Button::icon("shortcuts", Icon::Keyboard, "Keyboard shortcuts")
                .disabled(!Request::Help.ready())
                .build(t)
                .tip_on("Shortcuts  ?", TipSide::DownEnd),
        )
        .child(
            Button::icon(SCHEME_TRIGGER, scheme_icon, "Color scheme")
                .on_press(|s: &mut App, _: &mut Tx| s.toggle_menu(TopMenu::Scheme))
                .build(t)
                .tip_on("Color scheme", TipSide::DownEnd),
        )
        .child(
            Button::icon("panel-toggle", Icon::PanelRight, "Properties panel")
                .on_press(|s: &mut App, tx: &mut Tx| {
                    let open = !s.panel_open;
                    s.set_panel(tx.clock(), open);
                })
                .build(t)
                .expanded(app.panel_open)
                .tip_on(panel_tip, TipSide::DownEnd),
        )
}

pub fn view(app: &App, t: &Theme) -> El {
    let access = if app.reader() {
        Access::Read
    } else {
        Access::Edit
    };
    row()
        .key("top-strip")
        .role("banner")
        .label("Project")
        .h_full()
        .min_w(0.0)
        .items_center()
        .gap(shell::TOP_GAP)
        .pl(shell::TOP_PAD_LEFT)
        .pr(shell::TOP_PAD_RIGHT)
        .fill(t.colors.chrome)
        .child(brand(BRAND, app.project.id.as_deref(), access).mr(BRAND_PULL))
        .child(project(app, t))
        .child(sep(t))
        .child(screen_tabs(app, t))
        .child(spacer())
        .child(center(app, t))
        .child(spacer())
        .child(tools(app, t))
}
