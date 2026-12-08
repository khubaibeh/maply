import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlFiles, HtmlSubscription } from "@effect/ui/html"
import { VirtualList } from "@effect/ui-kit"
import { Effect, Schema, Stream } from "effect"
import { nameLimit } from "../../domain/names.ts"
import { EngineInstance } from "../../engine/service.ts"
import { csvBlob, mappingCsv, mappingFileName } from "../../transfer/csvExport.ts"
import { type GridFilter, gridFilters } from "../../engine/gridView.ts"
import { ElementRows, type GridInfo, GridInfoView, type GridPage, gridPageSize, type GridRowInfo, GridRows, type RowsPage } from "../../queries/views.ts"
import { EngineAction, EngineActions } from "../engineAction.ts"
import { Icon } from "../Icon.ts"
import { kindIcons } from "../panels/kinds.ts"
import { fixMenuFx, rowMenuItem, rowMenuPopup } from "../panels/rowMenu.ts"
import { AwaitExit, FocusEnd, FocusGrid, FocusInput, ResizeColumn, RowMenu } from "../mounts.ts"
import { followedRow, GridOpArgs, planGridOp } from "./gridOps.ts"
import { ImportNoDeps } from "./ImportDialog.ts"
import { importLayer, ImportRead, ReadImport } from "./importCommands.ts"
import { type Cursor, inRange, rangeOf, stepCursor, typedKey } from "./gridKeys.ts"
import { btn, chip, emptyIcon, kbd, listEmpty, num, search, sep } from "../../ui/styles.ts"

export const NamesMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  ClickedClearSearch: {},
  ClickedFilter: { filter: Schema.Literals(gridFilters) },
  ClickedSort: { col: Schema.Number },
  ScrolledGrid: { first: Schema.Number, last: Schema.Number },
  PressedCell: { row: Schema.Number, col: Schema.Number, shift: Schema.Boolean },
  PressedRowHeader: { row: Schema.Number, shift: Schema.Boolean, cols: Schema.Number },
  EnteredCell: { row: Schema.Number, col: Schema.Number },
  EnteredRowHeader: { row: Schema.Number },
  ReleasedPointer: {},
  PressedGridSpace: {},
  DraggedColumnEdge: { col: Schema.Number, width: Schema.Number },
  DoubleClickedColumnEdge: { col: Schema.Number },
  DoubleClickedCell: { row: Schema.Number, col: Schema.Number, value: Schema.String },
  PressedGridKey: {
    key: Schema.String,
    shift: Schema.Boolean,
    mod: Schema.Boolean,
    alt: Schema.Boolean,
    rows: Schema.Number,
    cols: Schema.Number,
    value: Schema.NullOr(Schema.String)
  },
  PastedCells: { text: Schema.String },
  UpdatedDraft: { value: Schema.String },
  PressedDraftKey: { key: Schema.String, shift: Schema.Boolean, rows: Schema.Number, cols: Schema.Number },
  BlurredDraft: {},
  DoubleClickedHeader: { col: Schema.Number, name: Schema.String },
  UpdatedHeaderDraft: { value: Schema.String },
  PressedHeaderKey: { key: Schema.String },
  BlurredHeader: {},
  ClickedAddRow: {},
  ClickedDeleteRows: {},
  ClickedMoveRows: { by: Schema.Number, rows: Schema.Number },
  ClickedAddColumn: { count: Schema.Number },
  ClickedDeleteColumns: {},
  ClickedShowHolders: { key: Schema.String },
  ClickedShowElement: { id: Schema.String },
  ClickedAddElement: { id: Schema.String },
  CompletedSelectForCanvas: {},
  ToggledUnbound: {},
  ExitedUnboundSide: {},
  ClickedAddUnbound: {},
  ClickedDismissProblem: {},
  RequestedLocate: { index: Schema.Number },
  FinishedGridOp: { row: Schema.Number },
  ClickedImport: {},
  DroppedImportFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  EnteredDropFiles: {},
  LeftDropFiles: {},
  ReadDroppedImport: { id: Schema.Number, read: ImportRead },
  ClosedImport: {},
  ImportedRows: { text: Schema.String, undo: Schema.String },
  ClickedDownloadMapping: {},
  ClickedIssueMark: {
    row: Schema.Number,
    index: Schema.Number,
    key: Schema.String,
    issues: Schema.Array(Schema.String),
    suggestion: Schema.NullOr(Schema.String),
    x: Schema.Number,
    y: Schema.Number
  },
  ClickedApplyFix: {},
  ClickedEditFromFix: {},
  ClickedDeleteFromFix: {},
  DismissedFix: {},
  PressedFixEscape: {}
})
export type NamesMessage = typeof NamesMessage.Type

export const NamesEvents = UiSchema.TaggedEnum({
  ShowedElements: {},
  Noticed: { text: Schema.String, undo: Schema.String }
})

export class RunNamesAction extends Command.Service<RunNamesAction>()("names/RunNamesAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
  }))
}

export class DownloadMapping extends Command.Service<DownloadMapping>()("names/DownloadMapping", {
  args: {}
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () =>
      Effect.suspend(() => {
        const index = core.indexes.core
        const text = mappingCsv(core.document.grid, {
          status: (key) => index.rowStatus(key),
          holders: (key) => index.holdersOf(key).map((id) => core.document.byId.get(id)?.name ?? key)
        })
        const name = mappingFileName(core.document.name)
        return HtmlFiles.download(new File([csvBlob(text)], name, { type: "text/csv" })).pipe(Effect.as(Component.noop))
      })
  }))
}

const writeClipboard = (text: string) =>
  Effect.ignore(Effect.tryPromise(() => navigator.clipboard.writeText(text)))

export class RunGridOp extends Command.Service<RunGridOp>()("names/RunGridOp", {
  args: GridOpArgs.fields,
  success: NamesMessage,
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    const actions = yield* EngineActions
    return (args) =>
      Effect.gen(function*() {
        const plan = planGridOp(core, args)
        if (plan.copied !== null) yield* writeClipboard(plan.copied)
        for (const action of plan.actions) yield* actions.run(action)
        return NamesMessage.FinishedGridOp({ row: followedRow(core, args, plan) })
      })
  }))
}

const Spot = Schema.Struct({ row: Schema.Number, col: Schema.Number })

const SortDir = Schema.Literals(["asc", "desc"])

const NamesModel = Schema.Struct({
  search: Schema.String,
  filter: Schema.Literals(gridFilters),
  sortCol: Schema.Number,
  sortDir: SortDir,
  first: Schema.Number,
  last: Schema.Number,
  active: Spot,
  anchor: Spot,
  editing: Schema.NullOr(Schema.Struct({ row: Schema.Number, col: Schema.Number, draft: Schema.String, typed: Schema.Boolean })),
  header: Schema.NullOr(Schema.Struct({ col: Schema.Number, draft: Schema.String })),
  unbound: Schema.Literals(["closed", "open", "closing"]),
  drag: Schema.NullOr(Schema.Literals(["cells", "rows"])),
  widths: Schema.Record(Schema.String, Schema.Number),
  refocus: Schema.Number,
  scroll: Schema.Number,
  fix: Schema.NullOr(Schema.Struct({
    row: Schema.Number,
    index: Schema.Number,
    key: Schema.String,
    issues: Schema.Array(Schema.String),
    suggestion: Schema.NullOr(Schema.String),
    x: Schema.Number,
    y: Schema.Number
  })),
  importer: Schema.NullOr(Schema.Struct({ id: Schema.Number, reading: Schema.NullOr(Schema.String), read: Schema.NullOr(ImportRead) })),
  dropping: Schema.Boolean,
  seq: Schema.Number
})

type Model = typeof NamesModel.Type

const NamesDef = Html.component({
  name: "NamesView",
  props: Schema.Struct({
    readOnly: Schema.Boolean,
    locate: Schema.NullOr(Schema.Struct({ index: Schema.Number, id: Schema.Number }))
  }),
  model: NamesModel,
  message: NamesMessage,
  events: NamesEvents,
  queries: {
    grid: { query: GridInfoView, args: () => ({}) },
    pages: {
      queryMany: GridRows,
      args: ({ model }) =>
        pagesFor(model.first, model.last).map((page) => ({
          search: model.search,
          filter: model.filter,
          sortCol: model.sortCol,
          sortDir: model.sortDir,
          page
        }))
    },
    unboundRows: {
      query: ElementRows,
      args: ({ model }) => model.unbound === "closed" ? undefined : { search: "", types: [], issuesOnly: false, unboundOnly: true, page: 0 }
    }
  }
})

const pagesFor = (first: number, last: number): ReadonlyArray<number> => {
  const from = Math.max(0, Math.floor(first / gridPageSize))
  const to = Math.max(from, Math.floor(Math.max(first, last) / gridPageSize))
  const pages: Array<number> = from > 1 ? [0] : []
  for (let page = Math.max(0, from - 1); page <= to + 1; page++) pages.push(page)
  return pages
}

const run = (action: EngineAction) => RunNamesAction.make({ action })

const showOnCanvas = (action: EngineAction) => run(action).pipe(Command.map(() => NamesMessage.CompletedSelectForCanvas()))

const opArgs = (model: Model, op: typeof GridOpArgs.Type["op"], range: { rowFrom: number; rowTo: number; colFrom: number; colTo: number }, text = "") =>
  RunGridOp.make({ op, search: model.search, filter: model.filter, sortCol: model.sortCol, sortDir: model.sortDir, ...range, text })

const arrowKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"])

const cursorOf = (model: Model): Cursor => ({ active: model.active, anchor: model.anchor })

const plain = (model: Model): boolean => model.search === "" && model.filter === "all" && model.sortCol < 0

const origin = { row: 0, col: 0 }

const keyWidth = 180
const colWidth = 160
const minWidth = 60
const resetView = { first: 0, last: 40, active: origin, anchor: origin, editing: null, fix: null }

const commitEdit = (model: Model, follow = false) => {
  const editing = model.editing
  if (editing === null) return null
  return opArgs(model, follow ? "edit" : "write", { rowFrom: editing.row, rowTo: editing.row, colFrom: editing.col, colTo: editing.col }, editing.draft)
}

export const filterLabels: Record<GridFilter, string> = {
  all: "All",
  missing: "Missing",
  bound: "Bound",
  conflict: "Conflict",
  issues: "Issues"
}

const filterTips: Record<GridFilter, string> = {
  all: "Every row",
  missing: "Rows with no element of that name",
  bound: "Rows bound to one element",
  conflict: "Rows that match more than one element",
  issues: "Rows with a blank, repeated or broken key"
}

const statusText: Record<GridRowInfo["status"], string> = {
  missing: "No element",
  bound: "Bound",
  conflict: "More than one element"
}

const issueText: Record<string, string> = {
  "blank-key": "Blank name",
  "duplicate-key": "Name used on more than one row",
  "key-error": "Name has an error",
  "key-note": "Name has a note"
}

const problemText: Record<NonNullable<GridInfo["problem"]>, string> = {
  columns: "The grid holds at most 50 columns.",
  cells: "The grid holds at most 1,000,000 cells.",
  "key-column": "The name column stays first and can't be deleted.",
  range: "That row or column is gone. Try again."
}

const countOf = (info: GridInfo | null, filter: GridFilter): number => {
  if (info === null) return 0
  return filter === "all" ? info.rowCount : info.totals.rows[filter]
}

const rowBox = "names-row grid items-stretch h-[30px] min-w-[var(--names-width)] border-b border-border [grid-template-columns:var(--names-cols)]"
const headBox = `names-header ${rowBox} sticky top-0 z-[2] flex-none bg-surface text-muted text-sm font-medium`
const rowBody = `${rowBox} text-base`
const skeletonRow = `${rowBody} skeleton [background:linear-gradient(90deg,transparent,var(--surface),transparent)]`
const headCell = "names-head-cell relative flex items-center min-w-0 px-2.5 border-r border-border last:border-r-0"
const statusTone: Record<GridRowInfo["status"], string> = { missing: "text-muted", bound: "text-text-2", conflict: "text-bad" }
const statusBox = "flex items-center justify-center gap-0.5 border-r border-border"
const issueBox = "inline-flex items-center justify-center w-[22px] h-[22px] p-0 border-0 rounded-[5px] bg-transparent text-warn hover:bg-hover aria-expanded:bg-hover"
const cellBox = "names-cell relative flex items-center min-w-0 px-2.5 overflow-hidden border-r border-border text-text text-ellipsis whitespace-nowrap [cursor:cell] select-none has-[.names-input]:z-[1] has-[.names-input]:overflow-visible has-[.names-input]:bg-(--fface) has-[.names-input]:shadow-[inset_0_0_0_1.5px_var(--cell-line),0_0_0_3px_var(--ff-ring)]"
const inputBox = "names-input flex-[1_1_auto] w-full min-w-0 outline-none text-text [font:inherit]"
const cellInput = `${inputBox} h-full p-0 border-0 bg-transparent`
const headInput = `${inputBox} h-[22px] m-[0_-6px] p-[0_6px] border border-(--ff-line) rounded-[5px] bg-(--fface)`
const sortBox = "names-sort flex flex-1 items-center gap-1 min-w-0 h-full p-0 border-0 bg-transparent [color:inherit] [font:inherit] justify-start text-left hover:text-text has-[.names-sort-mark]:text-text"
const edgeBox = "absolute -right-1 top-0 bottom-0 z-[1] w-[7px] cursor-col-resize touch-none after:content-[''] after:absolute after:top-1 after:bottom-1 after:left-0.5 after:w-[3px] after:rounded-[2px] after:bg-transparent hover:after:bg-(--accent) active:after:bg-(--accent)"
const showBox = "p-0 border-0 bg-transparent text-text [font:inherit] underline [text-decoration-color:var(--border-strong)] underline-offset-[3px] cursor-pointer hover:[text-decoration-color:currentColor]"
const countBox = "[&_.n]:text-muted [&_.n]:font-normal [&_.n]:[font-feature-settings:'tnum','zero','cv11']"
const filterRow = "flex flex-wrap items-center gap-x-0.5 gap-y-1 flex-none"
const searchBox = search({ m: "m-0", flex: "flex-[0_1_240px]" })
const toolbar = "names-tools flex flex-[1_1_100%] items-center gap-0.5 min-w-0 @container/names-tools [&>*]:shrink-0"
const smallText = btn({ size: "small" }, { color: "text-text-2" })
const smallIcon = btn({ size: "small", icon: true })
const smallCount = btn({ size: "small", look: "outline" }, { n: countBox })
const divider = sep({ mx: "mx-1.5" })
const toolLabel = "tool-label @max-[560px]/names-tools:absolute @max-[560px]/names-tools:h-px @max-[560px]/names-tools:w-px @max-[560px]/names-tools:overflow-hidden @max-[560px]/names-tools:whitespace-nowrap @max-[560px]/names-tools:[clip-path:inset(50%)]"
const toolLabelFirst = "tool-label first @max-[700px]/names-tools:absolute @max-[700px]/names-tools:h-px @max-[700px]/names-tools:w-px @max-[700px]/names-tools:overflow-hidden @max-[700px]/names-tools:whitespace-nowrap @max-[700px]/names-tools:[clip-path:inset(50%)]"
const gridBox = "names-grid relative flex-1 min-w-0 outline-none after:content-[''] after:absolute after:top-0 after:right-0 after:z-[3] after:w-2.5 after:h-[30px] after:border-b after:border-border after:bg-surface after:pointer-events-none"
const viewportBox = "absolute inset-0 flex flex-col overflow-auto outline-none [&>*]:flex-none [&>.names-rest]:flex-[1_0_0] [&>.names-rest]:min-w-[var(--names-width)] [&::-webkit-scrollbar-track:vertical]:mt-[30px]"
const emptyBox = "absolute inset-0 flex flex-col overflow-auto"
const bannerBox = "flex-none m-[10px_12px_12px] flex items-center gap-2.5 p-[5px_5px_5px_12px] border border-transparent rounded-lg text-base"
const bannerWarn = "bg-warn-soft text-text [&>.icon]:text-warn [.names-banner+&]:mt-0"
const bannerBad = "bg-(--bad-soft) text-text [&>.icon]:text-bad"
const dropBox = "absolute inset-2 z-[6] flex flex-col items-center justify-center gap-1.5 border-[1.5px] border-dashed border-(--accent) rounded-[10px] bg-(--accent-soft) [backdrop-filter:blur(1.5px)] text-(--accent) font-medium pointer-events-none [&_.icon]:size-5 [&_span]:text-muted [&_span]:text-sm [&_span]:font-normal [&_span]:leading-[1.45]"
const sideBox = "names-side absolute top-0 right-0 bottom-0 z-[1] flex flex-col gap-2.5 w-[280px] p-3.5 overflow-hidden border-l border-border bg-chrome key-input:transition-none! [&>:not(.names-side-list)]:flex-none"
const sideOpen = "motion-safe:[transition:transform_var(--dur-drawer)_var(--ease-drawer)] motion-reduce:[transition:opacity_var(--dur-drawer)_var(--ease-drawer)] motion-safe:starting:[transform:translateX(100%)] motion-reduce:starting:opacity-0"
const sideClosed = "is-closed motion-safe:[transform:translateX(100%)] motion-safe:[transition:transform_var(--dur-drawer-out)_var(--ease-drawer)] motion-reduce:opacity-0 motion-reduce:[transition:opacity_var(--dur-drawer-out)_var(--ease-drawer)]"
const sideHead = "flex items-center justify-between -mt-1 -mr-1 -mb-0.5 [&_h3]:m-0 [&_h3]:text-base [&_h3]:font-semibold"
const sideText = "m-0 text-muted text-sm leading-[1.45]"
const sideList = "names-side-list grid flex-1 content-start gap-px min-h-0 -mx-1.5 p-0 overflow-y-auto list-none"
const sideItem = "names-side-item flex items-center gap-2 h-7 pl-2 pr-1 rounded-md text-text-2 whitespace-nowrap hover:bg-hover hover:text-text has-[:focus-visible]:bg-hover has-[:focus-visible]:text-text [&>.icon]:text-muted"
const sideName = "flex-1 min-w-0 overflow-hidden text-ellipsis"
const sideTools = "hidden flex-none [.names-side-item:hover_&]:inline-flex [.names-side-item:has(:focus-visible)_&]:inline-flex"
const mainBox = "flex flex-1 flex-col min-w-0 min-h-0 pt-2.5 isolate key-input:transition-none! [.names:has(>.names-side:not(.is-closed))>&]:mr-[280px] [.names:has(>.names-side:not(.is-closed))>&]:[transition:margin-right_0s_linear_var(--dur-drawer)]"

export const NamesNoDeps = NamesDef.make({
  init: () => ({
    search: "",
    filter: "all",
    sortCol: -1,
    sortDir: "asc",
    ...resetView,
    header: null,
    unbound: "closed",
    drag: null,
    widths: {},
    refocus: 0,
    scroll: 0,
    importer: null,
    dropping: false,
    seq: 0
  }),
  update: {
    UpdatedSearch: ($, { value }) => $.evolve({ search: value, ...resetView }),
    ClickedClearSearch: ($) => $.evolve({ search: "", ...resetView }),
    ClickedFilter: ($, { filter }) => $.evolve({ filter: $.model.filter === filter ? "all" : filter, ...resetView }),
    ClickedSort: ($, { col }) =>
      $.model.sortCol !== col
        ? $.evolve({ sortCol: col, sortDir: "asc", ...resetView })
        : $.model.sortDir === "asc"
        ? $.evolve({ sortDir: "desc", ...resetView })
        : $.evolve({ sortCol: -1, sortDir: "asc", ...resetView }),
    ScrolledGrid: ($, { first, last }) => $.model.first === first && $.model.last === last ? $.model : $.evolve({ first, last }),
    PressedCell: ($, { row, col, shift }) => {
      const commit = commitEdit($.model)
      const spot = { row, col }
      const step = $.evolve({ active: spot, anchor: shift ? $.model.anchor : spot, editing: null, header: null, drag: "cells" })
      return commit === null ? step : step.run(commit)
    },
    PressedRowHeader: ($, { row, shift, cols }) => {
      const commit = commitEdit($.model)
      const anchor = { row: shift ? $.model.anchor.row : row, col: Math.max(0, cols - 1) }
      const step = $.evolve({ active: { row, col: 0 }, anchor, editing: null, header: null, drag: "rows" })
      return commit === null ? step : step.run(commit)
    },
    EnteredCell: ($, { row, col }) => {
      const drag = $.model.drag
      if (drag === null) return $.model
      const active = drag === "rows" ? { row, col: $.model.active.col } : { row, col }
      return active.row === $.model.active.row && active.col === $.model.active.col ? $.model : $.evolve({ active })
    },
    EnteredRowHeader: ($, { row }) =>
      $.model.drag !== "rows" || $.model.active.row === row ? $.model : $.evolve({ active: { row, col: 0 } }),
    ReleasedPointer: ($) => $.model.drag === null ? $.model : $.evolve({ drag: null }),
    DraggedColumnEdge: ($, { col, width }) => $.evolve({ widths: (widths) => ({ ...widths, [col]: width }) }),
    DoubleClickedColumnEdge: ($, { col }) =>
      $.model.widths[col] === undefined ? $.model : $.evolve({ widths: (widths) => Object.fromEntries(Object.entries(widths).filter(([key]) => key !== String(col))) }),
    PressedGridSpace: ($) => {
      const commit = commitEdit($.model)
      const step = $.evolve({ anchor: $.model.active, editing: null, header: null })
      return commit === null ? step : step.run(commit)
    },
    DoubleClickedCell: ($, { row, col, value }) =>
      $.props.readOnly ? $.model : $.evolve({ active: { row, col }, anchor: { row, col }, editing: { row, col, draft: value, typed: false } }),
    PressedGridKey: ($, { key, shift, mod, alt, rows, cols, value }) => {
      const model = $.model
      const range = rangeOf(cursorOf(model))
      const edits = !$.props.readOnly
      if (mod && !alt && !shift && key.toLowerCase() === "c") return $.evolve({}).run(opArgs(model, "copy", range))
      if (mod && !alt && !shift && key.toLowerCase() === "x") return edits ? $.evolve({}).run(opArgs(model, "cut", range)) : $.model
      if (mod && !alt && !shift && key.toLowerCase() === "a") {
        return $.evolve({ anchor: { row: 0, col: 0 }, active: { row: Math.max(0, rows - 1), col: Math.max(0, cols - 1) } })
      }
      if (rows === 0) return $.model
      if (key === "Delete" || key === "Backspace") return edits ? $.evolve({}).run(opArgs(model, "clear", range)) : $.model
      if (key === "Escape") return $.evolve({ anchor: model.active })
      if ((key === "Enter" || key === "F2") && value !== null) {
        return edits ? $.evolve({ editing: { row: model.active.row, col: model.active.col, draft: value, typed: false } }) : $.model
      }
      if (key === " " && shift && !mod) {
        return $.evolve({ anchor: { row: model.active.row, col: 0 }, active: { row: model.active.row, col: Math.max(0, cols - 1) } })
      }
      const moved = stepCursor(key, shift, mod, cursorOf(model), { rows, cols })
      if (moved !== null) return $.evolve({ active: moved.active, anchor: moved.anchor, scroll: (n) => n + 1 })
      if (edits && typedKey(key, mod, alt)) {
        return $.evolve({ anchor: model.active, editing: { row: model.active.row, col: model.active.col, draft: key, typed: true } })
      }
      return $.model
    },
    PastedCells: ($, { text }) =>
      $.props.readOnly || text === "" ? $.model : $.evolve({}).run(opArgs($.model, "paste", rangeOf(cursorOf($.model)), text)),
    UpdatedDraft: ($, { value }) => $.model.editing === null ? $.model : $.evolve({ editing: { ...$.model.editing, draft: value } }),
    PressedDraftKey: ($, { key, shift, rows, cols }) => {
      const model = $.model
      if (model.editing === null) return model
      if (key === "Escape") return $.evolve({ editing: null, refocus: (n) => n + 1 })
      const commit = commitEdit(model, true)!
      const at = { row: model.editing.row, col: model.editing.col }
      const next = key === "Enter"
        ? { row: Math.max(0, Math.min(rows - 1, at.row + (shift ? -1 : 1))), col: at.col }
        : stepCursor(key, key === "Tab" && shift, false, { active: at, anchor: at }, { rows, cols })?.active ?? at
      return $.evolve({ editing: null, active: next, anchor: next, refocus: (n) => n + 1, scroll: (n) => n + 1 }).run(commit)
    },
    BlurredDraft: ($) => {
      const commit = commitEdit($.model, true)
      return commit === null ? $.model : $.evolve({ editing: null }).run(commit)
    },
    DoubleClickedHeader: ($, { col, name }) => $.props.readOnly ? $.model : $.evolve({ header: { col, draft: name }, editing: null }),
    UpdatedHeaderDraft: ($, { value }) => $.model.header === null ? $.model : $.evolve({ header: { ...$.model.header, draft: value } }),
    PressedHeaderKey: ($, { key }) => {
      const header = $.model.header
      if (header === null) return $.model
      if (key === "Escape") return $.evolve({ header: null, refocus: (n) => n + 1 })
      return $.evolve({ header: null, refocus: (n) => n + 1 }).run(run(EngineAction.RenameHeader({ col: header.col, name: header.draft })))
    },
    BlurredHeader: ($) => {
      const header = $.model.header
      return header === null ? $.model : $.evolve({ header: null }).run(run(EngineAction.RenameHeader({ col: header.col, name: header.draft })))
    },
    ClickedAddRow: ($) =>
      $.props.readOnly ? $.model : $.evolve({}).run(opArgs($.model, "insertRow", { rowFrom: $.model.active.row, rowTo: $.model.active.row, colFrom: 0, colTo: 0 })),
    ClickedDeleteRows: ($) => $.props.readOnly ? $.model : $.evolve({}).run(opArgs($.model, "deleteRows", rangeOf(cursorOf($.model)))),
    ClickedMoveRows: ($, { by, rows }) => {
      const model = $.model
      if ($.props.readOnly || !plain(model)) return model
      const range = rangeOf(cursorOf(model))
      const count = range.rowTo - range.rowFrom + 1
      const to = range.rowFrom + by
      if (to < 0 || to + count > rows) return model
      return $.evolve({
        active: { row: model.active.row + by, col: model.active.col },
        anchor: { row: model.anchor.row + by, col: model.anchor.col },
        scroll: (n) => n + 1
      }).run(run(EngineAction.MoveRows({ from: range.rowFrom, count, to })))
    },
    ClickedAddColumn: ($, { count }) =>
      $.props.readOnly ? $.model : $.evolve({}).run(run(EngineAction.InsertColumns({ at: count, headers: [`column_${count + 1}`] }))),
    ClickedDeleteColumns: ($) => {
      const range = rangeOf(cursorOf($.model))
      if ($.props.readOnly) return $.model
      const anchor = { row: $.model.active.row, col: Math.max(0, range.colFrom - 1) }
      return $.evolve({ active: anchor, anchor })
        .run(run(EngineAction.RemoveColumns({ at: range.colFrom, count: range.colTo - range.colFrom + 1 })))
    },
    ClickedShowHolders: ($, { key }) => $.evolve({}).run(showOnCanvas(EngineAction.SelectKey({ key }))),
    ClickedShowElement: ($, { id }) => $.evolve({}).run(showOnCanvas(EngineAction.SelectSet({ ids: [id] }))),
    CompletedSelectForCanvas: ($) => $.evolve({}).emit(NamesEvents.ShowedElements()),
    ToggledUnbound: ($) => $.evolve({ unbound: $.model.unbound === "open" ? "closing" : "open" }),
    ExitedUnboundSide: ($) => $.model.unbound === "closing" ? $.evolve({ unbound: "closed" }) : $.model,
    ClickedAddUnbound: ($) => $.props.readOnly ? $.model : $.evolve({}).run(run(EngineAction.AddElementRows({ ids: null }))),
    ClickedAddElement: ($, { id }) => $.props.readOnly ? $.model : $.evolve({}).run(run(EngineAction.AddElementRows({ ids: [id] }))),
    ClickedDismissProblem: ($) => $.evolve({}).run(run(EngineAction.ClearGridProblem())),
    RequestedLocate: ($, { index }) =>
      $.evolve({
        search: "",
        filter: "all",
        sortCol: -1,
        sortDir: "asc",
        first: Math.max(0, index - 20),
        last: index + 20,
        active: { row: index, col: 0 },
        anchor: { row: index, col: 0 },
        editing: null,
        refocus: (n) => n + 1,
        scroll: (n) => n + 1
      }),
    FinishedGridOp: ($, { row }) =>
      row < 0 ? $.model : $.evolve({ active: { row, col: $.model.active.col }, anchor: { row, col: $.model.active.col }, scroll: (n) => n + 1 }),
    ClickedImport: ($) =>
      $.props.readOnly ? $.model : $.evolve({ importer: { id: $.model.seq + 1, reading: null, read: null }, seq: (n) => n + 1, editing: null }),
    EnteredDropFiles: ($) => $.props.readOnly ? $.model : $.evolve({ dropping: true }),
    LeftDropFiles: ($) => $.evolve({ dropping: false }),
    DroppedImportFiles: ($, { files }) => {
      const file = files[0]
      if ($.props.readOnly || file === undefined) return $.evolve({ dropping: false })
      const id = $.model.seq + 1
      return $.evolve({ importer: { id, reading: file.name, read: null }, seq: (n) => n + 1, editing: null, dropping: false })
        .run(ReadImport.make({ file, text: "" }).pipe(Command.map((read) => NamesMessage.ReadDroppedImport({ id, read }))))
    },
    ReadDroppedImport: ($, { id, read }) =>
      $.model.importer === null || $.model.importer.id !== id ? $.model : $.evolve({ importer: { ...$.model.importer, reading: null, read } }),
    ClosedImport: ($) => $.evolve({ importer: null, refocus: (n) => n + 1 }),
    ImportedRows: ($, { text, undo }) =>
      $.evolve({ importer: null, search: "", filter: "all", sortCol: -1, sortDir: "asc", ...resetView, refocus: (n) => n + 1, scroll: (n) => n + 1 })
        .emit(NamesEvents.Noticed({ text, undo })),
    ClickedDownloadMapping: ($) => $.evolve({}).run(DownloadMapping.make()),
    ClickedIssueMark: ($, fix) => {
      if ($.model.fix !== null && $.model.fix.index === fix.index) return $.evolve({ fix: null })
      const spot = { row: fix.row, col: 0 }
      const commit = commitEdit($.model)
      const step = $.evolve({ fix, active: spot, anchor: spot, editing: null, header: null })
      return commit === null ? step : step.run(commit)
    },
    ClickedApplyFix: ($) => {
      const fix = $.model.fix
      if (fix === null) return $.model
      const closed = $.evolve({ fix: null, refocus: (n) => n + 1 })
      return $.props.readOnly || fix.suggestion === null
        ? closed
        : closed.run(run(EngineAction.SetCells({ writes: [{ row: fix.index, col: 0, value: fix.suggestion }], label: "Fix name" })))
    },
    ClickedEditFromFix: ($) => {
      const fix = $.model.fix
      if (fix === null) return $.model
      return $.props.readOnly
        ? $.evolve({ fix: null, refocus: (n) => n + 1 })
        : $.evolve({ fix: null, editing: { row: fix.row, col: 0, draft: fix.key, typed: false } })
    },
    ClickedDeleteFromFix: ($) => {
      const fix = $.model.fix
      if (fix === null) return $.model
      const closed = $.evolve({ fix: null, refocus: (n) => n + 1 })
      return $.props.readOnly ? closed : closed.run(run(EngineAction.RemoveRows({ indexes: [fix.index] })))
    },
    DismissedFix: ($) => $.model.fix === null ? $.model : $.evolve({ fix: null }),
    PressedFixEscape: ($) => $.evolve({ fix: null, refocus: (n) => n + 1 })
  },
  subscriptions: ($) => {
    const locate = $.props.locate
    return [
      $.model.drag !== null && HtmlSubscription.onDocument("pointerup", () => NamesMessage.ReleasedPointer()),
      $.model.drag !== null && HtmlSubscription.onDocument("pointercancel", () => NamesMessage.ReleasedPointer()),
      locate !== null &&
      Subscription.make("locate", locate.id, () => Stream.make(NamesMessage.RequestedLocate({ index: locate.index })))
    ]
  },
  view: (h, model) => {
    const gridResult = h.queries.grid
    const info = gridResult._tag === "Success" ? gridResult.value : null
    const readOnly = h.props.readOnly
    const pages = new Map<number, GridPage>()
    let total: number | null = null
    for (const entry of h.queries.pages) {
      const result = entry.result
      if (result._tag !== "Success") continue
      const page = result.value
      if (info !== null && page.generation !== info.generation) continue
      pages.set(entry.args.page, page)
      total ??= page.total
    }
    const rowAt = (index: number): GridRowInfo | undefined => {
      const number = Math.floor(index / gridPageSize)
      return pages.get(number)?.rows[index - number * gridPageSize]
    }
    const headers = info?.headers ?? ["name"]
    const cols = headers.length
    const rows = total ?? 0
    const range = rangeOf(cursorOf(model))
    const single = range.rowFrom === range.rowTo && range.colFrom === range.colTo
    const activeRow = rowAt(model.active.row)
    const activeValue = activeRow?.cells[model.active.col] ?? null
    const unboundResult = h.queries.unboundRows
    const unboundPage: RowsPage | null = unboundResult !== undefined && unboundResult._tag === "Success" ? unboundResult.value : null
    const unboundCount = info?.totals.elements.unbound ?? 0
    const filtering = model.search !== "" || model.filter !== "all"
    const widthOf = (col: number) => model.widths[col] ?? (col === 0 ? keyWidth : colWidth)
    const dataCols = headers.map((_, col) => widthOf(col))
    const template = `44px 36px ${dataCols.map((w, col) => col === 0 ? `minmax(${w}px, 1fr)` : `${w}px`).join(" ")} 96px`
    const width = 44 + 36 + dataCols.reduce((sum, w) => sum + w, 0) + 96
    const cellId = (row: number, col: number) => `nc-${row}-${col}`
    const sortState = (col: number) => model.sortCol !== col ? "none" : model.sortDir === "asc" ? "ascending" : "descending"
    const headerCell = (col: number) => {
      const name = headers[col] ?? ""
      const editingHeader = model.header !== null && model.header.col === col
      return h.div
        .key(`h${col}`)
        .class(headCell, col === 0 && "key")
        .attrs({ role: "columnheader", "aria-colindex": String(col + 3), "aria-sort": sortState(col) })
        .children(
          editingHeader
            ? h.input
              .class(headInput)
              .attrs({ "aria-label": `Name of column ${col + 1}`, maxlength: String(nameLimit), spellcheck: "false" })
              .value(model.header!.draft)
              .on("input", ({ value }) => NamesMessage.UpdatedHeaderDraft({ value }))
              .on("keydown", ({ key, composing }) => !composing && (key === "Enter" || key === "Escape") ? NamesMessage.PressedHeaderKey({ key }) : undefined, {
                preventDefault: true
              })
              .on("blur", NamesMessage.BlurredHeader())
              .onMount(FocusInput().pipe(Mount.map(() => Component.noop)))
            : h.button
              .class(sortBox)
              .attrs({
                type: "button",
                tabindex: "-1",
                "aria-label": `Sort by ${name}`,
                "data-tip": readOnly ? "Sort" : "Sort. Double-click to rename"
              })
              .on("click", NamesMessage.ClickedSort({ col }))
              .on("dblclick", NamesMessage.DoubleClickedHeader({ col, name }))
              .children(
                h.span.class("names-head-text truncate").children(name),
                model.sortCol === col && h.span.class("names-sort-mark inline-flex text-text [&_.icon]:size-3").attr("aria-hidden", "true").children(Icon(h, model.sortDir === "asc" ? "arrowUp" : "arrowDown"))
              ),
          h.span
            .class(edgeBox)
            .attrs({ "aria-hidden": "true", "data-tip": "Drag to resize. Double-click to reset" })
            .on("dblclick", NamesMessage.DoubleClickedColumnEdge({ col }))
            .onMount(ResizeColumn({ col, min: minWidth }).pipe(Mount.map((width) => NamesMessage.DraggedColumnEdge({ col, width }))))
        )
    }
    const header = h.div
      .key("head")
      .class(headBox)
      .attrs({ role: "row", "aria-rowindex": "1" })
      .children(
        h.div.key("n").class(headCell, "justify-end", num()).attrs({ role: "columnheader", "aria-colindex": "1" }).children("#"),
        h.div.key("s").class(headCell).attrs({ role: "columnheader", "aria-colindex": "2", "aria-label": "Status" }),
        ...headers.map((_, col) => headerCell(col)),
        h.div.key("e").class(headCell, "justify-end", num()).attrs({ role: "columnheader", "aria-colindex": String(cols + 3) }).children("Elements")
      )
    const rowView = (index: number, row: GridRowInfo | undefined) => {
      if (row === undefined) {
        return h.div.key(`skeleton-${index}`).class(skeletonRow).attrs({ role: "row", "aria-rowindex": String(index + 2), "aria-busy": "true" })
      }
      const key = row.cells[0] ?? ""
      const issues = row.issues.map((issue) => issueText[issue] ?? issue)
      const marks = [statusText[row.status], ...issues].join(". ")
      return h.div
        .key(`r${row.index}`)
        .class(rowBody, row.status, issues.length > 0 && "has-issue")
        .attrs({ role: "row", "aria-rowindex": String(index + 2) })
        .children(
          h.div.key("n").class(num({ box: "flex cursor-pointer [user-select:none] items-center justify-end p-[0_10px] [border-right:1px_solid_var(--border)] text-muted text-sm" })).attrs({ role: "rowheader", "aria-colindex": "1" })
            .on("pointerdown", ({ button, shift }) => button === 0 ? NamesMessage.PressedRowHeader({ row: index, shift, cols }) : undefined)
            .on("mouseenter", () => model.drag === "rows" ? NamesMessage.EnteredRowHeader({ row: index }) : undefined)
            .children(String(row.index + 1)),
          h.div.key("s").class(statusBox, statusTone[row.status]).attrs({ role: "gridcell", "aria-colindex": "2", "aria-label": marks, "data-tip": marks }).children(
            issues.length > 0
              ? h.button
                .class(issueBox)
                .attrs({
                  type: "button",
                  tabindex: "-1",
                  "aria-label": `Fix name on row ${row.index + 1}`,
                  "aria-haspopup": "menu",
                  "aria-expanded": model.fix !== null && model.fix.index === row.index ? "true" : "false"
                })
                .on("click", ({ x, y }) =>
                  NamesMessage.ClickedIssueMark({ row: index, index: row.index, key, issues: row.issues, suggestion: row.suggestion, x, y }))
                .children(Icon(h, "warn"))
              : row.status === "bound"
              ? Icon(h, "link")
              : row.status === "conflict"
              ? Icon(h, "copy")
              : h.span.class("w-1.5 h-1.5 rounded-[50%] bg-muted")
          ),
          ...row.cells.map((value, col) => {
            const editing = model.editing !== null && model.editing.row === index && model.editing.col === col
            const active = model.active.row === index && model.active.col === col
            const selected = inRange(range, index, col)
            return h.div
              .key(`c${col}`)
              .class(cellBox, col === 0 && "key", active && "active", selected && !single && "in-range", active && "shadow-[inset_0_0_0_1.5px_var(--cell-line)]", selected && !single && "bg-(--cell-rng)")
              .attrs({
                role: "gridcell",
                id: cellId(index, col),
                "aria-colindex": String(col + 3),
                "aria-selected": selected ? "true" : "false"
              })
              .on("pointerdown", ({ button, shift }) => button === 0 && !editing ? NamesMessage.PressedCell({ row: index, col, shift }) : undefined)
              .on("mouseenter", () => model.drag === null ? undefined : NamesMessage.EnteredCell({ row: index, col }))
              .on("dblclick", NamesMessage.DoubleClickedCell({ row: index, col, value }))
              .children(
                editing
                  ? h.input
                    .class(cellInput)
                    .attrs({
                      "aria-label": `Edit ${headers[col] ?? ""} on row ${row.index + 1}`,
                      spellcheck: "false",
                      ...(col === 0 ? { maxlength: String(nameLimit) } : {})
                    })
                    .value(model.editing!.draft)
                    .on("input", ({ value }) => NamesMessage.UpdatedDraft({ value }))
                    .on("keydown", ({ key, shift, composing }) =>
                      !composing && (key === "Enter" || key === "Escape" || key === "Tab" || (model.editing!.typed && !shift && arrowKeys.has(key)))
                        ? NamesMessage.PressedDraftKey({ key, shift, rows, cols })
                        : undefined, { preventDefault: true })
                    .on("blur", NamesMessage.BlurredDraft())
                    .onMount((model.editing!.typed ? FocusEnd() : FocusInput()).pipe(Mount.map(() => Component.noop)))
                  : value === ""
                  ? h.span.class("text-muted italic").children("empty")
                  : value
              )
          }),
          h.div.key("e").class(num({ box: "flex items-center justify-end p-[0_10px] text-muted" })).attrs({ role: "gridcell", "aria-colindex": String(cols + 3) }).children(
            row.holders > 0
              ? h.button
                .class(showBox)
                .attrs({
                  type: "button",
                  tabindex: "-1",
                  "aria-label": `Show ${row.holders} element${row.holders === 1 ? "" : "s"} named ${key} on the canvas`,
                  "data-tip": "Show on canvas"
                })
                .on("click", NamesMessage.ClickedShowHolders({ key }))
                .children(String(row.holders))
              : "0"
          )
        )
    }
    const fix = model.fix
    const fixMenu = fix !== null &&
      h.div
        .key(`fix-${fix.index}`)
        .class(rowMenuPopup, "row-menu fix-menu", fixMenuFx)
        .attrs({ role: "menu", "aria-label": `Name issues on row ${fix.index + 1}` })
        .popover("manual", true)
        .onMount(RowMenu({ x: fix.x, y: fix.y, row: "", fromKey: false }).pipe(Mount.map(() => NamesMessage.DismissedFix())))
        .on("keydown", ({ key }) => key === "Escape" || key === "Tab" ? NamesMessage.PressedFixEscape() : undefined, { preventDefault: true })
        .children(
          h.div.class("px-2 pt-1.5 pb-1 text-sm leading-[1.45]").children(
            fix.issues.map((issue) => h.p.key(issue).class(issue === "key-note" ? "m-[0_0_4px] text-muted" : "m-[0_0_4px] text-warn font-medium").children(issueText[issue] ?? issue))
          ),
          h.div.class("h-px my-1 -mx-1 bg-border").attr("role", "separator"),
          h.button.key("apply").class(rowMenuItem(false)).attrs({ type: "button", role: "menuitem" })
            .disabled(readOnly || fix.suggestion === null)
            .on("click", NamesMessage.ClickedApplyFix())
            .children(Icon(h, "check"), h.span.class("overflow-hidden text-ellipsis").children(fix.suggestion === null ? "No suggestion" : `Rename to ${fix.suggestion}`)),
          h.button.key("edit").class(rowMenuItem(false)).attrs({ type: "button", role: "menuitem" })
            .disabled(readOnly)
            .on("click", NamesMessage.ClickedEditFromFix())
            .children(Icon(h, "pencil"), h.span("Edit name…")),
          h.button.key("delete").class(rowMenuItem(false)).attrs({ type: "button", role: "menuitem" })
            .disabled(readOnly)
            .on("click", NamesMessage.ClickedDeleteFromFix())
            .children(Icon(h, "trash"), h.span("Delete row"))
        )
    const problem = info?.problem ?? null
    const issueRows = countOf(info, "issues")
    const empty = total !== null && rows === 0
    const rangeTouchesKey = range.colFrom === 0
    const importer = model.importer
    return h.section.class("names relative flex flex-1 min-w-0 min-h-0").attrs({ "aria-label": "Names" })
      .dropTarget({ accepts: ["Files"], dropEffect: "copy" })
      .on("drop", ({ files }) => NamesMessage.DroppedImportFiles({ files }))
      .on("dragenter", NamesMessage.EnteredDropFiles())
      .on("dragleave", NamesMessage.LeftDropFiles())
      .children(
      importer !== null &&
        ImportNoDeps(h, {
          key: `import-${importer.id}`,
          props: { id: importer.id, reading: importer.reading, read: importer.read, hasRows: (info?.rowCount ?? 0) > 0 },
          onEmit: {
            Closed: () => NamesMessage.ClosedImport(),
            Imported: ({ text, undo }) => NamesMessage.ImportedRows({ text, undo })
          }
        }),
      fixMenu,
      h.span.key(`refocus-${model.refocus}`).class("sr-only").onMount(FocusGrid().pipe(Mount.map(() => Component.noop))),
      h.div.class(mainBox).children(
        h.div.class("flex flex-wrap items-center gap-[10px_12px] p-[0_12px_10px] [border-bottom:1px_solid_var(--border)]").children(
          h.div.class(searchBox, "names-search").attr("role", "search").children(
            Icon(h, "search"),
            h.input
              .attrs({ type: "search", placeholder: "Search rows", "aria-label": "Search rows", spellcheck: "false" })
              .value(model.search)
              .on("input", ({ value }) => NamesMessage.UpdatedSearch({ value }))
              .on("keydown", ({ key }) => key === "Escape" && model.search !== "" ? NamesMessage.ClickedClearSearch() : undefined, { preventDefault: true }),
            model.search === "" && h.span.class(kbd({ ml: "ml-auto", mr: "mr-0.5", pe: "pointer-events-none" })).attr("aria-hidden", "true").children("/"),
            model.search !== "" &&
              h.button
                .class(btn({ size: "small", look: "quiet", icon: true }, { clear: "clear" }))
                .attrs({ type: "button", "aria-label": "Clear search" })
                .on("click", NamesMessage.ClickedClearSearch())
                .children(Icon(h, "close"))
          ),
          h.div.class(filterRow).attrs({ role: "group", "aria-label": "Filter rows" }).children(
            gridFilters.map((filter) => {
              const n = countOf(info, filter)
              return h.button
                .key(filter)
                .class(chip({ bad: "[&.conflict.has_.n]:text-bad" }), filter, n > 0 && "has")
                .attrs({
                  type: "button",
                  "aria-pressed": model.filter === filter ? "true" : "false",
                  "aria-label": `${filterLabels[filter]}, ${n.toLocaleString("en")}`,
                  "data-tip": filterTips[filter]
                })
                .on("click", NamesMessage.ClickedFilter({ filter }))
                .children(filterLabels[filter], h.span.class("n").children(n.toLocaleString("en")))
            })
          ),
          h.div.class(toolbar).attrs({ role: "toolbar", "aria-label": "Rows and columns" }).children(
            h.button.class(smallText).attrs({ type: "button", "data-tip": "Add a row below the active cell" })
              .disabled(readOnly).on("click", NamesMessage.ClickedAddRow()).children(Icon(h, "plus"), h.span.class(toolLabel).children("Row")),
            h.button.class(smallText).attrs({ type: "button", "data-tip": "Delete the selected rows" })
              .disabled(readOnly || rows === 0).on("click", NamesMessage.ClickedDeleteRows()).children(Icon(h, "trash"), h.span.class(toolLabel).children("Rows")),
            h.button.class(smallIcon).attrs({ type: "button", "aria-label": "Move rows up", "data-tip": "Move rows up" })
              .disabled(readOnly || filtering || model.sortCol >= 0 || range.rowFrom === 0 || rows === 0)
              .on("click", NamesMessage.ClickedMoveRows({ by: -1, rows })).children(Icon(h, "arrowUp")),
            h.button.class(smallIcon).attrs({ type: "button", "aria-label": "Move rows down", "data-tip": "Move rows down" })
              .disabled(readOnly || filtering || model.sortCol >= 0 || range.rowTo >= rows - 1)
              .on("click", NamesMessage.ClickedMoveRows({ by: 1, rows })).children(Icon(h, "arrowDown")),
            h.span.class(divider).attr("aria-hidden", "true"),
            h.button.class(smallText).attrs({ type: "button", "data-tip": "Add a column at the end" })
              .disabled(readOnly).on("click", NamesMessage.ClickedAddColumn({ count: cols })).children(Icon(h, "plus"), h.span.class(toolLabel).children("Column")),
            h.button.class(smallText).attrs({
              type: "button",
              "data-tip": rangeTouchesKey ? "The name column can't be deleted" : "Delete the selected columns"
            })
              .disabled(readOnly || rangeTouchesKey).on("click", NamesMessage.ClickedDeleteColumns()).children(Icon(h, "trash"), h.span.class(toolLabel).children("Columns")),
            h.span.class(divider).attr("aria-hidden", "true"),
            h.button.class(smallText).attrs({ type: "button", "data-tip": "Import rows from a CSV, TSV or Excel file" })
              .disabled(readOnly).on("click", NamesMessage.ClickedImport()).children(Icon(h, "upload"), h.span.class(toolLabelFirst).children("Import")),
            h.button.class(smallText).attrs({ type: "button", "data-tip": "Download the rows with their status as CSV" })
              .disabled(rows === 0 && !filtering).on("click", NamesMessage.ClickedDownloadMapping()).children(Icon(h, "download"), h.span.class(toolLabelFirst).children("Download mapping")),
            h.span.class("flex-1"),
            h.button
              .class(smallCount, "unbound")
              .attrs({
                type: "button",
                "aria-pressed": model.unbound === "open" ? "true" : "false",
                "aria-label": `Elements without a row, ${unboundCount}`,
                "data-tip": "Bindable elements whose name has no row"
              })
              .on("click", NamesMessage.ToggledUnbound())
              .children(Icon(h, "tab"), "Without a row", h.span.class("n").children(unboundCount.toLocaleString("en")))
          )
        ),
        h.div.class("flex flex-1 min-h-0").children(
          h.div
            .class(gridBox)
            .attrs({
              role: "grid",
              tabindex: "0",
              "aria-label": "Name rows",
              "aria-rowcount": String(rows + 1),
              "aria-colcount": String(cols + 3),
              "aria-multiselectable": "true",
              "aria-readonly": readOnly ? "true" : "false",
              ...(activeRow === undefined ? {} : { "aria-activedescendant": cellId(model.active.row, model.active.col) }),
              style: `--names-cols: ${template}; --names-width: ${width}px`
            })
            .on("keydown", ({ key, shift, ctrl, meta, alt, editable, composing }) => {
              if (editable || composing) return undefined
              if ((ctrl || meta) && key.toLowerCase() === "v") return undefined
              if ((ctrl || meta) && !["c", "x", "a", "arrowup", "arrowdown", "arrowleft", "arrowright", "home", "end"].includes(key.toLowerCase())) return undefined
              return NamesMessage.PressedGridKey({ key, shift, mod: ctrl || meta, alt, rows, cols, value: activeValue })
            }, { preventDefault: true })
            .on("paste", ({ text }) => NamesMessage.PastedCells({ text }))
            .children(
              empty
                ? h.div.class(emptyBox).children(
                  header,
                  filtering
                    ? h.div.class(listEmpty({ marker: "", pad: "p-[22px]" })).children(
                      h.strong(model.search !== "" ? `No rows match “${model.search}”` : `No ${filterLabels[model.filter].toLowerCase()} rows`),
                      h.span(model.search !== "" ? "The search looks in every column." : "Other filters may hold rows."),
                      model.search !== ""
                        ? h.button.class(btn({ size: "small", look: "outline" })).attr("type", "button").on("click", NamesMessage.ClickedClearSearch()).children("Clear search")
                        : h.button.class(btn({ size: "small", look: "outline" })).attr("type", "button").on("click", NamesMessage.ClickedFilter({ filter: model.filter })).children("Show all")
                    )
                    : h.div.class(listEmpty({ marker: "", flex: "flex-1 justify-center", btn: "" })).children(
                      h.span.class(emptyIcon()).attr("aria-hidden", "true").children(Icon(h, "grid")),
                      h.strong("No rows yet"),
                      h.span("Import a CSV or XLSX, or add rows by hand. Rows bind to elements by name."),
                      h.div.class("flex gap-2 mt-1.5").children(
                        h.button.class(btn({ size: "small", look: "solid" })).attr("type", "button").disabled(readOnly)
                          .on("click", NamesMessage.ClickedImport()).children(Icon(h, "upload"), "Import sheet"),
                        h.button.class(btn({ size: "small", look: "outline" })).attr("type", "button").disabled(readOnly)
                          .on("click", NamesMessage.ClickedAddRow()).children(Icon(h, "plus"), "Add row")
                      )
                    )
                )
                : VirtualList(h, {
                  props: {
                    count: rows,
                    itemSize: 30,
                    measure: false,
                    overscan: 10,
                    initialCount: 40,
                    dataset: `${info?.generation ?? 0}|${model.search}|${model.filter}|${model.sortCol}|${model.sortDir}`,
                    scrollTo: { target: { _tag: "Index", index: model.active.row }, align: "nearest", id: `${model.scroll}` }
                  },
                  onEmit: { Scrolled: ({ first, last }) => NamesMessage.ScrolledGrid({ first, last }) },
                  view: (list) =>
                    list.viewport(h.div.class(viewportBox)).children(
                      header,
                      list.list(h.div.class("relative").attr("role", "rowgroup")).children(
                        list.items.map((index) => list.item({ element: rowView(index, rowAt(index)), index }))
                      ),
                      h.div.class("names-rest").on("pointerdown", ({ button }) => button === 0 ? NamesMessage.PressedGridSpace() : undefined)
                    )
                })
            )
        ),
        problem !== null &&
          h.div.class("names-banner", bannerBox, bannerBad).attr("role", "alert").children(
            Icon(h, "alert"),
            h.span.class("flex-1 min-w-0 text-pretty").children(problemText[problem]),
            h.button.class(smallIcon).attrs({ type: "button", "aria-label": "Dismiss", "data-tip": "Dismiss" })
              .on("click", NamesMessage.ClickedDismissProblem()).children(Icon(h, "close"))
          ),
        issueRows > 0 && model.filter !== "issues" &&
          h.div.class("names-banner", bannerBox, bannerWarn).attr("role", "status").children(
            Icon(h, "warn"),
            h.span.class("flex-1 min-w-0 text-pretty").children(
              `${issueRows.toLocaleString("en")} ${issueRows === 1 ? "row has a name problem" : "rows have a name problem"}. Export keeps ${issueRows === 1 ? "it" : "them"} as ${issueRows === 1 ? "it is" : "they are"}.`
            ),
            h.button.class(btn({ size: "small", look: "outline" })).attr("type", "button")
              .on("click", NamesMessage.ClickedFilter({ filter: "issues" })).children("Show")
          )
      ),
      model.unbound !== "closed" &&
        h.aside
          .class(sideBox, model.unbound === "closing" ? sideClosed : sideOpen)
          .attrs({ "aria-label": "Elements without a row", ...(model.unbound === "closing" ? { inert: "" } : {}) })
          .onMount(AwaitExit({ open: model.unbound === "open" }).pipe(Mount.map(() => NamesMessage.ExitedUnboundSide())))
          .children(
            h.div.class(sideHead).children(
              h.h3("Without a row"),
              h.button.class(smallIcon).attrs({ type: "button", "aria-label": "Close", "data-tip": "Close", "data-tip-side": "down-end" })
                .on("click", NamesMessage.ToggledUnbound())
                .children(Icon(h, "close"))
            ),
            h.p.class(sideText).children("Bindable elements whose name matches no row. Names with errors stay out."),
            h.button.class(btn({ look: "solid" }, { w: "w-full" })).attr("type", "button")
              .disabled(readOnly || unboundCount === 0)
              .on("click", NamesMessage.ClickedAddUnbound())
              .children(Icon(h, "plus"), "Add as rows"),
            h.ul.class(sideList).children(
              (unboundPage?.rows ?? []).map((row) =>
                h.li.key(row.id).class(sideItem).children(
                  Icon(h, kindIcons[row.type]),
                  h.span.class(sideName).children(row.name || "Unnamed"),
                  h.span.class(sideTools).children(
                    h.button.class(smallIcon).attrs({ type: "button", "aria-label": `Add ${row.name || "Unnamed"} as a row`, "data-tip": "Add as row" })
                      .disabled(readOnly)
                      .on("click", NamesMessage.ClickedAddElement({ id: row.id }))
                      .children(Icon(h, "plus")),
                    h.button.class(btn({ size: "small", icon: true }, { last: "last:-mr-1" })).attrs({ type: "button", "aria-label": `Show ${row.name || "Unnamed"} on canvas`, "data-tip": "Show on canvas", "data-tip-side": "down-end" })
                      .on("click", NamesMessage.ClickedShowElement({ id: row.id }))
                      .children(Icon(h, "crosshair"))
                  )
                )
              )
            ),
            unboundCount > (unboundPage?.rows.length ?? 0) &&
              h.p.class(sideText).children(`and${(unboundCount - (unboundPage?.rows.length ?? 0)).toLocaleString("en")} more`)
          ),
      model.dropping &&
        h.div.class(dropBox).attr("aria-hidden", "true").children(
          Icon(h, "sheet"),
          "Drop to import names",
          h.span("CSV, TSV, TXT, XLSX or XLS · up to 20 MB")
        ),
      h.p.class("sr-only").attr("aria-live", "polite").children(
        activeRow === undefined ? "" : `Row ${activeRow.index + 1}, ${headers[model.active.col] ?? ""}, ${statusText[activeRow.status]}`
      )
    )
  }
})

export const NamesView = Component.provide(NamesNoDeps, [RunNamesAction.layer, RunGridOp.layer, DownloadMapping.layer, importLayer])
