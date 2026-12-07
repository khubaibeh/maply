import { describe, expect, it } from "vitest"
import { encodeCell, encodeRows, parseDelimited } from "./delimited.ts"

describe("delimited text", () => {
  it("reads quotes, doubled quotes, line breaks in cells, a BOM and ragged rows", () => {
    expect(parseDelimited("﻿name,label\r\n\"a,1\",\"say \"\"hi\"\"\"\n\"two\r\nlines\"\nlast", ",")).toEqual({
      kind: "ok",
      rows: [["name", "label"], ["a,1", "say \"hi\""], ["two\nlines", ""], ["last", ""]]
    })
    expect(parseDelimited("a,b\n", ",")).toEqual({ kind: "ok", rows: [["a", "b"]] })
    expect(parseDelimited("", ",")).toEqual({ kind: "ok", rows: [] })
    expect(parseDelimited("a,\"\"", ",")).toEqual({ kind: "ok", rows: [["a", ""]] })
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
})
