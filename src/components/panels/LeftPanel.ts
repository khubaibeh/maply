import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { VirtualList } from "@effect/ui-kit"
import { Effect, Schema, Stream } from "effect"
import { nameIssues } from "../../domain/names.ts"
import { DocView, ElementKind, ElementRows, type RowInfo, type RowsPage, rowsPageSize, SelectedRowView } from "../../queries/views.ts"
import { EngineAction, EngineActions } from "../engineAction.ts"
import { Icon } from "../Icon.ts"
import { KeyChips } from "../KeyChips.ts"
import { kindIcons, kindNames } from "./kinds.ts"
import { altKey, deleteKey, layoutKey, modKey, pressedCode, shiftKey } from "../../ui/keys.ts"
import { FocusElement, FocusInput, RowMenu } from "../mounts.ts"
import { RowDrag } from "./rowDrag.ts"

export class RunListAction extends Command.Service<RunListAction>()("app/RunListAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
  }))
}

const issueText: Record<string, string> = {
  empty: "Name is empty",
  spaces: "Name has spaces",
  "starts-with-number": "Name starts with a number",
  "starts-with-hyphen": "Name starts with a hyphen",
  "invalid-symbols": "Name has symbols other than letters, digits, _ and -",
  duplicate: "Another element has this name"
}

export const describeIssues = (issues: ReadonlyArray<string>): string =>
  issues.map((issue) => issueText[issue] ?? issue).join("\n")

const kinds = ElementKind.literals

export const RowMenuItem = Schema.Literals([
  "focus",
  "rename",
  "selectAll",
  "duplicate",
  "delete",
  "front",
  "forward",
  "backward",
  "back",
  "rotateRight",
  "rotateLeft",
  "resetRotation",
  "hide",
  "lock"
])
export type RowMenuItem = typeof RowMenuItem.Type

const RowState = { id: Schema.String, name: Schema.String, selected: Schema.Boolean, visible: Schema.Boolean, locked: Schema.Boolean }

export const LeftPanelMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  ClickedClearSearch: {},
  ClickedKind: { kind: ElementKind },
  ClickedAllKinds: {},
  ToggledIssues: {},
  ClickedRow: { id: Schema.String, shift: Schema.Boolean, mod: Schema.Boolean },
  DoubleClickedRow: { id: Schema.String, name: Schema.String },
  OpenedRowMenu: { ...RowState, x: Schema.Number, y: Schema.Number },
  PressedRowMenuKey: RowState,
  ClickedMenuItem: { item: RowMenuItem },
  PressedSelectAllKey: {},
  PressedMenuEscape: {},
  DismissedMenu: {},
  UpdatedRenameDraft: { value: Schema.String },
  PressedRenameKey: { key: Schema.Literals(["Enter", "Escape"]) },
  BlurredRename: {},
  ClickedVisibility: { id: Schema.String, visible: Schema.Boolean },
  ClickedLock: { id: Schema.String, locked: Schema.Boolean },
  ScrolledList: { first: Schema.Number, last: Schema.Number },
  DroppedRows: { id: Schema.String, target: Schema.String, side: Schema.Literals(["above", "below"]) },
  ChangedReveal: { id: Schema.Number },
  FocusedRevealedRow: {}
})

export const LeftPanelEvents = UiSchema.TaggedEnum({
  RequestedFocusSelection: {},
  OpenedMenu: {},
  Revealed: {}
})

const RowMenuState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  x: Schema.Number,
  y: Schema.Number,
  fromKey: Schema.Boolean,
  visible: Schema.Boolean,
  locked: Schema.Boolean
})

const RenameState = Schema.Struct({ id: Schema.String, name: Schema.String, draft: Schema.String })

const run = (action: EngineAction) => RunListAction.make({ action })

const pagesFor = (first: number, last: number): ReadonlyArray<number> => {
  const from = Math.max(0, Math.floor(first / rowsPageSize))
  const to = Math.max(from, Math.floor(Math.max(first, last) / rowsPageSize))
  const pages: Array<number> = from > 1 ? [0] : []
  for (let page = Math.max(0, from - 1); page <= to + 1; page++) pages.push(page)
  return pages
}

const LeftPanelDef = Html.component({
  name: "LeftPanel",
  props: Schema.Struct({ readOnly: Schema.Boolean, reveal: Schema.NullOr(Schema.Number) }),
  model: Schema.Struct({
    search: Schema.String,
    types: Schema.Array(ElementKind),
    issuesOnly: Schema.Boolean,
    first: Schema.Number,
    last: Schema.Number,
    menu: Schema.NullOr(RowMenuState),
    renaming: Schema.NullOr(RenameState),
    revealed: Schema.Number,
    focusing: Schema.Boolean
  }),
  message: LeftPanelMessage,
  events: LeftPanelEvents,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    selected: {
      query: SelectedRowView,
      args: ({ model }) => ({ search: model.search, types: model.types, issuesOnly: model.issuesOnly })
    },
    pages: {
      queryMany: ElementRows,
      args: ({ model }) =>
        pagesFor(model.first, model.last).map((page) => ({
          search: model.search,
          types: model.types,
          issuesOnly: model.issuesOnly,
          page
        }))
    }
  }
})

const resetScroll = { first: 0, last: 40 }

const editsOnly: ReadonlySet<RowMenuItem> = new Set([
  "rename",
  "duplicate",
  "delete",
  "front",
  "forward",
  "backward",
  "back",
  "rotateRight",
  "rotateLeft",
  "resetRotation",
  "hide",
  "lock"
])

const commitRename = LeftPanelDef.update(($) => {
  const renaming = $.model.renaming
  const step = $.evolve({ renaming: null })
  if (renaming === null || $.props.readOnly) return step
  const name = renaming.draft.trim()
  if (name === "" || name === renaming.name) return step
  return step.run(run(EngineAction.Patch({ ids: [renaming.id], patch: { name }, label: "Rename" })))
})

const selectListed = (model: { readonly search: string; readonly types: ReadonlyArray<typeof ElementKind.Type>; readonly issuesOnly: boolean }) =>
  EngineAction.SelectListed({ search: model.search, types: model.types, issuesOnly: model.issuesOnly })

const menuAction = (item: RowMenuItem, menu: typeof RowMenuState.Type): EngineAction | null => {
  switch (item) {
    case "duplicate":
      return EngineAction.Duplicate()
    case "delete":
      return EngineAction.Remove()
    case "front":
    case "forward":
    case "backward":
    case "back":
      return EngineAction.Reorder({ where: item })
    case "rotateRight":
      return EngineAction.Rotate({ by: 90, to: null, coalesce: null })
    case "rotateLeft":
      return EngineAction.Rotate({ by: -90, to: null, coalesce: null })
    case "resetRotation":
      return EngineAction.Rotate({ by: null, to: 0, coalesce: null })
    case "hide":
      return EngineAction.Patch({ ids: null, patch: { visible: !menu.visible }, label: menu.visible ? "Hide" : "Show" })
    case "lock":
      return EngineAction.Patch({ ids: null, patch: { locked: !menu.locked }, label: menu.locked ? "Unlock" : "Lock" })
    default:
      return null
  }
}

export const rowMenuGroups = (
  menu: { readonly visible: boolean; readonly locked: boolean }
): ReadonlyArray<ReadonlyArray<{ readonly item: RowMenuItem; readonly label: string; readonly keys: ReadonlyArray<string> }>> => [
  [
    { item: "focus", label: "Focus on canvas", keys: [shiftKey, "2"] },
    { item: "rename", label: "Rename", keys: [] },
    { item: "selectAll", label: "Select all", keys: [modKey, "A"] }
  ],
  [
    { item: "duplicate", label: "Duplicate", keys: [modKey, "D"] },
    { item: "delete", label: "Delete", keys: [deleteKey] }
  ],
  [
    { item: "front", label: "Bring to front", keys: [modKey, "]"] },
    { item: "forward", label: "Bring forward", keys: ["]"] },
    { item: "backward", label: "Send backward", keys: ["["] },
    { item: "back", label: "Send to back", keys: [modKey, "["] }
  ],
  [
    { item: "rotateRight", label: "Rotate 90° right", keys: [shiftKey, "R"] },
    { item: "rotateLeft", label: "Rotate 90° left", keys: [altKey, shiftKey, "R"] },
    { item: "resetRotation", label: "Reset rotation", keys: [] }
  ],
  [
    { item: "hide", label: menu.visible ? "Hide" : "Show", keys: [shiftKey, modKey, "H"] },
    { item: "lock", label: menu.locked ? "Unlock" : "Lock", keys: [shiftKey, modKey, "L"] }
  ]
]

export const LeftPanelNoDeps = LeftPanelDef.make({
  init: () => ({ search: "", types: [], issuesOnly: false, ...resetScroll, menu: null, renaming: null, revealed: 0, focusing: false }),
  update: {
    UpdatedSearch: ($, { value }) => $.evolve({ search: value, ...resetScroll }),
    ClickedClearSearch: ($) => $.evolve({ search: "", ...resetScroll }),
    ClickedKind: ($, { kind }) =>
      $.evolve({
        types: (types) => types.length === 1 && types[0] === kind ? [] : [kind],
        ...resetScroll
      }),
    ClickedAllKinds: ($) => $.evolve({ types: [], ...resetScroll }),
    ToggledIssues: ($) => $.evolve({ issuesOnly: (on) => !on, ...resetScroll }),
    ClickedRow: ($, { id, shift, mod }) =>
      $.evolve({}).run(run(
        shift
          ? EngineAction.SelectRange({
            to: id,
            search: $.model.search,
            types: $.model.types,
            issuesOnly: $.model.issuesOnly
          })
          : mod
          ? EngineAction.SelectToggle({ id })
          : EngineAction.SelectSet({ ids: [id] })
      )),
    DoubleClickedRow: ($, { id, name }) =>
      $.props.readOnly
        ? $.evolve({}).run(run(EngineAction.SelectSet({ ids: [id] })))
        : $.evolve({ renaming: { id, name, draft: name }, menu: null }).run(run(EngineAction.SelectSet({ ids: [id] }))),
    OpenedRowMenu: ($, { id, name, selected, visible, locked, x, y }) => {
      const step = $.evolve({ menu: { id, name, visible, locked, x, y, fromKey: false }, renaming: null })
      return (selected ? step : step.run(run(EngineAction.SelectSet({ ids: [id] })))).emit(LeftPanelEvents.OpenedMenu())
    },
    PressedRowMenuKey: ($, { id, name, selected, visible, locked }) => {
      const step = $.evolve({ menu: { id, name, visible, locked, x: 0, y: 0, fromKey: true }, renaming: null })
      return (selected ? step : step.run(run(EngineAction.SelectSet({ ids: [id] })))).emit(LeftPanelEvents.OpenedMenu())
    },
    ClickedMenuItem: ($, { item }) => {
      const menu = $.model.menu
      if (menu === null) return $.model
      const closed = $.evolve({ menu: null })
      if ($.props.readOnly && editsOnly.has(item)) return closed
      if (item === "focus") return closed.emit(LeftPanelEvents.RequestedFocusSelection())
      if (item === "rename") return closed.evolve({ renaming: { id: menu.id, name: menu.name, draft: menu.name } })
      if (item === "selectAll") return closed.run(run(selectListed($.model)))
      const action = menuAction(item, menu)
      return action === null ? closed : closed.run(run(action))
    },
    PressedSelectAllKey: ($) => $.evolve({}).run(run(selectListed($.model))),
    PressedMenuEscape: ($) => $.evolve({ menu: null }),
    DismissedMenu: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
    UpdatedRenameDraft: ($, { value }) =>
      $.model.renaming === null ? $.model : $.evolve({ renaming: { ...$.model.renaming, draft: value } }),
    PressedRenameKey: ($, { key }) => key === "Enter" ? $.combine(commitRename) : $.evolve({ renaming: null }),
    BlurredRename: ($) => $.model.renaming === null ? $.model : $.combine(commitRename),
    ClickedVisibility: ($, { id, visible }) =>
      $.props.readOnly
        ? $.model
        : $.evolve({}).run(run(EngineAction.Patch({ ids: [id], patch: { visible }, label: visible ? "Show" : "Hide" }))),
    ClickedLock: ($, { id, locked }) =>
      $.props.readOnly
        ? $.model
        : $.evolve({}).run(run(EngineAction.Patch({ ids: [id], patch: { locked }, label: locked ? "Lock" : "Unlock" }))),
    ScrolledList: ($, { first, last }) =>
      first === $.model.first && last === $.model.last ? $.model : $.evolve({ first, last }),
    DroppedRows: ($, { id, target, side }) =>
      $.props.readOnly || $.model.search !== "" ? $.model : $.evolve({}).run(run(EngineAction.Restack({ id, target, side }))),
    ChangedReveal: ($, { id }) => {
      const selected = $.queries.selected
      const hidden = selected._tag === "Success" && selected.value.index < 0
      const step = $.evolve({ revealed: id, focusing: true, menu: null, renaming: null })
      return (hidden ? step.evolve({ search: "", types: [], issuesOnly: false, ...resetScroll }) : step).emit(LeftPanelEvents.Revealed())
    },
    FocusedRevealedRow: ($) => $.model.focusing ? $.evolve({ focusing: false }) : $.model
  },
  subscriptions: ($) => [
    $.props.reveal !== null &&
    Subscription.make("reveal", $.props.reveal, (id) => Stream.make(LeftPanelMessage.ChangedReveal({ id })))
  ],
  view: (h, model) => {
    const doc = h.queries.doc
    const info = doc._tag === "Success" ? doc.value : null
    const selectedResult = h.queries.selected
    const selected = selectedResult._tag === "Success" ? selectedResult.value : null
    const pages = new Map<number, RowsPage>()
    let total: number | null = null
    for (const entry of h.queries.pages) {
      const result = entry.result
      if (result._tag !== "Success") continue
      const page = result.value
      if (info !== null && page.generation !== info.generation) continue
      pages.set(entry.args.page, page)
      total ??= page.total
    }
    const rowAt = (index: number): RowInfo | undefined => {
      const number = Math.floor(index / rowsPageSize)
      const page = pages.get(number)
      return page?.rows[index - number * rowsPageSize]
    }
    const count = total ?? 0
    const filtering = model.search !== "" || model.types.length > 0 || model.issuesOnly
    const allTotal = info?.total ?? 0
    const readOnly = h.props.readOnly
    const rowView = (index: number, row: RowInfo | undefined) => {
      if (row === undefined) {
        return h.li.key(`skeleton-${index}`).class("row-skeleton").attr("aria-hidden", "true").children(
          h.span.attr("style", "width:14px"),
          h.span.attr("style", `width:${72 + ((index * 37) % 80)}px`)
        )
      }
      const issues = row.issues.length > 0
      const state = { id: row.id, name: row.name, selected: row.selected, visible: row.visible, locked: row.locked }
      const renaming = model.renaming !== null && model.renaming.id === row.id ? model.renaming : null
      const draftIssues = renaming === null ? [] : nameIssues(renaming.draft.trim())
      const main = h.button
        .class("row-main")
        .attrs({
          type: "button",
          "aria-pressed": row.selected ? "true" : "false",
          "aria-label": `${row.name || "Unnamed"}, ${kindNames[row.type]}${row.visible ? "" : ", hidden"}${row.locked ? ", locked" : ""}${issues ? `, ${describeIssues(row.issues)}` : ""}`
        })
        .on("click", ({ shift, ctrl, meta }) => LeftPanelMessage.ClickedRow({ id: row.id, shift, mod: ctrl || meta }))
        .on("dblclick", LeftPanelMessage.DoubleClickedRow({ id: row.id, name: row.name }))
        .on("keydown", ({ key, shift, ctrl, meta, alt }) =>
          key === "ContextMenu" || (shift && key === "F10")
            ? LeftPanelMessage.PressedRowMenuKey(state)
            : (ctrl || meta) && !shift && !alt && layoutKey(key, pressedCode()) === "a"
            ? LeftPanelMessage.PressedSelectAllKey()
            : undefined, {
          preventDefault: true
        })
        .children(
          h.span.class("row-type").attr("aria-hidden", "true").children(Icon(h, kindIcons[row.type])),
          h.span.class("row-name").children(row.name === "" ? "—" : row.name),
          issues &&
            h.span.class("row-issue").attrs({ "aria-hidden": "true", "data-tip": describeIssues(row.issues), "data-tip-side": "left" }).children(
              Icon(h, "warn")
            )
        )
      return h.li
        .key(row.id)
        .class("row", row.selected && "selected", !row.visible && "hidden-el", renaming !== null && "renaming")
        .attr("data-id", row.id)
        .on("contextmenu", ({ x, y }) => LeftPanelMessage.OpenedRowMenu({ ...state, x, y }), { preventDefault: true })
        .children(
          renaming !== null
            ? h.div.class("row-edit").children(
              h.span.class("row-type").attr("aria-hidden", "true").children(Icon(h, kindIcons[row.type])),
              h.input
                .class("row-input")
                .attrs({
                  type: "text",
                  "aria-label": `New name for ${row.name || "Unnamed"}`,
                  "aria-invalid": draftIssues.length > 0 ? "true" : "false",
                  spellcheck: "false",
                  autocomplete: "off",
                  maxlength: "200",
                  ...(draftIssues.length > 0 ? { "data-tip": describeIssues(draftIssues), "data-tip-side": "down-start" } : {})
                })
                .value(renaming.draft)
                .on("input", ({ value }) => LeftPanelMessage.UpdatedRenameDraft({ value }))
                .on("keydown", ({ key, composing }) =>
                  !composing && (key === "Enter" || key === "Escape") ? LeftPanelMessage.PressedRenameKey({ key }) : undefined, {
                  preventDefault: true
                })
                .on("blur", LeftPanelMessage.BlurredRename())
                .onMount(FocusInput().pipe(Mount.map(() => Component.noop)))
            )
            : model.focusing && index === selected?.index
            ? main.onMount(FocusElement().pipe(Mount.map(() => LeftPanelMessage.FocusedRevealedRow())))
            : main,
          h.button
            .class("row-tool", !row.visible && "kept")
            .attrs({
              type: "button",
              tabindex: "-1",
              "aria-label": row.visible ? `Hide ${row.name}` : `Show ${row.name}`,
              "data-tip": row.visible ? "Hide" : "Show"
            })
            .disabled(readOnly)
            .on("click", LeftPanelMessage.ClickedVisibility({ id: row.id, visible: !row.visible }))
            .children(Icon(h, row.visible ? "eye" : "eyeOff")),
          h.button
            .class("row-tool", row.locked && "kept")
            .attrs({
              type: "button",
              tabindex: "-1",
              "aria-label": row.locked ? `Unlock ${row.name}` : `Lock ${row.name}`,
              "data-tip": row.locked ? "Unlock" : "Lock"
            })
            .disabled(readOnly)
            .on("click", LeftPanelMessage.ClickedLock({ id: row.id, locked: !row.locked }))
            .children(Icon(h, row.locked ? "lock" : "unlock"))
        )
    }
    const empty = total !== null && count === 0
    const menu = model.menu
    const rowMenu = menu !== null &&
      h.div
        .key("row-menu")
        .class("menu-popup row-menu")
        .attrs({ role: "menu", "aria-label": `Actions for ${menu.name || "Unnamed"}` })
        .popover("manual", true)
        .onMount(RowMenu({ x: menu.x, y: menu.y, row: menu.id, fromKey: menu.fromKey }).pipe(Mount.map(() => LeftPanelMessage.DismissedMenu())))
        .on("keydown", ({ key }) => key === "Escape" || key === "Tab" ? LeftPanelMessage.PressedMenuEscape() : undefined, { preventDefault: true })
        .children(
          rowMenuGroups(menu).flatMap((group, index) => [
            ...(index > 0 ? [h.div.key(`sep${index}`).class("menu-sep").attr("role", "separator")] : []),
            ...group.map((entry) =>
              h.button
                .key(entry.item)
                .class("menu-item")
                .attrs({ type: "button", role: "menuitem" })
                .disabled(readOnly && editsOnly.has(entry.item))
                .on("click", LeftPanelMessage.ClickedMenuItem({ item: entry.item }))
                .children(h.span(entry.label), KeyChips(h, entry.keys))
            )
          ])
        )
    return h.aside.class("panel panel-left").attr("aria-label", "Elements").children(
      h.div.class("panel-head").children(
        h.h2.class("panel-title").attr("style", "margin:0;font-size:13px").children("Elements"),
        h.span.class("panel-count num").attr("aria-live", "polite").children(
          filtering && total !== null
            ? `${count.toLocaleString("en")} of ${allTotal.toLocaleString("en")}`
            : allTotal.toLocaleString("en")
        )
      ),
      h.div.class("search").attr("role", "search").children(
        Icon(h, "search"),
        h.input
          .attrs({ type: "search", placeholder: "Search names", "aria-label": "Search element names", spellcheck: "false" })
          .value(model.search)
          .on("input", ({ value }) => LeftPanelMessage.UpdatedSearch({ value }))
          .on("keydown", ({ key }) => key === "Escape" && model.search !== "" ? LeftPanelMessage.ClickedClearSearch() : undefined, {
            preventDefault: true
          }),
        model.search !== "" &&
          h.button
            .class("btn small icon-only quiet clear")
            .attrs({ type: "button", "aria-label": "Clear search" })
            .on("click", LeftPanelMessage.ClickedClearSearch())
            .children(Icon(h, "close"))
      ),
      h.div.class("filters").attr("role", "group").attr("aria-label", "Filter by type").children(
        h.button
          .class("chip")
          .attrs({ type: "button", "aria-pressed": model.types.length === 0 ? "true" : "false" })
          .on("click", LeftPanelMessage.ClickedAllKinds())
          .children("All"),
        ...kinds.filter((kind) => (info?.types[kind] ?? 0) > 0 || model.types.includes(kind)).map((kind) => {
          const n = info?.types[kind] ?? 0
          return h.button
            .key(kind)
            .class("chip")
            .attrs({
              type: "button",
              "aria-pressed": model.types.includes(kind) ? "true" : "false",
              "aria-label": `${kindNames[kind]}, ${n.toLocaleString("en")}`,
              "data-tip": `${kindNames[kind]} · ${n.toLocaleString("en")}`
            })
            .on("click", LeftPanelMessage.ClickedKind({ kind }))
            .children(Icon(h, kindIcons[kind]))
        }),
        h.span.class("grow"),
        h.button
          .class("chip issues")
          .attrs({
            type: "button",
            "aria-pressed": model.issuesOnly ? "true" : "false",
            "aria-label": `Only names with issues, ${info?.issueCount ?? 0}`,
            "data-tip": "Names with issues",
            "data-tip-side": "down-end"
          })
          .disabled((info?.issueCount ?? 0) === 0 && !model.issuesOnly)
          .on("click", LeftPanelMessage.ToggledIssues())
          .children(Icon(h, "warn"), h.span.class("n").children((info?.issueCount ?? 0).toLocaleString("en")))
      ),
      h.div.class("list-wrap").onMount(
        RowDrag({ frozen: readOnly || model.search !== "" }).pipe(Mount.map((drop) => LeftPanelMessage.DroppedRows(drop)))
      ).children(
        empty
          ? h.div.class("list-empty").children(
            Icon(h, filtering ? "search" : "rect"),
            h.strong(filtering ? "No matches" : "No elements yet"),
            h.span(filtering ? "Try another name or type." : "Pick a shape from the tool rail and draw on the canvas.")
          )
          : VirtualList(h, {
            props: {
              count,
              itemSize: 28,
              measure: false,
              overscan: 8,
              initialCount: 40,
              dataset: `${info?.generation ?? 0}|${model.search}|${model.types.join(",")}|${model.issuesOnly}`,
              ...(selected === null || selected.index < 0
                ? {}
                : { scrollTo: { target: { _tag: "Index", index: selected.index }, align: "nearest", id: `${selected.revision}:${model.revealed}` } })
            },
            onEmit: {
              Scrolled: ({ first, last }) => LeftPanelMessage.ScrolledList({ first, last })
            },
            view: (virtualList) =>
              virtualList.viewport(h.div.class("list-viewport")).children(
                virtualList.list(h.ul.class("list").attr("aria-label", "Element list")).children(
                  virtualList.items.map((index) =>
                    virtualList.item({ element: rowView(index, rowAt(index)), index })
                  )
                )
              )
          })
      ),
      rowMenu
    )
  }
})

export const LeftPanel = Component.provide(LeftPanelNoDeps, [RunListAction.layer])
