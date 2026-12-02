import { describe, expect, it } from "vitest"
import { cropLocal, cropOf, cropPlaced, fullRect, grabAt, panCrop, resizeCrop } from "./cropper.ts"
import { turnElement } from "../../domain/geometry.ts"
import type { RectElement } from "../../domain/model.ts"
import { turnPoint } from "../../domain/rotation.ts"

const rectOf = (box: { x: number; y: number; width: number; height: number }): RectElement => ({
  id: "r",
  orderKey: "a0",
  type: "rect",
  name: "r",
  locked: false,
  visible: true,
  ...box,
  fill: "#000000",
  stroke: "none",
  strokeWidth: 0,
  bindable: true
})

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

describe("crop on a turned image", () => {
  const image = { x: 1000, y: 1000, width: 200, height: 100 }
  const crop = { x: 0.25, y: 0, width: 0.5, height: 1 }

  const fullCorner = (box: typeof image, angle: number, cropped: typeof crop) => {
    const full = fullRect(box, cropped)
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    return turnPoint(angle, centre.x, centre.y, full.x, full.y)
  }

  it("moves the edge under the pointer and keeps the image still", () => {
    const turned = turnElement(rectOf(image), 90, 1100, 1050) as { x: number; y: number; width: number; height: number; rotation: number }
    const box = { x: turned.x, y: turned.y, width: turned.width, height: turned.height }
    const frame = { angle: turned.rotation, centre: { x: box.x + box.width / 2, y: box.y + box.height / 2 } }
    const start = { box, full: fullRect(box, crop) }
    const eastMid = turnPoint(90, frame.centre.x, frame.centre.y, box.x + box.width, box.y + box.height / 2)
    const from = cropLocal(frame, eastMid)
    const to = cropLocal(frame, { x: eastMid.x, y: eastMid.y - 20 })
    const next = resizeCrop(start, "e", to.x - from.x, to.y - from.y)
    expect(next.box.width).toBe(box.width - 20)
    const placed = cropPlaced(frame, next.box)
    const cropped = cropOf(next)
    const edge = turnPoint(90, placed.x + placed.width / 2, placed.y + placed.height / 2, placed.x + placed.width, placed.y + placed.height / 2)
    expect(edge.y).toBeCloseTo(eastMid.y - 20, 9)
    const before = fullCorner(box, 90, crop)
    const after = fullCorner(placed, 90, cropped)
    expect(after.x).toBeCloseTo(before.x, 9)
    expect(after.y).toBeCloseTo(before.y, 9)
    const reopened = fullRect(placed, cropped)
    expect(cropOf({ box: placed, full: reopened }).width).toBeCloseTo(cropped.width, 12)
  })
})
