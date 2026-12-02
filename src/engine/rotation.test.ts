import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { shapeRect } from "../domain/geometry.ts"
import type { Element, Id, RectElement } from "../domain/model.ts"
import { moveBy, shiftFloor } from "./edits.ts"
import type { EngineCore } from "./engine.ts"
import { loadedEngine } from "./testing.ts"

export const turnSome = (elements: ReadonlyArray<Element>, angle = 30): Array<Element> =>
  elements.map((element, i) => element.type === "rect" && i % 3 === 0 ? { ...element, rotation: angle + (i % 7) } : element)

const unionBox = (elements: Iterable<Element>) => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const element of elements) {
    const r = shapeRect(element)
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width)
    y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

const angles = (engine: EngineCore): Map<Id, number | undefined> =>
  new Map(Array.from(engine.document.byId, ([id, element]) => [id, element.type === "rect" ? element.rotation : undefined]))

describe("moves keep the angle", () => {
  for (const count of [200, shiftFloor + 300]) {
    it(`keeps every angle through a move of ${count} members`, () => {
      const engine = loadedEngine(turnSome(makeElements(count, 5)))
      const before = angles(engine)
      engine.select({ kind: "all" })
      expect(engine.run(moveBy(4, -3)).kind).toBe("applied")
      expect(angles(engine)).toEqual(before)
      const box = engine.projections.get("selection").box!
      const want = unionBox(engine.document.byId.values())
      for (const key of ["x", "y", "width", "height"] as const) expect(box[key]).toBeCloseTo(want[key], 9)
      engine.undo()
      expect(angles(engine)).toEqual(before)
    })
  }
})

const rect = (id: string, x: number, y: number, width: number, height: number, extra: Partial<RectElement> = {}): RectElement => ({
  id,
  orderKey: `a${id}`,
  type: "rect",
  name: id,
  locked: false,
  visible: true,
  x,
  y,
  width,
  height,
  fill: "#336699",
  stroke: "none",
  strokeWidth: 0,
  bindable: true,
  ...extra
})

describe("turned picks and marquee", () => {
  const bar = rect("1", 100, 100, 400, 20, { rotation: 45 })

  it("picks inside the turned shape and not inside its outer box corners", () => {
    const engine = loadedEngine([bar])
    expect(engine.pickAt({ x: 300, y: 110 }, 1)).toBe("1")
    expect(engine.pickAt({ x: 170, y: 20 }, 1)).toBeNull()
    expect(engine.pickAt({ x: 430, y: 200 }, 1)).toBeNull()
  })

  it("selects by crossing only where the turned shape meets the marquee", () => {
    const engine = loadedEngine([bar])
    engine.select({ kind: "rect", rect: { x: 155, y: 215, width: 30, height: 40 }, inside: false, add: false })
    expect(engine.session.selection.size).toBe(0)
    engine.select({ kind: "rect", rect: { x: 290, y: 100, width: 20, height: 20 }, inside: false, add: false })
    expect(engine.session.selection.size).toBe(1)
  })

  it("selects inside only when the outer box fits", () => {
    const engine = loadedEngine([bar])
    const outer = shapeRect(bar)
    engine.select({ kind: "rect", rect: { x: outer.x + 5, y: outer.y - 1, width: outer.width, height: outer.height + 2 }, inside: true, add: false })
    expect(engine.session.selection.size).toBe(0)
    engine.select({ kind: "rect", rect: { x: outer.x - 1, y: outer.y - 1, width: outer.width + 2, height: outer.height + 2 }, inside: true, add: false })
    expect(engine.session.selection.size).toBe(1)
  })
})

describe("turned handles", () => {
  it("finds handles at the turned corners", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100, { rotation: 90 })])
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.projections.get("selection").frame).toEqual({ box: { x: 100, y: 100, width: 200, height: 100 }, angle: 90 })
    expect(engine.pickHandle({ x: 250, y: 50 })).toBe("nw")
    expect(engine.pickHandle({ x: 250, y: 250 })).toBe("ne")
    expect(engine.pickHandle({ x: 150, y: 250 })).toBe("se")
    expect(engine.pickHandle({ x: 100, y: 100 })).toBeNull()
  })

  it("uses the outer box for a group", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100, { rotation: 90 }), rect("2", 400, 100, 50, 50)])
    engine.select({ kind: "all" })
    expect(engine.projections.get("selection").frame).toBeNull()
    expect(engine.pickHandle({ x: 150, y: 50 })).toBe("nw")
  })
})
