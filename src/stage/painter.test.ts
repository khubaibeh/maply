import { describe, expect, it } from "vitest"
import { planSet } from "./painter.ts"
import { TileCache, visibleRange } from "./tiles.ts"

const view = { x: 0, y: 0, zoom: 1 }
const place = { view, k: 1, ox: 0, oy: 0 }
const backdrop = { revision: 3, x: 0, y: 0, scale: 0.1, bitmap: { width: 100, height: 100 } }

describe("planSet", () => {
  it("fills gaps in the full scene from the overview", () => {
    const plan = planSet(new TileCache(), backdrop, visibleRange(view, 800, 600, 1), 0, 3, place)
    expect(plan.gaps).toBe(0)
    expect(plan.ops.some((op) => op.kind === "backdrop")).toBe(true)
  })

  it("never fills a lifted set from the overview, which still holds the selection", () => {
    const plan = planSet(new TileCache(), backdrop, visibleRange(view, 800, 600, 1), 4, 3, place)
    expect(plan.gaps).toBeGreaterThan(0)
    expect(plan.ops.some((op) => op.kind === "backdrop")).toBe(false)
  })
})
