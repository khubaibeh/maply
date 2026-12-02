import { describe, expect, it } from "vitest"
import { mappingCsv, mappingFileName, namesCsv } from "./csvExport.ts"

describe("CSV export", () => {
  it("writes the mapping with status and holder names, a BOM, CRLF and formula guards", () => {
    const grid = { headers: ["name", "note"], rows: [["door_1", "=1+1"], ["wall", "a,b"], ["gate", "-5"]] }
    const holders: Record<string, ReadonlyArray<string>> = { door_1: ["door_1"], wall: ["wall", "wall"] }
    const text = mappingCsv(grid, {
      status: (key) => (holders[key]?.length ?? 0) === 0 ? "missing" : holders[key]!.length === 1 ? "bound" : "conflict",
      holders: (key) => holders[key] ?? []
    })
    expect(text).toBe("﻿name,note,Status,Elements\r\ndoor_1,'=1+1,Bound,door_1\r\nwall,\"a,b\",Conflict,wall;wall\r\ngate,'-5,Missing,\r\n")
  })

  it("writes one name column", () => {
    expect(namesCsv(["a", "@b"])).toBe("﻿name\r\na\r\n'@b\r\n")
  })

  it("names the mapping file after the project", () => {
    expect(mappingFileName("Floor plan")).toBe("Floor_plan-names.csv")
  })
})
