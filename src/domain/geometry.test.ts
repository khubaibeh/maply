import { describe, expect, it } from "vitest"
import { makeElements } from "./demo.ts"
import { hitElement, paintBounds, paintPad, pickPath, resizeMember, roundElement, scaleProblem, shapeRect, transformElement } from "./geometry.ts"
import type { Affine, Element, PathElement } from "./model.ts"
import { chunkSegments, PathBuilder, PathData } from "./path/path.ts"

const base = { id: "a", name: "a", orderKey: "a0", locked: false, visible: true }

const rect: Element = { ...base, type: "rect", x: 10, y: 10, width: 30, height: 20, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }
const circle: Element = { ...base, type: "circle", cx: 50, cy: 50, r: 10, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }
const text: Element = { ...base, type: "text", x: 100, y: 100, width: 60, height: 30, text: "Hi", fontSize: 24, fill: "#000000", bindable: false }

const scale = (k: number, ox: number, oy: number): Affine => ({ a: k, b: 0, c: 0, d: k, e: ox - ox * k, f: oy - oy * k })

const whole = (values: ReadonlyArray<number>) => values.every((value) => Number.isInteger(value))

describe("group resize", () => {
  it("rounds the edges of every member", () => {
    const m = scale(1.137, 3, 7)
    const out = resizeMember(rect, m, true)
    if (out.type !== "rect") throw new Error("type")
    expect(whole([out.x, out.y, out.width, out.height])).toBe(true)
    expect(out.x + out.width).toBe(Math.round(m.a * (10 + 30) + m.e))
  })

  it("rounds the centre and radius of a circle", () => {
    const out = resizeMember(circle, scale(1.37, 0, 0), true)
    if (out.type !== "circle") throw new Error("type")
    expect(whole([out.cx, out.cy, out.r])).toBe(true)
  })

  it("moves a text in a group and keeps its size and font", () => {
    const out = resizeMember(text, scale(2, 0, 0), true)
    if (out.type !== "text") throw new Error("type")
    expect({ width: out.width, height: out.height, fontSize: out.fontSize }).toEqual({ width: 60, height: 30, fontSize: 24 })
    expect({ x: out.x, y: out.y }).toEqual({ x: 230, y: 215 })
  })

  it("resizes the box of a text on its own", () => {
    const out = resizeMember(text, scale(2, 100, 100), false)
    if (out.type !== "text") throw new Error("type")
    expect({ width: out.width, height: out.height }).toEqual({ width: 120, height: 60 })
  })

  it("keeps a collapsed box at one unit", () => {
    const out = roundElement({ ...base, type: "rect", x: 0.2, y: 0.2, width: 0.1, height: 0.1, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true })
    if (out.type !== "rect") throw new Error("type")
    expect({ width: out.width, height: out.height }).toEqual({ width: 1, height: 1 })
  })
})

const pathOf = (path: PathData, extra: Partial<PathElement> = {}): PathElement => ({
  ...base,
  type: "path",
  x: 0,
  y: 0,
  path,
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  bindable: true,
  ...extra
})

describe("path bounds", () => {
  it("uses the curve extrema and not the control hull", () => {
    const element = pathOf(new PathBuilder().moveTo(0, 0).cubicTo(0, -100, 100, -100, 100, 0).build())
    const rect = shapeRect(element)
    expect(rect.y).toBeCloseTo(-75, 9)
    expect(rect.height).toBeCloseTo(75, 9)
  })

  it("keeps tight bounds when a contour crosses a chunk seam", () => {
    const builder = new PathBuilder().moveTo(0, 0)
    for (let i = 1; i < chunkSegments; i++) builder.lineTo(i * 0.001, 0)
    builder.cubicTo(1, -100, 2, -100, 3, 0)
    const path = builder.build()
    expect(path.chunks.length).toBe(2)
    const rect = shapeRect(pathOf(path))
    expect(rect.y).toBeCloseTo(-75, 6)
  })

  it("adds nothing for a move-only contour", () => {
    const path = new PathBuilder().moveTo(500, 500).moveTo(0, 0).lineTo(10, 10).build()
    expect(shapeRect(pathOf(path))).toEqual({ x: 0, y: 0, width: 10, height: 10 })
  })

  it("uses the anchor box when no span exists", () => {
    const path = new PathBuilder().moveTo(5, 5).moveTo(15, 25).build()
    expect(shapeRect(pathOf(path))).toEqual({ x: 5, y: 5, width: 10, height: 20 })
  })
})

describe("path picks", () => {
  const square = (size: number, x = 0, y = 0) => [x, y, x + size, y, x + size, y + size, x, y + size] as const
  const ring = () => {
    const builder = new PathBuilder()
    for (const [x0, y0, x1, y1, x2, y2, x3, y3] of [square(100), square(40, 30, 30)]) {
      builder.moveTo(x0, y0).lineTo(x1, y1).lineTo(x2, y2).lineTo(x3, y3).close()
    }
    return builder.build()
  }

  it("leaves an even-odd hole empty", () => {
    const element = pathOf(ring(), { fill: "#ff0000", stroke: "none" })
    expect(hitElement(element, 10, 10, 1)).toBe(true)
    expect(hitElement(element, 50, 50, 1)).toBe(false)
  })

  it("hits inside an open filled path, as it paints", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).build()
    const element = pathOf(path, { fill: "#ff0000", stroke: "none" })
    expect(hitElement(element, 80, 20, 1)).toBe(true)
  })

  it("has no phantom closing stroke on an open path", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).build()
    expect(hitElement(pathOf(path), 50, 50, 1)).toBe(false)
    expect(hitElement(pathOf(path), 50, 1, 1)).toBe(true)
  })

  it("reaches the tolerance outside a thick painted edge", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(100, 0).build()
    const element = pathOf(path, { strokeWidth: 20 })
    expect(hitElement(element, 50, 13.5, 4)).toBe(true)
    expect(hitElement(element, 50, 14.5, 4)).toBe(false)
  })

  it("never hits a path with no paint", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(100, 0).build()
    expect(hitElement(pathOf(path, { stroke: "none" }), 50, 0, 4)).toBe(false)
    expect(hitElement(pathOf(path, { strokeWidth: 0 }), 50, 0, 4)).toBe(false)
  })

  it("refines a long curve at zoom 64", () => {
    const path = new PathBuilder().moveTo(0, 0).cubicTo(0, -4000, 4000, -4000, 4000, 0).build()
    const element = pathOf(path, { strokeWidth: 0.01 })
    const tolerance = 4 / 64
    expect(hitElement(element, 2000, -3000 + 0.05, tolerance)).toBe(true)
    expect(hitElement(element, 2000, -3000 + 0.2, tolerance)).toBe(false)
  })

  it("fills inside a curved closed shape", () => {
    const k = 0.5522847498 * 50
    const path = new PathBuilder()
      .moveTo(50, 0)
      .cubicTo(50 + k, 0, 100, 50 - k, 100, 50)
      .cubicTo(100, 50 + k, 50 + k, 100, 50, 100)
      .cubicTo(50 - k, 100, 0, 50 + k, 0, 50)
      .cubicTo(0, 50 - k, 50 - k, 0, 50, 0)
      .close()
      .build()
    const element = pathOf(path, { fill: "#00ff00", stroke: "none", closed: true })
    expect(hitElement(element, 50, 50, 1)).toBe(true)
    expect(hitElement(element, 3, 3, 1)).toBe(false)
  })

  it("reports unresolved when the budget runs out", () => {
    const path = new PathBuilder().moveTo(0, 0).cubicTo(0, -100, 100, -100, 100, 0).build()
    expect(pickPath(pathOf(path), 50, -70, 0.001, 1)).toBe("unresolved")
  })
})

describe("transform", () => {
  const path = new PathBuilder().moveTo(0, 0).cubicTo(10, -20, 40, -20, 50, 0).build()

  it("reflects and keeps contour order", () => {
    const element = pathOf(path, { x: 10, y: 10 })
    const out = transformElement(element, { a: -1, b: 0, c: 0, d: 1, e: 100, f: 0 }) as PathElement
    expect(out.path.count).toBe(path.count)
    expect(shapeRect(out).x).toBeCloseTo(100 - 60, 9)
  })

  it("rejects a zero axis, near-singular scale and shear", () => {
    expect(scaleProblem({ a: 0, b: 0, c: 0, d: 1, e: 0, f: 0 }, true)).toBe("zero-axis")
    expect(scaleProblem({ a: 1e-12, b: 0, c: 0, d: 1, e: 0, f: 0 }, true)).toBe("singular")
    expect(scaleProblem({ a: 1, b: 0.2, c: 0, d: 1, e: 0, f: 0 }, true)).toBe("shear")
    expect(scaleProblem({ a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 }, false)).toBe("reflection")
    expect(() => transformElement(pathOf(path), { a: 1, b: 0.2, c: 0, d: 1, e: 0, f: 0 })).not.toThrow()
    expect(() => transformElement(rect, { a: 1, b: 0.2, c: 0, d: 1, e: 0, f: 0 })).toThrow()
  })

  it("keeps the fixed edge for a fractional negative origin", () => {
    const element = pathOf(path, { x: -12.37, y: -3.5 })
    const before = shapeRect(element)
    const m = scale(1.7, before.x, before.y)
    const out = resizeMember(element, m, false)
    const after = shapeRect(out)
    expect(after.x).toBeCloseTo(before.x, 12)
    expect(after.y).toBeCloseTo(before.y, 12)
    expect(after.width).toBeCloseTo(before.width * 1.7, 9)
  })
})

describe("paint pad", () => {
  it("covers each paint box from the shape box, turned or not", () => {
    const angles = [undefined, 30, 45, 90, 137.5, 200, 315]
    const elements = makeElements(600, 41).map((element, i): Element => {
      const rotation = angles[i % angles.length]
      if (rotation === undefined || element.type === "circle" || element.type === "path") return element
      return { ...element, rotation }
    })
    const thick: Element = { ...rect, stroke: "#000000", strokeWidth: 9, rotation: 45 } as Element
    const box = new Float64Array(4)
    for (const element of [...elements, thick]) {
      paintBounds(element, box, 0)
      const r = shapeRect(element)
      const pad = paintPad(element) + 1e-9
      expect(box[0]).toBeGreaterThanOrEqual(r.x - pad)
      expect(box[1]).toBeGreaterThanOrEqual(r.y - pad)
      expect(box[2]).toBeLessThanOrEqual(r.x + r.width + pad)
      expect(box[3]).toBeLessThanOrEqual(r.y + r.height + pad)
    }
  })
})
