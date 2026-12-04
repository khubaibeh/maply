import { type Delimiter, detectDelimiter, readTable } from "../../domain/delimited.ts"
import { gridLimits } from "../../domain/grid.ts"
import { decodeText, type TextEncoding } from "./decode.ts"
import { type IngestSheet, readWorkbook } from "./workbook.ts"

export const ingestLimits = { fileBytes: 20 * 1024 * 1024, rows: gridLimits.cells + 1, columns: gridLimits.columns } as const

export const ingestTypes: ReadonlyArray<string> = [".csv", ".tsv", ".txt", ".xlsx", ".xls"]

export type IngestFailure = "too-big" | "type" | "unreadable" | "empty"

export interface IngestTable {
  readonly name: string
  readonly sheets: ReadonlyArray<IngestSheet>
  readonly encoding: TextEncoding | null
  readonly fallback: boolean
  readonly delimiter: Delimiter | null
}

export type IngestOutcome =
  | { readonly kind: "ok"; readonly table: IngestTable }
  | { readonly kind: "failed"; readonly reason: IngestFailure }

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".")
  return dot < 0 ? "" : name.slice(dot).toLowerCase()
}

export const isIngestName = (name: string): boolean => {
  const extension = extensionOf(name)
  return extension === "" || ingestTypes.includes(extension)
}

const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04

const isOle = (bytes: Uint8Array): boolean => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0

const isSheet = (bytes: Uint8Array): boolean => isZip(bytes) || isOle(bytes)

const done = (table: IngestTable): IngestOutcome =>
  table.sheets.length === 0 ? { kind: "failed", reason: "empty" } : { kind: "ok", table }

export const ingestText = (name: string, text: string, encoding: TextEncoding | null = null, fallback = false): IngestOutcome => {
  const delimiter = detectDelimiter(text)
  const { rows, cut } = readTable(text, delimiter, ingestLimits)
  const sheets = rows.length === 0 && cut === 0 ? [] : [{ name, rows, cut }]
  return done({ name, sheets, encoding, fallback, delimiter })
}

export const ingestBytes = async (name: string, bytes: Uint8Array): Promise<IngestOutcome> => {
  if (bytes.length > ingestLimits.fileBytes) return { kind: "failed", reason: "too-big" }
  if (extensionOf(name) === ".xlsx" && !isZip(bytes)) return { kind: "failed", reason: "unreadable" }
  if (isSheet(bytes)) {
    try {
      const sheets = await readWorkbook(bytes, ingestLimits)
      return done({ name, sheets, encoding: null, fallback: false, delimiter: null })
    } catch {
      return { kind: "failed", reason: "unreadable" }
    }
  }
  const decoded = decodeText(bytes)
  return ingestText(name, decoded.text, decoded.encoding, decoded.fallback)
}
