import { Schema } from "effect"
import { elementTypes } from "../domain/model.ts"
import { align, duplicate, moveBy, removeElements, reorder, resizeSelection, restack, rotateBy, setCanvas, setFields, setProjectName, setRotation } from "./edits.ts"
import type { EngineCore } from "./engine.ts"
import {
  addElementRows,
  addKeyRows,
  insertBlankRows,
  insertColumns,
  moveRows,
  removeColumns,
  removeRows,
  renameHeader,
  setCells,
  writeBlock
} from "./gridEdits.ts"
import { applySuggestion, fixNames, rename, renameEach } from "./nameEdits.ts"
import { pointEditNames } from "./points.ts"

const Patch = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  fill: Schema.optionalKey(Schema.String),
  stroke: Schema.optionalKey(Schema.String),
  strokeWidth: Schema.optionalKey(Schema.Number),
  locked: Schema.optionalKey(Schema.Boolean),
  visible: Schema.optionalKey(Schema.Boolean),
  text: Schema.optionalKey(Schema.String),
  fontSize: Schema.optionalKey(Schema.Number),
  rotation: Schema.optionalKey(Schema.Finite),
  bindable: Schema.optionalKey(Schema.Boolean)
})

export const engineActionCases = {
  Undo: {},
  Redo: {},
  SelectSet: { ids: Schema.Array(Schema.String) },
  SelectToggle: { id: Schema.String },
  SelectRange: {
    to: Schema.String,
    search: Schema.String,
    types: Schema.Array(Schema.Literals(elementTypes)),
    issuesOnly: Schema.Boolean,
    unboundOnly: Schema.optionalKey(Schema.Boolean)
  },
  SelectAll: {},
  SelectListed: {
    search: Schema.String,
    types: Schema.Array(Schema.Literals(elementTypes)),
    issuesOnly: Schema.Boolean,
    unboundOnly: Schema.optionalKey(Schema.Boolean)
  },
  SelectNone: {},
  SelectKey: { key: Schema.String },
  SelectSame: { by: Schema.Literals(["type", "fill"]) },
  Patch: {
    ids: Schema.NullOr(Schema.Array(Schema.String)),
    patch: Patch,
    label: Schema.String,
    coalesce: Schema.optionalKey(Schema.String)
  },
  MoveBy: { dx: Schema.Number, dy: Schema.Number, coalesce: Schema.NullOr(Schema.String) },
  Place: { x: Schema.NullOr(Schema.Number), y: Schema.NullOr(Schema.Number), coalesce: Schema.NullOr(Schema.String) },
  Resize: { width: Schema.NullOr(Schema.Number), height: Schema.NullOr(Schema.Number), coalesce: Schema.NullOr(Schema.String) },
  Rotate: { by: Schema.NullOr(Schema.Finite), to: Schema.NullOr(Schema.Finite), coalesce: Schema.NullOr(Schema.String) },
  Align: { to: Schema.Literals(["left", "center", "right", "top", "middle", "bottom"]) },
  Reorder: { where: Schema.Literals(["front", "back", "forward", "backward"]) },
  Restack: { id: Schema.String, target: Schema.String, side: Schema.Literals(["above", "below"]) },
  Duplicate: {},
  Remove: {},
  Canvas: { width: Schema.NullOr(Schema.Number), height: Schema.NullOr(Schema.Number), color: Schema.NullOr(Schema.String) },
  RenameProject: { name: Schema.String },
  Snap: { on: Schema.Boolean },
  Copy: {},
  Cut: {},
  Toggle: { field: Schema.Literals(["locked", "visible", "bindable"]) },
  FixNames: { scope: Schema.Literals(["all", "selection"]) },
  ApplySuggestion: { id: Schema.String, draft: Schema.NullOr(Schema.String) },
  RenameTo: { id: Schema.String, name: Schema.String },
  PreviewKeys: { order: Schema.Literals(["view", "grid"]), start: Schema.Int },
  ClearKeys: {},
  ApplyKeys: {},
  SetCells: {
    writes: Schema.Array(Schema.Struct({ row: Schema.Int, col: Schema.Int, value: Schema.String })),
    label: Schema.String
  },
  WriteBlock: { row: Schema.Int, col: Schema.Int, block: Schema.Array(Schema.Array(Schema.String)) },
  InsertRows: { at: Schema.Int, count: Schema.Int },
  AddKeyRows: { keys: Schema.Array(Schema.String) },
  AddElementRows: { ids: Schema.NullOr(Schema.Array(Schema.String)) },
  AddSelectionRows: {},
  RemoveRows: { indexes: Schema.Array(Schema.Int) },
  MoveRows: { from: Schema.Int, count: Schema.Int, to: Schema.Int },
  InsertColumns: { at: Schema.Int, headers: Schema.Array(Schema.String) },
  RemoveColumns: { at: Schema.Int, count: Schema.Int },
  RenameHeader: { col: Schema.Int, name: Schema.String },
  ClearGridProblem: {},
  EnterPoints: { id: Schema.NullOr(Schema.String) },
  ExitPoints: {},
  PointEdit: { name: Schema.Literals(pointEditNames) },
  PointField: {
    kind: Schema.Literals(["point", "handle"]),
    x: Schema.NullOr(Schema.Number),
    y: Schema.NullOr(Schema.Number),
    scrub: Schema.NullOr(Schema.String)
  },
  PointFlag: { flag: Schema.Literals(["boxOn", "independent", "independentBend"]), on: Schema.Boolean },
  OpenFit: {},
  ApplyFit: {},
  CancelFit: {},
  CutPath: {},
  DuplicatePath: {}
} as const

const EngineActionSchema = Schema.TaggedUnion(engineActionCases)
export type EngineAction = typeof EngineActionSchema.Type

export interface ClipPort {
  readonly copy: () => void
  readonly cut: () => void
}

export const applyAction = (core: EngineCore, action: EngineAction, clip: ClipPort): void => {
  core.settle()
  switch (action._tag) {
    case "Undo":
      core.undo()
      return
    case "Redo":
      core.redo()
      return
    case "SelectSet":
      core.select({ kind: "set", ids: action.ids })
      return
    case "SelectToggle":
      core.select({ kind: "toggle", id: action.id })
      return
    case "SelectRange":
      core.select({
        kind: "range",
        to: action.to,
        filter: { search: action.search, types: action.types, issuesOnly: action.issuesOnly, unboundOnly: action.unboundOnly === true }
      })
      return
    case "SelectAll":
      core.select({ kind: "all" })
      return
    case "SelectListed":
      core.select({
        kind: "listed",
        filter: { search: action.search, types: action.types, issuesOnly: action.issuesOnly, unboundOnly: action.unboundOnly === true }
      })
      return
    case "SelectNone":
      core.select({ kind: "none" })
      return
    case "SelectKey": {
      const rank = core.document.rank
      const top = core.indexes.core.holdersOf(action.key).reduce<string | null>(
        (best, id) => best === null || (rank.get(id) ?? -1) > (rank.get(best) ?? -1) ? id : best,
        null
      )
      core.select({ kind: "set", ids: top === null ? [] : [top] })
      return
    }
    case "SelectSame":
      core.select({ kind: "same", by: action.by })
      return
    case "Toggle": {
      if (core.session.selection.size === 0) return
      const current = core.projections.get("summary").fields[action.field]
      const on = current !== undefined && current.kind === "same" && current.value === true
      const label = action.field === "locked"
        ? (on ? "Unlock" : "Lock")
        : action.field === "visible"
        ? (on ? "Show" : "Hide")
        : (on ? "Not bindable" : "Bindable")
      core.run(setFields("selection", { [action.field]: !on }, { label }))
      return
    }
    case "FixNames":
      core.run(fixNames(action.scope === "all" ? null : core.session.selection.ids))
      return
    case "ApplySuggestion":
      core.run(applySuggestion(action.id, action.draft))
      return
    case "RenameTo":
      core.run(rename(action.id, action.name))
      return
    case "PreviewKeys":
      core.previewKeys({ order: action.order, start: Math.max(1, action.start) })
      return
    case "ClearKeys":
      core.previewKeys(null)
      return
    case "ApplyKeys":
      core.applyKeys()
      return
    case "Patch": {
      const { rotation, ...patch } = action.patch
      const coalesce = action.coalesce === undefined ? {} : { coalesce: action.coalesce }
      if (rotation !== undefined) core.run(setRotation(action.ids ?? "selection", rotation, action.coalesce))
      const { name, ...fields } = patch
      const ids = action.ids ?? core.session.selection.ids
      if (name !== undefined) core.run(ids.length > 1 ? renameEach(ids, name) : ids.length === 1 ? rename(ids[0]!, name) : renameEach([], name))
      if (Object.keys(fields).length > 0) core.run(setFields(action.ids ?? "selection", fields, { label: action.label, ...coalesce }))
      return
    }
    case "Rotate":
      if (action.to !== null) core.run(setRotation("selection", action.to, action.coalesce ?? undefined))
      else if (action.by !== null) core.run(rotateBy(action.by, action.coalesce ?? undefined))
      return
    case "MoveBy":
      core.run(moveBy(action.dx, action.dy, action.coalesce ?? undefined))
      return
    case "Place": {
      const box = core.view().selection.box
      if (box === null) return
      const dx = action.x === null ? 0 : action.x - box.x
      const dy = action.y === null ? 0 : action.y - box.y
      core.run(moveBy(dx, dy, action.coalesce ?? undefined))
      return
    }
    case "Resize": {
      const box = core.view().selection.box
      if (box === null) return
      const size: { width?: number; height?: number } = {}
      if (action.width !== null) size.width = action.width
      if (action.height !== null) size.height = action.height
      core.run(resizeSelection(box, size, action.coalesce ?? undefined))
      return
    }
    case "Align":
      core.run(align(action.to))
      return
    case "Reorder":
      core.run(reorder(action.where))
      return
    case "Restack": {
      const selection = core.session.selection
      const ids = selection.membership.has(action.id) ? selection.ids : [action.id]
      core.run(restack(ids, action.target, action.side))
      return
    }
    case "Duplicate":
      core.run(duplicate())
      return
    case "Remove":
      core.run(removeElements())
      return
    case "Canvas": {
      const frame = core.document.canvas
      core.run(setCanvas({
        ...frame,
        width: action.width === null ? frame.width : Math.max(1, action.width),
        height: action.height === null ? frame.height : Math.max(1, action.height),
        color: action.color ?? frame.color
      }))
      return
    }
    case "RenameProject":
      core.run(setProjectName(action.name))
      return
    case "Snap":
      core.setSnap(action.on)
      return
    case "Copy":
      clip.copy()
      return
    case "Cut":
      clip.cut()
      return
    case "SetCells":
      core.runGrid(setCells(action.writes, action.label))
      return
    case "WriteBlock":
      core.runGrid(writeBlock(action.row, action.col, action.block))
      return
    case "InsertRows":
      core.runGrid(insertBlankRows(action.at, action.count))
      return
    case "AddKeyRows":
      core.runGrid(addKeyRows(action.keys))
      return
    case "AddElementRows":
      core.runGrid(addElementRows(action.ids))
      return
    case "AddSelectionRows":
      core.runGrid(addElementRows(core.session.selection.ids))
      return
    case "RemoveRows":
      core.runGrid(removeRows(action.indexes))
      return
    case "MoveRows":
      core.runGrid(moveRows(action.from, action.count, action.to))
      return
    case "InsertColumns":
      core.runGrid(insertColumns(action.at, action.headers))
      return
    case "RemoveColumns":
      core.runGrid(removeColumns(action.at, action.count))
      return
    case "RenameHeader":
      core.runGrid(renameHeader(action.col, action.name))
      return
    case "ClearGridProblem":
      core.clearGridProblem()
      return
    case "EnterPoints": {
      const selection = core.session.selection
      const id = action.id ?? (selection.size === 1 ? selection.primary : null)
      if (id !== null) core.enterPoints(id)
      return
    }
    case "ExitPoints":
      core.exitPoints()
      return
    case "PointEdit":
      core.pointAction(action.name)
      return
    case "PointField":
      core.setPointField({
        kind: action.kind,
        ...(action.x === null ? {} : { x: action.x }),
        ...(action.y === null ? {} : { y: action.y }),
        ...(action.scrub === null ? {} : { scrub: action.scrub })
      })
      return
    case "PointFlag":
      core.setPointFlags({ [action.flag]: action.on })
      return
    case "OpenFit":
      core.openFit()
      return
    case "ApplyFit":
      core.applyFit()
      return
    case "CancelFit":
      core.cancelFit()
      return
    case "CutPath":
      clip.cut()
      core.exitPoints()
      return
    case "DuplicatePath":
      if (core.run(duplicate()).kind === "applied") core.exitPoints()
      return
  }
}
