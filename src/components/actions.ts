import { UiSchema } from "@effect/ui"
import { Schema } from "effect"
import { align, duplicate, type FieldPatch, moveBy, removeElements, reorder, resizeSelection, restack, setCanvas, setFields, setProjectName } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { ElementKind } from "../queries/views.ts"
import { type ClipOut, copySelection, cutSelection, sendToSystem } from "../stage/clipboard.ts"

const writeClip = (out: ClipOut | null): void => {
  if (out !== null) sendToSystem(out)
}

const PointEditName = Schema.Literals([
  "corner",
  "smooth",
  "symmetric",
  "retract",
  "pull-in",
  "pull-out",
  "add",
  "curve",
  "straighten",
  "delete",
  "open",
  "join",
  "close",
  "delete-segments"
])

const Patch = Schema.Struct({
  name: Schema.optional(Schema.String),
  fill: Schema.optional(Schema.String),
  stroke: Schema.optional(Schema.String),
  strokeWidth: Schema.optional(Schema.Number),
  locked: Schema.optional(Schema.Boolean),
  visible: Schema.optional(Schema.Boolean),
  text: Schema.optional(Schema.String),
  fontSize: Schema.optional(Schema.Number)
})

export const EngineAction = UiSchema.TaggedEnum({
  Undo: {},
  Redo: {},
  SelectSet: { ids: Schema.Array(Schema.String) },
  SelectToggle: { id: Schema.String },
  SelectRange: {
    to: Schema.String,
    search: Schema.String,
    types: Schema.Array(ElementKind),
    issuesOnly: Schema.Boolean
  },
  SelectAll: {},
  SelectNone: {},
  SelectSame: { by: Schema.Literals(["type", "fill"]) },
  Patch: {
    ids: Schema.NullOr(Schema.Array(Schema.String)),
    patch: Patch,
    label: Schema.String,
    coalesce: Schema.optional(Schema.String)
  },
  MoveBy: { dx: Schema.Number, dy: Schema.Number, coalesce: Schema.NullOr(Schema.String) },
  Place: { x: Schema.NullOr(Schema.Number), y: Schema.NullOr(Schema.Number), coalesce: Schema.NullOr(Schema.String) },
  Resize: { width: Schema.NullOr(Schema.Number), height: Schema.NullOr(Schema.Number), coalesce: Schema.NullOr(Schema.String) },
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
  Toggle: { field: Schema.Literals(["locked", "visible"]) },
  EnterPoints: { id: Schema.NullOr(Schema.String) },
  ExitPoints: {},
  PointEdit: { name: PointEditName },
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
})
export type EngineAction = typeof EngineAction.Type

const patchOf = (patch: typeof Patch.Type): FieldPatch => {
  const out: Record<string, unknown> = {}
  for (const key in patch) {
    const value = patch[key as keyof typeof patch]
    if (value !== undefined) out[key] = value
  }
  return out as FieldPatch
}

export const applyAction = (core: EngineCore, action: EngineAction): void => {
  core.settle()
  if (core.access.mode !== "ready" && action._tag !== "SelectSet" && action._tag !== "SelectToggle" &&
    action._tag !== "SelectRange" && action._tag !== "SelectAll" && action._tag !== "SelectNone" &&
    action._tag !== "SelectSame" && action._tag !== "Snap" && action._tag !== "Copy" && action._tag !== "ExitPoints" &&
    action._tag !== "CancelFit") return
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
        filter: { search: action.search, types: action.types, issuesOnly: action.issuesOnly }
      })
      return
    case "SelectAll":
      core.select({ kind: "all" })
      return
    case "SelectNone":
      core.select({ kind: "none" })
      return
    case "SelectSame":
      core.select({ kind: "same", by: action.by })
      return
    case "Toggle": {
      if (core.session.selection.size === 0) return
      const current = core.projections.get("summary").fields[action.field]
      const on = current !== undefined && current.kind === "same" && current.value === true
      const label = action.field === "locked" ? (on ? "Unlock" : "Lock") : (on ? "Show" : "Hide")
      core.run(setFields("selection", action.field === "locked" ? { locked: !on } : { visible: !on }, { label }))
      return
    }
    case "Patch":
      core.run(setFields(action.ids ?? "selection", patchOf(action.patch), {
        label: action.label,
        ...(action.coalesce === undefined ? {} : { coalesce: action.coalesce })
      }))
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
      const minimum = core.projections.get("doc").minSize
      core.run(setCanvas({
        ...frame,
        width: action.width === null ? frame.width : Math.max(minimum.width, action.width),
        height: action.height === null ? frame.height : Math.max(minimum.height, action.height),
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
      writeClip(copySelection(core))
      return
    case "Cut":
      writeClip(cutSelection(core))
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
      writeClip(cutSelection(core))
      core.exitPoints()
      return
    case "DuplicatePath":
      if (core.run(duplicate()).kind === "applied") core.exitPoints()
      return
  }
}
