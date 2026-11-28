import { describe, expect, it } from "vitest"
import { cropOf, fullRect, grabAt, panCrop, resizeCrop } from "./cropper.ts"

const box = { x: 100, y: 50, width: 200, height: 100 }
const whole = { x: 0, y: 0, width: 1, height: 1 }

describe("crop math", () => {
  it("finds the full image behind a cropped box", () => {
    const full = fullRect(box, { x: 0.25, y: 0.5, width: 0.5, height: 0.5 })
    expect(full).toEqual({ x: 0, y: -50, width: 400, height: 200 })
    expect(cropOf({ box, full })).toEqual({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 })
  })

  it("crops from an edge and keeps the image still", () => {
    const start = { box, full: fullRect(box, whole) }
    const next = resizeCrop(start, "w", 40.4, 0)
    expect(next.box).toEqual({ x: 140, y: 50, width: 160, height: 100 })
    expect(next.full).toEqual(start.full)
    expect(cropOf(next)).toEqual({ x: 0.2, y: 0, width: 0.8, height: 1 })
  })

  it("stops at the image edge and at the least size", () => {
    const start = { box, full: fullRect(box, whole) }
    expect(resizeCrop(start, "se", 90, 90).box).toEqual(box)
    expect(resizeCrop(start, "e", -500, 0).box.width).toBe(4)
  })

  it("pans the image inside a fixed window", () => {
    const start = { box: { x: 140, y: 50, width: 160, height: 100 }, full: fullRect(box, whole) }
    const left = panCrop(start, 25, 0)
    expect(left.full.x).toBe(125)
    expect(left.box).toEqual(start.box)
    expect(panCrop(start, 100, 0).full.x).toBe(140)
    expect(panCrop(start, -100, 0).full.x).toBe(100)
  })

  it("grabs corners, edges and the inside", () => {
    const view = { x: 0, y: 0, zoom: 1 }
    expect(grabAt(box, view, 101, 52)).toBe("nw")
    expect(grabAt(box, view, 200, 148)).toBe("s")
    expect(grabAt(box, view, 298, 100)).toBe("e")
    expect(grabAt(box, view, 200, 100)).toBe("pan")
    expect(grabAt(box, view, 20, 20)).toBe(null)
  })
})
