import { Query } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { canBind, elementTypes } from "../domain/model.ts"
import { cleanName, hasNameError, nameIssues, namePrefix, nextFreeName, sanitizeName } from "../domain/names.ts"
import { type GridFilter, gridFilters, type GridQuery } from "../engine/gridView.ts"
import { engineModes } from "../engine/access.ts"
import type { EngineCore } from "../engine/engine.ts"
import { pointActionNames } from "../engine/points.ts"
import { rowBinds } from "../engine/indexes/indexCore.ts"
import type { RowFilter, Slices } from "../engine/projections.ts"
import { EngineInstance } from "../engine/service.ts"
import { Topic, type TopicMask } from "../engine/topics.ts"
import { Persistence, type PersistenceClient } from "../persistence/service.ts"
import type { PersistenceStatus } from "../persistence/state.ts"
import { editProblemText } from "../ui/text.ts"

export const ElementKind = Schema.Literals(elementTypes)

export const Box = Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number })

export const EngineMode = Schema.Literals(engineModes)

export const DocInfo = Schema.Struct({
  generation: Schema.Number,
  name: Schema.String,
  total: Schema.Number,
  types: Schema.Record(ElementKind, Schema.Number),
  issueCount: Schema.Number,
  unbound: Schema.Number,
  canvas: Schema.Struct({ ...Box.fields, color: Schema.String }),
  minWidth: Schema.Number,
  minHeight: Schema.Number,
  undo: Schema.NullOr(Schema.String),
  redo: Schema.NullOr(Schema.String),
  mode: EngineMode,
  snap: Schema.Boolean
})
export type DocInfo = typeof DocInfo.Type

export const FieldValue = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("same"), value: Schema.Union([Schema.String, Schema.Number, Schema.Boolean]) }),
  Schema.Struct({ kind: Schema.Literal("mixed") })
])
export type FieldValue = typeof FieldValue.Type

export const SelectionInfo = Schema.Struct({
  generation: Schema.Number,
  revision: Schema.Number,
  size: Schema.Number,
  primary: Schema.NullOr(Schema.String),
  types: Schema.Array(ElementKind),
  box: Schema.NullOr(Box),
  angle: Schema.NullOr(Schema.Number),
  own: Schema.NullOr(Schema.Struct({ width: Schema.Number, height: Schema.Number })),
  locked: Schema.Boolean,
  fields: Schema.Record(Schema.String, FieldValue),
  asset: Schema.NullOr(Schema.String),
  bindable: Schema.Number,
  rowless: Schema.Number
})
export type SelectionInfo = typeof SelectionInfo.Type

export const PointActionName = Schema.Literals(pointActionNames)

export const PointsInfo = Schema.Struct({
  active: Schema.Boolean,
  target: Schema.NullOr(Schema.String),
  total: Schema.Number,
  anchors: Schema.Number,
  segments: Schema.Number,
  mode: Schema.NullOr(Schema.Literals(["corner", "smooth", "symmetric", "mixed"])),
  point: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
  box: Schema.NullOr(Box),
  handle: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number, side: Schema.Literals(["in", "out"]) })),
  disabled: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  deleteNote: Schema.NullOr(Schema.String),
  fit: Schema.Struct({ open: Schema.Boolean, fallback: Schema.Boolean }),
  boxOn: Schema.Boolean,
  independent: Schema.Boolean,
  independentBend: Schema.Boolean,
  breaks: Schema.Boolean,
  summary: Schema.String
})
export type PointsInfo = typeof PointsInfo.Type

export const readPoints = (core: EngineCore): PointsInfo => {
  const points = core.projections.get("points")
  return {
    active: points.active,
    target: points.target,
    total: points.total,
    anchors: points.anchors,
    segments: points.segments,
    mode: points.mode,
    point: points.point === null ? null : { x: points.point.x, y: points.point.y },
    box: points.box === null ? null : { ...points.box },
    handle: points.handle === null ? null : { x: points.handle.x, y: points.handle.y, side: points.handle.side },
    disabled: Object.fromEntries(
      pointActionNames.map((name) => {
        const problem = points.disabled[name]
        return [name, problem === null ? null : editProblemText[problem]]
      })
    ),
    deleteNote: points.deleteNote,
    fit: { ...points.fit },
    boxOn: points.boxOn,
    independent: points.independent,
    independentBend: points.independentBend,
    breaks: points.breaks,
    summary: points.summary
  }
}

export const ZoomInfo = Schema.Struct({ zoom: Schema.Number })
export type ZoomInfo = typeof ZoomInfo.Type

export const RowInfo = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: ElementKind,
  issues: Schema.Array(Schema.String),
  visible: Schema.Boolean,
  locked: Schema.Boolean,
  selected: Schema.Boolean,
  bind: Schema.Literals(rowBinds)
})
export type RowInfo = typeof RowInfo.Type

export const RowsPage = Schema.Struct({
  generation: Schema.Number,
  total: Schema.Number,
  start: Schema.Number,
  rows: Schema.Array(RowInfo)
})
export type RowsPage = typeof RowsPage.Type

export const RowsArgs = Schema.Struct({
  search: Schema.String,
  types: Schema.Array(ElementKind),
  issuesOnly: Schema.Boolean,
  unboundOnly: Schema.optionalKey(Schema.Boolean),
  page: Schema.Number
})
export type RowsArgs = typeof RowsArgs.Type

export const SaveState = Schema.Literals(["none", "saved", "saving", "unsaved", "read-only", "failed"])
export type SaveState = typeof SaveState.Type

export const rowsPageSize = 64

const follow = <A>(core: EngineCore, topics: TopicMask, read: () => A): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        Queue.offerUnsafe(queue, read())
        return core.onFrame(topics, () => Queue.offerUnsafe(queue, read()))
      }),
      (off) => Effect.sync(off)
    ), { bufferSize: 1, strategy: "sliding" })

interface HeldSize {
  readonly generation: number
  readonly revision: number
  readonly width: number
  readonly height: number
}

const measureHeld = (core: EngineCore, last: HeldSize | null): HeldSize => {
  const document = core.document
  if (last !== null && last.generation === document.generation && last.revision === document.revision) return last
  const canvas = document.canvas
  const held = core.indexes.heldBox(canvas)
  const width = held === null ? 0 : Math.ceil(held.x + held.width - canvas.x)
  const height = held === null ? 0 : Math.ceil(held.y + held.height - canvas.y)
  return { generation: document.generation, revision: document.revision, width, height }
}

const noHeld = { width: 0, height: 0 }

export const makeDocReader = (): (core: EngineCore) => DocInfo => {
  let last: HeldSize | null = null
  return (core) => {
    const doc = core.projections.get("doc")
    if (core.session.selection.size !== 0) return readDocWith(core, doc, noHeld)
    last = measureHeld(core, last)
    return readDocWith(core, doc, last)
  }
}

const readDocWith = (
  core: EngineCore,
  doc: Slices["doc"],
  held: { readonly width: number; readonly height: number }
): DocInfo => ({
  generation: doc.generation,
  name: doc.name,
  total: doc.total,
  types: { ...doc.types },
  issueCount: doc.issueCount,
  unbound: core.indexes.core.unbound.size,
  canvas: { ...doc.canvas },
  minWidth: held.width,
  minHeight: held.height,
  undo: core.history.undo.at(-1)?.label ?? null,
  redo: core.history.redo.at(-1)?.label ?? null,
  mode: core.mode(),
  snap: core.snapOn()
})

const bySelection = <T>(compute: (core: EngineCore) => T): (core: EngineCore) => T => {
  const cache = new WeakMap<EngineCore, { readonly key: string; readonly value: T }>()
  return (core) => {
    const key = `${core.document.generation}|${core.session.selection.revision}|${core.indexes.core.rowsRevision}|${core.indexes.core.bindRevision}`
    const hit = cache.get(core)
    if (hit !== undefined && hit.key === key) return hit.value
    const value = compute(core)
    cache.set(core, { key, value })
    return value
  }
}

const countBindable = bySelection((core) => {
  const ref = core.session.selection
  let bindable = 0
  let rowless = 0
  if (ref.size > 1) {
    const keyRows = core.indexes.core.keyRows
    for (const id of ref.ids) {
      const element = core.document.byId.get(id)
      if (element === undefined || !element.bindable) continue
      bindable++
      if (element.name !== "" && (keyRows.get(element.name) ?? 0) === 0 && !hasNameError(nameIssues(element.name))) rowless++
    }
  }
  return { bindable, rowless }
})

export const readSelection = (core: EngineCore): SelectionInfo => {
  const selection = core.projections.get("selection")
  const summary = core.projections.get("summary")
  const ref = core.session.selection
  const only = ref.size === 1 ? core.document.byId.get(ref.ids[0]!) : undefined
  const asset = only !== undefined && only.type === "image" ? only.assetId : null
  const turned = only !== undefined && only.type !== "circle" && only.type !== "path" ? only : null
  const { bindable, rowless } = countBindable(core)
  return {
    generation: selection.generation,
    revision: selection.selectionRevision,
    size: selection.size,
    primary: selection.primary,
    types: [...selection.types],
    box: selection.box === null ? null : { ...selection.box },
    angle: turned === null ? null : turned.rotation ?? 0,
    own: turned === null || turned.rotation === undefined ? null : { width: turned.width, height: turned.height },
    locked: selection.locked,
    fields: { ...summary.fields },
    asset,
    bindable,
    rowless
  }
}

const readRows = (core: EngineCore, args: RowsArgs): RowsPage => {
  const filter: RowFilter = { search: args.search, types: args.types, issuesOnly: args.issuesOnly, unboundOnly: args.unboundOnly === true }
  const window = core.projections.rows({
    generation: core.document.generation,
    filter,
    start: args.page * rowsPageSize,
    count: rowsPageSize
  })
  return {
    generation: window.generation,
    total: window.total,
    start: window.start,
    rows: window.rows.map((row) => ({ ...row, issues: [...row.issues] }))
  }
}

export class DocView extends Query.StreamService<DocView>()("views/DocView", {
  success: DocInfo,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    const readDoc = makeDocReader()
    return () => follow(core, Topic.doc | Topic.access | Topic.grid | Topic.selection, () => readDoc(core))
  }))
}

export class SelectionView extends Query.StreamService<SelectionView>()("views/SelectionView", {
  success: SelectionInfo,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () =>
      follow(core, Topic.selection | Topic.summary | Topic.doc | Topic.access, () => readSelection(core))
  }))
}

export class PointsView extends Query.StreamService<PointsView>()("views/PointsView", {
  success: PointsInfo,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () => follow(core, Topic.points | Topic.doc | Topic.access, () => readPoints(core))
  }))
}

export class ZoomView extends Query.StreamService<ZoomView>()("views/ZoomView", {
  success: ZoomInfo,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () =>
      follow(core, Topic.camera, () => ({ zoom: core.camera.zoom })).pipe(
        Stream.changesWith((a, b) => a.zoom === b.zoom)
      )
  }))
}

export class ElementRows extends Query.StreamService<ElementRows>()("views/ElementRows", {
  args: RowsArgs,
  success: RowsPage,
  idleTimeToLive: "0 millis"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return (args) => follow(core, Topic.rows | Topic.selection | Topic.doc | Topic.grid, () => readRows(core, args))
  }))
}

export const SelectedRow = Schema.Struct({ revision: Schema.Number, index: Schema.Number, errors: Schema.Number, size: Schema.Number })
export type SelectedRow = typeof SelectedRow.Type

export const FilterArgs = Schema.Struct({
  search: Schema.String,
  types: Schema.Array(ElementKind),
  issuesOnly: Schema.Boolean,
  unboundOnly: Schema.optionalKey(Schema.Boolean)
})

export const readSelectedRow = (core: EngineCore, args: typeof FilterArgs.Type): SelectedRow => {
  const ref = core.session.selection
  if (ref.primary === null) return { revision: ref.revision, index: -1, errors: 0, size: ref.size }
  const order = core.projections.order({ search: args.search, types: args.types, issuesOnly: args.issuesOnly, unboundOnly: args.unboundOnly === true })
  return { revision: ref.revision, index: order.indexOf(ref.primary), errors: countSelectionErrors(core), size: ref.size }
}

export const countSelectionErrors = bySelection((core) => {
  const issues = core.indexes.core.withIssues
  const selection = core.session.selection
  if (issues.size === 0 || selection.size === 0) return 0
  let count = 0
  if (issues.size < selection.size) {
    for (const id of issues) if (selection.membership.has(id)) count++
  } else for (const id of selection.ids) if (issues.has(id)) count++
  return count
})

export class SelectedRowView extends Query.StreamService<SelectedRowView>()("views/SelectedRowView", {
  args: FilterArgs,
  success: SelectedRow,
  idleTimeToLive: "0 millis"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return (args) =>
      follow(core, Topic.selection | Topic.rows | (args.unboundOnly === true ? Topic.grid : 0), () => readSelectedRow(core, args)).pipe(
        Stream.changesWith((a, b) => a.revision === b.revision && a.index === b.index && a.errors === b.errors)
      )
  }))
}

export const SuggestArgs = Schema.Struct({ id: Schema.String, draft: Schema.NullOr(Schema.String) })

export const Suggestion = Schema.Struct({ name: Schema.NullOr(Schema.String) })
export type Suggestion = typeof Suggestion.Type

export class NameSuggestion extends Query.StreamService<NameSuggestion>()("views/NameSuggestion", {
  args: SuggestArgs,
  success: Suggestion,
  idleTimeToLive: "3 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return (args) =>
      follow(core, Topic.rows | Topic.grid | Topic.doc, () => ({ name: core.suggest(args.id, args.draft) })).pipe(
        Stream.changesWith((a, b) => a.name === b.name)
      )
  }))
}

export const keyOptionLimit = 8

export const KeyOptionArgs = Schema.Struct({ id: Schema.String, draft: Schema.String })

export const KeyOptions = Schema.Struct({ keys: Schema.Array(Schema.String) })
export type KeyOptions = typeof KeyOptions.Type

export class KeySuggestions extends Query.StreamService<KeySuggestions>()("views/KeySuggestions", {
  args: KeyOptionArgs,
  success: KeyOptions,
  idleTimeToLive: "3 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return (args) =>
      follow(core, Topic.rows | Topic.grid | Topic.doc, () => ({ keys: core.keySuggestions(args.id, args.draft, keyOptionLimit) })).pipe(
        Stream.changesWith((a, b) => a.keys.length === b.keys.length && a.keys.every((key, i) => key === b.keys[i]))
      )
  }))
}

export const KeyPlanInfo = Schema.Struct({
  active: Schema.Boolean,
  shapes: Schema.Number,
  assigned: Schema.Number,
  left: Schema.Number,
  skipped: Schema.Number,
  keys: Schema.Number,
  first: Schema.NullOr(Schema.String),
  last: Schema.NullOr(Schema.String),
  viewFilter: Schema.String,
  viewSorted: Schema.Boolean,
  viewSearch: Schema.String
})
export type KeyPlanInfo = typeof KeyPlanInfo.Type

const readKeyPlan = (core: EngineCore): KeyPlanInfo => {
  const plan = core.keyPlan()
  const query = core.namesQuery
  const pairs = plan?.pairs ?? []
  return {
    active: plan !== null,
    shapes: plan?.shapes ?? 0,
    assigned: pairs.length,
    left: plan?.left ?? 0,
    skipped: plan?.skipped ?? 0,
    keys: plan?.keys ?? 0,
    first: pairs[0]?.name ?? null,
    last: pairs[pairs.length - 1]?.name ?? null,
    viewFilter: query.filter,
    viewSorted: query.sort !== null,
    viewSearch: query.search
  }
}

export class KeyPlanView extends Query.StreamService<KeyPlanView>()("views/KeyPlanView", {
  args: Schema.Struct({}),
  success: KeyPlanInfo,
  idleTimeToLive: "3 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () =>
      follow(core, Topic.keys | Topic.doc | Topic.selection | Topic.grid | Topic.rows, () => readKeyPlan(core)).pipe(
        Stream.changesWith((a, b) =>
          a.active === b.active && a.shapes === b.shapes && a.assigned === b.assigned && a.left === b.left && a.skipped === b.skipped &&
          a.keys === b.keys && a.first === b.first && a.last === b.last && a.viewFilter === b.viewFilter && a.viewSorted === b.viewSorted &&
          a.viewSearch === b.viewSearch
        )
      )
  }))
}

const Count = Schema.Number

export const GridTotals = Schema.Struct({
  rows: Schema.Struct({ missing: Count, bound: Count, conflict: Count, issues: Count }),
  elements: Schema.Struct({ bound: Count, unbound: Count, off: Count })
})

export const GridInfo = Schema.Struct({
  generation: Schema.Number,
  headers: Schema.Array(Schema.String),
  rowCount: Schema.Number,
  totals: GridTotals,
  problem: Schema.NullOr(Schema.Literals(["columns", "cells", "key-column", "range"]))
})
export type GridInfo = typeof GridInfo.Type

export const readGrid = (core: EngineCore): GridInfo => {
  const grid = core.projections.get("grid")
  return {
    generation: grid.generation,
    headers: [...grid.headers],
    rowCount: grid.rowCount,
    totals: { rows: { ...grid.totals.rows }, elements: { ...grid.totals.elements } },
    problem: grid.problem
  }
}

export class GridInfoView extends Query.StreamService<GridInfoView>()("views/GridInfoView", {
  success: GridInfo,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () => follow(core, Topic.grid | Topic.doc | Topic.access, () => readGrid(core))
  }))
}

export const gridPageSize = 64

export const GridRowsArgs = Schema.Struct({
  search: Schema.String,
  filter: Schema.Literals(gridFilters),
  sortCol: Schema.Number,
  sortDir: Schema.Literals(["asc", "desc"]),
  page: Schema.Number
})
export type GridRowsArgs = typeof GridRowsArgs.Type

export const GridRowInfo = Schema.Struct({
  index: Schema.Number,
  cells: Schema.Array(Schema.String),
  status: Schema.Literals(["missing", "bound", "conflict"]),
  issues: Schema.Array(Schema.String),
  holders: Schema.Number,
  suggestion: Schema.NullOr(Schema.String)
})
export type GridRowInfo = typeof GridRowInfo.Type

export const GridPage = Schema.Struct({
  generation: Schema.Number,
  total: Schema.Number,
  start: Schema.Number,
  rows: Schema.Array(GridRowInfo)
})
export type GridPage = typeof GridPage.Type

export const gridQueryOf = (args: { readonly search: string; readonly filter: GridFilter; readonly sortCol: number; readonly sortDir: "asc" | "desc" }): GridQuery => ({
  search: args.search,
  filter: args.filter,
  sort: args.sortCol < 0 ? null : { col: args.sortCol, dir: args.sortDir }
})

const readGridPage = (core: EngineCore, args: GridRowsArgs): GridPage => {
  const generation = core.document.generation
  const window = core.projections.gridRows({
    generation,
    ...gridQueryOf(args),
    start: args.page * gridPageSize,
    count: gridPageSize,
    colStart: 0,
    colCount: core.document.grid.headers.length
  })
  return {
    generation,
    total: window.total,
    start: window.start,
    rows: window.rows.map((row) => ({ ...row, cells: [...row.cells], issues: [...row.issues] }))
  }
}

export class GridRows extends Query.StreamService<GridRows>()("views/GridRows", {
  args: GridRowsArgs,
  success: GridPage,
  idleTimeToLive: "0 millis"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return (args) => follow(core, Topic.grid | Topic.doc, () => readGridPage(core, args))
  }))
}

export const BindingInfo = Schema.Struct({
  id: Schema.String,
  status: Schema.Literals(["bound", "unbound", "off", "none"]),
  row: Schema.Number,
  name: Schema.String,
  issues: Schema.Array(Schema.String),
  suggestions: Schema.Array(Schema.String)
})
export type BindingInfo = typeof BindingInfo.Type

const suggestionLimit = 3

const nameSuggestions = (core: EngineCore, id: string, name: string, fallback: string): Array<string> => {
  const names = core.indexes.core.names
  const taken = {
    has: (candidate: string) => {
      const holders = names.get(candidate)
      if (holders === undefined) return false
      return typeof holders === "string" ? holders !== id : holders.size > 1 || !holders.has(id)
    }
  }
  const base = cleanName(name)
  const words = base.split(/\s+/).filter((word) => word !== "")
  const seeds = words.length > 1 ? [words.join("_"), words.join("-"), words.join("")] : [base]
  const out: Array<string> = []
  for (const seed of seeds) {
    const clean = sanitizeName(seed, fallback)
    const free = taken.has(clean) ? nextFreeName(clean, taken) : clean
    if (!out.includes(free) && !hasNameError(nameIssues(free))) out.push(free)
    if (out.length === suggestionLimit) break
  }
  return out
}

const readBinding = (core: EngineCore): BindingInfo => {
  const selection = core.session.selection
  const id = selection.size === 1 ? selection.primary : null
  const element = id === null ? undefined : core.document.byId.get(id)
  if (id === null || element === undefined) return { id: "", status: "none", row: -1, name: "", issues: [], suggestions: [] }
  const binding = core.binding(id)
  const issues = core.indexes.issuesOf(id)
  return {
    id,
    status: canBind(element.type) ? binding?.status ?? "off" : "none",
    row: binding?.row ?? -1,
    name: element.name,
    issues: [...issues],
    suggestions: hasNameError(issues) ? nameSuggestions(core, id, element.name, namePrefix[element.type]) : []
  }
}

export class BindingView extends Query.StreamService<BindingView>()("views/BindingView", {
  success: BindingInfo,
  idleTimeToLive: "3 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () =>
      follow(core, Topic.grid | Topic.rows | Topic.doc | Topic.selection, () => readBinding(core)).pipe(
        Stream.changesWith((a, b) =>
          a.id === b.id && a.status === b.status && a.row === b.row && a.name === b.name && a.issues.join() === b.issues.join() &&
          a.suggestions.join() === b.suggestions.join()
        )
      )
  }))
}

const watchStatus = <A>(
  persistence: PersistenceClient,
  read: (status: PersistenceStatus) => A
): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        Queue.offerUnsafe(queue, read(persistence.status()))
        return persistence.onStatus((status) => Queue.offerUnsafe(queue, read(status)))
      }),
      (off) => Effect.sync(off)
    ), { bufferSize: 1, strategy: "sliding" })

const saveStateOf = (status: PersistenceStatus): SaveState => {
  if (status.project === null) return "none"
  if (status.tab.kind !== "owner" && status.tab.kind !== "handing-off") return "read-only"
  if (status.saving) return "saving"
  if (status.last !== null && status.last.kind === "failed" && status.dirty) return "failed"
  return status.dirty ? "unsaved" : "saved"
}

export class SaveView extends Query.StreamService<SaveView>()("views/SaveView", {
  success: SaveState,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      watchStatus(persistence, saveStateOf).pipe(Stream.changes)
  }))
}

export const LockState = Schema.Literals(["owner", "reader", "behind", "waiting", "moved", "removed", "closed", "none"])
export type LockState = typeof LockState.Type

export const ProjectInfo = Schema.Struct({ lock: LockState, updating: Schema.Boolean, id: Schema.NullOr(Schema.String) })
export type ProjectInfo = typeof ProjectInfo.Type

const lockOf = (status: PersistenceStatus): typeof LockState.Type => {
  switch (status.tab.kind) {
    case "closed":
      return "closed"
    case "none":
      return "none"
    case "owner":
    case "handing-off":
      return "owner"
    case "taking-over":
      return "waiting"
    case "removed":
      return "removed"
    case "follower":
      return status.tab.behind !== null ? "behind" : status.tab.moved ? "moved" : "reader"
  }
}

const readProject = (status: PersistenceStatus): ProjectInfo => ({
  lock: lockOf(status),
  updating: status.updating,
  id: status.project
})

export class ProjectView extends Query.StreamService<ProjectView>()("views/ProjectView", {
  success: ProjectInfo,
  idleTimeToLive: "10 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      watchStatus(persistence, readProject).pipe(Stream.changesWith((a, b) => a.lock === b.lock && a.updating === b.updating && a.id === b.id))
  }))
}

export const viewLayers = [
  DocView.layer,
  SelectionView.layer,
  ZoomView.layer,
  PointsView.layer,
  ElementRows.layer,
  SelectedRowView.layer,
  SaveView.layer,
  ProjectView.layer,
  NameSuggestion.layer,
  KeySuggestions.layer,
  KeyPlanView.layer,
  GridInfoView.layer,
  GridRows.layer,
  BindingView.layer
] as const
