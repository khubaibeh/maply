import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { VirtualList } from "@effect/ui-kit"
import { Effect, Schema } from "effect"
import { EngineInstance } from "../engine/service.ts"
import { DocView, ElementKind, ElementRows, type RowInfo, type RowsPage, rowsPageSize, SelectedRowView } from "../queries/views.ts"
import { applyAction, EngineAction } from "./actions.ts"
import { Icon, type IconName } from "./Icon.ts"
import { RowDrag } from "./rowDrag.ts"

export class RunListAction extends Command.Service<RunListAction>()("app/RunListAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return ({ action }) => Effect.sync(() => applyAction(core, action))
  }))
}

export const kindIcons: Record<typeof ElementKind.Type, IconName> = {
  rect: "rect",
  circle: "circle",
  path: "path",
  text: "text",
  image: "image"
}

export const kindNames: Record<typeof ElementKind.Type, string> = {
  rect: "Rectangle",
  circle: "Circle",
  path: "Path",
  text: "Text",
  image: "Image"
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

export const LeftPanelMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  ClickedClearSearch: {},
  ToggledKind: { kind: ElementKind },
  ClickedAllKinds: {},
  ToggledIssues: {},
  ClickedRow: { id: Schema.String, shift: Schema.Boolean, mod: Schema.Boolean },
  DoubleClickedRow: { id: Schema.String },
  ClickedVisibility: { id: Schema.String, visible: Schema.Boolean },
  ClickedLock: { id: Schema.String, locked: Schema.Boolean },
  ScrolledList: { first: Schema.Number, last: Schema.Number },
  DroppedRows: { id: Schema.String, target: Schema.String, side: Schema.Literals(["above", "below"]) }
})

export const LeftPanelEvents = UiSchema.TaggedEnum({
  RequestedFocusSelection: {}
})

const run = (action: EngineAction) => RunListAction.make({ action })

const pagesFor = (first: number, last: number): ReadonlyArray<number> => {
  const from = Math.max(0, Math.floor(first / rowsPageSize))
  const to = Math.max(from, Math.floor(Math.max(first, last) / rowsPageSize))
  const pages: Array<number> = []
  for (let page = Math.max(0, from - 1); page <= to + 1; page++) pages.push(page)
  return pages
}

const LeftPanelDef = Html.component({
  name: "LeftPanel",
  props: Schema.Struct({ readOnly: Schema.Boolean }),
  model: Schema.Struct({
    search: Schema.String,
    types: Schema.Array(ElementKind),
    issuesOnly: Schema.Boolean,
    first: Schema.Number,
    last: Schema.Number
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

export const LeftPanelNoDeps = LeftPanelDef.make({
  init: () => ({ search: "", types: [], issuesOnly: false, ...resetScroll }),
  update: {
    UpdatedSearch: ($, { value }) => $.evolve({ search: value, ...resetScroll }),
    ClickedClearSearch: ($) => $.evolve({ search: "", ...resetScroll }),
    ToggledKind: ($, { kind }) =>
      $.evolve({
        types: (types) => types.includes(kind) ? types.filter((type) => type !== kind) : kinds.filter((type) => type === kind || types.includes(type)),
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
    DoubleClickedRow: ($, { id }) =>
      $.evolve({}).run(run(EngineAction.SelectSet({ ids: [id] }))).emit(LeftPanelEvents.RequestedFocusSelection()),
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
      $.props.readOnly ? $.model : $.evolve({}).run(run(EngineAction.Restack({ id, target, side })))
  },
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
      return h.li
        .key(row.id)
        .class("row", row.selected && "selected", !row.visible && "hidden-el")
        .attr("data-id", row.id)
        .children(
          h.button
            .class("row-main")
            .attrs({
              type: "button",
              "aria-pressed": row.selected ? "true" : "false",
              "aria-label": `${row.name || "Unnamed"}, ${kindNames[row.type]}${row.visible ? "" : ", hidden"}${row.locked ? ", locked" : ""}${issues ? `, ${describeIssues(row.issues)}` : ""}`
            })
            .on("click", ({ shift, ctrl, meta }) => LeftPanelMessage.ClickedRow({ id: row.id, shift, mod: ctrl || meta }))
            .on("dblclick", LeftPanelMessage.DoubleClickedRow({ id: row.id }))
            .children(
              h.span.class("row-type").attr("aria-hidden", "true").children(Icon(h, kindIcons[row.type])),
              h.span.class("row-name").children(row.name === "" ? "—" : row.name),
              issues &&
                h.span.class("row-issue").attrs({ "aria-hidden": "true", title: describeIssues(row.issues) }).children(
                  Icon(h, "warn")
                )
            ),
          h.button
            .class("row-tool", !row.visible && "kept")
            .attrs({
              type: "button",
              tabindex: "-1",
              "aria-label": row.visible ? `Hide ${row.name}` : `Show ${row.name}`,
              title: row.visible ? "Hide" : "Show"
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
              title: row.locked ? "Unlock" : "Lock"
            })
            .disabled(readOnly)
            .on("click", LeftPanelMessage.ClickedLock({ id: row.id, locked: !row.locked }))
            .children(Icon(h, row.locked ? "lock" : "unlock"))
        )
    }
    const empty = total !== null && count === 0
    return h.aside.class("panel panel-left").attr("aria-label", "Elements").children(
      h.div.class("panel-head").children(
        h.h2.class("panel-title").attr("style", "margin:0;font-size:13px").children("Elements"),
        h.span.class("panel-count mono").attr("aria-live", "polite").children(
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
        ...kinds.map((kind) => {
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
            .disabled(n === 0 && !model.types.includes(kind))
            .on("click", LeftPanelMessage.ToggledKind({ kind }))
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
        RowDrag({ readOnly }).pipe(Mount.map((drop) => LeftPanelMessage.DroppedRows(drop)))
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
                : { scrollTo: { target: { _tag: "Index", index: selected.index }, align: "nearest", id: selected.revision } })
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
      )
    )
  }
})

export const LeftPanel = Component.provide(LeftPanelNoDeps, [RunListAction.layer])
