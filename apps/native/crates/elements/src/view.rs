use std::borrow::Cow;

use mappd_model::doc::ElementId;
use mappd_model::engine::{
    Action, DocInfo, FixScope, Patch, Reorder, RowBind, RowInfo, SelectIntent, SelectedRow,
};
use mappd_names::names::NAME_LIMIT;
use mappd_theme::controls::field::RING;
use mappd_theme::controls::menu::SIDE_OFFSET as UNDER_GAP;
use mappd_theme::layout::CssLayout;
use mappd_theme::{Icon, Theme, border, opacity, radius, sp, typography, z};
use mappd_ui::bits::empty_icon;
use mappd_ui::button::{Button, Look, Size};
use mappd_ui::chip::{Accent, Chip};
use mappd_ui::field::step_option;
use mappd_ui::glyph::{glyph, glyph_sized};
use mappd_ui::kbd::kbd;
use mappd_ui::menu::{Menu, MenuAction, MenuItem, Place};
use mappd_ui::search::{SearchSize, search_box};
use mappd_ui::tip::{Tip, TipSide};
use rune::{
    Align, Cursor, Drag, El, GrowthSpec, Key, KeyEvent, LiveRegion, Mods, Phase, PointerPress,
    ScrollPos, ScrollSpec, Shadow, Side, Span, Tx, col, el, row, text, text_input,
};

use crate::drag::MOVING_OPACITY;
use crate::issues::{self, check_draft, describe};
use crate::keys::{ALT, DELETE, MOD, SHIFT, combo};
use crate::look::{KINDS, grouped, kind_icon, kind_name, marked, short_count, unnamed};
use crate::panel::{
    self, Fix, Host, LIST_PAD, PanelEvent, Press, RENAME_INPUT, ROW_HEIGHT, ROWS, RowMenu,
    RowState, VIEWPORT, read_only, row_key, run, select,
};

const HEAD_HEIGHT: f32 = 43.0;
const SEARCH_BOX: &str = "elements-search";
const TOOL: f32 = 22.0;
const MENU_MIN: f32 = 232.0;
const MENU_MAX: f32 = 320.0;
const KEYS_MIN: f32 = 160.0;
const ROW_INSET: f32 = 6.0;
const DOT: f32 = 8.0;
const KEY_MENU_INSET: f32 = 24.0;
const RENAME_PAD_LEFT: f32 = 27.0;
const EMPTY_TEXT_WIDTH: f32 = 240.0;

pub fn view<H: Host>(s: &H) -> El {
    let t = s.theme();
    let c = &t.colors;
    let panel = s.panel();
    let doc = s.engine().doc();
    let count = panel.total(s.engine());
    let selected = s.engine().selected_row(&panel.filter());
    col()
        .key("elements")
        .role("complementary")
        .label("Elements")
        .h_full()
        .min_h(0.0)
        .fill(c.chrome)
        .child(head(s, t, &doc, count))
        .child(search(s, t))
        .child(filters(s, t, &doc))
        .children(issues_bar(s, t, &doc))
        .child(list(s, t, count))
        .children(row_menu(s, t, &selected))
        .children(fix_menu(s, t))
        .children(key_list(s, t))
}

fn head<H: Host>(s: &H, t: &Theme, doc: &DocInfo, count: usize) -> El {
    let filtering = s.panel().filtering();
    let (label, tip) = match filtering {
        true => ("Export the listed names as CSV", "Export the listed names"),
        false => ("Export all names as CSV", "Export names"),
    };
    let export = Button::icon("elements-export", Icon::Download, label)
        .size(Size::Small)
        .look(Look::Quiet)
        .tip(tip)
        .disabled(doc.total == 0 || (filtering && count == 0))
        .on_press(|s: &mut H, _: &mut Tx| {
            let filter = s.panel().filter();
            s.panel_mut().emit(PanelEvent::ExportNames(filter));
        })
        .build(t);
    row()
        .key("elements-head")
        .min_h(HEAD_HEIGHT)
        .pt(13.0)
        .pr(10.0)
        .pb(sp(2.0))
        .pl(14.0)
        .gap(sp(1.5))
        .items_center()
        .child(
            text("Elements")
                .font(typography::style(
                    typography::size::BASE,
                    typography::weight::SEMIBOLD,
                ))
                .color(t.colors.text)
                .role("heading"),
        )
        .child(el().grow(1.0))
        .child(export.mr(-sp(1.0)))
}

fn search<H: Host>(s: &H, t: &Theme) -> El {
    let query = &s.panel().search;
    let tail = match query.text.is_empty() {
        true => kbd(t, "/").ml(sp(1.0)).mr(2.0).a11y_hidden().inert(),
        false => Button::icon("elements-clear", Icon::Close, "Clear search")
            .size(Size::Small)
            .look(Look::Quiet)
            .on_press(|s: &mut H, tx: &mut Tx| clear_search(s, tx))
            .build(t),
    };
    search_box(
        t,
        SEARCH_BOX,
        "Search element names",
        query,
        |s: &mut H| &mut s.panel_mut().search,
        "Search names",
        SearchSize::Base,
    )
    .mx(10.0)
    .mb(sp(2.0))
    .on_key_preview(|s: &mut H, ev: &KeyEvent, tx: &mut Tx| {
        if ev.key != Key::Escape || s.panel().search.text.is_empty() {
            return false;
        }
        clear_search(s, tx);
        true
    })
    .child(tail)
}

fn clear_search<H: Host>(s: &mut H, tx: &mut Tx) {
    let panel = s.panel_mut();
    panel.search = rune::TextEdit::new("");
    panel.touch();
    panel::reset_scroll(tx);
}

fn filters<H: Host>(s: &H, t: &Theme, doc: &DocInfo) -> El {
    let panel = s.panel();
    let all = Chip::new("filter-all")
        .label("All")
        .pressed(!has_filter(s))
        .on_press(|s: &mut H, tx: &mut Tx| {
            let panel = s.panel_mut();
            panel.kind = None;
            panel.issues_only = false;
            panel.unbound_only = false;
            panel.touch();
            panel::reset_scroll(tx);
        })
        .build(t);
    let kinds = KINDS
        .into_iter()
        .filter(|kind| doc.kinds.get(*kind) > 0 || panel.kind == Some(*kind))
        .map(|kind| {
            let n = grouped(doc.kinds.get(kind));
            Chip::new(format!("filter-{}", kind_name(kind).to_lowercase()))
                .icon(kind_icon(kind))
                .pressed(panel.kind == Some(kind))
                .tip(format!("{} · {n}", kind_name(kind)))
                .on_press(move |s: &mut H, tx: &mut Tx| {
                    let panel = s.panel_mut();
                    panel.kind = match panel.kind == Some(kind) {
                        true => None,
                        false => Some(kind),
                    };
                    panel.touch();
                    panel::reset_scroll(tx);
                })
                .build(t)
        });
    let issues = (doc.issue_count > 0 || panel.issues_only).then(|| {
        count_chip(Chip::new("filter-issues"), doc.issue_count)
            .icon(Icon::Warn)
            .accent(Accent::Issues)
            .pressed(panel.issues_only)
            .tip(format!("Names with errors · {}", grouped(doc.issue_count)))
            .on_press(|s: &mut H, tx: &mut Tx| {
                let panel = s.panel_mut();
                panel.issues_only = !panel.issues_only;
                panel.touch();
                panel::reset_scroll(tx);
            })
            .build(t)
    });
    let unbound = (doc.unbound > 0 || panel.unbound_only).then(|| {
        count_chip(Chip::new("filter-unbound"), doc.unbound)
            .icon(Icon::Unlink)
            .pressed(panel.unbound_only)
            .tip(format!(
                "Bindable, without a row · {}",
                grouped(doc.unbound)
            ))
            .on_press(|s: &mut H, tx: &mut Tx| {
                let panel = s.panel_mut();
                panel.unbound_only = !panel.unbound_only;
                panel.touch();
                panel::reset_scroll(tx);
            })
            .build(t)
    });
    row()
        .key("elements-filters")
        .role("group")
        .label("Filter by type")
        .flex_wrap()
        .items_center()
        .gaps(4.0, 2.0)
        .pt(1.0)
        .px(10.0)
        .pb(9.0)
        .child(all)
        .children(kinds)
        .child(
            row()
                .key("elements-counts")
                .grow(1.0)
                .justify_end()
                .gap(2.0)
                .children(issues)
                .children(unbound),
        )
}

fn has_filter<H: Host>(s: &H) -> bool {
    let panel = s.panel();
    panel.kind.is_some() || panel.issues_only || panel.unbound_only
}

fn issues_bar<H: Host>(s: &H, t: &Theme, doc: &DocInfo) -> Option<El> {
    if !s.panel().issues_only {
        return None;
    }
    let n = doc.issue_count;
    let message = match n {
        0 => "No names need a fix".to_owned(),
        1 => "1 name needs a fix".to_owned(),
        _ => format!("{} names need a fix", grouped(n)),
    };
    let fix = Button::text("elements-fix-names", "Fix names")
        .size(Size::Small)
        .tip("Fix every name with an error in one step")
        .disabled(read_only(s) || n == 0)
        .on_press(|s: &mut H, _: &mut Tx| {
            if !read_only(s) {
                run(s, Action::FixNames(FixScope::All));
            }
        })
        .build(t);
    Some(
        row()
            .key("elements-issues")
            .mx(10.0)
            .mb(sp(2.0))
            .pt(5.0)
            .pr(5.0)
            .pb(5.0)
            .pl(10.0)
            .gap(sp(2.0))
            .items_center()
            .radius(radius::LG)
            .fill(t.colors.warn_soft)
            .child(
                text(message)
                    .font(typography::SM)
                    .color(t.colors.text)
                    .grow(1.0)
                    .min_w(0.0)
                    .live_region(LiveRegion::Polite),
            )
            .child(fix),
    )
}

fn list<H: Host>(s: &H, t: &Theme, count: usize) -> El {
    let c = &t.colors;
    let panel = s.panel();
    let area = col()
        .key("elements-list")
        .grow(1.0)
        .min_h(0.0)
        .css_border_sides([border::HAIRLINE, 0.0, 0.0, 0.0], c.border);
    if count == 0 {
        return area.child(empty(s, t));
    }
    let scroll = panel.scroll.clone();
    let frozen = read_only(s) || !panel.search.text.is_empty();
    let rows = col()
        .key(ROWS)
        .role("list")
        .label("Element list")
        .growth(GrowthSpec::default())
        .virtual_rows(
            count,
            ROW_HEIGHT,
            |_: &H, i| Cow::Owned(row_key(i)),
            move |s: &H, i| row_view(s, i, frozen),
        )
        .virtual_rows_version(ROWS);
    let viewport = col()
        .key(VIEWPORT)
        .grow(1.0)
        .min_h(0.0)
        .pt(LIST_PAD)
        .scroll(ScrollSpec {
            stick_bottom: false,
        })
        .on_scroll_offset(move |at: ScrollPos| scroll.set(at.offset[1]))
        .on_layout(|s: &mut H, rect: [f32; 4]| s.panel_mut().viewport = rect)
        .child(rows);
    let dragging = panel.press.as_ref().is_some_and(|p| p.dragging);
    area.cursor(match dragging {
        true => Cursor::Grabbing,
        false => Cursor::Default,
    })
    .child(viewport)
    .children(drop_line(s, t))
}

fn drop_line<H: Host>(s: &H, t: &Theme) -> Option<El> {
    let panel = s.panel();
    let press = panel.press.as_ref().filter(|p| p.dragging)?;
    let spot = press.spot.as_ref()?;
    let [_, _, width, height] = panel.viewport;
    let y = LIST_PAD + spot.gap.y - panel.scroll.get();
    if y < -1.0 || y > height + 1.0 {
        return None;
    }
    let c = &t.colors;
    Some(
        el().key("elements-drop-line")
            .absolute(sp(1.0), border::HAIRLINE + y.round() - 1.0)
            .w(width - sp(2.0))
            .h(border::THICK)
            .radius(1.0)
            .fill(c.accent)
            .paint_order(z::Z60)
            .inert()
            .a11y_hidden()
            .child(
                el().absolute(-2.0, -3.0)
                    .size(DOT, DOT)
                    .radius(radius::FULL)
                    .fill(c.chrome)
                    .border(border::THICK, c.accent),
            ),
    )
}

fn empty<H: Host>(s: &H, t: &Theme) -> El {
    let c = &t.colors;
    let panel = s.panel();
    let query = panel.search.text.clone();
    let filtering = panel.filtering();
    let (title, detail) = match (query.is_empty(), filtering) {
        (false, _) => (
            "No match",
            format!("No element name holds \u{201c}{query}\u{201d}."),
        ),
        (true, true) => ("No matches", "Try another type or filter.".to_owned()),
        (true, false) => (
            "No elements yet",
            "Draw with the tools on the right, or drop an SVG on the canvas.".to_owned(),
        ),
    };
    col()
        .key("elements-empty")
        .items_center()
        .gap(sp(1.5))
        .px(sp(5.0))
        .py(sp(7.0))
        .children((!filtering).then(|| empty_icon(t, Icon::Shapes, Default::default())))
        .child(
            text(title)
                .font(typography::style(
                    typography::size::BASE,
                    typography::weight::MEDIUM,
                ))
                .color(c.text),
        )
        .child(
            text(detail)
                .font(typography::SM)
                .color(c.muted)
                .wrap()
                .align(Align::Center)
                .max_w(EMPTY_TEXT_WIDTH),
        )
        .children((!query.is_empty()).then(|| {
            Button::text("elements-empty-clear", "Clear search")
                .size(Size::Small)
                .look(Look::Outline)
                .on_press(|s: &mut H, tx: &mut Tx| clear_search(s, tx))
                .build(t)
                .mt(4.0)
        }))
}

fn skeleton(t: &Theme, index: usize) -> El {
    let bar = |w: f32| el().w(w).h(sp(2.0)).radius(2.0).fill(t.colors.hover);
    row()
        .h(ROW_HEIGHT)
        .mx(ROW_INSET)
        .px(sp(2.0))
        .gap(sp(2.0))
        .items_center()
        .a11y_hidden()
        .child(bar(14.0))
        .child(bar((72 + (index * 37) % 80) as f32))
}

fn row_view<H: Host>(s: &H, index: usize, frozen: bool) -> El {
    let t = s.theme();
    let inner = s
        .panel()
        .with_row(s.engine(), index, |info| row_el(s, t, info, index, frozen))
        .unwrap_or_else(|| skeleton(t, index));
    col().h(ROW_HEIGHT).child(inner)
}

fn row_el<H: Host>(s: &H, t: &Theme, info: &RowInfo, index: usize, frozen: bool) -> El {
    let c = &t.colors;
    let panel = s.panel();
    let ro = read_only(s);
    let state = RowState::of(info);
    let renaming = panel.renaming.as_ref().is_some_and(|r| r.id == info.id);
    let moving = panel.press.as_ref().is_some_and(|p| {
        p.dragging
            && match p.group {
                true => info.selected,
                false => p.id == info.id,
            }
    });
    let (hover_id, focus_id) = (info.id.clone(), info.id.clone());
    let mut el = row()
        .key(format!("row-{}", info.id))
        .h(ROW_HEIGHT)
        .mx(ROW_INSET)
        .pl(sp(2.0))
        .pr(sp(1.0))
        .gap(2.0)
        .items_center()
        .radius(radius::MD)
        .hover_group()
        .focus_within_ring(border::FOCUS, -border::FOCUS, c.ff_line)
        .on_hover_change(move |s: &mut H, on: bool, _: &mut Tx| {
            let panel = s.panel_mut();
            if on {
                panel.hovered = Some(hover_id.clone());
            } else if panel.hovered.as_ref() == Some(&hover_id) {
                panel.hovered = None;
            }
        })
        .on_focus_within_change(move |s: &mut H, on: bool, _: &mut Tx| {
            let panel = s.panel_mut();
            if on {
                panel.focused = Some(focus_id.clone());
            } else if panel.focused.as_ref() == Some(&focus_id) {
                panel.focused = None;
            }
        });
    el = match info.selected {
        true => el.fill(c.active),
        false => el.hover_fill(c.hover),
    };
    if moving {
        el = el.layer_opacity(MOVING_OPACITY);
    }
    let menu_state = state.clone();
    el = el.on_secondary_press(move |s: &mut H, p: PointerPress, tx: &mut Tx| {
        open_menu(
            s,
            menu_state.clone(),
            Place::Point {
                at: [p.x, p.y],
                above: p.y,
            },
            tx,
        )
    });
    if renaming {
        return el.child(rename_view(s, t, info));
    }
    let lit = panel.hovered.as_ref() == Some(&info.id) || panel.focused.as_ref() == Some(&info.id);
    let hide = (lit || !info.visible).then(|| {
        let id = info.id.clone();
        let visible = !info.visible;
        tool(
            t,
            format!("hide-{}", info.id),
            match info.visible {
                true => Icon::Eye,
                false => Icon::EyeOff,
            },
            match info.visible {
                true => format!("Hide {}", info.name),
                false => format!("Show {}", info.name),
            },
            match info.visible {
                true => "Hide",
                false => "Show",
            },
            ro,
            move |s: &mut H, _: &mut Tx| {
                patch_one(
                    s,
                    &id,
                    Patch {
                        visible: Some(visible),
                        ..Default::default()
                    },
                    if visible { "Show" } else { "Hide" },
                )
            },
        )
    });
    let lock = (lit || info.locked).then(|| {
        let id = info.id.clone();
        let locked = !info.locked;
        tool(
            t,
            format!("lock-{}", info.id),
            match info.locked {
                true => Icon::Lock,
                false => Icon::Unlock,
            },
            match info.locked {
                true => format!("Unlock {}", info.name),
                false => format!("Lock {}", info.name),
            },
            match info.locked {
                true => "Unlock",
                false => "Lock",
            },
            ro,
            move |s: &mut H, _: &mut Tx| {
                patch_one(
                    s,
                    &id,
                    Patch {
                        locked: Some(locked),
                        ..Default::default()
                    },
                    if locked { "Lock" } else { "Unlock" },
                )
            },
        )
    });
    el.child(row_main(s, t, info, index, frozen))
        .children(issue_mark::<H>(t, info))
        .children(add_row(s, t, info, ro))
        .children(hide)
        .children(lock)
        .children(lit.then(|| more_tool::<H>(t, state)))
}

fn row_presses<H: Host>(el: El, id: &ElementId, name: &str) -> El {
    let (id, shift_id, mod_id, double_id) = (id.clone(), id.clone(), id.clone(), id.clone());
    let name = name.to_owned();
    el.on_press(move |s: &mut H, tx: &mut Tx| select(s, SelectIntent::Set(vec![id.clone()]), tx))
        .on_press_with(Mods::SHIFT, move |s: &mut H, tx: &mut Tx| {
            let filter = s.panel().filter();
            select(
                s,
                SelectIntent::Range {
                    to: shift_id.clone(),
                    filter,
                },
                tx,
            )
        })
        .on_press_with(Mods::CMD, move |s: &mut H, tx: &mut Tx| {
            select(s, SelectIntent::Toggle(mod_id.clone()), tx)
        })
        .on_double_press(move |s: &mut H, tx: &mut Tx| {
            double_press(s, double_id.clone(), name.clone(), tx)
        })
}

fn key_menu<H: Host>(state: RowState, tx: &mut Tx) {
    tx.read_layout(format!("row-{}", state.id), move |s: &mut H, rect, tx| {
        let Some([x, y, _, h]) = rect else {
            return;
        };
        open_menu(
            s,
            state,
            Place::Point {
                at: [x + KEY_MENU_INSET, y + h],
                above: y,
            },
            tx,
        );
    });
}

fn patch_one<H: Host>(s: &mut H, id: &ElementId, patch: Patch, label: &str) {
    if read_only(s) {
        return;
    }
    run(
        s,
        Action::Patch {
            ids: Some(vec![id.clone()]),
            patch,
            label: label.to_owned(),
            coalesce: None,
        },
    );
}

fn row_main<H: Host>(s: &H, t: &Theme, info: &RowInfo, index: usize, frozen: bool) -> El {
    let c = &t.colors;
    let panel = s.panel();
    let hidden = !info.visible;
    let dim = |el: El| match hidden {
        true => el.layer_opacity(opacity::O45),
        false => el,
    };
    let icon = glyph(kind_icon(info.kind))
        .color(match info.selected {
            true => c.text,
            false => c.muted,
        })
        .a11y_hidden();
    let ink = match info.selected {
        true => c.text,
        false => c.text_2,
    };
    let name = match info.name.is_empty() {
        true => text("\u{2014}"),
        false => {
            let name = text(info.name.clone());
            match marked(&info.name, &panel.search.text) {
                Some((from, to)) => name.spans(vec![
                    Span::new(from, to)
                        .weight(typography::weight::SEMIBOLD)
                        .color(c.text),
                ]),
                None => name,
            }
        }
    }
    .font(typography::BASE)
    .color(ink)
    .group_color(c.text)
    .wrap()
    .max_lines(1)
    .grow(1.0)
    .shrink()
    .min_w(0.0);
    let bind = match info.bind {
        RowBind::Bound => Some((Icon::Link, "Bound to a grid row")),
        RowBind::Off => Some((Icon::Unlink, "Not bindable")),
        RowBind::Unbound | RowBind::None => None,
    }
    .map(|(icon, tip)| {
        row()
            .size(TOOL, TOOL)
            .center()
            .a11y_hidden()
            .child(glyph(icon).color(c.muted))
            .tip_on(tip, TipSide::Left)
    });
    let focus = panel.focusing && s.engine().selected_row(&panel.filter()).index == Some(index);
    let menu_state = RowState::of(info);
    let main = row()
        .key(format!("main-{}", info.id))
        .role("button")
        .label(row_label(info))
        .checked(info.selected)
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(sp(2.0))
        .items_center()
        .focusable(true);
    let mut main = row_presses::<H>(main, &info.id, &info.name)
        .on_key(move |s: &mut H, ev: &KeyEvent, tx: &mut Tx| {
            if ev.key == Key::ContextMenu || (ev.key == Key::Function(10) && ev.mods.shift) {
                key_menu::<H>(menu_state.clone(), tx);
                return true;
            }
            if ev.is_command('a') && !ev.mods.shift && !ev.mods.alt {
                let filter = s.panel().filter();
                select(s, SelectIntent::Listed(filter), tx);
                return true;
            }
            false
        })
        .child(dim(icon))
        .child(dim(name))
        .children(bind);
    if focus {
        main = main.autofocus();
    }
    if !frozen {
        let id = info.id.clone();
        let group = info.selected;
        main = main.on_drag(move |s: &mut H, d: &mut Drag, tx: &mut Tx| {
            let y = d.window_point()[1];
            match d.phase {
                Phase::Down => {
                    s.panel_mut().press = Some(Press {
                        id: id.clone(),
                        group,
                        start: y,
                        last: y,
                        dragging: false,
                        spot: None,
                    })
                }
                Phase::Move => panel::drag_move(s, y, tx),
                _ => panel::drag_end(s, y, d.cancelled() || d.escaped()),
            }
        });
    }
    main
}

fn row_label(info: &RowInfo) -> String {
    let mut label = format!("{}, {}", unnamed(&info.name), kind_name(info.kind));
    if !info.visible {
        label.push_str(", hidden");
    }
    if info.locked {
        label.push_str(", locked");
    }
    match info.bind {
        RowBind::Bound => label.push_str(", bound"),
        RowBind::Off => label.push_str(", not bindable"),
        RowBind::Unbound | RowBind::None => {}
    }
    if !info.issues.is_empty() {
        label.push_str(", ");
        label.push_str(&describe(&info.issues));
    }
    label
}

fn double_press<H: Host>(s: &mut H, id: ElementId, name: String, tx: &mut Tx) {
    if !read_only(s) {
        panel::start_rename(s, id.clone(), name, tx);
    }
    select(s, SelectIntent::Set(vec![id]), tx);
}

fn issue_mark<H: Host>(t: &Theme, info: &RowInfo) -> Option<El> {
    let c = &t.colors;
    let split = issues::split(&info.issues);
    if !split.errors.is_empty() {
        let fix = Fix {
            id: info.id.clone(),
            name: info.name.clone(),
            issues: info.issues.clone(),
        };
        return Some(
            row()
                .key(format!("mark-{}", info.id))
                .role("button")
                .label(format!("Fix name of {}", unnamed(&info.name)))
                .size(TOOL, TOOL)
                .center()
                .radius(radius::SM)
                .hover_fill(c.active)
                .child(glyph(Icon::Warn).color(c.warn))
                .tip_on(&describe(&info.issues), TipSide::Left)
                .on_press(move |s: &mut H, _: &mut Tx| toggle_fix(s, fix.clone())),
        );
    }
    (!split.notes.is_empty()).then(|| {
        let hint = row()
            .key(format!("hint-{}", info.id))
            .size(TOOL, TOOL)
            .center()
            .a11y_hidden()
            .child(glyph(Icon::Info).color(c.muted))
            .tip_on(&describe(&split.notes), TipSide::Left);
        row_presses::<H>(hint, &info.id, &info.name)
    })
}

fn toggle_fix<H: Host>(s: &mut H, fix: Fix) {
    let panel = s.panel_mut();
    if panel.fix.as_ref().is_some_and(|f| f.id == fix.id) {
        panel.fix = None;
        return;
    }
    panel.fix = Some(fix);
    panel.menu = None;
    panel.renaming = None;
    panel.emit(PanelEvent::OpenedMenu);
}

fn add_row<H: Host>(s: &H, t: &Theme, info: &RowInfo, ro: bool) -> Option<El> {
    if !s.panel().unbound_only {
        return None;
    }
    let id = info.id.clone();
    Some(
        Button::text(format!("add-{}", info.id), "Row")
            .lead(Icon::Plus)
            .size(Size::Small)
            .look(Look::Quiet)
            .tip("Add as row")
            .disabled(ro)
            .on_press(move |s: &mut H, _: &mut Tx| {
                if !read_only(s) {
                    run(s, Action::AddElementRows(Some(vec![id.clone()])));
                }
            })
            .build(t),
    )
}

#[allow(clippy::too_many_arguments)]
fn tool<H: Host>(
    t: &Theme,
    key: String,
    icon: Icon,
    label: String,
    tip: &str,
    disabled: bool,
    press: impl Fn(&mut H, &mut Tx) + 'static,
) -> El {
    let c = &t.colors;
    let mut inner = row()
        .key(key)
        .role("button")
        .label(label)
        .size(TOOL, TOOL)
        .center()
        .radius(radius::SM)
        .hover_group_pointer()
        .disabled(disabled)
        .child(glyph(icon).color(c.muted).group_color(match disabled {
            true => c.muted,
            false => c.text,
        }))
        .tip(tip);
    if !disabled {
        inner = inner.hover_fill(c.active).on_press(press);
    }
    inner
}

fn more_tool<H: Host>(t: &Theme, state: RowState) -> El {
    let key = format!("more-{}", state.id);
    let label = format!("Actions for {}", unnamed(&state.name));
    tool(
        t,
        key.clone(),
        Icon::More,
        label,
        "More",
        false,
        move |s: &mut H, tx: &mut Tx| {
            open_menu(
                s,
                state.clone(),
                Place::Under {
                    anchor: key.clone(),
                },
                tx,
            )
        },
    )
}

fn open_menu<H: Host>(s: &mut H, row: RowState, place: Place, tx: &mut Tx) {
    let selected = row.selected;
    let id = row.id.clone();
    let panel = s.panel_mut();
    panel.menu = Some(RowMenu { row, place });
    panel.renaming = None;
    panel.fix = None;
    panel.touch();
    if !selected {
        select(s, SelectIntent::Set(vec![id]), tx);
    }
    s.panel_mut().emit(PanelEvent::OpenedMenu);
}

fn rename_view<H: Host>(s: &H, t: &Theme, info: &RowInfo) -> El {
    let c = &t.colors;
    let panel = s.panel();
    let draft = panel.draft.text.clone();
    let clean = mappd_names::names::clean_name(&draft);
    let suggestion = match clean.is_empty() {
        true => None,
        false => s.engine().suggest_name(&info.id, Some(&draft)),
    };
    let check = check_draft(&draft, suggestion);
    let options = panel::key_options(s);
    let (line, ring) = match check.invalid {
        true => (c.fe_line, c.fe_ring),
        false => (c.ff_line, c.ff_ring),
    };
    let mut input = text_input(&panel.draft, typography::BASE)
        .key(RENAME_INPUT)
        .label(format!("New name for {}", unnamed(&info.name)))
        .role("combobox")
        .expanded(!options.is_empty())
        .invalid(check.invalid)
        .single_line()
        .max_len(NAME_LIMIT)
        .color(c.text)
        .pin(Some(2.0), Some(2.0), Some(2.0), Some(2.0))
        .pl(RENAME_PAD_LEFT)
        .pr(match check.suggestion.is_some() {
            true => 28.0,
            false => 6.0,
        })
        .radius(radius::SM)
        .fill(c.fface)
        .border(border::HAIRLINE, line)
        .box_shadow(Shadow {
            x: 0.0,
            y: 0.0,
            blur: 0.0,
            spread: RING,
            color: ring,
            inset: false,
        })
        .on_edit(|s: &mut H| &mut s.panel_mut().draft)
        .on_input_change(|s: &mut H, _: &mut Tx| {
            if let Some(rename) = s.panel_mut().renaming.as_mut() {
                rename.active = None;
            }
        })
        .on_input_key(|s: &mut H, ev: &KeyEvent, _: &mut Tx| rename_key(s, ev))
        .on_focus_change(|s: &mut H, focused: bool, _: &mut Tx| {
            if !focused {
                panel::commit_rename(s);
            }
        });
    if let Some(tip) = &check.tip {
        input = input.tip_on(tip, TipSide::DownStart);
    }
    let apply = check.suggestion.clone().map(|name| {
        let id = info.id.clone();
        let draft = draft.clone();
        row()
            .key("rename-apply")
            .role("button")
            .label(format!("Rename to {name}"))
            .size(TOOL, TOOL)
            .center()
            .radius(radius::SM)
            .hover_fill(c.active)
            .paint_order(z::Z1)
            .child(glyph(Icon::Check).color(c.text))
            .tip(&format!("Rename to {name}"))
            .preserve_focus_on_press(true)
            .press_on_down()
            .on_press(move |s: &mut H, _: &mut Tx| {
                apply_suggestion(s, id.clone(), Some(draft.clone()))
            })
    });
    row()
        .key("row-edit")
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(sp(2.0))
        .items_center()
        .child(input)
        .child(
            glyph(kind_icon(info.kind))
                .color(match info.selected {
                    true => c.text,
                    false => c.muted,
                })
                .paint_order(z::Z1)
                .inert()
                .a11y_hidden(),
        )
        .children(apply)
}

fn rename_key<H: Host>(s: &mut H, ev: &KeyEvent) -> bool {
    match ev.key {
        Key::Enter => {
            let options = panel::key_options(s);
            let active = s.panel().renaming.as_ref().and_then(|r| r.active);
            match active.and_then(|i| options.get(i).cloned()) {
                Some(name) => panel::pick_key(s, name),
                None => panel::commit_rename(s),
            }
            true
        }
        Key::Escape => {
            s.panel_mut().renaming = None;
            s.panel_mut().touch();
            true
        }
        Key::Up | Key::Down => {
            let count = panel::key_options(s).len();
            let Some(rename) = s.panel_mut().renaming.as_mut() else {
                return false;
            };
            match step_option(&ev.key, rename.active, count) {
                Some(next) => {
                    rename.active = Some(next);
                    true
                }
                None => false,
            }
        }
        _ => false,
    }
}

fn apply_suggestion<H: Host>(s: &mut H, id: ElementId, draft: Option<String>) {
    let panel = s.panel_mut();
    panel.fix = None;
    panel.renaming = None;
    panel.touch();
    if !read_only(s) {
        run(s, Action::ApplySuggestion { id, draft });
    }
}

struct Entry {
    key: &'static str,
    label: String,
    action: MenuAction,
    hint: String,
    edit: bool,
}

fn entry(key: &'static str, label: impl Into<String>, action: MenuAction, hint: &[&str]) -> Entry {
    Entry {
        key,
        label: label.into(),
        action,
        hint: combo(hint),
        edit: !matches!(key, "focus" | "selectAll"),
    }
}

fn menu_groups(menu: &RowMenu, selected: &SelectedRow) -> Vec<Vec<Entry>> {
    let info = &menu.row;
    let mut first = vec![
        entry("focus", "Focus on canvas", MenuAction::Focus, &[SHIFT, "2"]),
        entry("rename", "Rename", MenuAction::Rename, &[]),
    ];
    if selected.errors > 0 {
        let label = match selected.errors {
            1 => "Fix name".to_owned(),
            n => format!("Fix {} names", grouped(n)),
        };
        first.push(entry("fixNames", label, MenuAction::FixNames, &[]));
    }
    if selected.size > 1 && info.bind != RowBind::None {
        first.push(entry(
            "assignKeys",
            "Assign keys…",
            MenuAction::AssignKeys,
            &[],
        ));
    }
    first.push(entry(
        "selectAll",
        "Select all",
        MenuAction::SelectAll,
        &[MOD, "A"],
    ));
    let mut groups = vec![first];
    if info.bind != RowBind::None {
        let off = info.bind == RowBind::Off;
        groups.push(vec![entry(
            "bindable",
            match off {
                true => "Make bindable",
                false => "Make not bindable",
            },
            MenuAction::Bindable { bound: !off },
            &[],
        )]);
    }
    groups.push(vec![
        entry("duplicate", "Duplicate", MenuAction::Duplicate, &[MOD, "D"]),
        entry("delete", "Delete", MenuAction::Delete, &[DELETE]),
    ]);
    groups.push(vec![
        entry("front", "Bring to front", MenuAction::Front, &[MOD, "]"]),
        entry("forward", "Bring forward", MenuAction::Forward, &["]"]),
        entry("backward", "Send backward", MenuAction::Backward, &["["]),
        entry("back", "Send to back", MenuAction::Back, &[MOD, "["]),
    ]);
    groups.push(vec![
        entry(
            "rotateRight",
            "Rotate 90° right",
            MenuAction::RotateRight,
            &[SHIFT, "R"],
        ),
        entry(
            "rotateLeft",
            "Rotate 90° left",
            MenuAction::RotateLeft,
            &[ALT, SHIFT, "R"],
        ),
        entry(
            "resetRotation",
            "Reset rotation",
            MenuAction::ResetRotation,
            &[],
        ),
    ]);
    groups.push(vec![
        entry(
            "hide",
            match info.visible {
                true => "Hide",
                false => "Show",
            },
            MenuAction::Hide {
                hidden: !info.visible,
            },
            &[SHIFT, MOD, "H"],
        ),
        entry(
            "lock",
            match info.locked {
                true => "Unlock",
                false => "Lock",
            },
            MenuAction::Lock {
                locked: info.locked,
            },
            &[SHIFT, MOD, "L"],
        ),
    ]);
    groups
}

fn row_menu<H: Host>(s: &H, t: &Theme, selected: &SelectedRow) -> Option<El> {
    let menu = s.panel().menu.as_ref()?;
    let ro = read_only(s);
    let mut built = Menu::new(
        "row-menu",
        format!("Actions for {}", unnamed(&menu.row.name)),
        menu.place.clone(),
        |s: &mut H, _: &mut Tx| s.panel_mut().menu = None,
    );
    for (i, group) in menu_groups(menu, selected).into_iter().enumerate() {
        if i > 0 {
            built = built.sep();
        }
        for item in group {
            let key = item.key;
            let mut entry = MenuItem::action(format!("menu-{key}"), item.label, item.action)
                .disabled(ro && item.edit)
                .on_press(move |s: &mut H, tx: &mut Tx| menu_pick(s, key, tx));
            if !item.hint.is_empty() {
                entry = entry.hint(item.hint.clone());
            }
            built = built.item(entry);
        }
    }
    Some(built.build(t).min_w(MENU_MIN).max_w(MENU_MAX))
}

fn menu_pick<H: Host>(s: &mut H, item: &str, tx: &mut Tx) {
    let Some(menu) = s.panel_mut().menu.take() else {
        return;
    };
    s.panel_mut().touch();
    let info = menu.row;
    let action = match item {
        "focus" => {
            s.panel_mut().emit(PanelEvent::FocusSelection);
            return;
        }
        "selectAll" => {
            let filter = s.panel().filter();
            select(s, SelectIntent::Listed(filter), tx);
            return;
        }
        _ if read_only(s) => return,
        "rename" => {
            panel::start_rename(s, info.id, info.name, tx);
            return;
        }
        "assignKeys" => {
            s.panel_mut().emit(PanelEvent::AssignKeys);
            return;
        }
        "duplicate" => Action::Duplicate,
        "delete" => Action::Remove,
        "front" => Action::Reorder(Reorder::Front),
        "forward" => Action::Reorder(Reorder::Forward),
        "backward" => Action::Reorder(Reorder::Backward),
        "back" => Action::Reorder(Reorder::Back),
        "rotateRight" => Action::Rotate {
            by: Some(90.0),
            to: None,
            coalesce: None,
        },
        "rotateLeft" => Action::Rotate {
            by: Some(-90.0),
            to: None,
            coalesce: None,
        },
        "resetRotation" => Action::Rotate {
            by: None,
            to: Some(0.0),
            coalesce: None,
        },
        "hide" => patch_all(
            Patch {
                visible: Some(!info.visible),
                ..Default::default()
            },
            if info.visible { "Hide" } else { "Show" },
        ),
        "lock" => patch_all(
            Patch {
                locked: Some(!info.locked),
                ..Default::default()
            },
            if info.locked { "Unlock" } else { "Lock" },
        ),
        "bindable" => {
            let on = info.bind == RowBind::Off;
            patch_all(
                Patch {
                    bindable: Some(on),
                    ..Default::default()
                },
                if on { "Bindable" } else { "Not bindable" },
            )
        }
        "fixNames" => Action::FixNames(FixScope::Selection),
        _ => return,
    };
    run(s, action);
}

fn patch_all(patch: Patch, label: &str) -> Action {
    Action::Patch {
        ids: None,
        patch,
        label: label.to_owned(),
        coalesce: None,
    }
}

fn popup<H: Host>(t: &Theme, key: &str, label: String, min: f32, dismiss: fn(&mut H)) -> El {
    let c = &t.colors;
    col()
        .key(key.to_owned())
        .role("menu")
        .label(label)
        .padding(sp(1.0))
        .radius(radius::XXL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .min_w(min)
        .max_w(MENU_MAX)
        .modal_tx(true, move |s: &mut H, _: &mut Tx| dismiss(s))
}

fn item_row(t: &Theme, key: String, icon: Icon, label: El, disabled: bool) -> El {
    let c = &t.colors;
    let item = row()
        .key(key)
        .role("menuitem")
        .h(sp(7.0))
        .px(sp(2.0))
        .gap(sp(2.0))
        .items_center()
        .radius(radius::MD)
        .focus_highlight(c.hover)
        .child(
            glyph(icon)
                .color(match disabled {
                    true => c.faint,
                    false => c.muted,
                })
                .a11y_hidden(),
        )
        .child(label);
    match disabled {
        true => item.disabled(true),
        false => item.focusable(true).press_on_return().hover_fill(c.hover),
    }
}

fn fix_menu<H: Host>(s: &H, t: &Theme) -> Option<El> {
    let fix = s.panel().fix.as_ref()?;
    let c = &t.colors;
    let ro = read_only(s);
    let split = issues::split(&fix.issues);
    let suggested = s.engine().suggest_name(&fix.id, None);
    let lines = split
        .errors
        .iter()
        .map(|issue| {
            text(describe(std::slice::from_ref(issue)))
                .font(typography::style(
                    typography::size::SM,
                    typography::weight::MEDIUM,
                ))
                .color(c.warn)
                .wrap()
                .mb(sp(1.0))
        })
        .chain(split.notes.iter().map(|issue| {
            text(describe(std::slice::from_ref(issue)))
                .font(typography::SM)
                .color(c.muted)
                .wrap()
                .mb(sp(1.0))
        }));
    let ink = |off: bool| if off { c.faint } else { c.text };
    let apply_off = ro || suggested.is_none();
    let apply_label = match &suggested {
        Some(name) => {
            let lead = "Rename to ";
            text(format!("{lead}{name}"))
                .spans(vec![
                    Span::new(lead.len(), lead.len() + name.len())
                        .weight(typography::weight::SEMIBOLD),
                ])
                .font(typography::BASE)
                .color(ink(apply_off))
        }
        None => text("No suggestion")
            .font(typography::BASE)
            .color(ink(true)),
    }
    .wrap()
    .max_lines(1)
    .min_w(0.0);
    let id = fix.id.clone();
    let mut apply = item_row(
        t,
        "fix-apply".to_owned(),
        Icon::Wand,
        apply_label,
        apply_off,
    );
    if !apply_off {
        apply = apply.on_press(move |s: &mut H, _: &mut Tx| apply_suggestion(s, id.clone(), None));
    }
    let mut rename = item_row(
        t,
        "fix-rename".to_owned(),
        Icon::Pencil,
        text("Rename…").font(typography::BASE).color(ink(ro)),
        ro,
    );
    if !ro {
        rename = rename.on_press(|s: &mut H, tx: &mut Tx| {
            if let Some(fix) = s.panel_mut().fix.take() {
                panel::start_rename(s, fix.id, fix.name, tx);
            }
        });
    }
    let anchor = format!("row-{}", fix.id);
    Some(
        popup(
            t,
            "fix-menu",
            format!("Name issues for {}", unnamed(&fix.name)),
            MENU_MIN,
            |s: &mut H| s.panel_mut().fix = None,
        )
        .child(col().px(sp(2.0)).pt(sp(1.5)).pb(sp(1.0)).children(lines))
        .child(
            el().h(border::HAIRLINE)
                .mx(-sp(1.0))
                .my(sp(1.0))
                .fill(c.border)
                .a11y_hidden(),
        )
        .child(apply)
        .child(rename)
        .anchored(anchor, Side::Bottom, Align::Start, UNDER_GAP),
    )
}

fn key_list<H: Host>(s: &H, t: &Theme) -> Option<El> {
    let rename = s.panel().renaming.as_ref()?;
    let options = panel::key_options(s);
    if options.is_empty() {
        return None;
    }
    let c = &t.colors;
    let items = options.into_iter().enumerate().map(|(i, key)| {
        let active = rename.active == Some(i);
        let pick = key.clone();
        let item = row()
            .key(format!("key-option-{i}"))
            .role("option")
            .checked(active)
            .h(ROW_HEIGHT)
            .px(sp(2.0))
            .gap(sp(2.0))
            .items_center()
            .radius(radius::MD)
            .hover_fill(c.hover)
            .child(glyph_sized(Icon::Link, 14.0).color(c.muted))
            .child(
                text(key)
                    .font(typography::BASE)
                    .color(c.text)
                    .wrap()
                    .max_lines(1)
                    .min_w(0.0),
            )
            .preserve_focus_on_press(true)
            .press_on_down()
            .on_press(move |s: &mut H, _: &mut Tx| panel::pick_key(s, pick.clone()));
        match active {
            true => item.fill(c.hover),
            false => item,
        }
    });
    Some(
        col()
            .key("rename-keys")
            .role("listbox")
            .label("Free keys")
            .padding(sp(1.0))
            .radius(radius::XXL)
            .fill(c.raised)
            .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
            .shadows(&t.shadows.pop)
            .min_w(KEYS_MIN)
            .max_w(MENU_MAX)
            .children(items)
            .anchored(RENAME_INPUT, Side::Bottom, Align::Start, UNDER_GAP),
    )
}

fn count_chip(chip: Chip, n: usize) -> Chip {
    match n < 1000 {
        true => chip.count(n),
        false => chip.label(short_count(n)),
    }
}
