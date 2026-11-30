import { describe, expect, it } from "vitest"
import { pillSpot, pillText } from "./overlay.ts"

describe("size pill", () => {
  it("shows whole units", () => {
    expect(pillText("size", { x: 0, y: 0, width: 120.4, height: 79.6 })).toBe("120 × 80")
    expect(pillText("move", { x: 10.6, y: -3.2, width: 1, height: 1 })).toBe("11, -3")
  })

  it("sits under the box when there is room", () => {
    expect(pillSpot("120 × 80", { left: 100, top: 100, right: 220, bottom: 180 }, 800, 600)).toEqual({ x: 160, y: 188 })
  })

  it("flips above the box near the bottom", () => {
    const spot = pillSpot("120 × 80", { left: 100, top: 500, right: 220, bottom: 590 }, 800, 600)
    expect(spot.y).toBe(472)
  })

  it("stays inside the stage on every side", () => {
    const text = "1200, 400"
    const half = (text.length * 6.7 + 14) / 2
    expect(pillSpot(text, { left: -300, top: -200, right: -250, bottom: -150 }, 800, 600)).toEqual({ x: 4 + half, y: 4 })
    const far = pillSpot(text, { left: 900, top: 700, right: 950, bottom: 900 }, 800, 600)
    expect(far).toEqual({ x: 800 - 4 - half, y: 600 - 4 - 20 })
  })
})
