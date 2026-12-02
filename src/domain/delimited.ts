import { gridLimits } from "./grid.ts"

export type Delimiter = "," | "\t" | ";"

export type DelimitedProblem = "rows" | "columns" | "cells"

export type Parsed =
  | { readonly kind: "ok"; readonly rows: Array<Array<string>> }
  | { readonly kind: "problem"; readonly problem: DelimitedProblem }

export const delimiters: ReadonlyArray<Delimiter> = [",", "\t", ";"]

const sampleRecords = 10

const recordCounts = (text: string): Array<Array<number>> => {
  const counts: Array<Array<number>> = []
  let current = [0, 0, 0]
  let quoted = false
  let start = true
  let blank = true
  const close = () => {
    if (!blank) counts.push(current)
    current = [0, 0, 0]
    start = true
    blank = true
  }
  for (let i = 0; i < text.length && counts.length < sampleRecords; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === "\"") {
        if (text[i + 1] === "\"") i++
        else quoted = false
      }
      continue
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") i++
      close()
      continue
    }
    blank = false
    if (char === "\"" && start) {
      quoted = true
      start = false
      continue
    }
    const at = delimiters.indexOf(char as Delimiter)
    if (at >= 0) {
      current[at]!++
      start = true
    } else start = false
  }
  if (!blank && counts.length < sampleRecords) counts.push(current)
  return counts
}

const modeOf = (values: ReadonlyArray<number>): { readonly value: number; readonly hits: number } => {
  const seen = new Map<number, number>()
  let value = 0
  let hits = 0
  for (const n of values) {
    const next = (seen.get(n) ?? 0) + 1
    seen.set(n, next)
    if (next > hits || (next === hits && n > value)) {
      value = n
      hits = next
    }
  }
  return { value, hits }
}

export const detectDelimiter = (text: string): Delimiter => {
  const counts = recordCounts(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  let best: Delimiter = ","
  let bestHits = 0
  let bestValue = 0
  for (let d = 0; d < delimiters.length; d++) {
    const mode = modeOf(counts.map((record) => record[d]!))
    if (mode.value === 0) continue
    if (mode.hits > bestHits || (mode.hits === bestHits && mode.value > bestValue)) {
      best = delimiters[d]!
      bestHits = mode.hits
      bestValue = mode.value
    }
  }
  return best
}

export interface DelimitedLimits {
  readonly rows: number
  readonly columns: number
  readonly cells: number
}

const scanRecords = (raw: string, delimiter: string, visit: (row: Array<string>) => boolean): void => {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  let row: Array<string> = []
  let cell = ""
  let quoted = false
  let closed = false
  let openAt = -1
  let i = 0
  while (i <= text.length) {
    if (i === text.length) {
      if (!quoted) break
      quoted = false
      cell = "\""
      i = openAt + 1
      continue
    }
    const char = text[i]!
    if (quoted) {
      if (char === "\"") {
        if (text[i + 1] === "\"") {
          cell += "\""
          i += 2
          continue
        }
        quoted = false
        closed = true
        i++
        continue
      }
      if (char === "\r") {
        cell += "\n"
        i += text[i + 1] === "\n" ? 2 : 1
        continue
      }
      cell += char
      i++
      continue
    }
    if (char === delimiter) {
      row.push(cell)
      cell = ""
      closed = false
      i++
      continue
    }
    if (char === "\n" || char === "\r") {
      row.push(cell)
      cell = ""
      closed = false
      if (!visit(row)) return
      row = []
      i += char === "\r" && text[i + 1] === "\n" ? 2 : 1
      continue
    }
    if (char === "\"" && cell === "" && !closed) {
      quoted = true
      openAt = i
      i++
      continue
    }
    cell += char
    i++
  }
  if (cell !== "" || closed || row.length > 0) {
    row.push(cell)
    visit(row)
  }
}

export const parseDelimited = (raw: string, delimiter: Delimiter, limits: DelimitedLimits = gridLimits): Parsed => {
  const rows: Array<Array<string>> = []
  let cells = 0
  let width = 0
  let problem: DelimitedProblem | null = null
  scanRecords(raw, delimiter, (row) => {
    if (row.length > limits.columns) problem = "columns"
    else if (rows.length >= limits.rows) problem = "rows"
    else if ((cells += row.length) > limits.cells) problem = "cells"
    if (problem !== null) return false
    if (row.length > width) width = row.length
    rows.push(row)
    return true
  })
  if (problem !== null) return { kind: "problem", problem }
  if (rows.length * width > limits.cells) return { kind: "problem", problem: "cells" }
  for (const line of rows) while (line.length < width) line.push("")
  return { kind: "ok", rows }
}

export interface Table {
  readonly rows: Array<Array<string>>
  readonly cut: number
}

const filledFrom = (row: ReadonlyArray<string>, from: number): number => {
  let n = 0
  for (let i = from; i < row.length; i++) if (row[i] !== "") n++
  return n
}

export const readTable = (raw: string, delimiter: Delimiter, limits: { readonly rows: number; readonly columns: number }): Table => {
  const rows: Array<Array<string>> = []
  let cut = 0
  scanRecords(raw, delimiter, (row) => {
    if (rows.length >= limits.rows) {
      cut += filledFrom(row, 0)
      return true
    }
    if (row.length > limits.columns) {
      cut += filledFrom(row, limits.columns)
      row.length = limits.columns
    }
    rows.push(row)
    return true
  })
  return { rows: squareRows(rows), cut }
}

export const squareRows = (rows: Array<Array<string>>): Array<Array<string>> => {
  let width = 0
  for (const row of rows) {
    let last = row.length
    while (last > 0 && row[last - 1] === "") last--
    if (last > width) width = last
  }
  let end = rows.length
  while (end > 0 && filledFrom(rows[end - 1]!, 0) === 0) end--
  rows.length = end
  for (const row of rows) {
    if (row.length > width) row.length = width
    while (row.length < width) row.push("")
  }
  return rows
}

const formulaStart = /^[=+\-@\t\r]/

export const encodeCell = (value: string, delimiter: string, guard = false): string => {
  const safe = guard && formulaStart.test(value) ? `'${value}` : value
  return safe.includes(delimiter) || safe.includes("\"") || safe.includes("\n") || safe.includes("\r")
    ? `"${safe.replaceAll("\"", "\"\"")}"`
    : safe
}

export const encodeRows = (rows: ReadonlyArray<ReadonlyArray<string>>, delimiter: string, guard = false, end = "\n"): string =>
  rows.map((row) => row.map((value) => encodeCell(value, delimiter, guard)).join(delimiter)).join(end)

export const toTsv = (rows: ReadonlyArray<ReadonlyArray<string>>): string => encodeRows(rows, "\t")

export const fromTsv = (text: string): Array<Array<string>> => {
  const trimmed = text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text
  const parsed = parseDelimited(trimmed, "\t")
  return parsed.kind === "ok" ? parsed.rows : trimmed.split(/\r\n|\n|\r/).map((line) => line.split("\t"))
}

export const csvFile = (rows: ReadonlyArray<ReadonlyArray<string>>): string => `﻿${encodeRows(rows, ",", true, "\r\n")}\r\n`
