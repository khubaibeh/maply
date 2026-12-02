import type { Element, Id, NameGrid } from "../domain/model.ts"
import { nextFreeName, sanitizeName, type TakenNames } from "../domain/names.ts"
import type { EditError } from "./commands.ts"
import { type BindStatus, type IndexCore, type RowIssue, rowHasError, type RowStatus } from "./indexes/indexCore.ts"

export type GridFilter = "all" | "missing" | "bound" | "conflict" | "issues"

export const gridFilters: ReadonlyArray<GridFilter> = ["all", "missing", "bound", "conflict", "issues"]

export interface GridSort {
  readonly col: number
  readonly dir: "asc" | "desc"
}

export interface GridQuery {
  readonly search: string
  readonly filter: GridFilter
  readonly sort: GridSort | null
}

export const plainGrid: GridQuery = { search: "", filter: "all", sort: null }

export interface GridRowsRequest extends GridQuery {
  readonly start: number
  readonly count: number
  readonly colStart: number
  readonly colCount: number
}

export interface GridRow {
  readonly index: number
  readonly cells: ReadonlyArray<string>
  readonly status: RowStatus
  readonly issues: ReadonlyArray<RowIssue>
  readonly holders: number
  readonly suggestion: string | null
}

export const keySuggestion = (key: string, issues: ReadonlyArray<RowIssue>, taken: TakenNames): string | null => {
  if (key === "" || issues.length === 0) return null
  const name = nextFreeName(sanitizeName(key, "row"), taken)
  return name === key ? null : name
}

export interface GridRowWindow {
  readonly total: number
  readonly start: number
  readonly colStart: number
  readonly rows: ReadonlyArray<GridRow>
}

export interface GridTotals {
  readonly rows: { readonly missing: number; readonly bound: number; readonly conflict: number; readonly issues: number }
  readonly elements: { readonly bound: number; readonly unbound: number; readonly off: number }
}

export interface Binding {
  readonly status: BindStatus
  readonly row: number
}

export type GridProblem = "rows" | "columns" | "cells" | "key-column" | "range"

export const gridProblem = (error: EditError): GridProblem | null => {
  if (error.kind !== "invalid") return null
  const reason = error.reason
  switch (reason.kind) {
    case "grid-limit":
      return reason.limit
    case "grid-range":
      return "range"
    case "key-column":
      return "key-column"
    default:
      return null
  }
}

interface CachedGridOrder {
  readonly grid: NameGrid
  readonly core: IndexCore
  readonly bind: number
  readonly key: string
  readonly order: Int32Array
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

const queryKey = (query: GridQuery): string =>
  `${query.filter}|${query.sort === null ? "" : `${query.sort.col}${query.sort.dir}`}|${query.search.toLowerCase()}`

const plain = (query: GridQuery): boolean => query.search === "" && query.filter === "all" && query.sort === null

const statusFilter = (filter: GridFilter): boolean => filter === "missing" || filter === "bound" || filter === "conflict"

const rowMatches = (row: ReadonlyArray<string>, search: string): boolean => {
  for (const cell of row) if (cell.toLowerCase().includes(search)) return true
  return false
}

export const gridTotals = (core: IndexCore): GridTotals => {
  const rows = core.rowTotals
  const unbound = core.unbound.size
  return {
    rows: { missing: rows.missing, bound: rows.bound, conflict: rows.conflict, issues: rows.issues },
    elements: { bound: core.bindableCount - unbound, unbound, off: core.liveCount - core.bindableCount }
  }
}

export class GridView {
  private orders: Array<CachedGridOrder> = []
  private firsts: { readonly grid: NameGrid; readonly rows: Map<string, number> } | null = null

  order(grid: NameGrid, core: IndexCore, query: GridQuery): Int32Array | null {
    if (plain(query)) return null
    const key = queryKey(query)
    const bind = statusFilter(query.filter) ? core.bindRevision : -1
    for (const cached of this.orders) {
      if (cached.grid === grid && cached.core === core && cached.bind === bind && cached.key === key) return cached.order
    }
    const order = this.build(grid, core, query)
    this.orders = this.orders.filter((cached) => cached.grid === grid && cached.core === core)
    this.orders.unshift({ grid, core, bind, key, order })
    if (this.orders.length > 6) this.orders.length = 6
    return order
  }

  private build(grid: NameGrid, core: IndexCore, query: GridQuery): Int32Array {
    const rows = grid.rows
    const search = query.search.toLowerCase()
    const out = new Int32Array(rows.length)
    let n = 0
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r]!
      const key = row[0] ?? ""
      if (query.filter === "issues" && !rowHasError(core.rowIssues(key))) continue
      if (statusFilter(query.filter) && core.rowStatus(key) !== query.filter) continue
      if (search !== "" && !rowMatches(row, search)) continue
      out[n++] = r
    }
    const order = out.slice(0, n)
    const sort = query.sort
    if (sort === null || sort.col < 0 || sort.col >= grid.headers.length) return order
    const sign = sort.dir === "asc" ? 1 : -1
    const col = sort.col
    const sorted = Array.from(order).sort((a, b) => {
      const left = rows[a]![col] ?? ""
      const right = rows[b]![col] ?? ""
      if (left === "" || right === "") return left === right ? a - b : left === "" ? 1 : -1
      return sign * collator.compare(left, right) || a - b
    })
    return Int32Array.from(sorted)
  }

  rows(grid: NameGrid, core: IndexCore, request: GridRowsRequest, limit: number): GridRowWindow {
    const order = this.order(grid, core, request)
    const total = order === null ? grid.rows.length : order.length
    const start = Math.max(0, Math.min(request.start, total))
    const colStart = Math.max(0, Math.min(request.colStart, grid.headers.length))
    const colEnd = Math.min(grid.headers.length, colStart + Math.max(0, request.colCount))
    const width = Math.max(1, colEnd - colStart)
    const end = Math.min(total, start + Math.min(request.count, Math.floor(limit / width)))
    const rows: Array<GridRow> = []
    for (let i = start; i < end; i++) {
      const index = order === null ? i : order[i]!
      const row = grid.rows[index]!
      const key = row[0] ?? ""
      const issues = core.rowIssues(key)
      rows.push({
        index,
        cells: colStart === 0 && colEnd === row.length ? row : row.slice(colStart, colEnd),
        status: core.rowStatus(key),
        issues,
        holders: key === "" ? 0 : core.bindCount.get(key) ?? 0,
        suggestion: keySuggestion(key, issues, core.keyRows)
      })
    }
    return { total, start, colStart, rows }
  }

  firstRow(grid: NameGrid, key: string): number {
    if (key === "") return -1
    let firsts = this.firsts
    if (firsts === null || firsts.grid !== grid) {
      const rows = new Map<string, number>()
      for (let r = 0; r < grid.rows.length; r++) {
        const at = grid.rows[r]![0] ?? ""
        if (at !== "" && !rows.has(at)) rows.set(at, r)
      }
      firsts = { grid, rows }
      this.firsts = firsts
    }
    return firsts.rows.get(key) ?? -1
  }

  binding(grid: NameGrid, core: IndexCore, element: Element): Binding {
    const status = core.bindStatus(element)
    return { status, row: status === "bound" ? this.firstRow(grid, element.name) : -1 }
  }

  holders(core: IndexCore, key: string): ReadonlyArray<Id> {
    return core.holdersOf(key)
  }
}
