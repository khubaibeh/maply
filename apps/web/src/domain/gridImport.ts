import { keyHeader } from "./grid.ts"
import type { NameGrid } from "./model.ts"
import { cleanName, hasNameError, nameIssues } from "./names.ts"

export const headerWords: ReadonlyArray<string> = ["name", "id", "key", "code", "label"]

export type ImportMode = "replace" | "merge"

export const previewRows = 50

const isHeaderWord = (value: string): boolean => headerWords.includes(value.trim().toLowerCase())

const numeric = /^[-+]?(\d+([.,]\d+)?|[.,]\d+)([eE][-+]?\d+)?$/

const isNumber = (value: string): boolean => numeric.test(value.trim())

export const guessHeader = (rows: ReadonlyArray<ReadonlyArray<string>>): boolean => {
  const first = rows[0]
  if (first === undefined) return false
  if (first.some(isHeaderWord)) return true
  if (rows.length < 2) return false
  const sample = rows.slice(1, 1 + previewRows)
  for (let col = 0; col < first.length; col++) {
    const head = first[col]!.trim()
    if (head === "" || isNumber(head)) continue
    let numbers = 0
    let texts = 0
    for (const row of sample) {
      const value = (row[col] ?? "").trim()
      if (value === "") continue
      if (isNumber(value)) numbers++
      else texts++
    }
    if (numbers > 0 && texts === 0) return true
  }
  return false
}

export const guessKeyColumn = (
  rows: ReadonlyArray<ReadonlyArray<string>>,
  header: boolean,
  isName: (key: string) => boolean
): number => {
  const first = rows[0]
  if (first === undefined) return 0
  if (header) {
    for (const word of headerWords) {
      const col = first.findIndex((value) => value.trim().toLowerCase() === word)
      if (col >= 0) return col
    }
  }
  let best = 0
  let bestHits = 0
  for (let col = 0; col < first.length; col++) {
    let hits = 0
    for (let r = header ? 1 : 0; r < rows.length; r++) {
      const value = rows[r]![col]
      if (value !== undefined && isName(cleanName(value))) hits++
    }
    if (hits > bestHits) {
      best = col
      bestHits = hits
    }
  }
  return best
}

export const generatedHeader = (col: number): string => col === 0 ? keyHeader : `column_${col + 1}`

const keyFirst = <T>(row: ReadonlyArray<T>, keyCol: number): Array<T> => {
  if (keyCol <= 0 || keyCol >= row.length) return [...row]
  const out = [row[keyCol]!]
  for (let col = 0; col < row.length; col++) if (col !== keyCol) out.push(row[col]!)
  return out
}

export const incomingGrid = (rows: ReadonlyArray<ReadonlyArray<string>>, header: boolean, keyCol: number): NameGrid => {
  const width = rows[0]?.length ?? 1
  const source = header && rows.length > 0 ? rows[0]! : Array.from({ length: width }, (_, col) => generatedHeader(col))
  const named = header ? source.map((value, col) => value.trim() === "" ? generatedHeader(col) : value) : source
  const headers = keyFirst(named, keyCol)
  if (!header && keyCol > 0) {
    headers[0] = keyHeader
    for (let col = 1; col < headers.length; col++) headers[col] = generatedHeader(col)
  }
  const body = header ? rows.slice(1) : rows
  return {
    headers,
    rows: body.map((row) => {
      const out = keyFirst(row, keyCol)
      out[0] = cleanName(out[0] ?? "")
      return out
    })
  }
}

export interface ImportStats {
  readonly rows: number
  readonly matched: number
  readonly duplicates: number
  readonly blank: number
  readonly keyErrors: number
}

export const importStats = (grid: NameGrid, isName: (key: string) => boolean): ImportStats => {
  const seen = new Map<string, number>()
  let matched = 0
  let blank = 0
  let keyErrors = 0
  for (const row of grid.rows) {
    const key = row[0] ?? ""
    if (key === "") {
      blank++
      continue
    }
    seen.set(key, (seen.get(key) ?? 0) + 1)
    if (isName(key)) matched++
    if (hasNameError(nameIssues(key))) keyErrors++
  }
  let duplicates = 0
  for (const count of seen.values()) if (count > 1) duplicates += count
  return { rows: grid.rows.length, matched, duplicates, blank, keyErrors }
}

export interface MergeResult {
  readonly grid: NameGrid
  readonly updated: number
  readonly added: number
  readonly newColumns: number
}

const headerKey = (header: string): string => header.trim().toLowerCase()

export const mergeGrid = (current: NameGrid, incoming: NameGrid): MergeResult => {
  const headers = [...current.headers]
  const byHeader = new Map<string, number>()
  for (let col = 1; col < headers.length; col++) {
    const key = headerKey(headers[col]!)
    if (!byHeader.has(key)) byHeader.set(key, col)
  }
  const target: Array<number> = [0]
  for (let col = 1; col < incoming.headers.length; col++) {
    const key = headerKey(incoming.headers[col]!)
    let at = byHeader.get(key)
    if (at === undefined) {
      at = headers.length
      headers.push(incoming.headers[col]!)
      byHeader.set(key, at)
    }
    target.push(at)
  }
  const width = headers.length
  const rows: Array<ReadonlyArray<string>> = current.rows.map((row) => {
    if (row.length === width) return row
    const out = row.slice(0, width)
    while (out.length < width) out.push("")
    return out
  })
  const rowOf = new Map<string, number>()
  for (let r = 0; r < rows.length; r++) {
    const key = rows[r]![0] ?? ""
    if (key !== "" && !rowOf.has(key)) rowOf.set(key, r)
  }
  const used = new Set<number>()
  let updated = 0
  let added = 0
  for (const row of incoming.rows) {
    const key = row[0] ?? ""
    const at = key === "" ? undefined : rowOf.get(key)
    if (at !== undefined && !used.has(at)) {
      used.add(at)
      const next = [...rows[at]!]
      for (let col = 1; col < target.length; col++) next[target[col]!] = row[col] ?? ""
      rows[at] = next
      updated++
      continue
    }
    const next = new Array<string>(width).fill("")
    for (let col = 0; col < target.length; col++) next[target[col]!] = row[col] ?? ""
    if (key !== "" && at === undefined) rowOf.set(key, rows.length)
    used.add(rows.length)
    rows.push(next)
    added++
  }
  return { grid: { headers, rows }, updated, added, newColumns: width - current.headers.length }
}
