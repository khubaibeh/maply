import { describe, expect, it } from "vitest"
import * as XLSX from "xlsx"
import { decodeText } from "./decode.ts"
import { ingestBytes, ingestLimits, ingestText, isIngestName } from "./ingest.ts"
import { sheetRows } from "./workbook.ts"

const bytes = (...values: ReadonlyArray<number>) => new Uint8Array(values)

const utf8 = (text: string) => new TextEncoder().encode(text)

const workbook = (sheets: Record<string, XLSX.WorkSheet>, type: "xlsx" | "biff8" = "xlsx"): Uint8Array => {
  const book = XLSX.utils.book_new()
  for (const [name, sheet] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, sheet, name)
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: type }) as ArrayBuffer)
}

const widened = (book: Uint8Array, ref: string): Uint8Array => {
  const zip = XLSX.CFB.read(book, { type: "array" })
  const entry = zip.FileIndex[zip.FullPaths.findIndex((path: string) => path.endsWith("xl/worksheets/sheet1.xml"))]!
  const xml = new TextDecoder().decode(entry.content as Uint8Array)
  entry.content = new TextEncoder().encode(xml.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="${ref}"/>`)) as unknown as typeof entry.content
  return new Uint8Array(XLSX.CFB.write(zip, { type: "array", fileType: "zip" }) as ArrayBuffer)
}

describe("text decode", () => {
  it("follows a UTF-8, UTF-16 LE or UTF-16 BE byte order mark", () => {
    expect(decodeText(bytes(0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xa9))).toEqual({ text: "aé", encoding: "utf-8", fallback: false })
    expect(decodeText(bytes(0xff, 0xfe, 0x61, 0x00, 0xe9, 0x00))).toEqual({ text: "aé", encoding: "utf-16le", fallback: false })
    expect(decodeText(bytes(0xfe, 0xff, 0x00, 0x61, 0x00, 0xe9))).toEqual({ text: "aé", encoding: "utf-16be", fallback: false })
  })

  it("reads strict UTF-8 and falls back to Windows-1252 with a notice", () => {
    expect(decodeText(utf8("café"))).toEqual({ text: "café", encoding: "utf-8", fallback: false })
    expect(decodeText(bytes(0x63, 0x61, 0x66, 0xe9, 0x80))).toEqual({ text: "café€", encoding: "windows-1252", fallback: true })
  })
})

describe("ingest", () => {
  it("takes the listed types and files with no extension", () => {
    expect(isIngestName("a.CSV")).toBe(true)
    expect(isIngestName("a.xls")).toBe(true)
    expect(isIngestName("rows")).toBe(true)
    expect(isIngestName("a.png")).toBe(false)
  })

  it("reads a semicolon CSV whatever its extension says", async () => {
    const outcome = await ingestBytes("rows.csv", utf8("name;price\r\ndoor_1;1,5\ndoor_2;2"))
    expect(outcome).toEqual({
      kind: "ok",
      table: {
        name: "rows.csv",
        sheets: [{ name: "rows.csv", rows: [["name", "price"], ["door_1", "1,5"], ["door_2", "2"]], cut: 0 }],
        encoding: "utf-8",
        fallback: false,
        delimiter: ";"
      }
    })
  })

  it("keeps a stray quote and notes a Windows-1252 file", async () => {
    const outcome = await ingestBytes("rows.txt", bytes(...utf8("name,size\nd\"oor,5 \"\ncaf"), 0xe9, 0x2c, 0x31))
    expect(outcome.kind).toBe("ok")
    if (outcome.kind !== "ok") return
    expect(outcome.table.fallback).toBe(true)
    expect(outcome.table.sheets[0]!.rows).toEqual([["name", "size"], ["d\"oor", "5 \""], ["café", "1"]])
  })

  it("fails on an empty file and on a file over the cap", async () => {
    expect(await ingestBytes("a.csv", utf8("\n\n"))).toEqual({ kind: "failed", reason: "empty" })
    expect(await ingestBytes("a.csv", new Uint8Array(ingestLimits.fileBytes + 1))).toEqual({ kind: "failed", reason: "too-big" })
    expect(ingestText("Pasted rows", "")).toEqual({ kind: "failed", reason: "empty" })
  })

  it("reads the shown text of each sheet with data and skips blank sheets", async () => {
    const first = XLSX.utils.aoa_to_sheet([["name", "count", "when"], ["door_1", 1.5, ""], ["door_2", 2, ""]])
    first["B2"]!.z = "0.00"
    delete first["B2"]!.w
    const outcome = await ingestBytes("book.xlsx", workbook({ Doors: first, Blank: XLSX.utils.aoa_to_sheet([]), Walls: XLSX.utils.aoa_to_sheet([["wall"]]) }))
    expect(outcome.kind).toBe("ok")
    if (outcome.kind !== "ok") return
    expect(outcome.table.sheets.map((sheet) => sheet.name)).toEqual(["Doors", "Walls"])
    expect(outcome.table.sheets[0]!.rows).toEqual([["name", "count", "when"], ["door_1", "1.50", ""], ["door_2", "2", ""]])
  })

  it("reads an .xls workbook and a workbook named .csv by its bytes", async () => {
    const sheet = XLSX.utils.aoa_to_sheet([["key"], ["a"]])
    const old = await ingestBytes("book.xls", workbook({ One: sheet }, "biff8"))
    expect(old.kind === "ok" && old.table.sheets[0]!.rows).toEqual([["key"], ["a"]])
    const misnamed = await ingestBytes("book.csv", workbook({ One: sheet }))
    expect(misnamed.kind === "ok" && misnamed.table.sheets[0]!.rows).toEqual([["key"], ["a"]])
  })

  it("sizes a sheet by its used cells, not its stated range", async () => {
    const outcome = await ingestBytes("wide.xlsx", widened(workbook({ One: XLSX.utils.aoa_to_sheet([["name"], ["a"]]) }), "A1:AZ900000"))
    expect(outcome.kind === "ok" && outcome.table.sheets[0]).toEqual({ name: "One", rows: [["name"], ["a"]], cut: 0 })
  })

  it("fails on a broken workbook", async () => {
    expect(await ingestBytes("book.xlsx", utf8("not a workbook"))).toEqual({ kind: "failed", reason: "unreadable" })
  })

  it("cuts sheet cells past the row and column caps", () => {
    const cell = (w: string) => ({ t: "s", v: w, w })
    expect(sheetRows([[cell("a"), cell("b"), cell("c")], undefined, [cell("d")], [cell("e")]], { rows: 3, columns: 2 })).toEqual({
      rows: [["a", "b"], ["", ""], ["d", ""]],
      cut: 2
    })
  })
})
