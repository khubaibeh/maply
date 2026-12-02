import { squareRows } from "../../domain/delimited.ts"

export interface IngestSheet {
  readonly name: string
  readonly rows: Array<Array<string>>
  readonly cut: number
}

export interface TableLimits {
  readonly rows: number
  readonly columns: number
}

interface SheetCell {
  readonly t?: string
  readonly v?: unknown
  readonly w?: string
}

const cellText = (cell: SheetCell | undefined): string => {
  if (cell === undefined || cell === null || cell.t === "z") return ""
  if (typeof cell.w === "string") return cell.w
  return cell.v === undefined || cell.v === null ? "" : String(cell.v)
}

export const sheetRows = (data: ReadonlyArray<ReadonlyArray<SheetCell | undefined> | undefined>, limits: TableLimits): { rows: Array<Array<string>>; cut: number } => {
  const rows: Array<Array<string>> = []
  let cut = 0
  for (let r = 0; r < data.length; r++) {
    const source = data[r]
    if (source === undefined || source === null) {
      if (r < limits.rows) rows.push([])
      continue
    }
    const row: Array<string> = []
    for (let c = 0; c < source.length; c++) {
      const text = cellText(source[c])
      if (r >= limits.rows || c >= limits.columns) {
        if (text !== "") cut++
        continue
      }
      row[c] = text
    }
    if (r < limits.rows) {
      for (let c = 0; c < row.length; c++) row[c] ??= ""
      rows.push(row)
    }
  }
  return { rows: squareRows(rows), cut }
}

export const readWorkbook = async (bytes: Uint8Array, limits: TableLimits): Promise<Array<IngestSheet>> => {
  const XLSX = await import("xlsx")
  const book = XLSX.read(bytes, {
    type: "array",
    dense: true,
    cellText: true,
    cellHTML: false,
    cellFormula: false,
    cellStyles: false,
    bookVBA: false
  })
  const sheets: Array<IngestSheet> = []
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name] as { readonly "!data"?: ReadonlyArray<ReadonlyArray<SheetCell | undefined> | undefined> } | undefined
    const { rows, cut } = sheetRows(sheet?.["!data"] ?? [], limits)
    if (rows.length > 0 || cut > 0) sheets.push({ name, rows, cut })
  }
  return sheets
}
