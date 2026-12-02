import { describe, expect, it } from "vitest"
import type { RectElement } from "../../domain/model.ts"
import { angleText, pillSpot, pillText, shapeOutline } from "./overlay.ts"

describe("size pill", () => {
  it("shows whole units", () => {
    expect(pillText("size", { x: 0, y: 0, width: 120.4, height: 79.6 })).toBe("120 × 80")
    expect(pillText("move", { x: 10.6, y: -3.2, width: 1, height: 1 })).toBe("11, -3")
  })

  it("shows the angle during a turn", () => {
    expect(angleText(45)).toBe("45°")
    expect(angleText(-12.5)).toBe("-12.5°")
    expect(angleText(-0)).toBe("0°")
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

describe("outlines", () => {
  const box: RectElement = {
    id: "r",
    orderKey: "a0",
    type: "rect",
    name: "r",
    locked: false,
    visible: true,
    x: 10,
    y: 20,
    width: 40,
    height: 20,
    fill: "#000000",
    stroke: "none",
    strokeWidth: 0,
    bindable: true
  }

  it("draws the plain box for an unturned shape", () => {
    expect(shapeOutline(box, { x: 0, y: 0, zoom: 1 })).toBe("M10 20h40v20h-40Z")
  })

  it("draws the turned corners in screen space", () => {
    expect(shapeOutline({ ...box, rotation: 90 }, { x: 10, y: 0, zoom: 2 })).toBe("M60 20L60 100L20 100L20 20Z")
  })
})
