import { describe, expect, it } from "vitest"
import { canvasCursor, turnCursor } from "./cursors.ts"

describe("turn cursors", () => {
  it("picks the corner the pointer sits at around the pivot", () => {
    expect(turnCursor(-5, -5)).toBe(canvasCursor.turnNw)
    expect(turnCursor(5, -5)).toBe(canvasCursor.turnNe)
    expect(turnCursor(-5, 5)).toBe(canvasCursor.turnSw)
    expect(turnCursor(5, 5)).toBe(canvasCursor.turnSe)
  })

  it("draws four different arrows", () => {
    const all = [canvasCursor.turnNw, canvasCursor.turnNe, canvasCursor.turnSw, canvasCursor.turnSe]
    expect(new Set(all).size).toBe(4)
    for (const cursor of all) expect(cursor).toContain("alias")
  })
})
