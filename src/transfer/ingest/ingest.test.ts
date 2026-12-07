import { describe, expect, it } from "vitest"
import * as XLSX from "xlsx"
import { decodeText } from "./decode.ts"
import { ingestBytes, ingestLimits, ingestText } from "./ingest.ts"

const bytes = (...values: ReadonlyArray<number>) => new Uint8Array(values)

const utf8 = (text: string) => new TextEncoder().encode(text)

const workbook = (sheets: Record<string, XLSX.WorkSheet>, type: "xlsx" | "biff8" = "xlsx"): Uint8Array => {
  const book = XLSX.utils.book_new()
  for (const [name, sheet] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, sheet, name)
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: type }) as ArrayBuffer)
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
  it("fails on an empty file and on a file over the cap", async () => {
    expect(await ingestBytes("a.csv", utf8("\n\n"))).toEqual({ kind: "failed", reason: "empty" })
    expect(await ingestBytes("a.csv", new Uint8Array(ingestLimits.fileBytes + 1))).toEqual({ kind: "failed", reason: "too-big" })
    expect(ingestText("Pasted rows", "")).toEqual({ kind: "failed", reason: "empty" })
  })

  it("reads an .xls workbook and a workbook named .csv by its bytes", async () => {
    const sheet = XLSX.utils.aoa_to_sheet([["key"], ["a"]])
    const old = await ingestBytes("book.xls", workbook({ One: sheet }, "biff8"))
    expect(old.kind === "ok" && old.table.sheets[0]!.rows).toEqual([["key"], ["a"]])
    const misnamed = await ingestBytes("book.csv", workbook({ One: sheet }))
    expect(misnamed.kind === "ok" && misnamed.table.sheets[0]!.rows).toEqual([["key"], ["a"]])
  })

  it("fails on a broken workbook", async () => {
    expect(await ingestBytes("book.xlsx", utf8("not a workbook"))).toEqual({ kind: "failed", reason: "unreadable" })
  })
})
