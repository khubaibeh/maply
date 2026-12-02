import { csvFile } from "../domain/delimited.ts"
import type { NameGrid } from "../domain/model.ts"
import { fileStem } from "./projectFile.ts"

export type MappingStatus = "missing" | "bound" | "conflict"

export const statusWords: Record<MappingStatus, string> = { missing: "Missing", bound: "Bound", conflict: "Conflict" }

export interface MappingBinding {
  readonly status: (key: string) => MappingStatus
  readonly holders: (key: string) => ReadonlyArray<string>
}

export const mappingCsv = (grid: NameGrid, binding: MappingBinding): string => {
  const width = grid.headers.length
  const rows: Array<ReadonlyArray<string>> = [[...grid.headers, "Status", "Elements"]]
  for (const row of grid.rows) {
    const key = row[0] ?? ""
    const out: Array<string> = new Array(width + 2)
    for (let col = 0; col < width; col++) out[col] = row[col] ?? ""
    out[width] = statusWords[binding.status(key)]
    out[width + 1] = binding.holders(key).join(";")
    rows.push(out)
  }
  return csvFile(rows)
}

export const namesCsv = (names: Iterable<string>): string => {
  const rows: Array<ReadonlyArray<string>> = [["name"]]
  for (const name of names) rows.push([name])
  return csvFile(rows)
}

export const mappingFileName = (project: string): string => `${fileStem(project)}-names.csv`

export const csvBlob = (text: string): Blob => new Blob([text], { type: "text/csv;charset=utf-8" })
