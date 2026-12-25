use mappd_theme::controls::menu as menu_tok;
use mappd_theme::{Icon, Scheme, Theme, sp, typography};
use mappd_ui::bits::{self, EmptyTone, Lead, PulseSize, Tone};
use mappd_ui::brand::{Access, brand};
use mappd_ui::button::{Button, Look, Size, Tone as IconTone};
use mappd_ui::chip::{Accent, Chip};
use mappd_ui::dialog::{Dialog, FootKind, dialog_foot, dialog_head};
use mappd_ui::field::{Field, FieldEvent, FieldKind, FieldState, Props};
use mappd_ui::kbd::{kbd, key_chips};
use mappd_ui::keys::Platform;
use mappd_ui::menu::{Mark, Menu, MenuAction, MenuItem, MenuSelect, Place};
use mappd_ui::search::{SearchSize, project_input, search_box};
use mappd_ui::segment::{ArrowButton, Kind, Segment, Segmented, arrow_group};
use mappd_ui::switch::{SwitchState, switch};
use mappd_ui::tip::TipSide;
use mappd_ui::ui::Ui;
use rune::{AppSpec, Cx, El, TextEdit, Tx, col, el, row, scene_focus, scene_hover, text};

struct Gallery {
    ui: Ui,
    scheme: Scheme,
    dialog: bool,
    menu: bool,
    x: FieldState,
    name: FieldState,
    bad: FieldState,
    off: FieldState,
    note: FieldState,
    query: TextEdit,
    rename: TextEdit,
}

impl Default for Gallery {
    fn default() -> Gallery {
        let mut x = FieldState::default();
        x.focus(&x_props());
        Gallery {
            ui: Ui::new(),
            scheme: Scheme::Light,
            dialog: false,
            menu: true,
            x,
            name: FieldState::default(),
            bad: FieldState::default(),
            off: FieldState::default(),
            note: FieldState::default(),
            query: TextEdit::new(""),
            rename: TextEdit::new("Paris metro"),
        }
    }
}

fn x_props() -> Props {
    Props::new("120", FieldKind::Number)
}

fn ignore(_: &mut Gallery, _: FieldEvent, _: &mut Tx) {}

fn fields(s: &Gallery, t: &Theme) -> El {
    let mut off = Props::new("Locked", FieldKind::Text);
    off.disabled = true;
    line([
        Field::new("f-x", "X", x_props())
            .tag("X")
            .unit("px")
            .build(t, &s.x, |s: &mut Gallery| &mut s.x, ignore)
            .w(120.0),
        Field::new("f-name", "Name", Props::new("", FieldKind::Text))
            .placeholder("Untitled")
            .build(t, &s.name, |s: &mut Gallery| &mut s.name, ignore)
            .w(140.0),
        Field::new("f-bad", "Key", Props::new("a1", FieldKind::Text))
            .tag("Key")
            .wide_tag()
            .invalid(true)
            .build(t, &s.bad, |s: &mut Gallery| &mut s.bad, ignore)
            .w(140.0),
        Field::new("f-off", "Locked", off)
            .build(t, &s.off, |s: &mut Gallery| &mut s.off, ignore)
            .w(120.0),
        el().w(120.0).child(
            MenuSelect::<Gallery>::new("sel", "Unit", "mm")
                .option("px", "Pixels")
                .option("mm", "Millimetres")
                .build(t),
        ),
        search_box(
            t,
            "find",
            "Search",
            &s.query,
            |s: &mut Gallery| &mut s.query,
            "Search layers",
            SearchSize::Base,
        )
        .w(200.0),
        project_input(t, "rename", "Project name", &s.rename, |s: &mut Gallery| {
            &mut s.rename
        }),
    ])
}

fn area(s: &Gallery, t: &Theme) -> El {
    line([
        Field::new(
            "f-note",
            "Note",
            Props::new("Two lines\nof notes", FieldKind::Area),
        )
        .build(t, &s.note, |s: &mut Gallery| &mut s.note, ignore)
        .w(260.0),
        brand("brand-none", None, Access::Edit),
        brand("brand-abc", Some("abc"), Access::Edit),
        brand("brand-read", Some("project-7"), Access::Read),
        Button::text("menu-trigger", "Actions")
            .lead(Icon::More)
            .pressed(true)
            .build(t),
    ])
}

const MAC: Platform = Platform::Mac;

fn menu(t: &Theme) -> El {
    Menu::new(
        "menu",
        "Actions",
        Place::Under {
            anchor: "menu-trigger".into(),
        },
        |_: &mut Gallery, _| {},
    )
    .offset(menu_tok::SIDE_OFFSET)
    .header("Untitled project")
    .item(MenuItem::action("m-cut", "Cut", MenuAction::Cut).keys([MAC.mod_key(), "X"]))
    .item(MenuItem::action("m-copy", "Copy", MenuAction::Copy).keys([MAC.mod_key(), "C"]))
    .item(
        MenuItem::action("m-paste", "Paste", MenuAction::Paste)
            .keys([MAC.mod_key(), "V"])
            .disabled(true),
    )
    .sep()
    .item(MenuItem::new("m-grid", "Show grid").mark(Mark::Check))
    .item(MenuItem::new("m-plain", "Plain row"))
    .item(
        MenuItem::new("m-starry", "Starry Night demo")
            .mark(Mark::Icon(Icon::Star))
            .hint("200,000"),
    )
    .item(MenuItem::action("m-del", "Delete", MenuAction::Delete).keys([MAC.delete_key()]))
    .sep()
    .header("Recent")
    .item(
        MenuItem::new("m-recent", "Field notes")
            .mark(Mark::Icon(Icon::Map))
            .hint("2 min ago"),
    )
    .build(t)
}

fn dialog(t: &Theme) -> El {
    Dialog::new("dlg", "Projects")
        .width(460.0)
        .part(dialog_head(
            t,
            "Delete project?",
            [Button::icon("dlg-x", Icon::Close, "Close")
                .no_tip()
                .build(t)],
        ))
        .part(
            col()
                .pt(0.0)
                .pr(18.0)
                .pb(16.0)
                .pl(18.0)
                .child(bits::hint_text(
                    t,
                    "This removes the map and its names from this browser.",
                )),
        )
        .part(dialog_foot(
            t,
            FootKind::Confirm,
            [
                Button::text("dlg-no", "Cancel")
                    .look(Look::Outline)
                    .build(t),
                Button::text("dlg-yes", "Delete")
                    .look(Look::Danger)
                    .build(t),
            ],
        ))
        .build(t, |s: &mut Gallery, _| s.dialog = false)
}

fn heading(t: &Theme, label: &str) -> El {
    text(label.to_owned())
        .font(typography::style(
            typography::size::SM,
            typography::weight::SEMIBOLD,
        ))
        .color(t.colors.muted)
}

fn line(items: impl IntoIterator<Item = El>) -> El {
    items
        .into_iter()
        .fold(row().gap(sp(2.0)).items_center(), El::child)
}

fn buttons(t: &Theme) -> El {
    let looks = [
        ("plain", Look::Plain),
        ("quiet", Look::Quiet),
        ("solid", Look::Solid),
        ("outline", Look::Outline),
        ("danger", Look::Danger),
    ];
    let rows = looks.iter().map(|&(name, look)| {
        line([
            Button::text(format!("{name}-base"), "Export")
                .look(look)
                .build(t),
            Button::text(format!("{name}-lead"), "Import")
                .lead(Icon::Upload)
                .look(look)
                .build(t),
            Button::text(format!("{name}-small"), "Small")
                .look(look)
                .size(Size::Small)
                .build(t),
            Button::text(format!("{name}-on"), "Pressed")
                .look(look)
                .pressed(true)
                .build(t),
            Button::text(format!("{name}-off"), "Disabled")
                .look(look)
                .disabled(true)
                .build(t),
        ])
    });
    let icons = line([
        Button::icon("icon-undo", Icon::Undo, "Undo  ⌘Z").build(t),
        Button::icon("icon-on", Icon::Magnet, "Snap")
            .pressed(true)
            .build(t),
        Button::icon("icon-small", Icon::More, "More")
            .size(Size::Small)
            .build(t),
        Button::icon("icon-danger", Icon::Trash, "Delete")
            .tone(IconTone::Danger)
            .build(t),
        Button::icon("icon-off", Icon::Redo, "Redo")
            .disabled(true)
            .build(t),
        Button::icon("icon-start", Icon::Layers, "Show layers  ⇧⌘L")
            .tip_side(TipSide::DownStart)
            .build(t),
        Button::icon("icon-end", Icon::Fit, "Zoom to fit  ⇧1")
            .tip_side(TipSide::DownEnd)
            .build(t),
    ]);
    rows.chain([icons]).fold(col().gap(sp(2.0)), El::child)
}

fn segments(t: &Theme) -> El {
    let seg = Segmented::new("seg-area", "Area")
        .segment(Segment::new("seg-all", "Everything"))
        .segment(Segment::new("seg-sel", "Selection"))
        .segment(Segment::new("seg-view", "View"))
        .selected(Some(1))
        .build(t)
        .w(300.0);
    let tabs = Segmented::new("tabs", "Screen")
        .kind(Kind::Tabs)
        .segment(
            Segment::new("tab-canvas", "Canvas")
                .icon(Icon::Rect)
                .tip("Canvas  N"),
        )
        .segment(
            Segment::new("tab-names", "Names")
                .icon(Icon::Grid)
                .tip("Names  N"),
        )
        .selected(Some(0))
        .build(t)
        .w(160.0);
    let none = Segmented::new("seg-none", "Mode")
        .segment(Segment::new("seg-a", "Corner"))
        .segment(Segment::new("seg-b", "Smooth"))
        .build(t)
        .w(160.0);
    let arrows = [
        (Icon::AlignLeft, "Align left"),
        (Icon::AlignCenter, "Align centre"),
        (Icon::AlignRight, "Align right"),
        (Icon::AlignTop, "Align top"),
    ]
    .into_iter()
    .enumerate()
    .fold(
        arrow_group(t, "align", "Align").w(200.0),
        |g, (i, (icon, tip))| {
            g.child(
                ArrowButton::new(format!("arrow-{i}"), icon, tip)
                    .disabled(i == 3)
                    .build(t),
            )
        },
    );
    line([seg, tabs, none, arrows])
}

fn chips(t: &Theme) -> El {
    line([
        Chip::new("chip-all").label("All").count("1,204").build(t),
        Chip::new("chip-on")
            .label("Bound")
            .count("7")
            .pressed(true)
            .build(t),
        Chip::new("chip-issues")
            .icon(Icon::Warn)
            .count("1.2k")
            .accent(Accent::Issues)
            .tip("3 issues")
            .tip_side(TipSide::DownEnd)
            .build(t),
        Chip::new("chip-icon").icon(Icon::Search).build(t),
        Chip::new("chip-off").label("Off").disabled(true).build(t),
        switch(t, "sw-off", SwitchState::Off),
        switch(t, "sw-on", SwitchState::On),
        switch(t, "sw-mixed", SwitchState::Mixed),
        kbd(t, "⌘"),
        kbd(t, "Z"),
        row()
            .w(120.0)
            .child(key_chips(t, &["⇧".into(), "⌘".into(), "L".into()])),
    ])
}

fn status(t: &Theme) -> El {
    col()
        .gap(sp(2.0))
        .child(line([
            bits::notice(
                t,
                Some(Lead::Pulse),
                "Asking the other tab to let go…",
                Tone::Plain,
            ),
            bits::notice(
                t,
                Some(Lead::Icon(Icon::Warn)),
                "Read only in this tab",
                Tone::Warn,
            ),
            bits::badge(t, None, "12", Tone::Plain),
            bits::badge(t, Some(Icon::Warn), "3 issues", Tone::Warn),
            bits::updating_pill(t, "updating", "Other tab is updating"),
        ]))
        .child(line([
            bits::spinner(t),
            bits::pulse(t, PulseSize::Base),
            bits::pulse(t, PulseSize::Small),
            bits::progress_bar(t),
            bits::sep(t),
            bits::num("1 024", typography::size::SM, t.colors.text),
        ]))
        .child(line([
            col()
                .items_center()
                .child(bits::empty_icon(t, Icon::Layers, EmptyTone::Plain))
                .child(bits::list_empty(
                    t,
                    "No elements",
                    Some("Draw on the canvas to add one.".into()),
                )),
            col()
                .w(260.0)
                .child(bits::field_error(t, "Name is taken"))
                .child(bits::hint_text(
                    t,
                    "Click a point or segment. Drag across empty space to pick several.",
                ))
                .child(bits::suggestions([
                    bits::suggest_chip(t, "s1", "a1", |_: &mut Gallery, _| {}),
                    bits::suggest_chip(t, "s2", "b2", |_: &mut Gallery, _| {}),
                ])),
        ]))
}

fn view(s: &Gallery, cx: &mut Cx<Gallery>) -> El {
    let t = Theme::get(s.scheme);
    s.ui.view(t, cx, |_| page(s, t))
}

fn page(s: &Gallery, t: &Theme) -> El {
    let root = col()
        .w_full()
        .h_full()
        .padding(sp(6.0))
        .gap(sp(4.0))
        .fill(t.colors.chrome)
        .child(heading(t, "Buttons"))
        .child(buttons(t))
        .child(heading(t, "Segments"))
        .child(segments(t))
        .child(heading(t, "Chips, switches, keys"))
        .child(chips(t))
        .child(heading(t, "Status"))
        .child(status(t))
        .child(heading(t, "Fields, select, search, brand, menu"))
        .child(fields(s, t))
        .child(area(s, t));
    match (s.dialog, s.menu) {
        (true, _) => root.child(dialog(t)),
        (false, true) => root.child(menu(t)),
        (false, false) => root,
    }
}

fn main() {
    rune::run(AppSpec::<Gallery> {
        scenes: &[
            ("light", |s| s.scheme = Scheme::Light),
            ("dark", |s| s.scheme = Scheme::Dark),
            ("light-dialog", |s| s.dialog = true),
            ("dark-dialog", |s| {
                s.scheme = Scheme::Dark;
                s.dialog = true;
            }),
            ("light-hover", |s| {
                s.menu = false;
                scene_focus("icon-start", true);
                scene_hover("brand-abc");
            }),
            ("dark-hover", |s| {
                s.scheme = Scheme::Dark;
                s.menu = false;
                scene_focus("icon-end", true);
                scene_hover("brand-abc");
            }),
        ],
        fonts: &[typography::FONT_FILE],
        on_key: Some(|s, event, tx| {
            s.ui.key(event, tx);
            false
        }),
        ..AppSpec::new("mappd-ui gallery", (1100.0, 960.0), Gallery::default, view)
    });
}
