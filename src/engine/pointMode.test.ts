import { describe, expect, it } from "vitest"
import type { Element, PathElement } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder, type PathData } from "../domain/path/path.ts"
import { Topology } from "../domain/path/pathEdit.ts"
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

const undoCount = (engine: EngineCore) => engine.history.undo.length

const previewOf = (engine: EngineCore) => engine.session.gesture?.preview ?? null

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
})

describe("point commands", () => {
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
