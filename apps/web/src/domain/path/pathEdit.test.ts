import { describe, expect, it } from "vitest"
import { cubicAt, type Vec } from "./bezier.ts"
import { aliasBit, PathBuilder, PathData, pathFault, stampPath } from "./path.ts"
import { corner, editablePath, type EditResult, smooth, symmetric, Topology } from "./pathEdit.ts"
import {
  bendSegment,
  convertNodes,
  insertPoint,
  moveNodes
} from "./pathNodes.ts"
import {
  closeContour,
  deletePoints,
  joinEnds,
  openAt
} from "./pathShape.ts"
import { repairModes } from "./pathRepair.ts"
import { random } from "../demo.ts"

const changed = (result: EditResult) => {
  if (result.kind !== "changed") throw new Error(result.kind === "rejected" ? result.problem : "unchanged")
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

const valid = (path: PathData) => expect(pathFault(path)).toBeNull()

describe("topology", () => {
  it("normalizes legacy data only when needed", () => {
    const fine = new PathBuilder().moveTo(0, 0).lineTo(5, 5).build()
    expect(editablePath(fine, false)).toBe(fine)
    const closedLegacy = editablePath(fine, true)
    expect(Array.from(closedLegacy.records().tags)).toEqual([0, 1, 4])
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
      const needs = slow(path)
      expect(repairModes(path).repaired > 0).toBe(needs)
      if (needs) needed++
    }
    expect(needed).toBeGreaterThan(400)
    expect(needed).toBeLessThan(3600)
  })
})
