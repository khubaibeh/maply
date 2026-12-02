import { describe, expect, it } from "vitest"
import type { Element, Rect } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { duplicate } from "./edits.ts"
import { resizeBox, snapPoint } from "./session.ts"
import { freshName, handleAt, nameBase } from "./steps.ts"
import { loadedEngine } from "./testing.ts"

const keys = sequentialKeys(10)
const rect = (i: number, x: number, y: number, width: number, height: number, extra: Partial<Element> = {}): Element =>
  ({
    id: `r${i}`,
    name: `rect_${i}`,
    orderKey: keys[i]!,
    locked: false,
    visible: true,
    type: "rect",
    x,
    y,
    width,
    height,
    fill: "#888888",
    stroke: "none",
    strokeWidth: 0,
    ...extra
  }) as Element

const circle = (i: number, cx: number, cy: number, r: number): Element =>
  ({
    id: `c${i}`,
    name: `circle_${i}`,
    orderKey: keys[i]!,
    locked: false,
    visible: true,
    type: "circle",
    cx,
    cy,
    r,
    fill: "#888888",
    stroke: "none",
    strokeWidth: 0
  }) as Element

const sample = (x: number, y: number, extra: { shift?: boolean; alt?: boolean; mod?: boolean } = {}) => ({
  x,
  y,
  shift: extra.shift ?? false,
  alt: extra.alt ?? false,
  mod: extra.mod ?? false
})

const box: Rect = { x: 100, y: 100, width: 200, height: 100 }

describe("drag threshold", () => {
  it("ignores moves under 3 screen px and then follows the pointer", () => {
    const engine = loadedEngine([rect(0, 0, 0, 50, 50)])
    engine.setSnap(false)
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 10, y: 10 } })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(12, 10))
    expect(engine.session.gesture!.moved).toBe(false)
    engine.moveGesture(started.id, sample(14, 10))
    expect(engine.session.gesture!.moved).toBe(true)
    const outcome = engine.commitGesture(started.id, sample(14, 10))
    expect(outcome.kind).toBe("applied")
    const after = engine.document.byId.get("r0")!
    expect(after.type === "rect" && after.x).toBe(4)
  })

  it("scales the threshold with the zoom", () => {
    const engine = loadedEngine([rect(0, 0, 0, 50, 50)])
    engine.moveCamera({ x: 0, y: 0, zoom: 4 })
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 10, y: 10 } })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(11, 10))
    expect(engine.session.gesture!.moved).toBe(true)
    engine.cancelGesture(started.id)
  })
})

describe("resize math", () => {
  it("moves the dragged edge with the pointer", () => {
    const result = resizeBox(box, "e", { x: 300, y: 150 }, sample(340, 150), false, null)
    expect(result.box).toEqual({ x: 100, y: 100, width: 240, height: 100 })
  })

  it("mirrors around the centre with Alt, so the size grows twice as fast", () => {
    const result = resizeBox(box, "e", { x: 300, y: 150 }, sample(320, 150, { alt: true }), false, null)
    expect(result.box).toEqual({ x: 80, y: 100, width: 240, height: 100 })
  })

  it("keeps the ratio on a corner with Shift and takes the larger scale", () => {
    const result = resizeBox(box, "se", { x: 300, y: 200 }, sample(400, 210, { shift: true }), false, null)
    expect(result.box).toEqual({ x: 100, y: 100, width: 300, height: 150 })
  })

  it("grows a circle from a side handle and keeps it centred on the other axis", () => {
    const square: Rect = { x: 0, y: 0, width: 100, height: 100 }
    const result = resizeBox(square, "e", { x: 100, y: 50 }, sample(140, 50), true, null)
    expect(result.box).toEqual({ x: 0, y: -20, width: 140, height: 140 })
  })

  it("snaps the dragged edge and reports a guide", () => {
    const result = resizeBox(box, "e", { x: 300, y: 150 }, sample(347, 150), false, (axis, value) =>
      axis === "x" && Math.abs(value - 350) < 5 ? { delta: 350 - value, at: 350 } : null)
    expect(result.box.width).toBe(250)
    expect(result.guides.map((guide) => guide.at)).toEqual([350])
  })

  it("rounds the moved edges to whole units", () => {
    const result = resizeBox(box, "se", { x: 300, y: 200 }, sample(310.4, 213.7), false, null)
    expect(result.box).toEqual({ x: 100, y: 100, width: 210, height: 114 })
  })

  it("never shrinks below one unit", () => {
    const result = resizeBox(box, "e", { x: 300, y: 150 }, sample(100.2, 150), false, null)
    expect(result.box.width).toBeGreaterThanOrEqual(1)
  })

  it("resizes a circle selection uniformly through the engine", () => {
    const engine = loadedEngine([circle(0, 250, 250, 50)])
    engine.setSnap(false)
    engine.select({ kind: "set", ids: ["c0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 300, y: 250 }, handle: "e" })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(340, 250))
    engine.commitGesture(started.id, sample(340, 250))
    const after = engine.document.byId.get("c0")!
    if (after.type !== "circle") throw new Error("not a circle")
    expect(after.r).toBeCloseTo(70)
    expect(after.cy).toBeCloseTo(250)
    expect(after.cx).toBeCloseTo(270)
  })
})

describe("handles", () => {
  const slice = (rect: Rect) => ({ box: rect, frame: null, locked: false, types: [], size: 1, primary: "r0", revision: 0, generation: 0, selectionRevision: 0 })

  it("covers the whole edge for side handles", () => {
    expect(handleAt(slice(box), 1, { x: 160, y: 101 })).toBe("n")
    expect(handleAt(slice(box), 1, { x: 299, y: 130 })).toBe("e")
  })

  it("turns off side handles under 24 screen px", () => {
    const small = { x: 0, y: 0, width: 20, height: 20 }
    expect(handleAt(slice(small), 1, { x: 10, y: 0 })).toBeNull()
    expect(handleAt(slice(small), 1, { x: 0, y: 0 })).toBe("nw")
  })

  it("leaves the inside of a tiny box free for a move", () => {
    const tiny = { x: 0, y: 0, width: 6, height: 6 }
    expect(handleAt(slice(tiny), 1, { x: 3, y: 3 })).toBeNull()
    expect(handleAt(slice(tiny), 1, { x: 1, y: 1 })).toBeNull()
    expect(handleAt(slice(tiny), 1, { x: -2, y: -2 })).toBe("nw")
    expect(handleAt(slice(tiny), 1, { x: 8, y: 8 })).toBe("se")
  })

  it("gives no handles to a locked selection", () => {
    expect(handleAt({ ...slice(box), locked: true }, 1, { x: 100, y: 100 })).toBeNull()
  })
})

describe("locked shapes", () => {
  it("are skipped by picking, so the shape below wins", () => {
    const engine = loadedEngine([rect(0, 0, 0, 100, 100), rect(1, 0, 0, 100, 100, { locked: true })])
    expect(engine.pickAt({ x: 50, y: 50 }, 1)).toBe("r0")
  })

  it("leave empty space when nothing else is below", () => {
    const engine = loadedEngine([rect(0, 0, 0, 100, 100, { locked: true })])
    expect(engine.pickAt({ x: 50, y: 50 }, 1)).toBeNull()
  })
})

describe("copy names", () => {
  it("strips a trailing number to find the base", () => {
    expect(nameBase("rect_12")).toBe("rect")
    expect(nameBase("rect")).toBe("rect")
    expect(nameBase("_3")).toBe("_3")
  })

  it("picks the next free number", () => {
    const taken = new Set(["rect_1", "rect_2", "rect_4"])
    const counters = new Map<string, number>()
    expect(freshName(taken, counters, "rect_1")).toBe("rect_3")
    expect(freshName(taken, counters, "rect_2")).toBe("rect_5")
  })

  it("gives every duplicate its own name", () => {
    const engine = loadedEngine([rect(0, 0, 0, 10, 10), rect(1, 20, 0, 10, 10)])
    engine.select({ kind: "set", ids: ["r0", "r1"] })
    engine.run(duplicate())
    const names = [...engine.document.byId.values()].map((element) => element.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names.length).toBe(4)
  })
})

describe("draw snap", () => {
  const snap = {
    revision: 1,
    selectionRevision: 0,
    xs: Float64Array.from([100, 150, 200]),
    ys: Float64Array.from([40, 90, 140]),
    owners: new Int32Array(3)
  }
  const frame = { x: 0, y: 0, width: 1000, height: 800 }

  it("pulls a point within reach onto the nearest edge", () => {
    const hit = snapPoint(snap, frame, { x: 203, y: 88 }, 1)
    expect(hit).toEqual({ x: 200, y: 90, snappedX: true, snappedY: true })
  })

  it("leaves a point out of reach alone", () => {
    const hit = snapPoint(snap, frame, { x: 120, y: 60 }, 1)
    expect(hit).toEqual({ x: 120, y: 60, snappedX: false, snappedY: false })
  })

  it("scales the reach with zoom", () => {
    expect(snapPoint(snap, frame, { x: 203, y: 60 }, 4).snappedX).toBe(false)
  })

  it("snaps to the frame centre", () => {
    expect(snapPoint(null, frame, { x: 497, y: 403 }, 1)).toEqual({ x: 500, y: 400, snappedX: true, snappedY: true })
  })
})

describe("settle before busy", () => {
  it("lets the stage commit a released gesture before an edit", () => {
    const engine = loadedEngine([rect(0, 0, 0, 50, 50), rect(1, 100, 0, 50, 50)])
    engine.setSnap(false)
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 10, y: 10 } })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(30, 10))
    let calls = 0
    const detach = engine.attachStage(undefined, () => {
      calls++
      engine.commitGesture(started.id, sample(30, 10))
    })
    expect(engine.undo().kind).toBe("applied")
    expect(calls).toBe(1)
    const back = engine.document.byId.get("r0")!
    expect(back.type === "rect" && back.x).toBe(0)
    detach()
  })

  it("stays busy while the gesture is still held", () => {
    const engine = loadedEngine([rect(0, 0, 0, 50, 50)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 10, y: 10 } })
    if (started.kind !== "started") throw new Error("not started")
    const detach = engine.attachStage(undefined, () => {})
    const outcome = engine.select({ kind: "none" })
    expect(outcome.kind === "rejected" && outcome.error.kind).toBe("busy")
    engine.cancelGesture(started.id)
    detach()
  })
})
