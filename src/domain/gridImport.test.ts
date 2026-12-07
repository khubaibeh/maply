import { describe, expect, it } from "vitest"
import { mergeGrid } from "./gridImport.ts"

describe("merge by key", () => {
  const current = { headers: ["name", "Floor", "note"], rows: [["door_1", "1", "keep"], ["wall", "2", "w"], ["", "x", ""]] }

  it("matches headers by trimmed text in any case, appends new headers and keeps other cells", () => {
    const incoming = { headers: ["name", " floor ", "area"], rows: [["wall", "3", "9"], ["gate", "4", "1"]] }
    expect(mergeGrid(current, incoming)).toEqual({
      grid: {
        headers: ["name", "Floor", "note", "area"],
        rows: [["door_1", "1", "keep", ""], ["wall", "3", "w", "9"], ["", "x", "", ""], ["gate", "4", "", "1"]]
      },
      updated: 1,
      added: 1,
      newColumns: 1
    })
  })

  it("appends a key that repeats in the import and blank keys", () => {
    const incoming = { headers: ["name", "Floor"], rows: [["wall", "5"], ["wall", "6"], ["", "7"]] }
    const merged = mergeGrid(current, incoming)
    expect(merged.grid.rows).toEqual([["door_1", "1", "keep"], ["wall", "5", "w"], ["", "x", ""], ["wall", "6", ""], ["", "7", ""]])
    expect([merged.updated, merged.added]).toEqual([1, 2])
  })
})
