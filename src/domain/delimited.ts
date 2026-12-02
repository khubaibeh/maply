import { gridLimits } from "./grid.ts"

export type Delimiter = "," | "\t" | ";"

export type DelimitedProblem = "rows" | "columns" | "cells" | "quote"

export type Parsed =
  | { readonly kind: "ok"; readonly rows: Array<Array<string>> }
  | { readonly kind: "problem"; readonly problem: DelimitedProblem }

const candidates: ReadonlyArray<Delimiter> = [",", "\t", ";"]

export const detectDelimiter = (text: string): Delimiter => {
  const counts = new Map<string, number>(candidates.map((candidate) => [candidate, 0]))
  let quoted = false
  let start = true
  let records = 0
  for (let i = 0; i < text.length && records < 10; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === "\"") {
        if (text[i + 1] === "\"") i++
        else quoted = false
      }
      continue
    }
    if (char === "\"" && start) {
      quoted = true
      continue
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") i++
      records++
      start = true
      continue
    }
    const seen = counts.get(char)
    if (seen !== undefined) {
      counts.set(char, seen + 1)
      start = true
    } else start = false
  }
  let best: Delimiter = ","
  for (const candidate of candidates) if (counts.get(candidate)! > counts.get(best)!) best = candidate
  return best
}

export interface DelimitedLimits {
  readonly rows: number
  readonly columns: number
  readonly cells: number
}

export const parseDelimited = (raw: string, delimiter: Delimiter, limits: DelimitedLimits = gridLimits): Parsed => {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  const rows: Array<Array<string>> = []
  let row: Array<string> = []
  let cell = ""
  let quoted = false
  let closed = false
  let cells = 0
  let width = 0
  const endCell = (): DelimitedProblem | null => {
    if (row.length >= limits.columns) return "columns"
    row.push(cell)
    cell = ""
    closed = false
    return null
  }
  const endRow = (): DelimitedProblem | null => {
    if (rows.length >= limits.rows) return "rows"
    cells += row.length
    if (cells > limits.cells) return "cells"
    if (row.length > width) width = row.length
    rows.push(row)
    row = []
    return null
  }
  let i = 0
  while (i < text.length) {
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
      const problem = endCell()
      if (problem !== null) return { kind: "problem", problem }
      i++
      continue
    }
    if (char === "\n" || char === "\r") {
      const problem = endCell() ?? endRow()
      if (problem !== null) return { kind: "problem", problem }
      i += char === "\r" && text[i + 1] === "\n" ? 2 : 1
      continue
    }
    if (char === "\"" && cell === "" && !closed) {
      quoted = true
      i++
      continue
    }
    cell += char
    i++
  }
  if (quoted) return { kind: "problem", problem: "quote" }
  if (cell !== "" || closed || row.length > 0) {
    const problem = endCell() ?? endRow()
    if (problem !== null) return { kind: "problem", problem }
  }
  if (rows.length * width > limits.cells) return { kind: "problem", problem: "cells" }
  for (const line of rows) while (line.length < width) line.push("")
  return { kind: "ok", rows }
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
