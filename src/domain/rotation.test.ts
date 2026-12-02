import { describe, expect, it } from "vitest"
import { confine, turnShift } from "./bounds.ts"
import {
  hitElement,
  paintBounds,
  placeElement,
  resizeMember,
  roundElement,
  scaleProblem,
  shapeRect,
  sizeOf,
  skews,
  transformElement,
  translateElement,
  turnElement
} from "./geometry.ts"
import type { Affine, Element, PathElement, RectElement, TextElement } from "./model.ts"
import { PathBuilder } from "./path/path.ts"
import { repairModes } from "./path/pathRepair.ts"
import { cosSin, normalizeAngle, turnAbout, withRotation } from "./rotation.ts"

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

const text = (rotation?: number): TextElement => ({
  ...base,
  id: "t",
  type: "text",
  x: 0,
  y: 0,
  width: 60,
  height: 20,
  text: "Hi",
  fontSize: 16,
  fill: "#000000",
  bindable: false,
  ...(rotation === undefined ? {} : { rotation })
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

  it("gives exact cos and sin at the quarters", () => {
    expect(cosSin(90)).toEqual([0, 1])
    expect(cosSin(-90)).toEqual([0, -1])
    expect(cosSin(180)).toEqual([-1, 0])
    expect(cosSin(360)).toEqual([1, 0])
  })

  it("never stores a zero angle", () => {
    const turned = withRotation(rect(), 0)
    expect("rotation" in turned).toBe(false)
    expect("rotation" in withRotation(rect(30), 0)).toBe(false)
    expect(withRotation(rect(), 30).rotation).toBe(30)
  })
})

describe("outer box", () => {
  it("matches the plain box at 0 and swaps the sides at 90", () => {
    expect(shapeRect(rect())).toEqual({ x: 100, y: 100, width: 100, height: 40 })
    expect(shapeRect(rect(90))).toEqual({ x: 130, y: 70, width: 40, height: 100 })
    expect(shapeRect(rect(-90))).toEqual({ x: 130, y: 70, width: 40, height: 100 })
    expect(shapeRect(rect(180))).toEqual({ x: 100, y: 100, width: 100, height: 40 })
    expect(sizeOf(rect(90))).toEqual({ width: 40, height: 100 })
  })

  it("grows to hold the turned corners at 30 and 45", () => {
    const at30 = shapeRect(rect(30))
    const c = Math.cos(Math.PI / 6)
    const s = Math.sin(Math.PI / 6)
    expect(at30.width).toBeCloseTo(100 * c + 40 * s, 9)
    expect(at30.height).toBeCloseTo(100 * s + 40 * c, 9)
    expect(at30.x + at30.width / 2).toBeCloseTo(150, 9)
    const at45 = shapeRect(rect(45))
    expect(at45.width).toBeCloseTo(140 / Math.SQRT2, 9)
    expect(at45.height).toBeCloseTo(at45.width, 9)
  })

  it("turns the stroke box and the text overhang", () => {
    const out = new Float64Array(4)
    paintBounds(rect(90, { stroke: "#000000", strokeWidth: 10 }), out, 0)
    expect(Array.from(out)).toEqual([125, 65, 175, 175])
    paintBounds(text(90), out, 0)
    expect(Array.from(out).map((value) => Math.round(value * 1000) / 1000)).toEqual([15.2, -24.8, 44.8, 44.8])
  })
})

describe("hit tests", () => {
  it("hits a painted corner outside the plain box and misses an empty outer corner", () => {
    const turned = rect(45, { x: 0, y: 0, width: 100, height: 100 })
    expect(hitElement(turned, 50, -15, 0)).toBe(true)
    expect(hitElement(rect(undefined, { x: 0, y: 0, width: 100, height: 100 }), 50, -15, 0)).toBe(false)
    expect(hitElement(turned, 2, 2, 0)).toBe(false)
    expect(hitElement(turned, 50, 50, 0)).toBe(true)
  })

  it("tests text and image in their own frame", () => {
    const note = text(90)
    expect(hitElement(note, 30, -15, 0)).toBe(true)
    expect(hitElement(note, 5, 5, 0)).toBe(false)
    const image: Element = { ...base, id: "i", type: "image", x: 0, y: 0, width: 60, height: 20, rotation: 90, assetId: null, crop: { x: 0, y: 0, width: 1, height: 1 }, bindable: false }
    expect(hitElement(image, 30, 35, 0)).toBe(true)
    expect(hitElement(image, 55, 5, 0)).toBe(false)
  })
})

describe("transforms", () => {
  it("keeps the angle through a move and a placement", () => {
    expect(translateElement(rect(30), 5, 6)).toMatchObject({ x: 105, y: 106, rotation: 30 })
    expect(placeElement(rect(30), 1, 2)).toMatchObject({ x: 1, y: 2, rotation: 30 })
    expect("rotation" in placeElement(rect(), 1, 2)).toBe(false)
  })

  it("turns about the centre without moving the plain corner", () => {
    const out = turnElement(rect(), 90, 150, 120) as RectElement
    expect(out).toMatchObject({ x: 100, y: 100, width: 100, height: 40, rotation: 90 })
    const twice = turnElement(out, 90, 150, 120) as RectElement
    expect(twice.rotation).toBe(180)
    expect("rotation" in (turnElement(twice, 180, 150, 120) as RectElement)).toBe(false)
  })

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

  it("keeps whole sizes through a turn matrix at 90", () => {
    const out = transformElement(rect(), turnAbout(90, 0, 0)) as RectElement
    expect({ width: out.width, height: out.height, rotation: out.rotation }).toEqual({ width: 100, height: 40, rotation: 90 })
  })

  it("swaps the scale axes of a shape turned by 90", () => {
    const out = transformElement(rect(90), scale(2, 3)) as RectElement
    expect({ width: out.width, height: out.height, rotation: out.rotation }).toEqual({ width: 300, height: 80, rotation: 90 })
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

  it("moves only the centre of a circle", () => {
    const circle: Element = { ...base, id: "c", type: "circle", cx: 10, cy: 0, r: 5, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }
    expect(turnElement(circle, 90, 0, 0)).toMatchObject({ cx: 0, cy: 10, r: 5 })
    expect(transformElement(circle, turnAbout(90, 0, 0))).toMatchObject({ cx: 0, cy: 10, r: 5 })
  })

  it("keeps a turned text upright through a group flip and in a group turn", () => {
    const flipped = resizeMember(text(30), scale(-1, -1, 100, 100), false) as TextElement
    expect(flipped.rotation).toBe(30)
    const grouped = resizeMember(text(30), turnAbout(20, 0, 0), true) as TextElement
    expect(grouped.rotation).toBe(50)
    expect({ width: grouped.width, height: grouped.height }).toEqual({ width: 60, height: 20 })
  })

  it("rounds only the size of a turned shape and keeps quarter turns on whole edges", () => {
    const at30 = roundElement(rect(30, { width: 100.4, height: 39.6 })) as RectElement
    expect({ width: at30.width, height: at30.height }).toEqual({ width: 100, height: 40 })
    expect(at30.x + at30.width / 2).toBeCloseTo(100 + 100.4 / 2, 9)
    const at90 = roundElement(rect(90, { x: 100.3, width: 101 })) as RectElement
    const box = shapeRect(at90)
    expect(Number.isInteger(box.x) && Number.isInteger(box.y)).toBe(true)
  })
})

describe("scale problems", () => {
  it("passes a pure turn and a turn by 180", () => {
    expect(scaleProblem(turnAbout(30, 5, 5), false)).toBe(null)
    expect(scaleProblem(turnAbout(180, 5, 5), false)).toBe(null)
    expect(scaleProblem({ a: -1, b: 0, c: 0, d: -1, e: 0, f: 0 }, false)).toBe(null)
  })

  it("still fails a skew and a true reflection", () => {
    expect(scaleProblem({ a: 1, b: 0, c: 0.5, d: 1, e: 0, f: 0 }, true)).toBe("shear")
    expect(scaleProblem(scale(-1, 1), false)).toBe("reflection")
    expect(scaleProblem(scale(-1, 1), true)).toBe(null)
    expect(scaleProblem(scale(0, 1), true)).toBe("zero-axis")
  })

  it("accepts a scale in the frame of a turned shape", () => {
    const r = turnAbout(30, 0, 0)
    const back = turnAbout(-30, 0, 0)
    const s = scale(2, 1)
    const m: Affine = {
      a: r.a * (s.a * back.a) + r.c * (s.d * back.b),
      b: r.b * (s.a * back.a) + r.d * (s.d * back.b),
      c: r.a * (s.a * back.c) + r.c * (s.d * back.d),
      d: r.b * (s.a * back.c) + r.d * (s.d * back.d),
      e: 0,
      f: 0
    }
    expect(scaleProblem(m, false)).toBe("shear")
    expect(scaleProblem(m, false, 30)).toBe(null)
    expect(skews(rect(30), m)).toBe(false)
    const out = transformElement(rect(30), m) as RectElement
    expect(out.rotation).toBe(30)
    expect(out.width).toBeCloseTo(200, 9)
    expect(out.height).toBeCloseTo(40, 9)
  })
})

describe("canvas limits for a turn", () => {
  const canvas = { x: 0, y: 0, width: 400, height: 400 }

  it("shifts a turned shape back inside and never shrinks it", () => {
    const before = rect(undefined, { x: 0, y: 0, width: 200, height: 40 })
    const after = turnElement(before, 90, 100, 20)
    const out = confine({ label: "Rotate", turn: true, elements: [{ kind: "update", before, after }] }, canvas)
    const moved = out.elements[0]!.kind === "update" ? out.elements[0]!.after as RectElement : null
    expect(moved).toMatchObject({ width: 200, height: 40, rotation: 90 })
    const box = shapeRect(moved!)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBe(0)
  })

  it("keeps the spacing of a group near the edge", () => {
    const a = rect(undefined, { id: "a", x: 0, y: 0, width: 100, height: 20 })
    const b = rect(undefined, { id: "b", x: 0, y: 60, width: 100, height: 20 })
    const afters = [turnElement(a, 90, 50, 40), turnElement(b, 90, 50, 40)]
    const out = confine({
      label: "Rotate",
      turn: true,
      elements: [{ kind: "update", before: a, after: afters[0]! }, { kind: "update", before: b, after: afters[1]! }]
    }, canvas)
    const [first, second] = out.elements.map((change) => change.kind === "update" ? shapeRect(change.after) : null)
    expect(first!.width).toBe(20)
    expect(second!.x - first!.x).toBe(shapeRect(afters[1]!).x - shapeRect(afters[0]!).x)
    expect(Math.min(first!.y, second!.y)).toBeGreaterThanOrEqual(0)
  })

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
