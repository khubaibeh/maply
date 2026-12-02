import { describe, expect, it } from "vitest"
import { clampSpot, inRange, pageRows, rangeOf, stepCursor, typedKey } from "./gridKeys.ts"

const bounds = { rows: 50, cols: 3 }
const at = (row: number, col: number) => ({ active: { row, col }, anchor: { row, col } })

describe("grid keys", () => {
  it("moves one cell with arrows and stays inside the grid", () => {
    expect(stepCursor("ArrowDown", false, false, at(0, 0), bounds)?.active).toEqual({ row: 1, col: 0 })
    expect(stepCursor("ArrowUp", false, false, at(0, 0), bounds)?.active).toEqual({ row: 0, col: 0 })
    expect(stepCursor("ArrowRight", false, false, at(0, 2), bounds)?.active).toEqual({ row: 0, col: 2 })
    expect(stepCursor("ArrowLeft", false, false, at(4, 1), bounds)?.active).toEqual({ row: 4, col: 0 })
  })

  it("jumps to the edges with the mod key, Home and End", () => {
    expect(stepCursor("ArrowDown", false, true, at(3, 1), bounds)?.active).toEqual({ row: 49, col: 1 })
    expect(stepCursor("ArrowLeft", false, true, at(3, 2), bounds)?.active).toEqual({ row: 3, col: 0 })
    expect(stepCursor("Home", false, false, at(3, 2), bounds)?.active).toEqual({ row: 3, col: 0 })
    expect(stepCursor("End", false, true, at(3, 0), bounds)?.active).toEqual({ row: 49, col: 2 })
    expect(stepCursor("PageDown", false, false, at(40, 0), bounds)?.active).toEqual({ row: 49, col: 0 })
    expect(stepCursor("PageUp", false, false, at(30, 0), bounds)?.active).toEqual({ row: 30 - pageRows, col: 0 })
  })

  it("grows a range with Shift and keeps the anchor", () => {
    const moved = stepCursor("ArrowDown", true, false, stepCursor("ArrowRight", true, false, at(2, 0), bounds)!, bounds)!
    expect(moved).toEqual({ active: { row: 3, col: 1 }, anchor: { row: 2, col: 0 } })
    const range = rangeOf(moved)
    expect(range).toEqual({ rowFrom: 2, rowTo: 3, colFrom: 0, colTo: 1 })
    expect(inRange(range, 3, 1)).toBe(true)
    expect(inRange(range, 4, 1)).toBe(false)
  })

  it("wraps Tab to the next row and Shift+Tab to the row before", () => {
    expect(stepCursor("Tab", false, false, at(0, 2), bounds)?.active).toEqual({ row: 1, col: 0 })
    expect(stepCursor("Tab", true, false, at(1, 0), bounds)?.active).toEqual({ row: 0, col: 2 })
    expect(stepCursor("Tab", false, false, at(49, 2), bounds)?.active).toEqual({ row: 49, col: 2 })
    expect(stepCursor("Tab", true, false, { active: { row: 3, col: 1 }, anchor: { row: 0, col: 0 } }, bounds)).toEqual(at(3, 0))
  })

  it("ignores other keys and spots outside an empty grid", () => {
    expect(stepCursor("x", false, false, at(0, 0), bounds)).toBeNull()
    expect(clampSpot({ row: 5, col: 5 }, { rows: 0, cols: 1 })).toEqual({ row: 0, col: 0 })
    expect(typedKey("a", false, false)).toBe(true)
    expect(typedKey("é", false, false)).toBe(true)
    expect(typedKey("a", true, false)).toBe(false)
    expect(typedKey("Enter", false, false)).toBe(false)
  })
})
