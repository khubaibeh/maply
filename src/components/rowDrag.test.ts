import { describe, expect, it } from "vitest"
import { dropSpot, edgeSpeed, movingRule, scrollEdge, scrollStep } from "./rowDrag.ts"

const rows = [
  { index: 4, id: "e", top: 100, bottom: 128 },
  { index: 5, id: "f", top: 128, bottom: 156 },
  { index: 6, id: null, top: 156, bottom: 184 },
  { index: 7, id: "h", top: 184, bottom: 212 }
]

describe("drop spot", () => {
  it("puts the line above the row when the pointer sits in its top half", () => {
    expect(dropSpot(rows, 130)).toEqual({ y: 128, target: "f", side: "above" })
  })

  it("puts the line below the row when the pointer sits in its bottom half", () => {
    expect(dropSpot(rows, 150)).toEqual({ y: 156, target: "f", side: "below" })
  })

  it("clamps to the first and last rows", () => {
    expect(dropSpot(rows, 0)).toEqual({ y: 100, target: "e", side: "above" })
    expect(dropSpot(rows, 900)).toEqual({ y: 212, target: "h", side: "below" })
  })

  it("skips rows still loading", () => {
    expect(dropSpot(rows, 175)).toEqual({ y: 184, target: "h", side: "above" })
    expect(dropSpot([{ index: 0, id: null, top: 0, bottom: 28 }], 4)).toBeNull()
    expect(dropSpot([], 4)).toBeNull()
  })
})

describe("edge speed", () => {
  it("scrolls faster closer to an edge and not in the middle", () => {
    expect(edgeSpeed(200, 0, 400)).toBe(0)
    expect(edgeSpeed(0, 0, 400)).toBe(-scrollStep)
    expect(edgeSpeed(400, 0, 400)).toBe(scrollStep)
    expect(edgeSpeed(scrollEdge / 2, 0, 400)).toBe(-scrollStep / 2)
  })
})

describe("moving rows", () => {
  it("dims every selected row for a group and only the pressed row otherwise", () => {
    globalThis.CSS ??= { escape: (value: string) => value } as typeof CSS
    expect(movingRule("e1", true)).toBe(".row-dragging li.row.selected { opacity: 0.45; }")
    expect(movingRule("e1", false)).toBe(".row-dragging li.row[data-id=\"e1\"] { opacity: 0.45; }")
  })
})
