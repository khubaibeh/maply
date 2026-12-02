import { describe, expect, it } from "vitest"
import { detectDelimiter, encodeCell, encodeRows, fromTsv, parseDelimited, toTsv } from "./delimited.ts"

const limits = { rows: 3, columns: 3, cells: 6 }

describe("delimited text", () => {
  it("picks the delimiter that splits the first records most", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",")
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t")
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";")
    expect(detectDelimiter("\"x,y,z\";b\n1;2")).toBe(";")
    expect(detectDelimiter("single")).toBe(",")
  })

  it("reads quotes, doubled quotes, line breaks in cells, a BOM and ragged rows", () => {
    expect(parseDelimited("﻿name,label\r\n\"a,1\",\"say \"\"hi\"\"\"\n\"two\r\nlines\"\nlast", ",")).toEqual({
      kind: "ok",
      rows: [["name", "label"], ["a,1", "say \"hi\""], ["two\nlines", ""], ["last", ""]]
    })
    expect(parseDelimited("a,b\n", ",")).toEqual({ kind: "ok", rows: [["a", "b"]] })
    expect(parseDelimited("", ",")).toEqual({ kind: "ok", rows: [] })
    expect(parseDelimited("a,\"\"", ",")).toEqual({ kind: "ok", rows: [["a", ""]] })
  })

  it("stops at the row, column and cell limits and at an open quote", () => {
    expect(parseDelimited("a\nb\nc\nd", ",", limits)).toEqual({ kind: "problem", problem: "rows" })
    expect(parseDelimited("a,b,c,d", ",", limits)).toEqual({ kind: "problem", problem: "columns" })
    expect(parseDelimited("a,b,c\nd,e,f\ng", ",", limits)).toEqual({ kind: "problem", problem: "cells" })
    expect(parseDelimited("a\"b", ",", limits)).toEqual({ kind: "ok", rows: [["a\"b"]] })
    expect(parseDelimited("\"open", ",", limits)).toEqual({ kind: "problem", problem: "quote" })
  })

  it("writes cells that round trip, and guards formulas on request", () => {
    const rows = [["name", "note"], ["a,b", "say \"hi\""], ["two\nlines", "=1+1"]]
    const text = encodeRows(rows, ",")
    expect(parseDelimited(text, ",")).toEqual({ kind: "ok", rows })
    expect(encodeCell("=SUM(A1)", ",", true)).toBe("'=SUM(A1)")
    expect(encodeCell("+1", ",", true)).toBe("'+1")
    expect(encodeCell("-1", ",", true)).toBe("'-1")
    expect(encodeCell("@x", ",", true)).toBe("'@x")
    expect(encodeCell("plain", ",", true)).toBe("plain")
    expect(encodeCell("=x", ",", false)).toBe("=x")
    expect(encodeRows([["a"], ["b"]], ",", false, "\r\n")).toBe("a\r\nb")
  })

  it("reads and writes clipboard TSV", () => {
    const block = [["a", "b"], ["c\td", ""]]
    expect(fromTsv(`${toTsv(block)}\r\n`)).toEqual(block)
    expect(fromTsv("one")).toEqual([["one"]])
    expect(fromTsv("\"open\tx")).toEqual([["\"open", "x"]])
  })
})
