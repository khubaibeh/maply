import { describe, expect, it } from "vitest"
import { turnShift } from "./bounds.ts"
import {
  skews,
  transformElement,
  turnElement
} from "./geometry.ts"
import type { Affine, PathElement, RectElement } from "./model.ts"
import { PathBuilder } from "./path/path.ts"
import { repairModes } from "./path/pathRepair.ts"
import { normalizeAngle, turnAbout } from "./rotation.ts"

const base = { name: "a", orderKey: "a0", locked: false, visible: true }

const rect = (rotation?: number, over: Partial<RectElement> = {}): RectElement => ({
  ...base,
  id: "r",
  type: "rect",
  x: 100,
  y: 100,
  width: 100,
  height: 40,
  fill: "#000000",
  stroke: "none",
  strokeWidth: 1,
  bindable: true,
  ...(rotation === undefined ? {} : { rotation }),
  ...over
})

const scale = (sx: number, sy: number, ox = 0, oy = 0): Affine => ({ a: sx, b: 0, c: 0, d: sy, e: ox - ox * sx, f: oy - oy * sy })

describe("angle values", () => {
  it("keeps angles in (-180, 180], rounds to 0.01 and snaps near the exact quarters", () => {
    expect(normalizeAngle(370)).toBe(10)
    expect(normalizeAngle(-180)).toBe(180)
    expect(normalizeAngle(540)).toBe(180)
    expect(normalizeAngle(-190)).toBe(170)
    expect(normalizeAngle(-0)).toBe(0)
    expect(Object.is(normalizeAngle(-0.001), 0)).toBe(true)
    expect(normalizeAngle(89.996)).toBe(90)
    expect(normalizeAngle(12.3456)).toBe(12.35)
    expect(normalizeAngle(Number.NaN)).toBe(0)
  })
})

describe("transforms", () => {
  it("composes a turn, a scale and a move through one matrix", () => {
    const m: Affine = { ...turnAbout(30, 0, 0), e: 7, f: 9 }
    const scaled: Affine = { a: m.a * 2, b: m.b * 2, c: m.c * 2, d: m.d * 2, e: m.e, f: m.f }
    const out = transformElement(rect(15), scaled) as RectElement
    expect(out.rotation).toBe(45)
    expect(out.width).toBeCloseTo(200, 9)
    expect(out.height).toBeCloseTo(80, 9)
    const centre = { x: scaled.a * 150 + scaled.c * 120 + scaled.e, y: scaled.b * 150 + scaled.d * 120 + scaled.f }
    expect(out.x + out.width / 2).toBeCloseTo(centre.x, 9)
    expect(out.y + out.height / 2).toBeCloseTo(centre.y, 9)
  })

  it("refuses a skew of a turned shape and allows it for a path", () => {
    expect(skews(rect(30), scale(2, 1))).toBe(true)
    expect(skews(rect(90), scale(2, 1))).toBe(false)
    expect(skews(rect(), scale(2, 1))).toBe(false)
    expect(() => transformElement(rect(30), scale(2, 1))).toThrow()
    const path: PathElement = { ...base, id: "p", type: "path", x: 0, y: 0, path: new PathBuilder().moveTo(0, 0).lineTo(10, 0).build(), closed: false, fill: "none", stroke: "#000000", strokeWidth: 1, bindable: true }
    const baked = transformElement(path, turnAbout(90, 0, 0)) as PathElement
    expect(baked.path.pointAt(1, 0)).toEqual({ x: 0, y: 10 })
  })
})

describe("canvas limits for a turn", () => {
  const canvas = { x: 0, y: 0, width: 400, height: 400 }

  it("refuses a turn that no shift can fit", () => {
    const wide = rect(undefined, { x: 0, y: 0, width: 400, height: 300 })
    expect(turnShift([wide], [turnElement(wide, 45, 200, 150)], canvas)).toBe(null)
    expect(turnShift([wide], [turnElement(wide, 180, 200, 150)], canvas)).toEqual({ dx: 0, dy: 0 })
  })
})

describe("baked path turns", () => {
  it("keeps smooth and symmetric knots inside their allowance after 360 turns of 1", () => {
    let path: PathElement = {
      ...base,
      id: "p",
      type: "path",
      x: 13.7,
      y: -4.1,
      path: new PathBuilder()
        .moveTo(0, 0)
        .cubicTo(10, -10, 30, -10, 40, 0, "smooth")
        .cubicTo(50, 10, 70, 10, 80, 0, "symmetric")
        .cubicTo(90, -10, 110, -10, 120, 0)
        .build(),
      closed: false,
      fill: "none",
      stroke: "#000000",
      strokeWidth: 1,
      bindable: true
    }
    for (let i = 0; i < 360; i++) path = turnElement(path, 1, 73.3, 21.9) as PathElement
    expect(repairModes(path.path).repaired).toBe(0)
    expect(path.x).toBeCloseTo(13.7, 6)
    expect(path.path.pointAt(3, 2).x).toBeCloseTo(120, 6)
  })
})
