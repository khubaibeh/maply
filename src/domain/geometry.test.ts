import { describe, expect, it } from "vitest"
import { hitElement, pickBudget, scaleProblem, shapeRect, transformElement } from "./geometry.ts"
import type { Element, PathElement } from "./model.ts"
import { chunkSegments, PathBuilder, PathData } from "./path/path.ts"

const base = { id: "a", name: "a", orderKey: "a0", locked: false, visible: true }

const rect: Element = { ...base, type: "rect", x: 10, y: 10, width: 30, height: 20, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }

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
})

describe("transform", () => {
  const path = new PathBuilder().moveTo(0, 0).cubicTo(10, -20, 40, -20, 50, 0).build()

  it("rejects a zero axis, near-singular scale and shear", () => {
    expect(scaleProblem({ a: 0, b: 0, c: 0, d: 1, e: 0, f: 0 }, true)).toBe("zero-axis")
    expect(scaleProblem({ a: 1e-12, b: 0, c: 0, d: 1, e: 0, f: 0 }, true)).toBe("singular")
    expect(scaleProblem({ a: 1, b: 0.2, c: 0, d: 1, e: 0, f: 0 }, true)).toBe("shear")
    expect(scaleProblem({ a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 }, false)).toBe("reflection")
    expect(() => transformElement(pathOf(path), { a: 1, b: 0.2, c: 0, d: 1, e: 0, f: 0 })).not.toThrow()
    expect(() => transformElement(rect, { a: 1, b: 0.2, c: 0, d: 1, e: 0, f: 0 })).toThrow()
  })
})

describe("path hit", () => {
  it("hits the last curve of a stroked path with more curves than the pick budget", () => {
    const builder = new PathBuilder().moveTo(0, 0)
    const curves = pickBudget + 5000
    for (let i = 0; i < curves; i++) builder.cubicTo(i + 0.3, 1, i + 0.6, 1, i + 1, 0)
    const element = pathOf(builder.build())
    expect(hitElement(element, curves - 0.5, 0.75, 1)).toBe(true)
    expect(hitElement(element, curves - 0.5, 10, 1)).toBe(false)
  })
})
