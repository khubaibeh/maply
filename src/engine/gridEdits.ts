import { cleanCell, gridLimits, keyHeader, normalizeGrid } from "../domain/grid.ts"
import type { CellChange, GridChange, Id, NameGrid } from "../domain/model.ts"
import { cleanName, hasNameError, nameIssues } from "../domain/names.ts"
import { type Command, type CommandContext, invalid, planned, UNCHANGED } from "./commands.ts"

export interface CellWrite {
  readonly row: number
  readonly col: number
  readonly value: string
}

const cellValue = (col: number, value: string): string => col === 0 ? cleanName(value) : cleanCell(value)

const headerValue = (col: number, value: string): string => {
  const header = cleanName(value)
  return col === 0 && header === "" ? keyHeader : header
}

const fits = (rows: number, columns: number): "rows" | "columns" | "cells" | null =>
  rows > gridLimits.rows ? "rows" : columns > gridLimits.columns ? "columns" : rows * columns > gridLimits.cells ? "cells" : null

const tooBig = (limit: "rows" | "columns" | "cells") => invalid({ kind: "grid-limit", limit })

const gridPlan = (label: string, change: GridChange) => planned({ changeSet: { label, elements: [], grid: change } })

const fitRow = (row: ReadonlyArray<string>, columns: number): Array<string> => {
  const out: Array<string> = new Array(columns)
  for (let c = 0; c < columns; c++) out[c] = cellValue(c, row[c] ?? "")
  return out
}

const blankRow = (columns: number): Array<string> => new Array<string>(columns).fill("")

const cellChanges = (grid: NameGrid, writes: ReadonlyArray<CellWrite>): Array<CellChange> | null => {
  const columns = grid.headers.length
  const changes: Array<CellChange> = []
  const seen = new Map<number, number>()
  for (const write of writes) {
    if (write.row < 0 || write.col < 0 || write.row >= grid.rows.length || write.col >= columns) return null
    const after = cellValue(write.col, write.value)
    const spot = write.row * columns + write.col
    const at = seen.get(spot)
    if (at !== undefined) {
      const prior = changes[at]!
      changes[at] = { ...prior, after }
      continue
    }
    const before = grid.rows[write.row]![write.col] ?? ""
    seen.set(spot, changes.length)
    changes.push({ row: write.row, col: write.col, before, after })
  }
  return changes.filter((change) => change.before !== change.after)
}

export const setCells = (writes: ReadonlyArray<CellWrite>, label = "Edit cells"): Command => (context) => {
  const changes = cellChanges(context.document.grid, writes)
  if (changes === null) return invalid({ kind: "grid-range" })
  if (changes.length === 0) return UNCHANGED
  return gridPlan(label, { kind: "cells", cells: changes })
}

export const writeBlock = (row: number, col: number, block: ReadonlyArray<ReadonlyArray<string>>): Command => (context) => {
  const grid = context.document.grid
  if (row < 0 || col < 0 || row > grid.rows.length || col >= grid.headers.length) return invalid({ kind: "grid-range" })
  const height = block.length
  let width = 0
  for (const line of block) width = Math.max(width, line.length)
  if (height === 0 || width === 0) return UNCHANGED
  const columns = Math.max(grid.headers.length, col + width)
  const rows = Math.max(grid.rows.length, row + height)
  const limit = fits(rows, columns)
  if (limit !== null) return tooBig(limit)
  const changes: Array<GridChange> = []
  const addedColumns = columns - grid.headers.length
  if (addedColumns > 0) {
    const headers: Array<string> = []
    for (let c = grid.headers.length; c < columns; c++) headers.push(`column_${c + 1}`)
    changes.push({ kind: "columns", at: grid.headers.length, removed: { headers: [], cells: [] }, inserted: { headers, cells: [] } })
  }
  const addedRows = rows - grid.rows.length
  if (addedRows > 0) {
    const inserted: Array<ReadonlyArray<string>> = []
    for (let r = 0; r < addedRows; r++) inserted.push(blankRow(columns))
    changes.push({ kind: "rows", at: grid.rows.length, removed: [], inserted })
  }
  const cells: Array<CellChange> = []
  for (let r = 0; r < height; r++) {
    const line = block[r]!
    const old = grid.rows[row + r]
    for (let c = 0; c < width; c++) {
      const target = col + c
      const after = cellValue(target, line[c] ?? "")
      const before = old?.[target] ?? ""
      if (before !== after) cells.push({ row: row + r, col: target, before, after })
    }
  }
  if (cells.length > 0) changes.push({ kind: "cells", cells })
  if (changes.length === 0) return UNCHANGED
  return gridPlan("Paste cells", changes.length === 1 ? changes[0]! : { kind: "batch", changes })
}

export const insertRows = (at: number, rows: ReadonlyArray<ReadonlyArray<string>>, label = "Add rows"): Command => (context) => {
  const grid = context.document.grid
  if (at < 0 || at > grid.rows.length) return invalid({ kind: "grid-range" })
  if (rows.length === 0) return UNCHANGED
  const columns = grid.headers.length
  const limit = fits(grid.rows.length + rows.length, columns)
  if (limit !== null) return tooBig(limit)
  const inserted = rows.map((row) => fitRow(row, columns))
  return gridPlan(label, { kind: "rows", at, removed: [], inserted })
}

export const insertBlankRows = (at: number, count: number): Command => (context) =>
  insertRows(at, Array.from({ length: Math.max(0, count) }, () => blankRow(context.document.grid.headers.length)))(context)

export const addKeyRows = (keys: ReadonlyArray<string>): Command => (context) => {
  const grid = context.document.grid
  const columns = grid.headers.length
  const seen = new Set<string>()
  const rows: Array<Array<string>> = []
  for (const raw of keys) {
    const key = cleanName(raw)
    if (key === "" || seen.has(key) || (context.indexes.keyRows.get(key) ?? 0) > 0) continue
    seen.add(key)
    const row = blankRow(columns)
    row[0] = key
    rows.push(row)
  }
  return insertRows(grid.rows.length, rows, "Add as rows")(context)
}

export const addElementRows = (ids: ReadonlyArray<Id> | null): Command => (context) => {
  const document = context.document
  const keyRows = context.indexes.keyRows
  const source = ids ?? document.order
  const keys: Array<string> = []
  for (const id of source) {
    const element = document.byId.get(id)
    if (element === undefined || !element.bindable || element.name === "") continue
    if ((keyRows.get(element.name) ?? 0) > 0 || hasNameError(nameIssues(element.name))) continue
    keys.push(element.name)
  }
  return addKeyRows(keys)(context)
}

const ranges = (indexes: ReadonlyArray<number>): Array<{ readonly at: number; readonly count: number }> => {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b)
  const out: Array<{ at: number; count: number }> = []
  for (const index of sorted) {
    const last = out[out.length - 1]
    if (last !== undefined && last.at + last.count === index) last.count++
    else out.push({ at: index, count: 1 })
  }
  return out
}

export const removeRows = (indexes: ReadonlyArray<number>): Command => (context) => {
  const grid = context.document.grid
  for (const index of indexes) if (index < 0 || index >= grid.rows.length || !Number.isInteger(index)) return invalid({ kind: "grid-range" })
  const runs = ranges(indexes)
  if (runs.length === 0) return UNCHANGED
  const changes: Array<GridChange> = []
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!
    changes.push({ kind: "rows", at: run.at, removed: grid.rows.slice(run.at, run.at + run.count), inserted: [] })
  }
  const label = indexes.length === 1 ? "Delete row" : "Delete rows"
  return gridPlan(label, changes.length === 1 ? changes[0]! : { kind: "batch", changes })
}

export const moveRows = (from: number, count: number, to: number): Command => (context) => {
  const total = context.document.grid.rows.length
  if (count <= 0 || from < 0 || from + count > total || to < 0 || to > total - count) return invalid({ kind: "grid-range" })
  if (from === to) return UNCHANGED
  return gridPlan(count === 1 ? "Move row" : "Move rows", { kind: "moveRows", from, count, to })
}

export const insertColumns = (at: number, headers: ReadonlyArray<string>): Command => (context) => {
  const grid = context.document.grid
  if (at < 1) return invalid({ kind: "key-column" })
  if (at > grid.headers.length) return invalid({ kind: "grid-range" })
  if (headers.length === 0) return UNCHANGED
  const limit = fits(grid.rows.length, grid.headers.length + headers.length)
  if (limit !== null) return tooBig(limit)
  const named = headers.map((header) => headerValue(at, header))
  return gridPlan(headers.length === 1 ? "Add column" : "Add columns", {
    kind: "columns",
    at,
    removed: { headers: [], cells: [] },
    inserted: { headers: named, cells: [] }
  })
}

export const removeColumns = (at: number, count: number): Command => (context) => {
  const grid = context.document.grid
  if (at < 1) return invalid({ kind: "key-column" })
  if (count <= 0 || at + count > grid.headers.length) return invalid({ kind: "grid-range" })
  const removed = {
    headers: grid.headers.slice(at, at + count),
    cells: grid.rows.map((row) => row.slice(at, at + count))
  }
  return gridPlan(count === 1 ? "Delete column" : "Delete columns", { kind: "columns", at, removed, inserted: { headers: [], cells: [] } })
}

export const renameHeader = (col: number, raw: string): Command => (context) => {
  const grid = context.document.grid
  if (col < 0 || col >= grid.headers.length) return invalid({ kind: "grid-range" })
  const after = headerValue(col, raw)
  const before = grid.headers[col]!
  if (after === before) return UNCHANGED
  return gridPlan("Rename column", { kind: "header", col, before, after })
}

export const replaceGrid = (next: NameGrid, label = "Import grid"): Command => (context: CommandContext) => {
  const before = context.document.grid
  const after = normalizeGrid(next).grid
  if (before === after) return UNCHANGED
  return gridPlan(label, { kind: "replace", before, after })
}
