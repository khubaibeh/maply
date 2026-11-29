import { describe, expect, it } from "vitest"
import type { Element, PathElement } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { modeName, PathBuilder, type PathData } from "../domain/path.ts"
import { Topology } from "../domain/pathEdit.ts"
import { planned } from "./commands.ts"
import { setFields } from "./edits.ts"
import { historyLimits } from "./history.ts"
import type { EngineCore } from "./engine.ts"
import { loadedEngine } from "./testing.ts"

const keys = sequentialKeys(10)

const pathEl = (i: number, path: PathData, extra: Partial<PathElement> = {}): Element => ({
  id: `p${i}`,
  name: `path_${i}`,
  orderKey: keys[i]!,
  locked: false,
  visible: true,
  type: "path",
  x: 100,
  y: 100,
  path,
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  ...extra
})

const rectEl = (i: number): Element => ({
  id: `r${i}`,
  name: `rect_${i}`,
  orderKey: keys[i]!,
  locked: false,
  visible: true,
  type: "rect",
  x: 2000,
  y: 2000,
  width: 50,
  height: 50,
  fill: "#888888",
  stroke: "none",
  strokeWidth: 0,
  bindable: true
})

const sample = (x: number, y: number, extra: { shift?: boolean; alt?: boolean; mod?: boolean } = {}) => ({
  x,
  y,
  shift: extra.shift ?? false,
  alt: extra.alt ?? false,
  mod: extra.mod ?? false
})

const zigzag = () => new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(200, 0).lineTo(300, 0).build()

const smoothWave = () =>
  new PathBuilder()
    .moveTo(0, 0)
    .cubicTo(30, -40, 70, -40, 100, 0, "smooth")
    .cubicTo(130, 40, 170, 40, 200, 0)
    .build()

const circlePath = () => {
  const k = 0.5522847498 * 50
  return new PathBuilder()
    .moveTo(50, 0, "smooth")
    .cubicTo(50, k, k, 50, 0, 50, "smooth")
    .cubicTo(-k, 50, -50, k, -50, 0, "smooth")
    .cubicTo(-50, -k, -k, -50, 0, -50, "smooth")
    .cubicHome(k, -50, 50, -k, 50, 0)
    .build()
}

const pathOf = (engine: EngineCore, id = "p0"): PathElement => engine.document.byId.get(id) as PathElement

const nodesOf = (engine: EngineCore, id = "p0"): Array<{ x: number; y: number }> => {
  const element = pathOf(engine, id)
  const topo = new Topology(element.path)
  return topo.allNodes().map((node) => topo.point(node))
}

const points = (engine: EngineCore) => engine.view().points

const editing = (elements: ReadonlyArray<Element>): EngineCore => {
  const engine = loadedEngine(elements)
  engine.setSnap(false)
  const entered = engine.enterPoints("p0")
  if (entered.kind !== "entered") throw new Error(JSON.stringify(entered))
  return engine
}

const drag = (engine: EngineCore, intent: Parameters<EngineCore["startGesture"]>[0], to: ReturnType<typeof sample>) => {
  const started = engine.startGesture(intent)
  if (started.kind !== "started") throw new Error(JSON.stringify(started))
  engine.moveGesture(started.id, to)
  return engine.commitGesture(started.id, to)
}

const undoCount = (engine: EngineCore) => engine.history.undo.length

const previewOf = (engine: EngineCore) => engine.session.gesture?.preview ?? null

describe("point mode entry", () => {
  it("enters a visible unlocked path and narrows the selection", () => {
    const engine = loadedEngine([pathEl(0, zigzag()), rectEl(1)])
    engine.select({ kind: "set", ids: ["p0", "r1"] })
    expect(engine.enterPoints("p0").kind).toBe("entered")
    expect(engine.session.selection.size).toBe(1)
    expect(engine.session.selection.primary).toBe("p0")
    expect(points(engine).active).toBe(true)
    expect(points(engine).total).toBe(4)
  })

  it("refuses hidden, locked and non-path targets", () => {
    const engine = loadedEngine([pathEl(0, zigzag(), { locked: true }), pathEl(1, zigzag(), { visible: false }), rectEl(2)])
    expect(engine.enterPoints("p0").kind).toBe("rejected")
    expect(engine.enterPoints("p1").kind).toBe("rejected")
    expect(engine.enterPoints("r2").kind).toBe("rejected")
    expect(points(engine).active).toBe(false)
  })

  it("refuses entry without edit access", () => {
    const engine = loadedEngine([pathEl(0, zigzag())])
    engine.setMode("read-only")
    expect(engine.enterPoints("p0").kind).toBe("rejected")
  })
})

describe("point mode exit", () => {
  const causes: ReadonlyArray<readonly [string, (engine: EngineCore) => void]> = [
    ["exit call", (engine) => engine.exitPoints()],
    ["selection change", (engine) => engine.select({ kind: "set", ids: ["r1"] })],
    ["empty selection", (engine) => engine.select({ kind: "none" })],
    ["lock", (engine) => engine.run(setFields(["p0"], { locked: true }))],
    ["hide", (engine) => engine.run(setFields(["p0"], { visible: false }))],
    ["access loss", (engine) => engine.setMode("read-only")],
    ["close", (engine) => engine.close()]
  ]

  for (const [name, cause] of causes) {
    it(`ends on ${name}`, () => {
      const engine = editing([pathEl(0, zigzag()), rectEl(1)])
      engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
      cause(engine)
      expect(points(engine).active).toBe(false)
      expect(points(engine).anchors).toBe(0)
    })
  }

  it("cancels a point gesture on access loss mid-drag", () => {
    const engine = editing([pathEl(0, zigzag())])
    const started = engine.startGesture({ kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(200, 150))
    engine.setMode("read-only")
    expect(previewOf(engine)).toBeNull()
    expect(engine.commitGesture(started.id, sample(200, 150)).kind).not.toBe("applied")
    expect(nodesOf(engine)[1]).toEqual({ x: 100, y: 0 })
  })

  it("undo after exit never re-enters", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.nudgePoints(0, 10)
    engine.exitPoints()
    engine.undo()
    expect(points(engine).active).toBe(false)
    expect(nodesOf(engine)[1]).toEqual({ x: 100, y: 0 })
  })
})

describe("point selection", () => {
  it("makes no history for selection presses, cancels and no-ops", () => {
    const engine = editing([pathEl(0, zigzag())])
    const before = undoCount(engine)
    const revision = engine.document.revision
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 2, toggle: true })
    engine.selectPoints({ kind: "all" })
    const started = engine.startGesture({ kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(240, 100))
    engine.cancelGesture(started.id)
    const still = engine.startGesture({ kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false })
    if (still.kind !== "started") throw new Error("no start")
    engine.commitGesture(still.id, sample(200, 100, { shift: true }))
    expect(undoCount(engine)).toBe(before)
    expect(engine.document.revision).toBe(revision)
  })

  it("toggles with shift and the focused anchor key", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 2, toggle: true })
    expect(points(engine).anchors).toBe(2)
    engine.selectPoints({ kind: "anchor", node: 1, toggle: true })
    expect(points(engine).anchors).toBe(1)
    engine.selectPoints({ kind: "toggle-focus" })
    expect(points(engine).anchors).toBe(2)
    engine.selectPoints({ kind: "traverse", step: 1 })
    engine.selectPoints({ kind: "traverse", step: 1 })
    engine.selectPoints({ kind: "toggle-focus" })
    expect(points(engine).anchors).toBe(1)
  })

  it("selects with a point marquee and Shift adds", () => {
    const engine = editing([pathEl(0, zigzag())])
    const started = engine.startGesture({ kind: "point-marquee", at: { x: 90, y: 90 } })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(210, 110))
    engine.commitGesture(started.id, sample(210, 110))
    expect(points(engine).anchors).toBe(2)
    const more = engine.startGesture({ kind: "point-marquee", at: { x: 390, y: 90 } })
    if (more.kind !== "started") throw new Error("no start")
    engine.commitGesture(more.id, sample(410, 110, { shift: true }))
    expect(points(engine).anchors).toBe(3)
  })

  it("traverses anchors, handles and segments across contours", () => {
    const two = new PathBuilder().moveTo(0, 0).cubicTo(10, 0, 20, 10, 30, 10).moveTo(100, 100).lineTo(120, 100).build()
    const engine = editing([pathEl(0, two)])
    const seen: Array<string> = []
    for (let i = 0; i < 12; i++) {
      engine.selectPoints({ kind: "traverse", step: 1 })
      const focus = engine.session.points.marks.focus ?? null
      seen.push(focus === null ? "none" : focus.kind)
      if (focus === null) break
    }
    expect(seen).toEqual(["anchor", "handle", "segment", "anchor", "handle", "anchor", "segment", "anchor", "none"])
  })

  it("toggles a focused segment and speaks each focus", () => {
    const two = new PathBuilder().moveTo(0, 0).cubicTo(10, 0, 20, 10, 30, 10).moveTo(100, 100).lineTo(120, 100).build()
    const engine = editing([pathEl(0, two)])
    const said: Array<string> = []
    for (let i = 0; i < 3; i++) {
      engine.selectPoints({ kind: "traverse", step: 1 })
      said.push(points(engine).focus)
    }
    expect(said).toEqual(["Point 1 of 4, Corner", "Out-handle, point 1", "Segment 1"])
    const focus = engine.session.points.marks.focus
    if (focus === null || focus.kind !== "segment") throw new Error("no segment focus")
    engine.selectPoints({ kind: "toggle-focus" })
    expect(engine.session.points.marks.segments).toEqual([focus.segment])
    expect(points(engine).summary).toBe("1 segment selected")
    expect(points(engine).focus).toBe("Segment 1, selected")
    engine.selectPoints({ kind: "toggle-focus" })
    expect(engine.session.points.marks.segments).toEqual([])
  })
})

describe("anchor drags", () => {
  it("clears holds and keeps the revision when history admission rejects", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    const before = pathOf(engine)
    const revision = engine.document.revision
    const undos = undoCount(engine)
    const started = engine.startGesture({ kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(230, 140))
    const limits = historyLimits as { payload: number }
    const payload = limits.payload
    limits.payload = 8
    try {
      expect(engine.commitGesture(started.id).kind).toBe("rejected")
    } finally {
      limits.payload = payload
    }
    expect(engine.document.revision).toBe(revision)
    expect(pathOf(engine)).toBe(before)
    expect(engine.session.gesture).toBeNull()
    expect(undoCount(engine)).toBe(undos)
    expect(points(engine).active).toBe(true)
    expect(points(engine).anchors).toBe(1)
  })

  it("commits the final evaluated candidate", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    const started = engine.startGesture({ kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(230, 140))
    const preview = previewOf(engine)
    if (preview === null || preview.kind !== "points" || preview.result.kind !== "changed") throw new Error("no preview")
    const candidate = preview.result.path
    expect(engine.commitGesture(started.id).kind).toBe("applied")
    const after = pathOf(engine).path
    expect(Array.from(after.records().coords)).toEqual(Array.from(candidate.records().coords))
    expect(Array.from(after.records().tags)).toEqual(Array.from(candidate.records().tags))
    expect(Array.from(after.records().meta)).toEqual(Array.from(candidate.records().meta))
    expect(after.chunks.every((chunk) => chunk.version > 0)).toBe(true)
    expect(nodesOf(engine)[1]).toEqual({ x: 130, y: 40 })
  })

  it("moves the selection with its own handles and leaves neighbour handles", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    drag(engine, { kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false }, sample(200, 110))
    const topo = new Topology(pathOf(engine).path)
    expect(topo.inHandle(1)).toEqual({ x: 70, y: -30 })
    expect(topo.outHandle(1)).toEqual({ x: 130, y: 50 })
    expect(topo.outHandle(0)).toEqual({ x: 30, y: -40 })
    expect(topo.inHandle(2)).toEqual({ x: 170, y: 40 })
  })

  it("Shift locks one axis", () => {
    const engine = editing([pathEl(0, zigzag())])
    drag(engine, { kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false }, sample(240, 105, { shift: true }))
    expect(nodesOf(engine)[1]).toEqual({ x: 140, y: 0 })
  })

  it("snaps the grabbed anchor to its own still anchors and Mod turns it off", () => {
    const engine = loadedEngine([pathEl(0, new PathBuilder().moveTo(0, 0).lineTo(100, 50).lineTo(200, 0).build())])
    engine.setSnap(true)
    engine.enterPoints("p0")
    drag(engine, { kind: "anchors", at: { x: 200, y: 150 }, node: 1, pull: false }, sample(203, 104))
    expect(nodesOf(engine)[1]!.y).toBe(0)
    engine.undo()
    drag(engine, { kind: "anchors", at: { x: 200, y: 150 }, node: 1, pull: false }, sample(203, 104, { mod: true }))
    expect(nodesOf(engine)[1]).toEqual({ x: 103, y: 4 })
  })

  it("never merges an anchor dropped on another", () => {
    const engine = editing([pathEl(0, zigzag())])
    drag(engine, { kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false }, sample(300, 100))
    expect(nodesOf(engine).length).toBe(4)
    expect(nodesOf(engine)[1]).toEqual({ x: 200, y: 0 })
  })

  it("Alt pulls a symmetric pair", () => {
    const engine = editing([pathEl(0, zigzag())])
    drag(engine, { kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: true }, sample(230, 100))
    const topo = new Topology(pathOf(engine).path)
    expect(topo.outHandle(1)).toEqual({ x: 130, y: 0 })
    expect(topo.inHandle(1)).toEqual({ x: 70, y: 0 })
    expect(modeName(topo.mode(1))).toBe("symmetric")
  })
})

describe("handles", () => {
  it("records Corner for an independent handle edit", () => {
    const engine = editing([pathEl(0, smoothWave())])
    drag(engine, { kind: "handle", at: { x: 230, y: 150 }, node: 1, side: "out" }, sample(230, 160, { alt: true }))
    const topo = new Topology(pathOf(engine).path)
    expect(modeName(topo.mode(1))).toBe("corner")
    expect(topo.inHandle(1)).toEqual({ x: 70, y: -40 })
  })

  it("turns the opposite handle under Smooth", () => {
    const engine = editing([pathEl(0, smoothWave())])
    drag(engine, { kind: "handle", at: { x: 230, y: 140 }, node: 1, side: "out" }, sample(240, 100))
    const topo = new Topology(pathOf(engine).path)
    const inside = topo.inHandle(1)!
    expect(modeName(topo.mode(1))).toBe("smooth")
    expect(inside.y).toBeCloseTo(0, 9)
    expect(inside.x).toBeCloseTo(100 - Math.hypot(30, 40), 9)
  })

  it("nudges a focused handle with no anchors selected", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "focus", focus: { kind: "handle", node: 1, side: "out" } })
    expect(points(engine).anchors).toBe(0)
    expect(engine.nudgePoints(1, 0).kind).toBe("applied")
    expect(new Topology(pathOf(engine).path).outHandle(1)).toEqual({ x: 131, y: 40 })
  })

  it("pull and retract act on one side and keep modes", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.pointAction("pull-out")
    let topo = new Topology(pathOf(engine).path)
    expect(topo.curved(topo.outgoing(1))).toBe(true)
    expect(topo.curved(topo.incoming(1))).toBe(false)
    engine.pointAction("retract")
    topo = new Topology(pathOf(engine).path)
    expect(topo.outHandle(1)).toEqual({ x: 100, y: 0 })
    expect(topo.curved(topo.outgoing(1))).toBe(true)
  })
})

describe("bend", () => {
  it("couples at most three spans by default and Alt keeps it local", () => {
    const wave = new PathBuilder()
      .moveTo(0, 0)
      .cubicTo(30, -40, 70, -40, 100, 0, "smooth")
      .cubicTo(130, 40, 170, 40, 200, 0, "smooth")
      .cubicTo(230, -40, 270, -40, 300, 0)
      .build()
    const engine = editing([pathEl(0, wave)])
    const started = engine.startGesture({ kind: "bend", at: { x: 250, y: 130 }, segment: 2, t: 0.5 })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(250, 140))
    const linked = previewOf(engine)
    if (linked === null || linked.kind !== "points") throw new Error("no preview")
    expect(linked.reach.length).toBe(3)
    engine.moveGesture(started.id, sample(250, 140, { alt: true }))
    const local = previewOf(engine)
    if (local === null || local.kind !== "points") throw new Error("no preview")
    expect(local.reach.length).toBe(1)
    engine.commitGesture(started.id)
    const topo = new Topology(pathOf(engine).path)
    expect(topo.outHandle(0)).toEqual({ x: 30, y: -40 })
    expect(topo.inHandle(3)).toEqual({ x: 270, y: -40 })
  })

  it("refuses a bend with gain over 8", () => {
    const engine = editing([pathEl(0, smoothWave())])
    expect(engine.startGesture({ kind: "bend", at: { x: 100, y: 100 }, segment: 1, t: 0.01 }).kind).toBe("rejected")
  })

  it("bends a line into a curve", () => {
    const engine = editing([pathEl(0, zigzag())])
    drag(engine, { kind: "bend", at: { x: 250, y: 100 }, segment: 2, t: 0.5 }, sample(250, 130))
    const topo = new Topology(pathOf(engine).path)
    expect(topo.curved(2)).toBe(true)
    expect(topo.evaluate(2, 0.5).y).toBeCloseTo(30, 9)
  })
})

describe("point commands", () => {
  it("inserts a point without moving the shape and selects it", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "segment", segment: 1, toggle: false })
    const before = new Topology(pathOf(engine).path).evaluate(1, 0.25)
    expect(engine.pointAction("add").kind).toBe("applied")
    const topo = new Topology(pathOf(engine).path)
    expect(topo.allNodes().length).toBe(4)
    expect(topo.evaluate(1, 0.5).x).toBeCloseTo(before.x, 9)
    expect(topo.evaluate(1, 0.5).y).toBeCloseTo(before.y, 9)
    expect(points(engine).anchors).toBe(1)
  })

  it("deletes the last span of a path and the element goes with point mode in one step", () => {
    const engine = editing([pathEl(0, new PathBuilder().moveTo(0, 0).lineTo(10, 0).build())])
    engine.selectPoints({ kind: "all" })
    expect(engine.pointAction("delete").kind).toBe("applied")
    expect(engine.document.byId.has("p0")).toBe(false)
    expect(points(engine).active).toBe(false)
    engine.undo()
    expect(engine.document.byId.has("p0")).toBe(true)
    expect(points(engine).active).toBe(false)
  })

  it("moves the focus after delete and leaves the selection empty", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.pointAction("delete")
    expect(points(engine).anchors).toBe(0)
    expect(nodesOf(engine).length).toBe(3)
    expect(engine.pointAction("delete").kind).toBe("unchanged")
  })

  it("restores the seam and controls on undo after a run delete", () => {
    const engine = editing([pathEl(0, circlePath(), { closed: true })])
    const before = pathOf(engine).path
    engine.selectPoints({ kind: "anchor", node: 0, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 1, toggle: true })
    engine.pointAction("delete")
    engine.undo()
    expect(pathOf(engine).path).toBe(before)
    expect(points(engine).anchors).toBe(2)
  })

  it("shows the fit candidate and applies it once", () => {
    const engine = editing([pathEl(0, circlePath(), { closed: true })])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.openFit()
    expect(points(engine).fit.open).toBe(true)
    const shown = engine.session.points.fit!.result.path
    const revision = engine.document.revision
    engine.cancelFit()
    expect(engine.document.revision).toBe(revision)
    engine.openFit()
    expect(engine.applyFit().kind).toBe("applied")
    expect(Array.from(pathOf(engine).path.records().coords)).toEqual(Array.from(shown.records().coords))
    expect(engine.applyFit().kind).toBe("unchanged")
    expect(undoCount(engine)).toBe(1)
  })

  it("cancels the fit preview on a selection change", () => {
    const engine = editing([pathEl(0, circlePath(), { closed: true })])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.openFit()
    engine.selectPoints({ kind: "anchor", node: 2, toggle: false })
    expect(points(engine).fit.open).toBe(false)
    expect(engine.applyFit().kind).toBe("unchanged")
  })

  it("joins two coincident ends into one merged node", () => {
    const two = new PathBuilder().moveTo(0, 0).lineTo(50, 0).moveTo(50, 0).lineTo(100, 0).build()
    const engine = editing([pathEl(0, two)])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 2, toggle: true })
    expect(engine.pointAction("join").kind).toBe("applied")
    expect(nodesOf(engine)).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }])
    expect(points(engine).anchors).toBe(1)
    expect(engine.history.undo.at(-1)!.label).toBe("Merge endpoints")
  })

  it("closes an open contour with a straight edge and keeps fill none", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "all" })
    engine.pointAction("close")
    const element = pathOf(engine)
    expect(element.closed).toBe(true)
    expect(element.fill).toBe("none")
  })

  it("edits point fields in world coordinates at a fractional origin", () => {
    const engine = editing([pathEl(0, zigzag(), { x: 10.25, y: -3.5 })])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    expect(points(engine).point).toEqual({ x: 110.25, y: -3.5 })
    engine.setPointField({ kind: "point", x: 120.25 })
    expect(nodesOf(engine)[1]).toEqual({ x: 110, y: 0 })
    expect(engine.setPointField({ kind: "point", x: 120.25 }).kind).toBe("unchanged")
    expect(engine.setPointField({ kind: "point", x: Number.NaN }).kind).toBe("rejected")
  })

  it("moves several anchors by one field delta", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 2, toggle: true })
    expect(points(engine).box).toEqual({ x: 200, y: 100, width: 100, height: 0 })
    engine.setPointField({ kind: "point", y: 120 })
    expect(nodesOf(engine).map((p) => p.y)).toEqual([0, 20, 20, 0])
  })

  it("explains disabled actions", () => {
    const engine = editing([pathEl(0, zigzag())])
    expect(points(engine).disabled.add).toBe("Select one segment first")
    expect(engine.pointAction("join").kind).toBe("rejected")
  })

  it("offers Continue only on one open end", () => {
    const engine = editing([pathEl(0, zigzag())])
    expect(points(engine).disabled.continue).toBe("Select one open end")
    engine.selectPoints({ kind: "anchor", node: 3, toggle: false })
    expect(points(engine).disabled.continue).toBeNull()
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    expect(points(engine).disabled.continue).toBe("Select one open end")
    engine.selectPoints({ kind: "anchor", node: 0, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 3, toggle: true })
    expect(points(engine).disabled.continue).toBe("Select one open end")
    const closed = editing([pathEl(0, new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(100, 100).close().build())])
    closed.selectPoints({ kind: "anchor", node: 0, toggle: false })
    expect(points(closed).disabled.continue).toBe("Select one open end")
  })
})

describe("focused handle nudges", () => {
  it("moves the focused handle, not its selected anchor", () => {
    const engine = editing([pathEl(0, smoothWave())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.selectPoints({ kind: "focus", focus: { kind: "handle", node: 1, side: "out" } })
    const anchor = points(engine).point
    const handle = points(engine).handle!
    expect(engine.nudgePoints(5, 0).kind).toBe("applied")
    expect(points(engine).point).toEqual(anchor)
    expect(points(engine).handle).toMatchObject({ x: handle.x + 5, y: handle.y, side: "out" })
    expect(points(engine).anchors).toBe(1)
  })
})

describe("history", () => {
  it("coalesces nudges and breaks the group on a selection change", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.nudgePoints(1, 0)
    engine.nudgePoints(1, 0)
    expect(undoCount(engine)).toBe(1)
    engine.selectPoints({ kind: "anchor", node: 2, toggle: false })
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.nudgePoints(1, 0)
    expect(undoCount(engine)).toBe(2)
  })

  it("restores the point selection on undo and redo in the same editor", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.pointAction("delete")
    expect(points(engine).anchors).toBe(0)
    engine.undo()
    expect(points(engine).anchors).toBe(1)
    expect(points(engine).point).toEqual({ x: 200, y: 100 })
    engine.redo()
    expect(points(engine).anchors).toBe(0)
  })

  it("does not restore marks into a new editor session", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.nudgePoints(0, 5)
    engine.exitPoints()
    engine.enterPoints("p0")
    engine.undo()
    expect(points(engine).active).toBe(true)
    expect(points(engine).anchors).toBe(0)
  })
})

describe("reconcile", () => {
  it("drops refs and cancels candidates when the path changes under the editor", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 3, toggle: false })
    const started = engine.startGesture({ kind: "anchors", at: { x: 400, y: 100 }, node: 3, pull: false })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(420, 100))
    engine.cancelGesture(started.id)
    const other = new PathBuilder().moveTo(0, 0).lineTo(10, 0).moveTo(20, 0).lineTo(30, 0).build()
    engine.run((context) => {
      const before = context.document.byId.get("p0")!
      return planned({ changeSet: { label: "Replace", elements: [{ kind: "update", before, after: { ...before, path: other } as Element }] } })
    })
    expect(points(engine).active).toBe(true)
    expect(points(engine).total).toBe(4)
    expect(engine.session.points.topo!.isNode(3)).toBe(true)
  })

  it("rebinds to a moved origin and keeps valid marks", () => {
    const engine = editing([pathEl(0, zigzag())])
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    engine.run(setFields(["p0"], { x: 150 }))
    expect(points(engine).point).toEqual({ x: 250, y: 100 })
    drag(engine, { kind: "anchors", at: { x: 250, y: 100 }, node: 1, pull: false }, sample(260, 100))
    expect(nodesOf(engine)[1]).toEqual({ x: 110, y: 0 })
    engine.undo()
    engine.undo()
    expect(points(engine).point).toEqual({ x: 200, y: 100 })
  })

  it("refuses a commit whose baseline no longer matches", () => {
    const engine = editing([pathEl(0, zigzag())])
    const started = engine.startGesture({ kind: "anchors", at: { x: 200, y: 100 }, node: 1, pull: false })
    if (started.kind !== "started") throw new Error("no start")
    engine.moveGesture(started.id, sample(220, 100))
    expect(engine.undo().kind).toBe("rejected")
    expect(engine.run(setFields(["p0"], { x: 5 })).kind).toBe("rejected")
    expect(engine.commitGesture(started.id).kind).toBe("applied")
  })
})
