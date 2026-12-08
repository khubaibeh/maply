import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlFiles } from "@effect/ui/html"
import { VirtualList } from "@effect/ui-kit"
import { Effect, Schema, Stream } from "effect"
import { cleanName, hasNameError, issueLevel, nameLimit, nameIssues } from "../../domain/names.ts"
import { shortCount } from "../../ui/text.ts"
import type { NameIssue } from "../../domain/model.ts"
import {
  DocView,
  ElementKind,
  ElementRows,
  KeySuggestions,
  NameSuggestion,
  type RowInfo,
  type RowsPage,
  rowsPageSize,
  SelectedRowView
} from "../../queries/views.ts"
import { EngineAction, EngineActions } from "../engineAction.ts"
import { Icon } from "../Icon.ts"
import { KeyChips } from "../KeyChips.ts"
import { dangerItems, MenuGlyph } from "../menuIcons.ts"
import { kindIcons, kindNames } from "./kinds.ts"
import { altKey, deleteKey, layoutKey, modKey, pressedCode, shiftKey } from "../../ui/keys.ts"
import { FocusElement, FocusInput, RowMenu } from "../mounts.ts"
import { RowDrag } from "./rowDrag.ts"
import { fixMenuFx, rowMenuItem, rowMenuPopup } from "./rowMenu.ts"
import { comboAttrs, KeyOptionList, stepOption } from "./keyOptions.ts"
import { rowBinds } from "../../engine/indexes/indexCore.ts"
import { EngineInstance } from "../../engine/service.ts"
import { csvBlob, namesCsv } from "../../transfer/csvExport.ts"
import { fileStem } from "../../transfer/projectFile.ts"
import { btn, chip, emptyIcon, kbd, listEmpty, search } from "../../ui/styles.ts"

export class RunListAction extends Command.Service<RunListAction>()("app/RunListAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
  }))
}

export class ExportNames extends Command.Service<ExportNames>()("app/ExportNames", {
  args: { search: Schema.String, types: Schema.Array(ElementKind), issuesOnly: Schema.Boolean, unboundOnly: Schema.Boolean }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return (filter) =>
      Effect.suspend(() => {
        const document = core.document
        const names: Array<string> = []
        for (const id of core.projections.order(filter)) {
          const element = document.byId.get(id)
          if (element !== undefined) names.push(element.name)
        }
        const name = `${fileStem(document.name)}-element-names.csv`
        return HtmlFiles.download(new File([csvBlob(namesCsv(names))], name, { type: "text/csv" })).pipe(Effect.as(Component.noop))
      })
  }))
}

const issueText: Record<NameIssue, string> = {
  empty: "Name is empty",
  spaces: "Name has spaces",
  reserved: "Names that start with mappd- are kept for the app",
  duplicate: "Another element has this name",
  "starts-with-number": "Tip: some tools skip ids that start with a number",
  "starts-with-hyphen": "Tip: some tools skip ids that start with a hyphen",
  "invalid-symbols": "Tip: symbols other than letters, digits, _ and - can trip up some tools"
}

const isNameIssue = (issue: string): issue is NameIssue => issue in issueText

export const describeIssues = (issues: ReadonlyArray<string>): string =>
  issues.map((issue) => isNameIssue(issue) ? issueText[issue] : issue).join("\n")

export const splitIssues = (
  issues: ReadonlyArray<string>
): { readonly errors: ReadonlyArray<string>; readonly notes: ReadonlyArray<string> } => {
  const errors: Array<string> = []
  const notes: Array<string> = []
  for (const issue of issues) (isNameIssue(issue) && issueLevel(issue) === "note" ? notes : errors).push(issue)
  return { errors, notes }
}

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
  "lock",
  "bindable",
  "fixNames",
  "assignKeys"
])
export type RowMenuItem = typeof RowMenuItem.Type

const RowBind = Schema.Literals(rowBinds)

const RowState = {
  id: Schema.String,
  name: Schema.String,
  selected: Schema.Boolean,
  visible: Schema.Boolean,
  locked: Schema.Boolean,
  bind: RowBind
}

export const LeftPanelMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  ClickedClearSearch: {},
  ClickedKind: { kind: ElementKind },
  ClickedAllKinds: {},
  ToggledIssues: {},
  ToggledUnbound: {},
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
  ClickedAddRow: { id: Schema.String },
  ScrolledList: { first: Schema.Number, last: Schema.Number },
  DroppedRows: { id: Schema.String, target: Schema.String, side: Schema.Literals(["above", "below"]) },
  ChangedReveal: { id: Schema.Number },
  FocusedRevealedRow: {},
  ClickedIssueMark: { id: Schema.String, name: Schema.String, issues: Schema.Array(Schema.String) },
  ClickedApplySuggestion: { id: Schema.String, draft: Schema.NullOr(Schema.String) },
  ClickedRenameFromFix: {},
  DismissedFix: {},
  PressedFixEscape: {},
  ClickedFixNames: {},
  ClickedExportNames: {},
  RequestedIssues: {},
  PressedRenameArrow: { key: Schema.Literals(["ArrowDown", "ArrowUp"]) },
  PickedRenameKey: { value: Schema.String }
})

export const LeftPanelEvents = UiSchema.TaggedEnum({
  RequestedFocusSelection: {},
  OpenedMenu: {},
  Revealed: {},
  RequestedAssignKeys: {}
})

const RowMenuState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  x: Schema.Number,
  y: Schema.Number,
  fromKey: Schema.Boolean,
  visible: Schema.Boolean,
  locked: Schema.Boolean,
  bind: RowBind
})

const RenameState = Schema.Struct({ id: Schema.String, name: Schema.String, draft: Schema.String, active: Schema.Number })

const FixState = Schema.Struct({ id: Schema.String, name: Schema.String, issues: Schema.Array(Schema.String) })

const run = (action: EngineAction) => RunListAction.make({ action })

const rowTool = "row-tool hidden group-hover/row:inline-flex group-has-[:focus-visible]/row:inline-flex group-has-[.row-edit]/row:hidden! [&.kept]:inline-flex flex-none items-center justify-center w-[22px] h-[22px] p-0 border-0 rounded-sm bg-transparent text-muted hover:not-disabled:bg-active hover:not-disabled:text-text"

const marked =<M>(h: Html.H<M>, name: string, search: string) => {
  const needle = search.trim().toLowerCase()
  const at = needle === "" ? -1 : name.toLowerCase().indexOf(needle)
  return at < 0 ? name : [name.slice(0, at), h.strong.class("text-text font-semibold").children(name.slice(at, at + needle.length)), name.slice(at + needle.length)]
}

const pagesFor = (first: number, last: number): ReadonlyArray<number> => {
  const from = Math.max(0, Math.floor(first / rowsPageSize))
  const to = Math.max(from, Math.floor(Math.max(first, last) / rowsPageSize))
  const pages: Array<number> = from > 1 ? [0] : []
  for (let page = Math.max(0, from - 1); page <= to + 1; page++) pages.push(page)
  return pages
}

const LeftPanelDef = Html.component({
  name: "LeftPanel",
  props: Schema.Struct({ readOnly: Schema.Boolean, reveal: Schema.NullOr(Schema.Number), issues: Schema.NullOr(Schema.Number) }),
  model: Schema.Struct({
    search: Schema.String,
    types: Schema.Array(ElementKind),
    issuesOnly: Schema.Boolean,
    unboundOnly: Schema.Boolean,
    first: Schema.Number,
    last: Schema.Number,
    menu: Schema.NullOr(RowMenuState),
    renaming: Schema.NullOr(RenameState),
    fix: Schema.NullOr(FixState),
    revealed: Schema.Number,
    focusing: Schema.Boolean
  }),
  message: LeftPanelMessage,
  events: LeftPanelEvents,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    selected: {
      query: SelectedRowView,
      args: ({ model }) => ({ search: model.search, types: model.types, issuesOnly: model.issuesOnly, unboundOnly: model.unboundOnly })
    },
    pages: {
      queryMany: ElementRows,
      args: ({ model }) =>
        pagesFor(model.first, model.last).map((page) => ({
          search: model.search,
          types: model.types,
          issuesOnly: model.issuesOnly,
          unboundOnly: model.unboundOnly,
          page
        }))
    },
    keyOptions: {
      query: KeySuggestions,
      dropPrevious: true,
      args: ({ model }) =>
        model.renaming !== null && model.renaming.draft !== model.renaming.name ? { id: model.renaming.id, draft: model.renaming.draft } : undefined
    },
    suggestion: {
      query: NameSuggestion,
      dropPrevious: true,
      args: ({ model }) =>
        model.renaming !== null
          ? cleanName(model.renaming.draft) === "" ? undefined : { id: model.renaming.id, draft: model.renaming.draft }
          : model.fix !== null
          ? { id: model.fix.id, draft: null }
          : undefined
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
  "lock",
  "bindable",
  "fixNames",
  "assignKeys"
])

const commitRename = LeftPanelDef.update(($) => {
  const renaming = $.model.renaming
  const step = $.evolve({ renaming: null })
  if (renaming === null || $.props.readOnly) return step
  const name = cleanName(renaming.draft)
  if (name === "" || name === renaming.name) return step
  return step.run(run(EngineAction.Patch({ ids: [renaming.id], patch: { name }, label: "Rename" })))
})

const renameKeys = (
  result: { readonly _tag: string; readonly value?: { readonly keys: ReadonlyArray<string> } },
  renaming: { readonly draft: string; readonly name: string } | null
): ReadonlyArray<string> =>
  renaming === null || renaming.draft === renaming.name || result._tag !== "Success" ? [] : result.value?.keys ?? []

const pickKey = (id: string, value: string) =>
  LeftPanelDef.update(($) => {
    const step = $.evolve({ renaming: null })
    return $.props.readOnly ? step : step.run(run(EngineAction.RenameTo({ id, name: value })))
  })

const selectListed = (
  model: { readonly search: string; readonly types: ReadonlyArray<typeof ElementKind.Type>; readonly issuesOnly: boolean; readonly unboundOnly: boolean }
) => EngineAction.SelectListed({ search: model.search, types: model.types, issuesOnly: model.issuesOnly, unboundOnly: model.unboundOnly })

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
    case "bindable":
      return EngineAction.Patch({ ids: null, patch: { bindable: menu.bind === "off" }, label: menu.bind === "off" ? "Bindable" : "Not bindable" })
    case "fixNames":
      return EngineAction.FixNames({ scope: "selection" })
    default:
      return null
  }
}

const rowMenuGroups = (
  menu: { readonly visible: boolean; readonly locked: boolean; readonly bind: typeof RowBind.Type },
  nameErrors = 0,
  selected = 1
): ReadonlyArray<ReadonlyArray<{ readonly item: RowMenuItem; readonly label: string; readonly keys: ReadonlyArray<string> }>> => [
  [
    { item: "focus", label: "Focus on canvas", keys: [shiftKey, "2"] },
    { item: "rename", label: "Rename", keys: [] },
    ...(nameErrors > 0 ? [{ item: "fixNames" as const, label: nameErrors === 1 ? "Fix name" : `Fix ${nameErrors.toLocaleString("en")} names`, keys: [] }] : []),
    ...(selected > 1 && menu.bind !== "none" ? [{ item: "assignKeys" as const, label: "Assign keys…", keys: [] }] : []),
    { item: "selectAll", label: "Select all", keys: [modKey, "A"] }
  ],
  ...(menu.bind === "none" ? [] : [[{ item: "bindable" as const, label: menu.bind === "off" ? "Make bindable" : "Make not bindable", keys: [] }]]),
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
  init: () => ({ search: "", types: [], issuesOnly: false, unboundOnly: false, ...resetScroll, menu: null, renaming: null, fix: null, revealed: 0, focusing: false }),
  update: {
    UpdatedSearch: ($, { value }) => $.evolve({ search: value, ...resetScroll }),
    ClickedClearSearch: ($) => $.evolve({ search: "", ...resetScroll }),
    ClickedKind: ($, { kind }) =>
      $.evolve({
        types: (types) => types.length === 1 && types[0] === kind ? [] : [kind],
        ...resetScroll
      }),
    ClickedAllKinds: ($) => $.evolve({ types: [], issuesOnly: false, unboundOnly: false, ...resetScroll }),
    ToggledIssues: ($) => $.evolve({ issuesOnly: (on) => !on, ...resetScroll }),
    ToggledUnbound: ($) => $.evolve({ unboundOnly: (on) => !on, ...resetScroll }),
    ClickedRow: ($, { id, shift, mod }) =>
      $.evolve({}).run(run(
        shift
          ? EngineAction.SelectRange({
            to: id,
            search: $.model.search,
            types: $.model.types,
            issuesOnly: $.model.issuesOnly,
            unboundOnly: $.model.unboundOnly
          })
          : mod
          ? EngineAction.SelectToggle({ id })
          : EngineAction.SelectSet({ ids: [id] })
      )),
    DoubleClickedRow: ($, { id, name }) =>
      $.props.readOnly
        ? $.evolve({}).run(run(EngineAction.SelectSet({ ids: [id] })))
        : $.evolve({ renaming: { id, name, draft: name, active: -1 }, menu: null, fix: null }).run(run(EngineAction.SelectSet({ ids: [id] }))),
    OpenedRowMenu: ($, { id, name, selected, visible, locked, bind, x, y }) => {
      const step = $.evolve({ menu: { id, name, visible, locked, bind, x, y, fromKey: false }, renaming: null, fix: null })
      return (selected ? step : step.run(run(EngineAction.SelectSet({ ids: [id] })))).emit(LeftPanelEvents.OpenedMenu())
    },
    PressedRowMenuKey: ($, { id, name, selected, visible, locked, bind }) => {
      const step = $.evolve({ menu: { id, name, visible, locked, bind, x: 0, y: 0, fromKey: true }, renaming: null, fix: null })
      return (selected ? step : step.run(run(EngineAction.SelectSet({ ids: [id] })))).emit(LeftPanelEvents.OpenedMenu())
    },
    ClickedMenuItem: ($, { item }) => {
      const menu = $.model.menu
      if (menu === null) return $.model
      const closed = $.evolve({ menu: null })
      if ($.props.readOnly && editsOnly.has(item)) return closed
      if (item === "focus") return closed.emit(LeftPanelEvents.RequestedFocusSelection())
      if (item === "rename") return closed.evolve({ renaming: { id: menu.id, name: menu.name, draft: menu.name, active: -1 } })
      if (item === "selectAll") return closed.run(run(selectListed($.model)))
      if (item === "assignKeys") return closed.emit(LeftPanelEvents.RequestedAssignKeys())
      const action = menuAction(item, menu)
      return action === null ? closed : closed.run(run(action))
    },
    PressedSelectAllKey: ($) => $.evolve({}).run(run(selectListed($.model))),
    PressedMenuEscape: ($) => $.evolve({ menu: null }),
    DismissedMenu: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
    UpdatedRenameDraft: ($, { value }) =>
      $.model.renaming === null ? $.model : $.evolve({ renaming: { ...$.model.renaming, draft: value, active: -1 } }),
    PressedRenameKey: ($, { key }) => {
      const renaming = $.model.renaming
      const keys = renameKeys($.queries.keyOptions, renaming)
      if (key === "Enter" && renaming !== null && renaming.active >= 0 && renaming.active < keys.length) {
        return $.combine(pickKey(renaming.id, keys[renaming.active]!))
      }
      return key === "Enter" ? $.combine(commitRename) : $.evolve({ renaming: null })
    },
    PressedRenameArrow: ($, { key }) => {
      const renaming = $.model.renaming
      if (renaming === null) return $.model
      const next = stepOption(key, renaming.active, renameKeys($.queries.keyOptions, renaming).length)
      return next === null ? $.model : $.evolve({ renaming: { ...renaming, active: next } })
    },
    PickedRenameKey: ($, { value }) => $.model.renaming === null ? $.model : $.combine(pickKey($.model.renaming.id, value)),
    BlurredRename: ($) => $.model.renaming === null ? $.model : $.combine(commitRename),
    ClickedVisibility: ($, { id, visible }) =>
      $.props.readOnly
        ? $.model
        : $.evolve({}).run(run(EngineAction.Patch({ ids: [id], patch: { visible }, label: visible ? "Show" : "Hide" }))),
    ClickedAddRow: ($, { id }) => $.props.readOnly ? $.model : $.evolve({}).run(run(EngineAction.AddElementRows({ ids: [id] }))),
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
      const step = $.evolve({ revealed: id, focusing: true, menu: null, renaming: null, fix: null })
      return (hidden ? step.evolve({ search: "", types: [], issuesOnly: false, unboundOnly: false, ...resetScroll }) : step).emit(LeftPanelEvents.Revealed())
    },
    FocusedRevealedRow: ($) => $.model.focusing ? $.evolve({ focusing: false }) : $.model,
    ClickedIssueMark: ($, { id, name, issues }) =>
      $.model.fix !== null && $.model.fix.id === id
        ? $.evolve({ fix: null })
        : $.evolve({ fix: { id, name, issues }, menu: null, renaming: null }).emit(LeftPanelEvents.OpenedMenu()),
    ClickedApplySuggestion: ($, { id, draft }) =>
      $.props.readOnly
        ? $.evolve({ fix: null, renaming: null })
        : $.evolve({ fix: null, renaming: null }).run(run(EngineAction.ApplySuggestion({ id, draft }))),
    ClickedRenameFromFix: ($) => {
      const fix = $.model.fix
      if (fix === null) return $.model
      const closed = $.evolve({ fix: null })
      return $.props.readOnly ? closed : closed.evolve({ renaming: { id: fix.id, name: fix.name, draft: fix.name, active: -1 } })
    },
    DismissedFix: ($) => $.model.fix === null ? $.model : $.evolve({ fix: null }),
    PressedFixEscape: ($) => $.evolve({ fix: null }),
    ClickedFixNames: ($) => $.props.readOnly ? $.model : $.evolve({}).run(run(EngineAction.FixNames({ scope: "all" }))),
    ClickedExportNames: ($) =>
      $.evolve({}).run(ExportNames.make({ search: $.model.search, types: $.model.types, issuesOnly: $.model.issuesOnly, unboundOnly: $.model.unboundOnly })),
    RequestedIssues: ($) => $.evolve({ search: "", types: [], issuesOnly: true, unboundOnly: false, ...resetScroll, menu: null, renaming: null, fix: null })
  },
  subscriptions: ($) => [
    $.props.reveal !== null &&
    Subscription.make("reveal", $.props.reveal, (id) => Stream.make(LeftPanelMessage.ChangedReveal({ id }))),
    $.props.issues !== null &&
    Subscription.make("issues", $.props.issues, () => Stream.make(LeftPanelMessage.RequestedIssues()))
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
    const filtering = model.search !== "" || model.types.length > 0 || model.issuesOnly || model.unboundOnly
    const allTotal = info?.total ?? 0
    const issueCount = info?.issueCount ?? 0
    const unboundCount = info?.unbound ?? 0
    const readOnly = h.props.readOnly
    const suggestionResult = h.queries.suggestion
    const suggested = suggestionResult._tag === "Success" ? suggestionResult.value.name : null
    const selectionErrors = selected?.errors ?? 0
    const renameList = renameKeys(h.queries.keyOptions, model.renaming)
    const keyList = model.renaming !== null && renameList.length > 0 &&
      KeyOptionList(h, {
        list: "rename-keys",
        anchor: "rename-input",
        keys: renameList,
        active: model.renaming.active,
        pick: (value) => LeftPanelMessage.PickedRenameKey({ value })
      })
    const rowView = (index: number, row: RowInfo | undefined) => {
      if (row === undefined) {
        return h.li.key(`skeleton-${index}`).class("flex items-center gap-2 h-7 mx-1.5 px-2").attr("aria-hidden", "true").children(
          h.span.class("h-2 rounded-[2px] bg-hover").attr("style", "width:14px"),
          h.span.class("h-2 rounded-[2px] bg-hover").attr("style", `width:${72 + ((index * 37) % 80)}px`)
        )
      }
      const issues = row.issues.length > 0
      const { errors, notes } = splitIssues(row.issues)
      const hasError = errors.length > 0
      const state = { id: row.id, name: row.name, selected: row.selected, visible: row.visible, locked: row.locked, bind: row.bind }
      const renaming = model.renaming !== null && model.renaming.id === row.id ? model.renaming : null
      const draft = renaming === null ? "" : cleanName(renaming.draft)
      const draftOwn = draft === "" ? [] : nameIssues(draft)
      const draftSuggestion = renaming === null || draft === "" ? null : suggested
      const draftError = hasNameError(draftOwn) || draftSuggestion !== null
      const draftIssues: ReadonlyArray<string> = draftSuggestion !== null && !hasNameError(draftOwn) ? [...draftOwn, "duplicate"] : draftOwn
      const draftTip = draftIssues.length === 0
        ? null
        : draftSuggestion === null
        ? describeIssues(draftIssues)
        : `${describeIssues(draftIssues)}\nSuggested: ${draftSuggestion}`
      const main = h.button
        .class("row-main flex flex-1 items-center gap-2 min-w-0 h-full p-0 border-0 bg-transparent [color:inherit] text-left outline-none")
        .attrs({
          type: "button",
          "aria-pressed": row.selected ? "true" : "false",
          "aria-label": `${row.name || "Unnamed"}, ${kindNames[row.type]}${row.visible ? "" : ", hidden"}${row.locked ? ", locked" : ""}${row.bind === "bound" ? ", bound" : row.bind === "off" ? ", not bindable" : ""}${issues ? `, ${describeIssues(row.issues)}` : ""}`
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
          h.span.class("row-type inline-flex text-muted group-[.selected]/row:text-text group-[.hidden-el]/row:opacity-[0.45]").attr("aria-hidden", "true").children(Icon(h, kindIcons[row.type])),
          h.span.class("row-name flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap group-[.hidden-el]/row:opacity-[0.45]").children(row.name === "" ? "—" : marked(h, row.name, model.search)),
          row.bind === "bound"
            ? h.span.class("row-bound inline-flex flex-none items-center justify-center w-[22px] h-[22px] text-muted empty:hidden").attrs({ "aria-hidden": "true", "data-tip": "Bound to a grid row", "data-tip-side": "left" }).children(Icon(h, "link"))
            : row.bind === "off"
            ? h.span.class("row-bound off inline-flex flex-none items-center justify-center w-[22px] h-[22px] text-muted empty:hidden").attrs({ "aria-hidden": "true", "data-tip": "Not bindable", "data-tip-side": "left" }).children(Icon(h, "unlink"))
            : h.span.class("row-bound inline-flex flex-none items-center justify-center w-[22px] h-[22px] text-muted empty:hidden").attr("aria-hidden", "true")
        )
      const quietMark = h.span
        .on("click", ({ shift, ctrl, meta }) => LeftPanelMessage.ClickedRow({ id: row.id, shift, mod: ctrl || meta }))
        .on("dblclick", LeftPanelMessage.DoubleClickedRow({ id: row.id, name: row.name }))
      const mark = hasError
        ? h.button
          .class("inline-flex flex-none items-center justify-center w-[22px] h-[22px] p-0 border-0 rounded-sm bg-transparent text-warn hover:bg-active")
          .attrs({
            type: "button",
            tabindex: "-1",
            "aria-label": `Fix name of ${row.name || "Unnamed"}`,
            "aria-haspopup": "menu",
            "aria-expanded": model.fix !== null && model.fix.id === row.id ? "true" : "false",
            "data-tip": describeIssues(row.issues),
            "data-tip-side": "left"
          })
          .on("click", LeftPanelMessage.ClickedIssueMark({ id: row.id, name: row.name, issues: row.issues }))
          .children(Icon(h, "warn"))
        : notes.length > 0
        ? quietMark.class("row-hint inline-flex flex-none items-center justify-center w-[22px] h-[22px] p-0 [border:0] rounded-sm bg-transparent text-muted").attrs({ "aria-hidden": "true", "data-tip": describeIssues(notes), "data-tip-side": "left" }).children(Icon(h, "info"))
        : quietMark.class("row-mark hidden").attr("aria-hidden", "true")
      return h.li
        .key(row.id)
        .class(
          "row group/row flex items-center gap-0.5 h-7 mx-1.5 pl-2 pr-1 rounded-md text-text-2 select-none outline-none hover:not-[.selected]:bg-hover hover:text-text [&.selected]:bg-active [&.selected]:text-text has-[.row-main:focus-visible]:shadow-[inset_0_0_0_1.5px_var(--ff-line)] has-[.row-edit]:relative",
          row.selected && "selected",
          !row.visible && "hidden-el",
          renaming !== null && "renaming"
        )
        .attr("data-id", row.id)
        .on("contextmenu", ({ x, y }) => LeftPanelMessage.OpenedRowMenu({ ...state, x, y }), { preventDefault: true })
        .children(
          renaming !== null
            ? h.div.class("row-edit flex flex-1 items-center gap-2 min-w-0 h-full").children(
              h.span.class("row-type relative z-1 inline-flex text-muted group-[.selected]/row:text-text group-[.hidden-el]/row:opacity-[0.45]").attr("aria-hidden", "true").children(Icon(h, kindIcons[row.type])),
              h.input
                .class("absolute inset-0.5 min-w-0 m-0 p-[0_6px_0_27px] border border-(--ff-line) rounded-sm outline-none bg-(--fface) shadow-[0_0_0_3px_var(--ff-ring)] text-text [.row-edit:has(.row-apply)_&]:pr-[28px] aria-[invalid=true]:border-(--fe-line) aria-[invalid=true]:shadow-[0_0_0_3px_var(--fe-ring)]")
                .attrs({
                  type: "text",
                  id: "rename-input",
                  ...comboAttrs("rename-keys", renameList.length > 0, renaming.active),
                  "aria-label": `New name for ${row.name || "Unnamed"}`,
                  "aria-invalid": draftError ? "true" : "false",
                  spellcheck: "false",
                  autocomplete: "off",
                  maxlength: String(nameLimit),
                  ...(draftTip !== null ? { "data-tip": draftTip, "data-tip-side": "down-start" } : {})
                })
                .value(renaming.draft)
                .on("input", ({ value }) => LeftPanelMessage.UpdatedRenameDraft({ value }))
                .on("keydown", ({ key, composing }) =>
                  composing
                    ? undefined
                    : key === "Enter" || key === "Escape"
                    ? LeftPanelMessage.PressedRenameKey({ key })
                    : renameList.length > 0 && (key === "ArrowDown" || key === "ArrowUp")
                    ? LeftPanelMessage.PressedRenameArrow({ key })
                    : undefined, {
                  preventDefault: true
                })
                .on("blur", LeftPanelMessage.BlurredRename())
                .onMount(FocusInput().pipe(Mount.map(() => Component.noop))),
              draftSuggestion !== null &&
                h.button
                  .class("row-apply relative z-1 ml-auto inline-flex flex-none items-center justify-center w-[22px] h-[22px] p-0 border-0 rounded-sm bg-transparent text-text hover:bg-active")
                  .attrs({ type: "button", tabindex: "-1", "aria-label": `Rename to ${draftSuggestion}`, "data-tip": `Rename to ${draftSuggestion}` })
                  .on("mousedown", LeftPanelMessage.ClickedApplySuggestion({ id: row.id, draft: renaming.draft }), { preventDefault: true })
                  .children(Icon(h, "check"))
            )
            : model.focusing && index === selected?.index
            ? main.onMount(FocusElement().pipe(Mount.map(() => LeftPanelMessage.FocusedRevealedRow())))
            : main,
          renaming === null && mark,
          renaming === null && model.unboundOnly &&
            h.button
              .class(btn({ size: "small", look: "quiet" }, { sz: "[&_.icon]:size-3" }), "row-add")
              .attrs({ type: "button", tabindex: "-1", "aria-label": `Add ${row.name || "Unnamed"} as a row`, "data-tip": "Add as row", "data-tip-side": "left" })
              .disabled(readOnly)
              .on("click", LeftPanelMessage.ClickedAddRow({ id: row.id }))
              .children(Icon(h, "plus"), "Row"),
          h.button
            .class(rowTool, !row.visible && "kept")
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
            .class(rowTool, row.locked && "kept")
            .attrs({
              type: "button",
              tabindex: "-1",
              "aria-label": row.locked ? `Unlock ${row.name}` : `Lock ${row.name}`,
              "data-tip": row.locked ? "Unlock" : "Lock"
            })
            .disabled(readOnly)
            .on("click", LeftPanelMessage.ClickedLock({ id: row.id, locked: !row.locked }))
            .children(Icon(h, row.locked ? "lock" : "unlock")),
          h.button
            .class(rowTool)
            .attrs({ type: "button", tabindex: "-1", "aria-label": `Actions for ${row.name || "Unnamed"}`, "data-tip": "More" })
            .on("click", ({ x, y }) => LeftPanelMessage.OpenedRowMenu({ ...state, x, y }))
            .children(Icon(h, "more"))
        )
    }
    const empty = total !== null && count === 0
    const menu = model.menu
    const rowMenu = menu !== null &&
      h.div
        .key("row-menu")
        .class(rowMenuPopup, "row-menu")
        .attrs({ role: "menu", "aria-label": `Actions for ${menu.name || "Unnamed"}` })
        .popover("manual", true)
        .onMount(RowMenu({ x: menu.x, y: menu.y, row: menu.id, fromKey: menu.fromKey }).pipe(Mount.map(() => LeftPanelMessage.DismissedMenu())))
        .on("keydown", ({ key }) => key === "Escape" || key === "Tab" ? LeftPanelMessage.PressedMenuEscape() : undefined, { preventDefault: true })
        .children(
          rowMenuGroups(menu, selectionErrors, selected?.size ?? 1).flatMap((group, index) => [
            ...(index > 0 ? [h.div.key(`sep${index}`).class("h-px my-1 -mx-1 bg-border").attr("role", "separator")] : []),
            ...group.map((entry) =>
              h.button
                .key(entry.item)
                .class(rowMenuItem(dangerItems.has(entry.item)), dangerItems.has(entry.item) && "danger")
                .attrs({ type: "button", role: "menuitem" })
                .disabled(readOnly && editsOnly.has(entry.item))
                .on("click", LeftPanelMessage.ClickedMenuItem({ item: entry.item }))
                .children(MenuGlyph(h, entry.item, entry.label), h.span(entry.label), KeyChips(h, entry.keys))
            )
          ])
        )
    const fix = model.fix
    const fixSplit = fix === null ? null : splitIssues(fix.issues)
    const fixMenu = fix !== null && fixSplit !== null &&
      h.div
        .key("fix-menu")
        .class(rowMenuPopup, "row-menu fix-menu", fixMenuFx)
        .attrs({ role: "menu", "aria-label": `Name issues for ${fix.name || "Unnamed"}` })
        .popover("manual", true)
        .onMount(RowMenu({ x: 0, y: 0, row: fix.id, fromKey: true }).pipe(Mount.map(() => LeftPanelMessage.DismissedFix())))
        .on("keydown", ({ key }) => key === "Escape" || key === "Tab" ? LeftPanelMessage.PressedFixEscape() : undefined, { preventDefault: true })
        .children(
          h.div.class("px-2 pt-1.5 pb-1 text-sm leading-[1.45]").children(
            ...fixSplit.errors.map((issue) => h.p.key(issue).class("m-[0_0_4px] text-warn font-medium").children(describeIssues([issue]))),
            ...fixSplit.notes.map((issue) => h.p.key(issue).class("m-[0_0_4px] text-muted").children(describeIssues([issue])))
          ),
          h.div.class("h-px my-1 -mx-1 bg-border").attr("role", "separator"),
          h.button
            .key("apply")
            .class(rowMenuItem(false))
            .attrs({ type: "button", role: "menuitem" })
            .disabled(readOnly || suggested === null)
            .on("click", LeftPanelMessage.ClickedApplySuggestion({ id: fix.id, draft: null }))
            .children(
              Icon(h, "wand"),
              suggested === null
                ? h.span.class("overflow-hidden text-ellipsis").children("No suggestion")
                : h.span.class("overflow-hidden text-ellipsis").children("Rename to ", h.strong(suggested))
            ),
          h.button
            .key("rename")
            .class(rowMenuItem(false))
            .attrs({ type: "button", role: "menuitem" })
            .disabled(readOnly)
            .on("click", LeftPanelMessage.ClickedRenameFromFix())
            .children(Icon(h, "pencil"), h.span("Rename…"))
        )
    const issuesBar = model.issuesOnly &&
      h.div.class("flex items-center gap-2 m-[0_10px_8px] p-[5px_5px_5px_10px] rounded-lg bg-warn-soft text-text text-sm").children(
        h.span.class("flex-1 min-w-0").attr("aria-live", "polite").children(
          issueCount === 0 ? "No names need a fix" : `${issueCount.toLocaleString("en")} ${issueCount === 1 ? "name needs" : "names need"} a fix`
        ),
        h.button
          .class(btn({ size: "small" }))
          .attrs({ type: "button", "data-tip": "Fix every name with an error in one step" })
          .disabled(readOnly || issueCount === 0)
          .on("click", LeftPanelMessage.ClickedFixNames())
          .children("Fix names")
      )
    return h.aside.class("panel panel-left flex flex-col min-h-0 bg-chrome [grid-area:left] ml-1.5").attr("aria-label", "Elements").children(
      h.div.class("panel-head flex items-center gap-1.5 min-h-[43px] p-[13px_10px_8px_14px] flex-none").children(
        h.h2.class("panel-title m-0 text-base font-semibold").children("Elements"),
        h.button
          .class(btn({ size: "small", icon: true, look: "quiet" }, { last: "last:ml-auto last:-mr-1" }))
          .attrs({
            type: "button",
            "aria-label": filtering ? "Export the listed names as CSV" : "Export all names as CSV",
            "data-tip": filtering ? "Export the listed names" : "Export names",
            "data-tip-side": "down-end"
          })
          .disabled(allTotal === 0 || (filtering && count === 0))
          .on("click", LeftPanelMessage.ClickedExportNames())
          .children(Icon(h, "download"))
      ),
      h.div.class(search()).attr("role", "search").children(
        Icon(h, "search"),
        h.input
          .attrs({ type: "search", placeholder: "Search names", "aria-label": "Search element names", spellcheck: "false" })
          .value(model.search)
          .on("input", ({ value }) => LeftPanelMessage.UpdatedSearch({ value }))
          .on("keydown", ({ key }) => key === "Escape" && model.search !== "" ? LeftPanelMessage.ClickedClearSearch() : undefined, {
            preventDefault: true
          }),
        model.search === "" && h.span.class(kbd({ pos: "ml-auto mr-0.5 pointer-events-none" })).attr("aria-hidden", "true").children("/"),
        model.search !== "" &&
          h.button
            .class(btn({ size: "small", icon: true, look: "quiet" }), "clear")
            .attrs({ type: "button", "aria-label": "Clear search" })
            .on("click", LeftPanelMessage.ClickedClearSearch())
            .children(Icon(h, "close"))
      ),
      h.div.class("filters flex flex-wrap items-center gap-x-0.5 gap-y-1 pt-px px-2.5 pb-[9px] flex-none").attr("role", "group").attr("aria-label", "Filter by type").children(
        h.button
          .class(chip())
          .attrs({ type: "button", "aria-pressed": model.types.length === 0 && !model.issuesOnly && !model.unboundOnly ? "true" : "false" })
          .on("click", LeftPanelMessage.ClickedAllKinds())
          .children("All"),
        ...kinds.filter((kind) => (info?.types[kind] ?? 0) > 0 || model.types.includes(kind)).map((kind) => {
          const n = info?.types[kind] ?? 0
          return h.button
            .key(kind)
            .class(chip())
            .attrs({
              type: "button",
              "aria-pressed": model.types.includes(kind) ? "true" : "false",
              "aria-label": `${kindNames[kind]}, ${n.toLocaleString("en")}`,
              "data-tip": `${kindNames[kind]} · ${n.toLocaleString("en")}`
            })
            .on("click", LeftPanelMessage.ClickedKind({ kind }))
            .children(Icon(h, kindIcons[kind]))
        }),
        h.span.class("filter-counts flex gap-0.5 ml-auto").children(
          (issueCount > 0 || model.issuesOnly) && h.button
            .class(chip(), "issues")
            .attrs({
              type: "button",
              "aria-pressed": model.issuesOnly ? "true" : "false",
              "aria-label": `Only names with errors, ${issueCount.toLocaleString("en")}`,
              "data-tip": `Names with errors · ${issueCount.toLocaleString("en")}`,
              "data-tip-side": "down-end"
            })
            .on("click", LeftPanelMessage.ToggledIssues())
            .children(Icon(h, "warn"), h.span.class("n").children(shortCount(issueCount))),
          (unboundCount > 0 || model.unboundOnly) && h.button
            .class(chip(), "unbound")
            .attrs({
              type: "button",
              "aria-pressed": model.unboundOnly ? "true" : "false",
              "aria-label": `Only bindable elements without a row, ${unboundCount.toLocaleString("en")}`,
              "data-tip": `Bindable, without a row · ${unboundCount.toLocaleString("en")}`,
              "data-tip-side": "down-end"
            })
            .on("click", LeftPanelMessage.ToggledUnbound())
            .children(Icon(h, "unlink"), h.span.class("n").children(shortCount(unboundCount)))
        )
      ),
      issuesBar,
      h.div.class("relative flex-1 min-h-0 border-t border-t-border [&.row-dragging]:cursor-grabbing [&.row-dragging]:select-none [&.row-dragging_.row-main]:cursor-grabbing [&.row-dragging_.row-main]:select-none").onMount(
        RowDrag({ frozen: readOnly || model.search !== "" }).pipe(Mount.map((drop) => LeftPanelMessage.DroppedRows(drop)))
      ).children(
        empty
          ? h.div.class(listEmpty()).children(
            !filtering && h.span.class(emptyIcon()).children(Icon(h, "shapes")),
            h.strong(model.search !== "" ? "No match" : filtering ? "No matches" : "No elements yet"),
            h.span(
              model.search !== ""
                ? `No element name holds “${model.search}”.`
                : filtering
                ? "Try another type or filter."
                : "Draw with the tools on the right, or drop an SVG on the canvas."
            ),
            model.search !== "" &&
              h.button.class(btn({ size: "small", look: "outline" })).attr("type", "button").on("click", LeftPanelMessage.ClickedClearSearch()).children("Clear search")
          )
          : VirtualList(h, {
            props: {
              count,
              itemSize: 28,
              measure: false,
              overscan: 8,
              initialCount: 40,
              dataset: `${info?.generation ?? 0}|${model.search}|${model.types.join(",")}|${model.issuesOnly}|${model.unboundOnly}`,
              ...(selected === null || selected.index < 0
                ? {}
                : { scrollTo: { target: { _tag: "Index", index: selected.index }, align: "nearest", id: `${selected.revision}:${model.revealed}` } })
            },
            onEmit: {
              Scrolled: ({ first, last }) => LeftPanelMessage.ScrolledList({ first, last })
            },
            view: (virtualList) =>
              virtualList.viewport(h.div.class("list-viewport absolute inset-0 pt-1 overflow-y-auto overflow-x-hidden outline-none focus-visible:shadow-[inset_0_0_0_1.5px_var(--ff-line)]")).children(
                virtualList.list(h.ul.class("list m-0 p-0 [list-style:none]").attr("aria-label", "Element list")).children(
                  virtualList.items.map((index) =>
                    virtualList.item({ element: rowView(index, rowAt(index)), index })
                  )
                )
              )
          })
      ),
      rowMenu,
      fixMenu,
      keyList
    )
  }
})

export const LeftPanel = Component.provide(LeftPanelNoDeps, [RunListAction.layer, ExportNames.layer])
