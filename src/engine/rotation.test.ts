import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { shapeRect, turnElement } from "../domain/geometry.ts"
import type { CircleElement, Element, Id, ImageElement, PathElement, RectElement } from "../domain/model.ts"
import { PathBuilder } from "../domain/path/path.ts"
import { Topology } from "../domain/path/pathEdit.ts"
import { moveBy, resizeSelection, rotateBy, setRotation, shiftFloor } from "./edits.ts"
import { applyAction } from "./actions.ts"
import { toWorld, turnPoint } from "../domain/rotation.ts"
import { type Handle, turnTotal } from "./session.ts"
import { turnHandle } from "./steps.ts"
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

describe("turn commands", () => {
  it("turns one shape about its own centre and keeps x and y", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 40)])
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.run(rotateBy(30)).kind).toBe("applied")
    expect(get(engine, "1")).toMatchObject({ x: 100, y: 100, width: 200, height: 40, rotation: 30 })
    expect(engine.run(rotateBy(-30)).kind).toBe("applied")
    expect("rotation" in get(engine, "1")).toBe(false)
    engine.undo()
    engine.undo()
    expect("rotation" in get(engine, "1")).toBe(false)
  })

  it("turns a group about the centre of its outer box", () => {
    const engine = loadedEngine([rect("1", 100, 100, 100, 100), rect("2", 300, 100, 100, 100)])
    engine.select({ kind: "all" })
    expect(engine.run(rotateBy(90)).kind).toBe("applied")
    expect(get(engine, "1")).toMatchObject({ x: 200, y: 0, rotation: 90 })
    expect(get(engine, "2")).toMatchObject({ x: 200, y: 200, rotation: 90 })
  })

  it("adds no undo step for circles alone", () => {
    const engine = loadedEngine([circle("1", 100, 100, 20), circle("2", 300, 100, 20)])
    engine.select({ kind: "all" })
    const steps = engine.history.undo.length
    expect(engine.run(rotateBy(45)).kind).toBe("unchanged")
    expect(engine.history.undo.length).toBe(steps)
  })

  it("shifts a turn back inside the canvas, and refuses one that can not fit", () => {
    const engine = loadedEngine([rect("1", 0, 0, 400, 20), rect("2", 0, 0, 9_000, 9_000)])
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.run(rotateBy(90)).kind).toBe("applied")
    const box = shapeRect(get(engine, "1"))
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x).toBeGreaterThanOrEqual(0)
    engine.select({ kind: "set", ids: ["2"] })
    expect(engine.run(rotateBy(45))).toMatchObject({ kind: "rejected", error: { kind: "invalid", reason: { kind: "no-room" } } })
  })

  it("sets and resets the angle of each turnable shape", () => {
    const engine = loadedEngine([rect("1", 100, 100, 50, 50), circle("2", 400, 400, 20)])
    engine.select({ kind: "all" })
    expect(engine.run(setRotation("selection", 370)).kind).toBe("applied")
    expect(get(engine, "1")).toMatchObject({ rotation: 10 })
    expect(engine.run(setRotation("selection", 0)).kind).toBe("applied")
    expect("rotation" in get(engine, "1")).toBe(false)
    expect(engine.run(setRotation("selection", 0)).kind).toBe("unchanged")
  })

  it("joins steps that share a coalesce key", () => {
    const engine = loadedEngine([rect("1", 100, 100, 50, 50)])
    engine.select({ kind: "set", ids: ["1"] })
    const steps = engine.history.undo.length
    engine.run(rotateBy(5, "turn"))
    engine.run(rotateBy(5, "turn"))
    expect(engine.history.undo.length).toBe(steps + 1)
    expect(get(engine, "1")).toMatchObject({ rotation: 10 })
  })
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

const noClip = { copy: () => {}, cut: () => {} }

describe("turn actions", () => {
  it("runs Rotate by and to, and a rotation patch", () => {
    const engine = loadedEngine([rect("1", 100, 100, 50, 50)])
    engine.select({ kind: "set", ids: ["1"] })
    applyAction(engine, { _tag: "Rotate", by: 90, to: null, coalesce: null }, noClip)
    expect(get(engine, "1")).toMatchObject({ rotation: 90 })
    applyAction(engine, { _tag: "Rotate", by: null, to: -400, coalesce: null }, noClip)
    expect(get(engine, "1")).toMatchObject({ rotation: -40 })
    applyAction(engine, { _tag: "Patch", ids: null, patch: { rotation: 0, name: "box" }, label: "Edit" }, noClip)
    expect(get(engine, "1")).toMatchObject({ name: "box" })
    expect("rotation" in get(engine, "1")).toBe(false)
  })
})

describe("size edits on turned shapes", () => {
  it("sets the own size of one turned shape and pins its own top-left corner", () => {
    const engine = loadedEngine([rect("1", 1000, 1000, 200, 100, { rotation: 30 })])
    engine.select({ kind: "set", ids: ["1"] })
    const before = get(engine, "1") as RectElement
    const pin = toWorld(before, before.x, before.y)
    const box = engine.projections.get("selection").box!
    expect(engine.run(resizeSelection(box, { width: 300 })).kind).toBe("applied")
    const after = get(engine, "1") as RectElement
    expect(after).toMatchObject({ width: 300, height: 100, rotation: 30 })
    const moved = toWorld(after, after.x, after.y)
    expect(moved.x).toBeCloseTo(pin.x, 6)
    expect(moved.y).toBeCloseTo(pin.y, 6)
  })

  it("keeps the ratio of a turned image", () => {
    const image: ImageElement = {
      id: "i",
      orderKey: "ai",
      type: "image",
      name: "i",
      locked: false,
      visible: true,
      x: 1000,
      y: 1000,
      width: 200,
      height: 100,
      assetId: null,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      bindable: false,
      rotation: 45
    }
    const engine = loadedEngine([image])
    engine.select({ kind: "set", ids: ["i"] })
    engine.run(resizeSelection(engine.projections.get("selection").box!, { height: 50 }))
    expect(get(engine, "i")).toMatchObject({ width: 100, height: 50 })
  })

  it("scales a group with a slanted member by one factor", () => {
    const engine = loadedEngine([rect("1", 1000, 1000, 200, 100, { rotation: 30 }), rect("2", 1500, 1000, 100, 100)])
    engine.select({ kind: "all" })
    const box = engine.projections.get("selection").box!
    expect(engine.run(resizeSelection(box, { width: box.width * 2 })).kind).toBe("applied")
    const after = engine.projections.get("selection").box!
    expect(after.height / box.height).toBeCloseTo(2, 3)
    expect(get(engine, "1")).toMatchObject({ rotation: 30 })
  })

  it("swaps the axes of a member at a quarter turn", () => {
    const engine = loadedEngine([rect("1", 1000, 1000, 200, 100, { rotation: 90 }), rect("2", 1500, 1000, 100, 100)])
    engine.select({ kind: "all" })
    const box = engine.projections.get("selection").box!
    expect(engine.run(resizeSelection(box, { height: box.height * 2 })).kind).toBe("applied")
    expect(get(engine, "1")).toMatchObject({ width: 400, height: 100, rotation: 90 })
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

describe("turn angle steps", () => {
  it("steps by 15° with Shift, pulls to quarters, and lets go with the pull off", () => {
    expect(turnTotal(0, 37, true, true)).toBe(30)
    expect(turnTotal(10, 37, true, true)).toBe(45)
    expect(turnTotal(0, 88, false, true)).toBe(90)
    expect(turnTotal(0, 88, false, false)).toBe(88)
    expect(turnTotal(0, 80, false, true)).toBe(80)
    expect(turnTotal(0, 12.3456, false, true)).toBe(12.35)
  })
})

describe("turn zones", () => {
  it("sit just outside the corners of the box", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.pickTurn({ x: 90, y: 90 })).toBe("nw")
    expect(engine.pickTurn({ x: 312, y: 210 })).toBe("se")
    expect(engine.pickTurn({ x: 110, y: 110 })).toBeNull()
    expect(engine.pickTurn({ x: 70, y: 70 })).toBeNull()
    expect(engine.pickTurn({ x: 200, y: 90 })).toBeNull()
  })

  it("turn with a turned shape", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100, { rotation: 90 })])
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.pickTurn({ x: 255, y: 40 })).toBe("nw")
    expect(engine.pickTurn({ x: 90, y: 90 })).toBeNull()
  })

  it("do not show for circles alone or locked shapes", () => {
    const engine = loadedEngine([circle("1", 100, 100, 20), rect("2", 400, 400, 50, 50, { locked: true })])
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.pickTurn({ x: 75, y: 75 })).toBeNull()
    engine.select({ kind: "set", ids: ["2"] })
    expect(engine.pickTurn({ x: 395, y: 395 })).toBeNull()
  })
})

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

  it("keeps the free angle with the pull off, and steps with Shift", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["1"] })
    const at = { x: 310, y: 210 }
    const pivot = { x: 200, y: 150 }
    expect(turnDrag(engine, at, around(pivot, at, 88), { mod: true })).toMatchObject({ angle: 88 })
    expect(get(engine, "1")).toMatchObject({ rotation: 88 })
    const corner = toWorld(get(engine, "1") as RectElement, 310, 210)
    expect(turnDrag(engine, corner, around(pivot, corner, 40), { shift: true })).toMatchObject({ angle: 135 })
    expect(get(engine, "1")).toMatchObject({ x: 100, y: 100, rotation: 135 })
  })

  it("keeps the group pivot and the summed angle until the selection changes", () => {
    const shapes = [rect("1", 100, 1000, 100, 100), rect("2", 400, 1000, 100, 100)]
    const once = loadedEngine(shapes)
    once.select({ kind: "all" })
    once.run(rotateBy(90))
    const twice = loadedEngine(shapes)
    twice.select({ kind: "all" })
    const pivot = { x: 300, y: 1050 }
    const at = { x: 510, y: 1110 }
    expect(turnDrag(twice, at, around(pivot, at, 45))).toMatchObject({ kind: "applied", angle: 45 })
    const next = around(pivot, at, 45)
    expect(turnDrag(twice, next, around(pivot, next, 45))).toMatchObject({ kind: "applied", angle: 90 })
    for (const id of ["1", "2"]) {
      const a = get(once, id) as RectElement
      const b = get(twice, id) as RectElement
      expect(b.rotation).toBe(90)
      expect(b.x).toBeCloseTo(a.x, 6)
      expect(b.y).toBeCloseTo(a.y, 6)
    }
    twice.select({ kind: "set", ids: ["1"] })
    twice.select({ kind: "all" })
    const box = twice.projections.get("selection").box!
    const fresh = { x: box.x + box.width + 5, y: box.y + box.height + 5 }
    expect(turnDrag(twice, fresh, around({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, fresh, 10))).toMatchObject({ angle: 10 })
  })

  it("moves the kept pivot with the shift back into the canvas", () => {
    const engine = loadedEngine([rect("1", 100, 100, 100, 100), rect("2", 400, 100, 100, 100)])
    engine.select({ kind: "all" })
    const pivot = { x: 300, y: 150 }
    const at = { x: 510, y: 210 }
    turnDrag(engine, at, around(pivot, at, 45))
    const want = turnElement(rect("1", 100, 100, 100, 100), 45, pivot.x, pivot.y) as RectElement
    const got = get(engine, "1") as RectElement
    expect(got.y - want.y).toBeGreaterThan(0)
    const started = engine.startGesture({ kind: "rotate", at: around(pivot, at, 45) })
    expect(started.kind).toBe("started")
    expect(engine.session.gesture!.turn!.pivot.x).toBeCloseTo(pivot.x + got.x - want.x, 9)
    expect(engine.session.gesture!.turn!.pivot.y).toBeCloseTo(pivot.y + got.y - want.y, 9)
    expect(engine.session.gesture!.turn!.base).toBe(45)
  })

  it("shows the turned frame while the drag runs", () => {
    const engine = loadedEngine([rect("1", 100, 100, 200, 100, { rotation: 30 })])
    engine.select({ kind: "set", ids: ["1"] })
    const at = toWorld(get(engine, "1") as RectElement, 310, 210)
    const started = engine.startGesture({ kind: "rotate", at })
    if (started.kind !== "started") throw new Error("not started")
    const to = around({ x: 200, y: 150 }, at, 15)
    engine.moveGesture(started.id, { x: to.x, y: to.y, shift: false, alt: false, mod: true })
    const slice = engine.projections.get("gesture")
    expect(slice.angle).toBe(45)
    expect(slice.frame!.angle).toBeCloseTo(45, 9)
    expect(slice.frame!.box).toEqual({ x: 100, y: 100, width: 200, height: 100 })
    engine.cancelGesture(started.id)
    expect(get(engine, "1")).toMatchObject({ rotation: 30 })
  })

  it("refuses circles alone and locked shapes without an undo step", () => {
    const engine = loadedEngine([circle("1", 100, 100, 20), rect("2", 400, 400, 50, 50, { locked: true })])
    const steps = engine.history.undo.length
    engine.select({ kind: "set", ids: ["1"] })
    expect(engine.startGesture({ kind: "rotate", at: { x: 75, y: 75 } })).toMatchObject({ kind: "rejected", error: { kind: "invalid", reason: { kind: "no-turn" } } })
    engine.select({ kind: "set", ids: ["2"] })
    expect(engine.startGesture({ kind: "rotate", at: { x: 395, y: 395 } })).toMatchObject({ kind: "rejected", error: { kind: "locked" } })
    expect(engine.history.undo.length).toBe(steps)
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

const sizeDrag = (engine: EngineCore, handle: Handle, at: { x: number; y: number }, to: { x: number; y: number }, keys: { shift?: boolean } = {}) => {
  const started = engine.startGesture({ kind: "resize", at, handle })
  if (started.kind !== "started") return { kind: started.kind, frame: null }
  const sample = { x: to.x, y: to.y, shift: keys.shift ?? false, alt: false, mod: false }
  engine.moveGesture(started.id, sample)
  const frame = engine.projections.get("gesture").frame
  const outcome = engine.commitGesture(started.id, sample)
  return { kind: outcome.kind, frame }
}

describe("turned resize drags", () => {
  it("names the world side of a turned handle", () => {
    expect(turnHandle("n", 90)).toBe("e")
    expect(turnHandle("e", 90)).toBe("s")
    expect(turnHandle("nw", -90)).toBe("sw")
    expect(turnHandle("e", 30)).toBe("se")
    expect(turnHandle("se", 0)).toBe("se")
  })

  it("resizes a shape at 30° in its own frame and pins the far side", () => {
    const before = rect("1", 1000, 1000, 200, 100, { rotation: 30 })
    const engine = loadedEngine([before])
    engine.select({ kind: "set", ids: ["1"] })
    const at = toWorld(before, 1200, 1050)
    expect(engine.pickHandle(at)).toBe("e")
    const out = sizeDrag(engine, "e", at, toWorld(before, 1250, 1050))
    expect(out.kind).toBe("applied")
    expect(out.frame!.box.width).toBe(250)
    expect(out.frame!.angle).toBe(30)
    const after = get(engine, "1") as RectElement
    expect(after).toMatchObject({ width: 250, height: 100, rotation: 30 })
    const pinned = toWorld(after, after.x, after.y + 50)
    const want = toWorld(before, 1000, 1050)
    expect(pinned.x).toBeCloseTo(want.x, 9)
    expect(pinned.y).toBeCloseTo(want.y, 9)
    engine.undo()
    expect(get(engine, "1")).toEqual(before)
  })

  it("keeps the ratio of a turned image", () => {
    const image: ImageElement = {
      id: "1",
      orderKey: "a1",
      type: "image",
      name: "1",
      locked: false,
      visible: true,
      x: 1000,
      y: 1000,
      width: 200,
      height: 100,
      assetId: null,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      bindable: false,
      rotation: 30
    }
    const engine = loadedEngine([image])
    engine.select({ kind: "set", ids: ["1"] })
    sizeDrag(engine, "e", toWorld(image, 1200, 1050), toWorld(image, 1300, 1050))
    expect(get(engine, "1")).toMatchObject({ width: 300, height: 150, rotation: 30 })
  })

  it("stops the turned outer box at the canvas edge", () => {
    const before = rect("1", 100, 100, 200, 100, { rotation: 30 })
    const engine = loadedEngine([before])
    engine.select({ kind: "set", ids: ["1"] })
    const start = shapeRect(before)
    sizeDrag(engine, "nw", toWorld(before, 100, 100), toWorld(before, -400, -400))
    const after = get(engine, "1") as RectElement
    const box = shapeRect(after)
    expect(after.width).toBeGreaterThan(200)
    expect(box.x).toBeGreaterThanOrEqual(Math.min(0, start.x) - 1e-6)
    expect(box.y).toBeGreaterThanOrEqual(Math.min(0, start.y) - 1e-6)
    expect(Math.min(box.x - Math.min(0, start.x), box.y - Math.min(0, start.y))).toBeLessThan(1)
  })

  it("resizes a quarter-turned shape through the world box and swaps the axes", () => {
    const before = rect("1", 1000, 1000, 200, 100, { rotation: 90 })
    const engine = loadedEngine([before])
    engine.select({ kind: "set", ids: ["1"] })
    const at = toWorld(before, 1200, 1050)
    expect(engine.pickHandle(at)).toBe("e")
    const out = sizeDrag(engine, "e", at, { x: at.x, y: at.y + 50 })
    expect(out.frame!.box.width).toBe(250)
    expect(out.frame!.box.height).toBe(100)
    const after = get(engine, "1") as RectElement
    expect(after).toMatchObject({ width: 250, height: 100, rotation: 90 })
    const pinned = toWorld(after, after.x, after.y + 50)
    const want = toWorld(before, 1000, 1050)
    expect(pinned.x).toBeCloseTo(want.x, 9)
    expect(pinned.y).toBeCloseTo(want.y, 9)
  })

  it("scales a group with a 30° member by one factor", () => {
    const engine = loadedEngine([rect("1", 1000, 1000, 200, 100, { rotation: 30 }), rect("2", 1400, 1000, 100, 100)])
    engine.select({ kind: "all" })
    const box = engine.projections.get("selection").box!
    const east = { x: box.x + box.width, y: box.y + box.height / 2 }
    sizeDrag(engine, "e", east, { x: east.x + box.width / 2, y: east.y })
    expect(get(engine, "1")).toMatchObject({ width: 300, height: 150, rotation: 30 })
    expect(get(engine, "2")).toMatchObject({ width: 150, height: 150 })
  })

  it("scales a 90° group member along its turned axes", () => {
    const engine = loadedEngine([rect("1", 1000, 1000, 200, 100, { rotation: 90 }), rect("2", 1400, 1000, 100, 100)])
    engine.select({ kind: "all" })
    const box = engine.projections.get("selection").box!
    const east = { x: box.x + box.width, y: box.y + box.height / 2 }
    sizeDrag(engine, "e", east, { x: east.x + box.width, y: east.y })
    expect(get(engine, "1")).toMatchObject({ width: 200, height: 200, rotation: 90 })
    expect(get(engine, "2")).toMatchObject({ width: 200, height: 100 })
  })
})

const wave = (): PathElement => ({
  id: "p0",
  orderKey: "a0",
  type: "path",
  name: "p0",
  locked: false,
  visible: true,
  x: 1000,
  y: 1000,
  path: new PathBuilder().moveTo(0, 0).cubicTo(30, -40, 70, -40, 100, 0, "smooth").cubicTo(130, 40, 170, 40, 200, 0).build(),
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  bindable: true
})

const worldNodes = (engine: EngineCore) => {
  const element = get(engine, "p0") as PathElement
  const topo = new Topology(element.path)
  return topo.allNodes().map((node) => {
    const p = topo.point(node)
    return { x: element.x + p.x, y: element.y + p.y }
  })
}

const pointSample = (x: number, y: number, mod = false) => ({ x, y, shift: false, alt: false, mod })

describe("turned paths", () => {
  it("take the turn into their points and show an outer box", () => {
    const engine = loadedEngine([wave()])
    engine.select({ kind: "set", ids: ["p0"] })
    const before = worldNodes(engine)
    expect(engine.run(rotateBy(90)).kind).toBe("applied")
    expect("rotation" in get(engine, "p0")).toBe(false)
    const selection = engine.projections.get("selection")
    expect(selection.frame).toBeNull()
    expect(selection.box).toEqual(shapeRect(get(engine, "p0")))
    const after = worldNodes(engine)
    expect(after[0]!.x).toBeCloseTo(after[2]!.x, 9)
    expect(Math.hypot(after[2]!.x - after[0]!.x, after[2]!.y - after[0]!.y)).toBeCloseTo(Math.hypot(before[2]!.x - before[0]!.x, before[2]!.y - before[0]!.y), 9)
  })

  it("drag a control handle, select by point marquee and snap points after a turn", () => {
    const engine = loadedEngine([wave()])
    engine.select({ kind: "set", ids: ["p0"] })
    engine.run(rotateBy(90))
    engine.setSnap(false)
    expect(engine.enterPoints("p0").kind).toBe("entered")
    const element = get(engine, "p0") as PathElement
    const handle = new Topology(element.path).outHandle(0)!
    const at = { x: element.x + handle.x, y: element.y + handle.y }
    const started = engine.startGesture({ kind: "handle", at, node: 0, side: "out" })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, pointSample(at.x + 10, at.y))
    expect(engine.commitGesture(started.id, pointSample(at.x + 10, at.y)).kind).toBe("applied")
    const moved = get(engine, "p0") as PathElement
    const next = new Topology(moved.path).outHandle(0)!
    expect(moved.x + next.x).toBeCloseTo(at.x + 10, 9)
    expect(moved.y + next.y).toBeCloseTo(at.y, 9)
    const nodes = worldNodes(engine)
    const marquee = engine.startGesture({ kind: "point-marquee", at: { x: nodes[1]!.x - 5, y: nodes[1]!.y - 5 } })
    if (marquee.kind !== "started") throw new Error("no start")
    engine.commitGesture(marquee.id, pointSample(nodes[1]!.x + 5, nodes[1]!.y + 5))
    expect(engine.view().points.anchors).toBe(1)
    engine.setSnap(true)
    const grab = nodes[1]!
    const snapped = engine.startGesture({ kind: "anchors", at: grab, node: 1, pull: false })
    if (snapped.kind !== "started") throw new Error("no start")
    const near = pointSample(nodes[0]!.x + 3, grab.y + 20)
    engine.moveGesture(snapped.id, near)
    engine.commitGesture(snapped.id, near)
    expect(worldNodes(engine)[1]!.x).toBeCloseTo(nodes[0]!.x, 9)
  })

  it("moves an off-centre circle in a group turn and keeps its radius", () => {
    const engine = loadedEngine([circle("1", 1000, 1000, 30), rect("2", 1200, 1100, 100, 100)])
    engine.select({ kind: "all" })
    const box = engine.projections.get("selection").box!
    const pivot = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    engine.run(rotateBy(90))
    const moved = get(engine, "1") as CircleElement
    const want = turnPoint(90, pivot.x, pivot.y, 1000, 1000)
    expect(moved.r).toBe(30)
    expect(moved.cx).toBeCloseTo(want.x, 9)
    expect(moved.cy).toBeCloseTo(want.y, 9)
  })
})
