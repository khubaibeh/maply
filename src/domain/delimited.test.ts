import { describe, expect, it } from "vitest"
import { csvFile, detectDelimiter, encodeCell, encodeRows, fromTsv, parseDelimited, readTable, toTsv } from "./delimited.ts"

const limits = { columns: 3, cells: 6 }

describe("delimited text", () => {
  it("picks the delimiter that splits the first records most", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",")
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t")
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";")
    expect(detectDelimiter("\"x,y,z\";b\n1;2")).toBe(";")
    expect(detectDelimiter("single")).toBe(",")
    expect(detectDelimiter("name;price\nx;1,5\ny;2\nz;3,25")).toBe(";")
    expect(detectDelimiter("a;b;1,5\nc;d;2,5")).toBe(";")
    expect(detectDelimiter("id,note\n1,a;b;c\n2,x\n3,y")).toBe(",")
    expect(detectDelimiter("\ufeffa\tb\n\n1\t2")).toBe("\t")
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

  it("stops at the column and cell limits and keeps an open quote as text", () => {
    expect(parseDelimited("a\nb\nc\nd", ",", limits)).toEqual({ kind: "ok", rows: [["a"], ["b"], ["c"], ["d"]] })
    expect(parseDelimited("a,b,c,d", ",", limits)).toEqual({ kind: "problem", problem: "columns" })
    expect(parseDelimited("a,b,c\nd,e,f\ng", ",", limits)).toEqual({ kind: "problem", problem: "cells" })
    expect(parseDelimited("a\"b", ",", limits)).toEqual({ kind: "ok", rows: [["a\"b"]] })
    expect(parseDelimited("\"open", ",", limits)).toEqual({ kind: "ok", rows: [["\"open"]] })
    expect(parseDelimited("a,\"b\nc,d", ",")).toEqual({ kind: "ok", rows: [["a", "\"b"], ["c", "d"]] })
    expect(parseDelimited("\"ab\"c,d", ",")).toEqual({ kind: "ok", rows: [["abc", "d"]] })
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

describe("table read", () => {
  it("ends records on CRLF, LF and CR alike and keeps cells untrimmed", () => {
    expect(readTable("a, b\r\nc,d\re,f\ng,h", ",", { rows: 10, columns: 10 })).toEqual({
      rows: [["a", " b"], ["c", "d"], ["e", "f"], ["g", "h"]],
      cut: 0
    })
  })

  it("cuts rows and columns past the caps and counts the filled cells it drops", () => {
    expect(readTable("a,b,c\nd,,f\ng,h,i\nj,k,", ",", { rows: 2, columns: 2 })).toEqual({ rows: [["a", "b"], ["d", ""]], cut: 7 })
  })

  it("drops blank trailing rows and columns and pads ragged rows", () => {
    expect(readTable("a,,\nb\n,,\n\n", ",", { rows: 10, columns: 10 })).toEqual({ rows: [["a"], ["b"]], cut: 0 })
    expect(readTable("a\nb,c", ",", { rows: 10, columns: 10 }).rows).toEqual([["a", ""], ["b", "c"]])
  })
})

describe("CSV file", () => {
  it("writes a BOM, CRLF line ends and formula guards", () => {
    expect(csvFile([["name", "note"], ["=x", "a,b"]])).toBe("\ufeffname,note\r\n'=x,\"a,b\"\r\n")
  })
})
