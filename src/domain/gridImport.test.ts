import { describe, expect, it } from "vitest"
import { guessHeader, guessKeyColumn, importStats, incomingGrid, mergeGrid } from "./gridImport.ts"

const names = new Set(["door_1", "door_2", "wall"])
const isName = (key: string) => names.has(key)

describe("header guess", () => {
  it("is on for a header word in any case", () => {
    expect(guessHeader([["Room", "ID"], ["door_1", "1"]])).toBe(true)
    expect(guessHeader([[" Label "], ["x"]])).toBe(true)
  })

  it("is on for text over a numeric column", () => {
    expect(guessHeader([["room", "area"], ["a", "12.5"], ["b", "3,25"], ["c", ""]])).toBe(true)
  })

  it("is off for plain data rows", () => {
    expect(guessHeader([["door_1", "Front"], ["door_2", "Back"]])).toBe(false)
    expect(guessHeader([["10", "20"], ["30", "40"]])).toBe(false)
    expect(guessHeader([["only"]])).toBe(false)
    expect(guessHeader([])).toBe(false)
  })
})

describe("key column guess", () => {
  it("takes a header word first, in word order", () => {
    expect(guessKeyColumn([["label", "code"], ["a", "door_1"]], true, isName)).toBe(1)
    expect(guessKeyColumn([["id", "Name"], ["1", "a"]], true, isName)).toBe(1)
    expect(guessKeyColumn([["floor", "Code"], ["a", "b"]], true, isName)).toBe(1)
  })

  it("else takes the column with the most element names", () => {
    expect(guessKeyColumn([["x", "door_1"], ["y", " wall "], ["door_2", "z"]], false, isName)).toBe(1)
  })

  it("else takes column 0", () => {
    expect(guessKeyColumn([["a", "b"], ["c", "d"]], false, isName)).toBe(0)
  })
})

describe("incoming grid", () => {
  it("moves the key column first and cleans keys", () => {
    expect(incomingGrid([["floor", "code"], ["1", " door_1 "], ["2", "wall"]], true, 1)).toEqual({
      headers: ["code", "floor"],
      rows: [["door_1", "1"], ["wall", "2"]]
    })
  })

  it("names columns when there is no header row", () => {
    expect(incomingGrid([["1", "door_1", "x"]], false, 1)).toEqual({ headers: ["name", "column_2", "column_3"], rows: [["door_1", "1", "x"]] })
    expect(incomingGrid([["a", ""]], true, 0)).toEqual({ headers: ["a", "column_2"], rows: [] })
  })
})

describe("import stats", () => {
  it("counts matches, duplicates, blanks and key errors", () => {
    const grid = { headers: ["name"], rows: [["door_1"], ["door_1"], [""], ["bad key"], ["wall"], ["mappd-x"]] }
    expect(importStats(grid, isName)).toEqual({ rows: 6, matched: 3, duplicates: 2, blank: 1, keyErrors: 2 })
  })
})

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
