import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { shapeRect } from "../domain/geometry.ts"
import type { CircleElement, Element, Id, RectElement } from "../domain/model.ts"
import { moveBy, shiftFloor } from "./edits.ts"
import { turnPoint } from "../domain/rotation.ts"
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

const circle = (id: string, cx: number, cy: number, r: number): CircleElement => ({
  id,
  orderKey: `a${id}`,
  type: "circle",
  name: id,
  locked: false,
  visible: true,
  cx,
  cy,
  r,
  fill: "#336699",
  stroke: "none",
  strokeWidth: 0,
  bindable: true
})

const get = (engine: EngineCore, id: Id) => engine.document.byId.get(id)!

describe("turned picks and marquee", () => {
  const bar = rect("1", 100, 100, 400, 20, { rotation: 45 })

  it("picks inside the turned shape and not inside its outer box corners", () => {
    const engine = loadedEngine([bar])
    expect(engine.pickAt({ x: 300, y: 110 }, 1)).toBe("1")
    expect(engine.pickAt({ x: 170, y: 20 }, 1)).toBeNull()
    expect(engine.pickAt({ x: 430, y: 200 }, 1)).toBeNull()
  })
})

const around = (pivot: { x: number; y: number }, at: { x: number; y: number }, degrees: number) => turnPoint(degrees, pivot.x, pivot.y, at.x, at.y)

const turnDrag = (
  engine: EngineCore,
  at: { x: number; y: number },
  to: { x: number; y: number },
  keys: { shift?: boolean; mod?: boolean } = {}
) => {
  const started = engine.startGesture({ kind: "rotate", at })
  if (started.kind !== "started") return started
  const sample = { x: to.x, y: to.y, shift: keys.shift ?? false, alt: false, mod: keys.mod ?? false }
  engine.moveGesture(started.id, sample)
  const angle = engine.projections.get("gesture").angle
  const outcome = engine.commitGesture(started.id, sample)
  return { ...outcome, angle }
}

describe("turn drag", () => {
  it("turns one shape about its centre in one undo step", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["1"] })
    const steps = engine.history.undo.length
    const at = { x: 310, y: 210 }
    const out = turnDrag(engine, at, around({ x: 200, y: 150 }, at, 88))
    expect(out).toMatchObject({ kind: "applied", angle: 90 })
    expect(get(engine, "1")).toMatchObject({ x: 100, y: 100, width: 200, height: 100, rotation: 90 })
    expect(engine.history.undo.length).toBe(steps + 1)
    engine.undo()
    expect("rotation" in get(engine, "1")).toBe(false)
  })

  it("turns circles with other shapes and bakes the turn into paths", () => {
    const engine = loadedEngine([circle("1", 100, 100, 20), rect("2", 200, 80, 40, 40)])
    engine.select({ kind: "all" })
    const box = engine.projections.get("selection").box!
    const pivot = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const at = { x: box.x + box.width + 5, y: box.y + box.height + 5 }
    expect(turnDrag(engine, at, around(pivot, at, 90))).toMatchObject({ kind: "applied", angle: 90 })
    expect(get(engine, "1")).toMatchObject({ cx: 160, cy: 40, r: 20 })
    expect(get(engine, "2")).toMatchObject({ rotation: 90 })
  })
})
