use mappd_theme::{Icon, Theme, radius, sp, typography};
use mappd_ui::bits::list_empty;
use mappd_ui::button::{Button, Look, Size, Tone};
use mappd_ui::dialog::{Dialog, FootKind, dialog_foot, dialog_head};
use mappd_ui::glyph::glyph;
use mappd_ui::search::{SearchSize, search_box};
use rune::{El, Key, KeyEvent, LiveRegion, ScrollSpec, Tx, col, el, row, text, text_input};

use crate::dialog::{
    CANCEL_BUTTON, DIALOG, Host, RENAME_INPUT, Target, cancel_delete, cancel_rename, clear_search,
    close, commit_rename, confirm_delete, new_project, open_file, open_project, start_delete,
    start_rename,
};
use crate::rows::{Row, ago, match_projects, project_count, shape_count, with_live_name};

const WIDTH: f32 = 440.0;
const LIST_MAX_H: f32 = 360.0;
const ICON_BOX: f32 = 30.0;
const ICON_RADIUS: f32 = 7.0;
const NAME_LIMIT: usize = 120;
const DOT: f32 = 6.0;
const SEARCH_BOX: &str = "projects-search";

pub fn view<H: Host>(s: &H) -> Option<El> {
    let dialog = s.dialog();
    dialog.open()?;
    let t = s.theme();
    let current = s.current();
    let (label, body) = match dialog.target(current.clone()) {
        Some(target) => (
            delete_title(&target),
            confirm_view::<H>(t, &target, dialog.busy),
        ),
        None => ("All projects".to_owned(), list_view(s, t, current)),
    };
    Some(
        Dialog::new(DIALOG, label)
            .width(WIDTH)
            .part(body)
            .build(t, |s: &mut H, _: &mut Tx| close(s)),
    )
}

fn delete_title(target: &Target) -> String {
    format!("Delete “{}”?", target.name)
}

fn warning(target: &Target) -> String {
    let shapes = match target.count {
        0 => String::new(),
        count => format!(" and its {}", shape_count(count)),
    };
    format!("This removes the project{shapes} from this computer. You cannot undo it.")
}

fn confirm_view<H: Host>(t: &Theme, target: &Target, busy: bool) -> El {
    let c = &t.colors;
    let cancel = Button::text(CANCEL_BUTTON, "Cancel")
        .look(Look::Outline)
        .on_press(|s: &mut H, tx: &mut Tx| cancel_delete(s, tx))
        .build(t)
        .autofocus();
    let delete = Button::text("projects-delete", "Delete")
        .look(Look::Danger)
        .disabled(busy)
        .on_press(|s: &mut H, _: &mut Tx| confirm_delete(s))
        .build(t);
    col()
        .key("projects-confirm")
        .role("alertdialog")
        .child(dialog_head(t, delete_title(target), []))
        .child(
            col().gap(3.5 * 4.0).pt(sp(1.0)).px(18.0).pb(sp(4.0)).child(
                text(warning(target))
                    .key("projects-warning")
                    .font(typography::BASE)
                    .color(c.text_2)
                    .wrap(),
            ),
        )
        .child(dialog_foot(t, FootKind::Confirm, [cancel, delete]))
}

fn list_view<H: Host>(s: &H, t: &Theme, current: Option<Target>) -> El {
    let c = &t.colors;
    let dialog = s.dialog();
    let live = current
        .as_ref()
        .map(|target| (&target.project, target.name.as_str()));
    let all = with_live_name(&dialog.rows, live);
    let total = all.len();
    let shown = match_projects(all, &dialog.search.text);
    let close_button = Button::icon("projects-close", Icon::Close, "Close")
        .no_tip()
        .on_press(|s: &mut H, _: &mut Tx| close(s))
        .build(t);
    let count = text(project_count(shown.len(), total))
        .key("projects-count")
        .font(typography::SM)
        .color(c.muted)
        .live_region(LiveRegion::Polite);
    let mut middle = col()
        .gap(sp(2.0))
        .min_h(0.0)
        .pt(sp(1.0))
        .px(18.0)
        .pb(sp(4.0))
        .child(search_field(s, t))
        .child(count);
    if shown.is_empty() {
        middle = middle.child(empty_view::<H>(t, total, &dialog.search.text));
    } else {
        let rows = shown
            .iter()
            .fold(col().role("list").label("Projects").gap(2.0), |list, r| {
                list.child(row_view(s, t, r))
            });
        middle = middle.child(
            col()
                .key("projects-list")
                .max_h(LIST_MAX_H)
                .min_h(0.0)
                .mx(-sp(2.0))
                .scroll(ScrollSpec {
                    stick_bottom: false,
                })
                .child(rows),
        );
    }
    let open_file_button = Button::text("projects-open-file", "Open a file")
        .lead(Icon::Upload)
        .size(Size::Small)
        .on_press(|s: &mut H, _: &mut Tx| open_file(s))
        .build(t)
        .ml(-sp(2.0));
    let new_button = Button::text("projects-new", "New project")
        .lead(Icon::Plus)
        .size(Size::Small)
        .look(Look::Solid)
        .on_press(|s: &mut H, _: &mut Tx| new_project(s))
        .build(t);
    col()
        .key("projects-all")
        .min_h(0.0)
        .child(dialog_head(t, "All projects", [close_button]))
        .child(middle)
        .child(dialog_foot(
            t,
            FootKind::Spread,
            [open_file_button, el().grow(1.0), new_button],
        ))
}

fn search_field<H: Host>(s: &H, t: &Theme) -> El {
    let query = &s.dialog().search;
    let field = search_box(
        t,
        SEARCH_BOX,
        "Search projects",
        query,
        |s: &mut H| &mut s.dialog_mut().search,
        "Search projects",
        SearchSize::Tall,
    );
    match query.text.is_empty() {
        true => field,
        false => field.child(
            Button::icon("projects-clear", Icon::Close, "Clear search")
                .size(Size::Small)
                .no_tip()
                .on_press(|s: &mut H, _: &mut Tx| clear_search(s))
                .build(t),
        ),
    }
}

fn empty_view<H: Host>(t: &Theme, total: usize, search: &str) -> El {
    if total == 0 {
        return list_empty(t, "No projects yet", None).px(18.0).py(18.0);
    }
    list_empty(t, format!("No project matches “{search}”"), None)
        .px(18.0)
        .py(18.0)
        .child(
            Button::text("projects-empty-clear", "Clear search")
                .size(Size::Small)
                .look(Look::Outline)
                .on_press(|s: &mut H, _: &mut Tx| clear_search(s))
                .build(t),
        )
}

fn meta_text(t: &Theme, content: String) -> El {
    text(content).font(typography::SM).color(t.colors.muted)
}

fn row_view<H: Host>(s: &H, t: &Theme, r: &Row) -> El {
    let c = &t.colors;
    let dialog = s.dialog();
    let icon = el()
        .size(ICON_BOX, ICON_BOX)
        .center()
        .radius(ICON_RADIUS)
        .fill(c.hover)
        .group_fill(c.active)
        .a11y_hidden()
        .child(
            glyph(match r.current {
                true => Icon::File,
                false => Icon::Map,
            })
            .color(c.text_2),
        );
    let lit =
        dialog.hovered.as_ref() == Some(&r.project) || dialog.focused.as_ref() == Some(&r.project);
    let (hover_id, focus_id) = (r.project.clone(), r.project.clone());
    let mut line = row()
        .key(format!("project-{}", r.project.as_str()))
        .items_center()
        .gap(2.0)
        .pl(10.0)
        .pr(sp(2.0))
        .radius(radius::LG)
        .hover_group()
        .hover_fill(c.hover)
        .on_hover_change(move |s: &mut H, on: bool, _: &mut Tx| {
            let dialog = s.dialog_mut();
            if on {
                dialog.hovered = Some(hover_id.clone());
            } else if dialog.hovered.as_ref() == Some(&hover_id) {
                dialog.hovered = None;
            }
        })
        .on_focus_within_change(move |s: &mut H, on: bool, _: &mut Tx| {
            let dialog = s.dialog_mut();
            if on {
                dialog.focused = Some(focus_id.clone());
            } else if dialog.focused.as_ref() == Some(&focus_id) {
                dialog.focused = None;
            }
        })
        .child(icon);
    if dialog.renaming.as_ref() == Some(&r.project) {
        return line.child(rename_input::<H>(t, r, &dialog.draft));
    }
    let meta = match r.current {
        true => row()
            .items_center()
            .gap(sp(1.0))
            .child(
                row()
                    .items_center()
                    .gap(sp(1.5))
                    .child(el().size(DOT, DOT).radius(radius::FULL).fill(c.ok))
                    .child(text("Open now").font(typography::SM).color(c.ok)),
            )
            .child(meta_text(t, format!(" · {}", shape_count(r.count)))),
        false => row().child(meta_text(
            t,
            format!(
                "{} · {}",
                shape_count(r.count),
                ago(r.saved_at, s.clock().now_ms, s.clock().offset_ms)
            ),
        )),
    };
    let project = r.project.clone();
    let mut open = col()
        .key(format!("open-{}", r.project.as_str()))
        .role("button")
        .label(format!("Open {}", r.name))
        .grow(1.0)
        .min_w(0.0)
        .px(10.0)
        .py(sp(2.0))
        .gap(1.0)
        .focusable(!r.current)
        .disabled(r.current)
        .child(
            text(r.name.clone())
                .font(typography::style(
                    typography::size::BASE,
                    typography::weight::MEDIUM,
                ))
                .color(c.text)
                .wrap()
                .max_lines(1)
                .min_w(0.0),
        )
        .child(meta);
    if !r.current {
        open = open.on_press(move |s: &mut H, _: &mut Tx| open_project(s, project.clone()));
    }
    let (rename_id, rename_name) = (r.project.clone(), r.name.clone());
    let rename = Button::icon(
        format!("rename-{}", r.project.as_str()),
        Icon::Pencil,
        format!("Rename {}", r.name),
    )
    .size(Size::Small)
    .look(Look::Quiet)
    .tip("Rename")
    .disabled(r.current && s.read_only())
    .on_press(move |s: &mut H, tx: &mut Tx| start_rename(s, rename_id.clone(), &rename_name, tx))
    .build(t);
    let target = Target {
        project: r.project.clone(),
        name: r.name.clone(),
        count: r.count,
    };
    let delete = Button::icon(
        format!("delete-{}", r.project.as_str()),
        Icon::Trash,
        format!("Delete {}", r.name),
    )
    .size(Size::Small)
    .tone(Tone::Danger)
    .tip("Delete")
    .on_press(move |s: &mut H, tx: &mut Tx| start_delete(s, target.clone(), tx))
    .build(t);
    line = line.child(open);
    match lit {
        true => line.child(rename).child(delete),
        false => line,
    }
}

fn rename_input<H: Host>(t: &Theme, r: &Row, draft: &rune::TextEdit) -> El {
    let c = &t.colors;
    text_input(
        draft,
        typography::style(typography::size::BASE, typography::weight::MEDIUM),
    )
    .key(RENAME_INPUT)
    .label(format!("New name for {}", r.name))
    .single_line()
    .max_len(NAME_LIMIT)
    .color(c.text)
    .grow(1.0)
    .ml(sp(2.0))
    .on_edit(|s: &mut H| &mut s.dialog_mut().draft)
    .on_input_key(|s: &mut H, ev: &KeyEvent, _: &mut Tx| match ev.key {
        Key::Enter => {
            commit_rename(s);
            true
        }
        Key::Escape => {
            cancel_rename(s);
            true
        }
        _ => false,
    })
    .on_focus_change(|s: &mut H, focused: bool, _: &mut Tx| {
        if !focused {
            commit_rename(s);
        }
    })
}
