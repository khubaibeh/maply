import { Schema } from "effect"
import { fromTsv, toTsv } from "../../domain/delimited.ts"
import { EngineAction } from "../engineAction.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { gridFilters } from "../../engine/gridView.ts"
import { gridQueryOf } from "../../queries/views.ts"

export const GridOpKind = Schema.Literals(["clear", "copy", "cut", "paste", "write", "edit", "deleteRows", "insertRow"])
export type GridOpKind = typeof GridOpKind.Type

export const GridOpArgs = Schema.Struct({
  op: GridOpKind,
  search: Schema.String,
  filter: Schema.Literals(gridFilters),
  sortCol: Schema.Number,
  sortDir: Schema.Literals(["asc", "desc"]),
  rowFrom: Schema.Number,
  rowTo: Schema.Number,
  colFrom: Schema.Number,
  colTo: Schema.Number,
  text: Schema.String
})
export type GridOpArgs = typeof GridOpArgs.Type

export interface GridOpPlan {
  readonly actions: ReadonlyArray<EngineAction>
  readonly copied: string | null
  readonly row: number
  readonly follow?: number
}

const none: GridOpPlan = { actions: [], copied: null, row: -1 }

type Write = { row: number; col: number; value: string }

export const planGridOp = (core: EngineCore, args: GridOpArgs): GridOpPlan => {
  const grid = core.document.grid
  const order = core.projections.gridOrder(gridQueryOf(args))
  const total = order === null ? grid.rows.length : order.length
  const columns = grid.headers.length
  const indexAt = (position: number): number => order === null ? position : order[position]!
  const rowFrom = Math.max(0, Math.min(args.rowFrom, args.rowTo))
  const rowTo = Math.min(total - 1, Math.max(args.rowFrom, args.rowTo))
  const colFrom = Math.max(0, Math.min(args.colFrom, args.colTo))
  const colTo = Math.min(columns - 1, Math.max(args.colFrom, args.colTo))
  const blank = (label: string): EngineAction | null => {
    const writes: Array<Write> = []
    for (let r = rowFrom; r <= rowTo; r++) {
      const row = indexAt(r)
      for (let c = colFrom; c <= colTo; c++) if (grid.rows[row]![c] !== "") writes.push({ row, col: c, value: "" })
    }
    return writes.length === 0 ? null : EngineAction.SetCells({ writes, label })
  }
  switch (args.op) {
    case "clear": {
      const action = blank(rowFrom === rowTo && colFrom === colTo ? "Clear cell" : "Clear cells")
      return action === null ? none : { actions: [action], copied: null, row: -1 }
    }
    case "copy":
    case "cut": {
      if (rowFrom > rowTo || colFrom > colTo) return none
      const block: Array<Array<string>> = []
      for (let r = rowFrom; r <= rowTo; r++) block.push(grid.rows[indexAt(r)]!.slice(colFrom, colTo + 1))
      const action = args.op === "cut" ? blank("Cut cells") : null
      return { actions: action === null ? [] : [action], copied: toTsv(block), row: -1 }
    }
    case "write":
    case "edit": {
      if (rowFrom > rowTo || colFrom > colTo) return none
      const row = indexAt(rowFrom)
      const actions = [EngineAction.SetCells({ writes: [{ row, col: colFrom, value: args.text }], label: "Edit cell" })]
      return args.op === "edit" && order !== null ? { actions, copied: null, row: -1, follow: row } : { actions, copied: null, row: -1 }
    }
    case "paste": {
      const block = fromTsv(args.text)
      if (block.length === 0) return none
      const at = Math.max(0, Math.min(args.rowFrom, args.rowTo))
      const col = Math.max(0, Math.min(args.colFrom, args.colTo))
      const single = block.length === 1 && block[0]!.length === 1
      if (single && (rowTo > rowFrom || colTo > colFrom)) {
        const writes: Array<Write> = []
        for (let r = rowFrom; r <= rowTo; r++) for (let c = colFrom; c <= colTo; c++) writes.push({ row: indexAt(r), col: c, value: block[0]![0]! })
        return { actions: [EngineAction.SetCells({ writes, label: "Paste cells" })], copied: null, row: -1 }
      }
      if (order === null) return { actions: [EngineAction.WriteBlock({ row: at, col, block })], copied: null, row: -1 }
      const writes: Array<Write> = []
      for (let r = 0; r < block.length && at + r < total; r++) {
        const line = block[r]!
        for (let c = 0; c < line.length && col + c < columns; c++) writes.push({ row: indexAt(at + r), col: col + c, value: line[c]! })
      }
      return writes.length === 0 ? none : { actions: [EngineAction.SetCells({ writes, label: "Paste cells" })], copied: null, row: -1 }
    }
    case "deleteRows": {
      if (rowFrom > rowTo) return none
      const indexes: Array<number> = []
      for (let r = rowFrom; r <= rowTo; r++) indexes.push(indexAt(r))
      return { actions: [EngineAction.RemoveRows({ indexes })], copied: null, row: Math.min(rowFrom, total - indexes.length - 1) }
    }
    case "insertRow": {
      const after = args.rowTo < 0 || total === 0 ? -1 : Math.min(args.rowTo, total - 1)
      const at = after < 0 ? grid.rows.length : indexAt(after) + 1
      return { actions: [EngineAction.InsertRows({ at, count: 1 })], copied: null, row: order === null ? at : -1 }
    }
  }
}

export const followedRow = (core: EngineCore, args: GridOpArgs, plan: GridOpPlan): number => {
  if (plan.follow === undefined) return plan.row
  const order = core.projections.gridOrder(gridQueryOf(args))
  const at = order === null ? plan.follow : order.indexOf(plan.follow)
  return at >= 0 && at !== Math.min(args.rowFrom, args.rowTo) ? at : plan.row
}
