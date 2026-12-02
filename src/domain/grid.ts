import type { NameGrid } from "./model.ts"
import { cleanName } from "./names.ts"

export const gridLimits = { rows: 100_000, columns: 50, cells: 1_000_000 } as const

export const keyHeader = "name"

export const cellLimit = 32_767

export const cleanCell = (raw: string): string => {
  if (raw.length <= cellLimit) return raw
  const code = raw.charCodeAt(cellLimit - 1)
  return raw.slice(0, code >= 0xd800 && code <= 0xdbff ? cellLimit - 1 : cellLimit)
}

export const emptyNameGrid: NameGrid = { headers: [keyHeader], rows: [] }

export type GridNotice =
  | { readonly kind: "unreadable" }
  | { readonly kind: "rows-cut"; readonly count: number }
  | { readonly kind: "columns-cut"; readonly count: number }
  | { readonly kind: "cells-cut"; readonly count: number }
  | { readonly kind: "keys-cleaned"; readonly count: number }

export interface NormalGrid {
  readonly grid: NameGrid
  readonly notices: ReadonlyArray<GridNotice>
}

const cleanHeader = (raw: string, col: number): string => {
  const header = cleanName(raw)
  return col === 0 && header === "" ? keyHeader : header
}

const filled = (row: ReadonlyArray<string>, from: number): number => {
  let n = 0
  for (let i = from; i < row.length; i++) if (row[i] !== "") n++
  return n
}

export const normalizeGrid = (grid: NameGrid): NormalGrid => {
  const notices: Array<GridNotice> = []
  let changed = false
  const source = grid.headers.length === 0 ? [keyHeader] : grid.headers
  if (source !== grid.headers) changed = true
  const columns = Math.min(source.length, gridLimits.columns)
  if (source.length > columns) notices.push({ kind: "columns-cut", count: source.length - columns })
  const headers: Array<string> = []
  for (let col = 0; col < columns; col++) {
    const header = cleanHeader(source[col]!, col)
    if (header !== source[col]) changed = true
    headers.push(header)
  }
  if (columns !== source.length) changed = true
  const rowCap = Math.min(gridLimits.rows, Math.floor(gridLimits.cells / columns))
  const kept = Math.min(grid.rows.length, rowCap)
  if (grid.rows.length > kept) {
    notices.push({ kind: "rows-cut", count: grid.rows.length - kept })
    changed = true
  }
  let cut = 0
  let cleaned = 0
  const rows: Array<ReadonlyArray<string>> = new Array(kept)
  for (let r = 0; r < kept; r++) {
    const row = grid.rows[r]!
    let next: Array<string> | null = null
    if (row.length !== columns) {
      if (row.length > columns) cut += filled(row, columns)
      next = row.slice(0, columns)
      while (next.length < columns) next.push("")
    }
    const key = (next ?? row)[0]!
    const clean = cleanName(key)
    if (clean !== key) {
      next ??= row.slice()
      next[0] = clean
      cleaned++
    }
    if (next !== null) changed = true
    rows[r] = next ?? row
  }
  if (cut > 0) notices.push({ kind: "cells-cut", count: cut })
  if (cleaned > 0) notices.push({ kind: "keys-cleaned", count: cleaned })
  return { grid: changed ? { headers, rows } : grid, notices }
}

const cellText = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "boolean" ? String(value) : ""

export const coerceGrid = (value: unknown): NormalGrid => {
  if (typeof value !== "object" || value === null) return { grid: emptyNameGrid, notices: [{ kind: "unreadable" }] }
  const record = value as Record<string, unknown>
  const headers = Array.isArray(record.headers) ? record.headers.map(cellText) : []
  const rawRows = Array.isArray(record.rows) ? record.rows : []
  const bad = !Array.isArray(record.headers) || !Array.isArray(record.rows)
  const rows = rawRows.map((row) => Array.isArray(row) ? row.map(cellText) : [])
  const normal = normalizeGrid({ headers, rows })
  return bad ? { grid: normal.grid, notices: [{ kind: "unreadable" }, ...normal.notices] } : normal
}

export const gridCells = (grid: NameGrid): number => grid.headers.length * grid.rows.length
