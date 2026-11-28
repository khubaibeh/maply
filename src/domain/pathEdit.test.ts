import { describe, expect, it } from "vitest"
import { cubicAt, type Vec } from "./bezier.ts"
import { aliasBit, modeCodes, PathBuilder, PathData, pathFault, samePath, stampPath } from "./path.ts"
import {
  bendReach,
  bendSegment,
  closeContour,
  continueBase,
  continueHandle,
  convertNodes,
  corner,
  curveSegments,
  deletePoints,
  deleteSegments,
  type EditResult,
  editablePath,
  insertPoint,
  joinEnds,
  modesNeedRepair,
  moveNodes,
  openAt,
  pullHandle,
  repairModes,
  replaceContour,
  retractHandles,
  reversePath,
  setHandle,
  smooth,
  straighten,
  symmetric,
  Topology,
  transformNodes
} from "./pathEdit.ts"
import { random } from "../engine/testing.ts"

const changed = (result: EditResult) => {
  if (result.kind !== "changed") throw new Error(result.kind === "rejected" ? result.reason : "unchanged")
  return result
}

const close = (a: Vec, b: Vec, digits = 9) => {
  expect(a.x).toBeCloseTo(b.x, digits)
  expect(a.y).toBeCloseTo(b.y, digits)
}

const k = 0.5522847498307936

const circle = (r = 100, mode: "corner" | "smooth" | "symmetric" = "symmetric") =>
  new PathBuilder()
    .moveTo(r, 0, mode)
    .cubicTo(r, k * r, k * r, r, 0, r, mode)
    .cubicTo(-k * r, r, -r, k * r, -r, 0, mode)
    .cubicTo(-r, -k * r, -k * r, -r, 0, -r, mode)
    .cubicHome(k * r, -r, r, -k * r, r, 0)
    .close()
    .build()

const arch = () =>
  new PathBuilder().moveTo(0, 0, "corner").cubicTo(0, -60, 100, -60, 100, 0, "corner").build()

const polyline = (n: number) => {
  const builder = new PathBuilder().moveTo(0, 0)
  for (let i = 1; i < n; i++) builder.lineTo(i * 10, (i % 3) * 5)
  return builder.build()
}

const valid = (path: PathData) => expect(pathFault(path)).toBeNull()

const samples = (topo: Topology, segment: number, n = 40): Array<Vec> =>
  Array.from({ length: n + 1 }, (_, i) => topo.evaluate(segment, i / n))

describe("topology", () => {
  it("reads open, straight closed, aliased and move-only contours", () => {
    const path = new PathBuilder()
      .moveTo(0, 0).lineTo(10, 0).lineTo(10, 10)
      .moveTo(50, 50).lineTo(60, 50).lineTo(60, 60).close()
      .moveTo(200, 200)
      .moveTo(100, 0).cubicTo(110, -10, 120, -10, 130, 0).cubicHome(120, 10, 110, 10, 100, 0).close()
      .build()
    const topo = new Topology(path)
    expect(topo.contours.length).toBe(4)
    const [open, straight, lone, seam] = topo.contours
    expect(topo.nodes(open!)).toEqual([0, 1, 2])
    expect(topo.segments(open!)).toEqual([1, 2])
    expect(topo.nodes(straight!)).toEqual([3, 4, 5])
    expect(topo.segments(straight!)).toEqual([4, 5, 6])
    expect(topo.incoming(3)).toBe(6)
    expect(topo.from(6)).toBe(5)
    expect(topo.to(6)).toBe(3)
    expect(topo.nodes(lone!)).toEqual([7])
    expect(topo.segments(lone!)).toEqual([])
    expect(seam!.alias).toBe(true)
    expect(topo.nodes(seam!)).toEqual([8, 9])
    expect(topo.segments(seam!)).toEqual([9, 10])
    expect(topo.incoming(8)).toBe(10)
    expect(topo.to(10)).toBe(8)
    expect(topo.isEnd(0)).toBe(true)
    expect(topo.isEnd(3)).toBe(false)
  })

  it("shows cubic-equivalent handles on a quadratic", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).quadTo(30, 60, 90, 0).build())
    close(topo.outHandle(0)!, { x: 20, y: 40 })
    close(topo.inHandle(1)!, { x: 50, y: 40 })
  })

  it("normalizes legacy data only when needed", () => {
    const fine = new PathBuilder().moveTo(0, 0).lineTo(5, 5).build()
    expect(editablePath(fine, false)).toBe(fine)
    const closedLegacy = editablePath(fine, true)
    expect(Array.from(closedLegacy.records().tags)).toEqual([0, 1, 4])
  })
})

describe("move anchors", () => {
  it("moves each owned coordinate once and keeps neighbour handles", () => {
    const path = new PathBuilder()
      .moveTo(0, 0).cubicTo(10, -10, 20, -10, 30, 0, "smooth").cubicTo(40, 10, 50, 10, 60, 0).build()
    const topo = new Topology(path)
    const out = changed(moveNodes(topo, [1], 5, 7))
    const next = new Topology(out.path)
    close(next.point(1), { x: 35, y: 7 })
    close(next.inHandle(1)!, { x: 25, y: -3 })
    close(next.outHandle(1)!, { x: 45, y: 17 })
    close(next.outHandle(0)!, { x: 10, y: -10 })
    close(next.inHandle(2)!, { x: 50, y: 10 })
    expect(next.mode(1)).toBe(smooth)
  })

  it("keeps a quadratic when both ends move and elevates it exactly when one end moves", () => {
    const path = new PathBuilder().moveTo(0, 0).quadTo(30, 60, 90, 0).lineTo(120, 0).build()
    const topo = new Topology(path)
    const both = new Topology(changed(moveNodes(topo, [0, 1], 3, 4)).path)
    expect(both.tag(1)).toBe(3)
    close(both.control(1, 0), { x: 33, y: 64 })
    const one = new Topology(changed(moveNodes(topo, [1], 3, 4)).path)
    expect(one.tag(1)).toBe(2)
    close(one.outHandle(0)!, { x: 20, y: 40 })
    close(one.inHandle(1)!, { x: 53, y: 44 })
  })

  it("moves the seam and its aliased return together", () => {
    const topo = new Topology(circle())
    const next = new Topology(changed(moveNodes(topo, [0], 10, 0)).path)
    close(next.point(0), { x: 110, y: 0 })
    close(next.point(4), { x: 110, y: 0 })
    valid(next.path)
  })

  it("copies only the touched chunk", () => {
    const path = polyline(2000)
    const out = stampPath(changed(moveNodes(new Topology(path), [1000], 1, 1)).path)
    const kept = out.chunks.filter((chunk, i) => chunk === path.chunks[i]).length
    expect(kept).toBe(path.chunks.length - 1)
    expect(out.chunks.map((chunk) => chunk.id)).toEqual(path.chunks.map((chunk) => chunk.id))
  })
})

describe("handles", () => {
  const node = () =>
    new Topology(new PathBuilder().moveTo(0, 0).cubicTo(10, 0, 20, -10, 30, -10, "smooth").cubicTo(50, -10, 60, 0, 70, 0).build())

  it("turns the opposite handle under Smooth and keeps its length", () => {
    const topo = node()
    const next = new Topology(changed(setHandle(topo, { node: 1, side: "out" }, { x: 30, y: 0 }, false)).path)
    close(next.inHandle(1)!, { x: 30, y: -20 })
    expect(next.mode(1)).toBe(smooth)
  })

  it("mirrors under Symmetric", () => {
    const topo = new Topology(changed(convertNodes(node(), [1], symmetric)).path)
    const next = new Topology(changed(setHandle(topo, { node: 1, side: "out" }, { x: 40, y: -5 }, false)).path)
    close(next.inHandle(1)!, { x: 20, y: -15 })
    expect(next.mode(1)).toBe(symmetric)
  })

  it("stores Corner for an independent drag even when the handles line up", () => {
    const topo = node()
    const next = new Topology(changed(setHandle(topo, { node: 1, side: "out" }, { x: 45, y: -10 }, true)).path)
    expect(next.mode(1)).toBe(corner)
    close(next.inHandle(1)!, { x: 20, y: -10 })
  })

  it("makes no edit when the handle stays put, with or without Alt", () => {
    const topo = node()
    expect(setHandle(topo, { node: 1, side: "out" }, { x: 50, y: -10 }, true).kind).toBe("unchanged")
  })

  it("rejects a side with no handle", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).lineTo(10, 0).build())
    expect(setHandle(topo, { node: 1, side: "in" }, { x: 3, y: 3 }, false).kind).toBe("rejected")
  })

  it("retracts handles and keeps modes and segment types", () => {
    const topo = node()
    const next = new Topology(changed(retractHandles(topo, [1])).path)
    close(next.inHandle(1)!, next.point(1))
    close(next.outHandle(1)!, next.point(1))
    expect(next.tag(1)).toBe(2)
    expect(next.mode(1)).toBe(smooth)
  })

  it("pulls one side along the auto tangent and leaves the other", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).lineTo(30, 0).lineTo(60, 30).build())
    const next = new Topology(changed(pullHandle(topo, 1, "out")).path)
    expect(next.tag(2)).toBe(2)
    expect(next.tag(1)).toBe(1)
    const h = next.outHandle(1)!
    const length = Math.hypot(h.x - 30, h.y)
    expect(length).toBeCloseTo(Math.hypot(30, 30) / 3, 9)
  })
})

describe("insert", () => {
  it("splits a cubic exactly and selects a Smooth point", () => {
    const topo = new Topology(arch())
    const before = samples(topo, 1)
    const out = changed(insertPoint(topo, 1, 0.3))
    const next = new Topology(out.path)
    expect(out.nodes).toEqual([1])
    expect(next.mode(1)).toBe(smooth)
    for (let i = 0; i <= 40; i++) {
      const u = i / 40
      if (u <= 0.3) close(next.evaluate(1, u / 0.3), before[i]!)
      else close(next.evaluate(2, (u - 0.3) / 0.7), before[i]!)
    }
  })

  it("gives Corner on a stationary split and on a line", () => {
    const cusp = new Topology(new PathBuilder().moveTo(0, 0).cubicTo(100, 100, 0, 100, 100, 0).build())
    expect(new Topology(changed(insertPoint(cusp, 1, 0.5)).path).mode(1)).toBe(corner)
    const line = new Topology(new PathBuilder().moveTo(0, 0).lineTo(10, 0).build())
    const next = new Topology(changed(insertPoint(line, 1, 0.25)).path)
    expect(next.mode(1)).toBe(corner)
    close(next.point(1), { x: 2.5, y: 0 })
  })

  it("drops a Symmetric neighbour to Smooth and adds a line before Z on a straight close", () => {
    const sym = new Topology(circle(100, "symmetric"))
    const next = new Topology(changed(insertPoint(sym, 1, 0.3)).path)
    expect(next.mode(0)).toBe(smooth)
    expect(next.mode(2)).toBe(smooth)
    expect(next.mode(3)).toBe(symmetric)
    const square = new Topology(new PathBuilder().moveTo(0, 0).lineTo(10, 0).lineTo(10, 10).close().build())
    const z = changed(insertPoint(square, 3, 0.5))
    expect(Array.from(z.path.records().tags)).toEqual([0, 1, 1, 1, 4])
    close(new Topology(z.path).point(3), { x: 5, y: 5 })
  })
})

describe("delete", () => {
  it("restores an inserted point by inverse split", () => {
    const topo = new Topology(arch())
    const split = changed(insertPoint(topo, 1, 0.37))
    const back = changed(deletePoints(new Topology(split.path), [1], false))
    const restored = new Topology(back.path)
    for (let i = 0; i < 4; i++) {
      close(restored.control(1, i % 3), topo.control(1, i % 3))
    }
  })

  it("flattens a circle node with plain Delete and fits it back closely", () => {
    const r = 100
    const topo = new Topology(circle(r))
    const plain = new Topology(changed(deletePoints(topo, [1], false)).path)
    const fit = new Topology(changed(deletePoints(topo, [1], true)).path)
    const mid = (view: Topology) => {
      const p = view.evaluate(1, 0.5)
      return Math.hypot(p.x, p.y)
    }
    expect(Math.abs(mid(plain) - r)).toBeGreaterThan(0.2 * r)
    expect(Math.abs(mid(fit) - r)).toBeLessThan(0.05 * r)
    expect(plain.contours[0]!.alias).toBe(true)
  })

  it("drops the incident span at an open end", () => {
    const topo = new Topology(polyline(4))
    const out = changed(deletePoints(topo, [0], false))
    expect(Array.from(out.path.records().tags)).toEqual([0, 1, 1])
    close(new Topology(out.path).point(0), { x: 10, y: 5 })
  })

  it("makes the next survivor the new start of a closed contour and keeps its mode", () => {
    const topo = new Topology(circle(100, "smooth"))
    const out = changed(deletePoints(topo, [0], false))
    const next = new Topology(out.path)
    close(next.point(0), { x: 0, y: 100 })
    expect(next.contours[0]!.close).toBeGreaterThan(0)
    valid(out.path)
    expect(out.focus).toBe(0)
  })

  it("keeps a one-knot loop and removes an exhausted contour", () => {
    const lens = new Topology(
      new PathBuilder().moveTo(0, 0).cubicTo(10, -20, 40, -20, 50, 0).cubicHome(40, 20, 10, 20, 0, 0).close().build()
    )
    const loop = changed(deletePoints(lens, [1], false))
    const view = new Topology(loop.path)
    expect(view.nodes(view.contours[0]!)).toEqual([0])
    expect(view.segments(view.contours[0]!)).toEqual([1])
    valid(loop.path)
    const pair = new Topology(new PathBuilder().moveTo(0, 0).lineTo(10, 0).moveTo(50, 50).lineTo(60, 60).build())
    const out = changed(deletePoints(pair, [1], false))
    expect(Array.from(out.path.records().tags)).toEqual([0, 1])
    const gone = changed(deletePoints(new Topology(out.path), [0], false))
    expect(gone.path.count).toBe(0)
  })

  it("keeps move-only contours and zero-length spans elsewhere", () => {
    const path = new PathBuilder()
      .moveTo(500, 500)
      .moveTo(0, 0).lineTo(0, 0).lineTo(10, 0).lineTo(20, 0)
      .build()
    const out = changed(deletePoints(new Topology(path), [4], false))
    expect(Array.from(out.path.records().tags)).toEqual([0, 0, 1, 1])
  })

  it("reconnects several runs once each from the original topology", () => {
    const topo = new Topology(polyline(8))
    const out = changed(deletePoints(topo, [1, 2, 5], false))
    const next = new Topology(out.path)
    expect(next.nodes(next.contours[0]!).map((key) => next.point(key).x)).toEqual([0, 30, 40, 60, 70])
  })
})

describe("convert", () => {
  it("aligns to the bisector and keeps lengths for Smooth", () => {
    const topo = new Topology(new PathBuilder().moveTo(-30, 0).cubicTo(-20, 0, -10, -10, 0, 0).cubicTo(0, 10, 20, 0, 30, 0).build())
    const next = new Topology(changed(convertNodes(topo, [1], smooth)).path)
    const p = next.point(1)
    const a = next.inHandle(1)!
    const b = next.outHandle(1)!
    expect(Math.hypot(a.x - p.x, a.y - p.y)).toBeCloseTo(Math.hypot(10, 10), 9)
    expect(Math.hypot(b.x - p.x, b.y - p.y)).toBeCloseTo(10, 9)
    expect((a.x - p.x) * (b.y - p.y) - (a.y - p.y) * (b.x - p.x)).toBeCloseTo(0, 9)
    expect(next.mode(1)).toBe(smooth)
    expect(convertNodes(next, [1], smooth).kind).toBe("unchanged")
  })

  it("adds auto handles on a line corner and equal lengths for Symmetric", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).lineTo(30, 30).lineTo(60, 0).build())
    const next = new Topology(changed(convertNodes(topo, [1], symmetric)).path)
    const p = next.point(1)
    const a = next.inHandle(1)!
    const b = next.outHandle(1)!
    expect(a.y).toBeCloseTo(30, 9)
    expect(b.y).toBeCloseTo(30, 9)
    expect(Math.hypot(a.x - p.x, a.y - p.y)).toBeCloseTo(Math.hypot(b.x - p.x, b.y - p.y), 9)
    expect(next.mode(1)).toBe(symmetric)
  })

  it("points the tangent across the chord on a two-knot closed path", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(0, 0, "corner").close().build())
    const twoKnots = new Topology(changed(deletePoints(topo, [2], false)).path)
    expect(Array.from(twoKnots.path.records().tags)).toEqual([0, 1, 4])
    const next = new Topology(changed(convertNodes(twoKnots, [1], smooth)).path)
    const a = next.inHandle(1)!
    const b = next.outHandle(1)!
    expect(a.x).toBeCloseTo(100, 9)
    expect(b.x).toBeCloseTo(100, 9)
    expect(Math.abs(b.y)).toBeCloseTo(100 / 3, 9)
    expect(Math.sign(a.y)).toBe(-Math.sign(b.y))
    valid(next.path)
  })

  it("changes only the mode for Corner", () => {
    const topo = new Topology(circle())
    const next = new Topology(changed(convertNodes(topo, [1, 2], corner)).path)
    expect(next.mode(1)).toBe(corner)
    close(next.inHandle(1)!, topo.inHandle(1)!)
  })
})

describe("bend", () => {
  it("moves the picked point by the pointer delta and turns linked neighbours", () => {
    const topo = new Topology(circle(100, "smooth"))
    expect(bendReach(topo, 2, false).length).toBe(3)
    const before = topo.evaluate(2, 0.5)
    const out = changed(bendSegment(topo, 2, 0.5, 10, 10, false))
    const next = new Topology(out.path)
    close(next.evaluate(2, 0.5), { x: before.x + 10, y: before.y + 10 })
    expect(next.mode(1)).toBe(smooth)
    expect(next.mode(2)).toBe(smooth)
    expect(next.control(1, 1)).not.toEqual(topo.control(1, 1))
  })

  it("keeps neighbour controls with Alt and reconciles the end modes", () => {
    const topo = new Topology(circle(100, "symmetric"))
    expect(bendReach(topo, 2, true)).toEqual([2])
    const next = new Topology(changed(bendSegment(topo, 2, 0.5, 10, 10, true)).path)
    expect(next.control(1, 1)).toEqual(topo.control(1, 1))
    expect(next.control(3, 0)).toEqual(topo.control(3, 0))
    expect(next.mode(1)).not.toBe(symmetric)
  })

  it("refuses a gain over 8 and curves a line first", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).lineTo(100, 0).build())
    expect(bendSegment(topo, 1, 0.01, 0, 5, false).kind).toBe("rejected")
    const next = new Topology(changed(bendSegment(topo, 1, 0.5, 0, 20, false)).path)
    expect(next.tag(1)).toBe(2)
    close(next.evaluate(1, 0.5), { x: 50, y: 20 })
  })
})

describe("straighten and curve", () => {
  it("round trips a line through Curve without motion and Straighten makes L", () => {
    const topo = new Topology(new PathBuilder().moveTo(0, 0).lineTo(90, 30).lineTo(120, 0).close().build())
    const curved = new Topology(changed(curveSegments(topo, [1, 3])).path)
    expect(curved.tag(1)).toBe(2)
    close(curved.evaluate(1, 0.5), { x: 45, y: 15 })
    expect(curved.contours[0]!.alias).toBe(true)
    valid(curved.path)
    const straight = new Topology(changed(straighten(curved, [1])).path)
    expect(straight.tag(1)).toBe(1)
  })
})

describe("topology edits", () => {
  it("opens a closed contour with the same centerline and both ends selected", () => {
    const topo = new Topology(circle())
    const out = changed(openAt(topo, 2))
    const next = new Topology(out.path)
    expect(next.contours[0]!.close).toBe(-1)
    expect(next.nodes(next.contours[0]!).length).toBe(5)
    close(next.point(0), topo.point(2))
    close(next.point(4), topo.point(2))
    expect(out.nodes.length).toBe(2)
    valid(out.path)
  })

  it("closes back to one aliased seam after Open with no moves", () => {
    const original = circle()
    const opened = changed(openAt(new Topology(original), 0))
    const closed = changed(closeContour(new Topology(opened.path), 0))
    expect(samePath(closed.path, original)).toBe(true)
  })

  it("breaks an open contour into two", () => {
    const out = changed(openAt(new Topology(polyline(5)), 2))
    const next = new Topology(out.path)
    expect(next.contours.length).toBe(2)
    expect(out.nodes.length).toBe(2)
  })

  it("joins distinct ends with a line and coincident ends with a merge", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(10, 0).moveTo(30, 0).lineTo(40, 0).build()
    const bridged = new Topology(changed(joinEnds(new Topology(path), 1, 2)).path)
    expect(bridged.contours.length).toBe(1)
    expect(bridged.nodes(bridged.contours[0]!).length).toBe(4)
    const touching = new PathBuilder()
      .moveTo(0, 0).cubicTo(5, -5, 10, -5, 10, 0, "smooth")
      .moveTo(20, 0).cubicTo(15, 5, 10, 5, 10, 0, "smooth")
      .build()
    const merged = changed(joinEnds(new Topology(touching), 1, 3))
    const view = new Topology(merged.path)
    expect(view.nodes(view.contours[0]!).length).toBe(3)
    expect(view.mode(1)).toBe(smooth)
    expect(merged.nodes.length).toBe(1)
  })

  it("closes distinct Symmetric ends with a straight edge and reconciles", () => {
    const path = new PathBuilder()
      .moveTo(0, 0, "symmetric").cubicTo(10, -10, 20, -10, 30, 0, "symmetric").build()
    const out = changed(closeContour(new Topology(path), 0))
    expect(Array.from(out.path.records().tags)).toEqual([0, 2, 4])
    const next = new Topology(out.path)
    expect(next.control(1, 0)).toEqual({ x: 10, y: -10 })
    expect(next.mode(0)).toBe(symmetric)
  })

  it("deletes segments and splits the contour", () => {
    const square = new Topology(new PathBuilder().moveTo(0, 0).lineTo(10, 0).lineTo(10, 10).lineTo(0, 10).close().build())
    const opened = new Topology(changed(deleteSegments(square, [2])).path)
    expect(opened.contours.length).toBe(1)
    expect(opened.contours[0]!.close).toBe(-1)
    close(opened.point(0), { x: 10, y: 10 })
    const two = new Topology(changed(deleteSegments(square, [1, 3])).path)
    expect(two.contours.length).toBe(2)
    const line = new Topology(changed(deleteSegments(new Topology(polyline(5)), [2])).path)
    expect(line.contours.length).toBe(2)
  })

  it("continues from either end with the stored mode", () => {
    const path = new PathBuilder().moveTo(0, 0, "smooth").cubicTo(0, -10, 20, -10, 20, 0, "smooth").build()
    const topo = new Topology(path)
    const end = continueBase(topo, 1)!
    expect(end.reversed).toBe(false)
    const handle = continueHandle(topo.point(1), smooth, end.inHandle, { x: 50, y: 0 })
    close(handle, { x: 20, y: 10 })
    const start = continueBase(topo, 0)!
    expect(start.reversed).toBe(true)
    close(start.knots[start.knots.length - 1]!, { x: 0, y: 0 })
    const grown = changed(replaceContour(topo, 0, {
      knots: [...start.knots, { x: -30, y: 0, mode: modeCodes.corner }],
      spans: [...start.spans, { tag: 1, c: [] }],
      closed: false
    }))
    valid(grown.path)
    expect(grown.path.count).toBe(3)
  })

  it("reverses twice to the identity", () => {
    const path = circle()
    const once = reversePath(new Topology(path), 0)
    const twice = reversePath(new Topology(once), 0)
    expect(samePath(twice, path)).toBe(true)
  })
})

describe("transform points", () => {
  it("scales selected anchors and owned handles and keeps Smooth", () => {
    const topo = new Topology(circle(100, "smooth"))
    const next = new Topology(changed(transformNodes(topo, [0, 1, 2, 3], 2, 0.5, 0, 0)).path)
    for (const node of [0, 1, 2, 3]) expect(next.mode(node)).toBe(smooth)
    close(next.point(1), { x: 0, y: 50 })
  })
})

describe("mode repair", () => {
  it("downgrades a contradiction once", () => {
    const path = new PathBuilder().moveTo(0, 0).cubicTo(0, -10, 10, -10, 10, 0, "symmetric").cubicTo(20, -10, 30, 0, 40, 0).build()
    const fixed = repairModes(path)
    expect(fixed.repaired).toBe(1)
    expect(new Topology(fixed.path).mode(1)).toBe(corner)
    expect(repairModes(fixed.path).repaired).toBe(0)
  })
})

describe("random invariants", () => {
  it("keeps the shape through random splits and restores bytes on delete", () => {
    const rand = random(11)
    for (let round = 0; round < 40; round++) {
      const c = [0, 0, rand() * 100, rand() * 100 - 50, rand() * 100, rand() * 100 - 50, 100, 0]
      const path = new PathBuilder().moveTo(c[0]!, c[1]!).cubicTo(c[2]!, c[3]!, c[4]!, c[5]!, c[6]!, c[7]!).build()
      const topo = new Topology(path)
      const t = 0.1 + rand() * 0.8
      const split = changed(insertPoint(topo, 1, t))
      const next = new Topology(split.path)
      for (let i = 0; i <= 10; i++) {
        const u = i / 10
        const want = cubicAt([c[0]!, c[1]!, c[2]!, c[3]!, c[4]!, c[5]!, c[6]!, c[7]!], u)
        const got = u <= t ? next.evaluate(1, u / t) : next.evaluate(2, (u - t) / (1 - t))
        close(got, want, 7)
      }
      const back = deletePoints(next, [1], false)
      if (back.kind === "changed") {
        const restored = new Topology(back.path)
        close(restored.control(1, 0), topo.control(1, 0), 5)
      }
    }
  })

  it("never writes a structural fault", () => {
    const rand = random(5)
    let path = circle()
    for (let step = 0; step < 60; step++) {
      const topo = new Topology(path)
      const nodes = topo.allNodes()
      const segments = topo.allSegments()
      if (nodes.length === 0) break
      const node = nodes[Math.floor(rand() * nodes.length)]!
      const segment = segments[Math.floor(rand() * segments.length)]
      const roll = rand()
      const result = roll < 0.3 && segment !== undefined
        ? insertPoint(topo, segment, 0.5)
        : roll < 0.45 ? openAt(topo, node)
        : roll < 0.6 ? convertNodes(topo, [node], [corner, smooth, symmetric][Math.floor(rand() * 3)]!)
        : roll < 0.7 ? deletePoints(topo, [node], rand() < 0.5)
        : roll < 0.8 && segment !== undefined ? bendSegment(topo, segment, 0.5, rand() * 10, rand() * 10, rand() < 0.5)
        : roll < 0.9 ? closeContour(topo, topo.contourOf[node]!)
        : moveNodes(topo, [node], rand() * 5, rand() * 5)
      if (result.kind === "changed") {
        path = stampPath(result.path)
        valid(path)
        expect(repairModes(path).repaired).toBe(0)
      }
    }
    expect(path.records().meta.every((value) => (value & ~(aliasBit | 3)) === 0)).toBe(true)
  })
})

describe("mode repair check", () => {
  const modes = ["unspecified", "corner", "smooth", "symmetric"] as const

  const randomPath = (rand: () => number): PathData => {
    const builder = new PathBuilder()
    const contours = 1 + Math.floor(rand() * 3)
    const at = () => Math.round(rand() * 40) - 20
    for (let c = 0; c < contours; c++) {
      const mode = () => modes[Math.floor(rand() * 4)]!
      let x = at()
      let y = at()
      const sx = x
      const sy = y
      builder.moveTo(x, y, mode())
      const spans = Math.floor(rand() * 5)
      let lastOut = { x: x + at(), y: y + at() }
      for (let k = 0; k < spans; k++) {
        const nx = at()
        const ny = at()
        const kind = rand()
        const mirror = rand() < 0.5
        const c1 = mirror ? lastOut : { x: x + at(), y: y + at() }
        const c2 = { x: nx + at(), y: ny + at() }
        if (kind < 0.3) builder.lineTo(nx, ny, mode())
        else if (kind < 0.55) builder.quadTo(c1.x, c1.y, nx, ny, mode())
        else builder.cubicTo(c1.x, c1.y, c2.x, c2.y, nx, ny, mode())
        lastOut = { x: 2 * nx - c2.x, y: 2 * ny - c2.y }
        x = nx
        y = ny
      }
      const end = rand()
      if (spans > 0 && end < 0.3) builder.close()
      else if (spans > 0 && end < 0.6) builder.cubicHome(lastOut.x, lastOut.y, sx + at(), sy + at(), sx, sy).close()
    }
    return builder.build()
  }

  const slow = (path: PathData): boolean => {
    const topo = new Topology(path)
    return topo.allNodes().some((node) => topo.fittedMode(node) !== topo.mode(node))
  }

  it("agrees with the topology on random mixed paths", () => {
    const rand = random(23)
    let needed = 0
    for (let i = 0; i < 4000; i++) {
      const path = randomPath(rand)
      expect(pathFault(path)).toBeNull()
      const fast = modesNeedRepair(path)
      expect(fast).toBe(slow(path))
      expect(repairModes(path).repaired > 0).toBe(fast)
      if (fast) needed++
    }
    expect(needed).toBeGreaterThan(400)
    expect(needed).toBeLessThan(3600)
  })
})
