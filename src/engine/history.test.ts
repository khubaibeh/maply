import { describe, expect, it } from "vitest"
import type { ChangeSet, Element } from "../domain/model.ts"
import { PathBuilder, PathData, setPoint } from "../domain/path/path.ts"
import { addElements, moveBy, removeElements, rename, setFields } from "./edits.ts"
import type { EngineCore } from "./engine.ts"
import { entryCost, type HistoryEntry, historyLimits } from "./history.ts"
import type { SelectionRef } from "./session.ts"
import { loadedEngine } from "./testing.ts"
import { makeElements, random } from "../domain/demo.ts"

const fieldBytes = (value: unknown): number => {
  if (typeof value === "number" || typeof value === "boolean" || value === null) return 8
  if (typeof value === "string") return 16 + value.length * 2
  if (value instanceof PathData) return 64 + value.byteLength + value.chunks.length * 64
  if (typeof value === "object" && value !== null) {
    return Object.values(value).reduce((n: number, v) => n + 8 + fieldBytes(v), 64)
  }
  return 8
}

const pathDelta = (from: PathData, to: PathData): number =>
  from.chunks.reduce((n, chunk) => to.chunks.includes(chunk) ? n : n + 64 + chunk.byteLength, 64)

const wholeBytes = (element: Element): number =>
  Object.values(element).reduce((n: number, v) => n + 8 + fieldBytes(v), 64)

const sideBytes = (changeSet: ChangeSet, side: "before" | "after"): number => {
  if (changeSet.transform?.certified === true && changeSet.canvas === undefined && changeSet.grid === undefined) {
    return changeSet.elements.length * 32 + (changeSet.name === undefined ? 0 : fieldBytes(changeSet.name[side]))
  }
  let n = 0
  for (const change of changeSet.elements) {
    if (change.kind === "add") n += side === "after" ? wholeBytes(change.after) : 0
    else if (change.kind === "remove") n += side === "before" ? wholeBytes(change.before) : 0
    else {
      const mine = change[side] as unknown as Record<string, unknown>
      const other = change[side === "before" ? "after" : "before"] as unknown as Record<string, unknown>
      for (const key of Object.keys(mine)) {
        const value = mine[key]
        const twin = other[key]
        if (value === twin) continue
        n += 8 + (value instanceof PathData && twin instanceof PathData ? pathDelta(value, twin) : fieldBytes(value))
      }
    }
  }
  if (changeSet.canvas !== undefined) n += fieldBytes(changeSet.canvas[side])
  if (changeSet.name !== undefined) n += fieldBytes(changeSet.name[side])
  return n
}

const structure = (changeSet: ChangeSet): number => {
  const t = changeSet.transform
  if (t?.certified === true && changeSet.canvas === undefined && changeSet.grid === undefined) {
    return 64 * 3 + fieldBytes(changeSet.label) + changeSet.elements.length * 48 + t.members.byteLength
  }
  return 64 + fieldBytes(changeSet.label) + changeSet.elements.length * 48 +
    (t === undefined ? 0 : 128 + t.members.byteLength)
}

const selection = (ref: SelectionRef): number => 128 + ref.ids.length * 40 + ref.slots.byteLength

const brute = (entry: HistoryEntry, side: "undo" | "redo"): number =>
  sideBytes(entry.changeSet, side === "undo" ? "before" : "after") + structure(entry.changeSet) + entryCost +
  selection(entry.selectionBefore) +
  (entry.selectionAfter === entry.selectionBefore ? 0 : selection(entry.selectionAfter))

const bruteTotal = (engine: EngineCore): number =>
  engine.history.undo.reduce((n, entry) => n + brute(entry, "undo"), 0) +
  engine.history.redo.reduce((n, entry) => n + brute(entry, "redo"), 0)

describe("history bytes", () => {
  it("match a brute-force count over random undo, redo and eviction", () => {
    const engine = loadedEngine(makeElements(400, 21))
    const rand = random(4)
    const ids = () => engine.document.order
    const someIds = (n: number) => Array.from({ length: n }, () => ids()[Math.floor(rand() * ids().length)]!)
    for (let step = 0; step < 1500; step++) {
      const roll = rand()
      if (roll < 0.12) {
        engine.select({ kind: "set", ids: someIds(1 + Math.floor(rand() * 30)) })
        engine.run(moveBy(rand() * 10, rand() * 10))
      } else if (roll < 0.25) {
        if (rand() < 0.2) engine.select({ kind: "set", ids: someIds(1 + Math.floor(rand() * 30)) })
        engine.run(moveBy(rand() * 4 - 2, rand() * 4 - 2, "nudge"))
      } else if (roll < 0.4) {
        engine.select({ kind: "set", ids: someIds(1 + Math.floor(rand() * 5)) })
        engine.run(setFields("selection", { fill: `#${Math.floor(rand() * 999)}` }, rand() < 0.5 ? { coalesce: "fill" } : {}))
      } else if (roll < 0.5) {
        engine.run(rename(someIds(1)[0]!, `n${Math.floor(rand() * 50)}`))
      } else if (roll < 0.55) {
        engine.run(addElements([{
          type: "text",
          name: "t",
          locked: false,
          visible: true,
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          text: "x".repeat(Math.floor(rand() * 200)),
          fontSize: 12,
          fill: "#000000",
          bindable: false
        }]))
      } else if (roll < 0.6) {
        engine.select({ kind: "set", ids: someIds(1 + Math.floor(rand() * 4)) })
        engine.run(removeElements())
      } else if (roll < 0.65) {
        const path = Array.from(engine.document.byId.values()).find((element) => element.type === "path")
        if (path !== undefined && path.type === "path") {
          engine.run(() => ({
            kind: "planned",
            plan: {
              changeSet: {
                label: "Point",
                elements: [{ kind: "update", before: path, after: { ...path, path: setPoint(path.path, 0, 0, rand(), rand()) } }]
              }
            }
          }))
        }
      } else if (roll < 0.82) engine.undo()
      else engine.redo()
      expect(engine.history.retainedBytes).toBe(bruteTotal(engine))
      expect(engine.history.undo.length + engine.history.redo.length).toBeLessThanOrEqual(historyLimits.entries)
    }
    expect(engine.history.evicted).toBeGreaterThan(0)
  })

  it("merges nudges of one selection into one group move that undoes and redoes", () => {
    const engine = loadedEngine(makeElements(300, 5))
    const start = new Map(engine.document.byId)
    engine.select({ kind: "set", ids: engine.document.order.slice(40, 140) })
    for (const [dx, dy] of [[0.5, 0], [0.25, -1], [-2, 0.75], [1, 1]] as const) {
      expect(engine.run(moveBy(dx, dy, "nudge")).kind).toBe("applied")
    }
    expect(engine.history.undo.length).toBe(1)
    const entry = engine.history.undo[0]!
    expect(entry.changeSet.transform?.certified).toBe(true)
    expect(entry.changeSet.transform?.matrix.e).toBeCloseTo(-0.25, 9)
    expect(entry.changeSet.transform?.matrix.f).toBeCloseTo(0.75, 9)
    const moved = new Map(engine.document.byId)
    for (const change of entry.changeSet.elements) {
      if (change.kind !== "update") throw new Error("not an update")
      expect(change.before).toBe(start.get(change.before.id))
      expect(change.after).toBe(moved.get(change.after.id))
    }
    const probe = engine.document.order.slice(40, 140).map((id) => engine.document.byId.get(id)!).find((e) => e.type === "rect")!
    engine.undo()
    expect(new Map(engine.document.byId)).toEqual(start)
    engine.redo()
    expect(engine.document.byId.get(probe.id)).toBe(probe)
    engine.select({ kind: "none" })
    const box = engine.projections.get("selection")
    expect(box.box).toBeNull()
    engine.select({ kind: "set", ids: [probe.id] })
    const at = engine.projections.get("selection").box!
    const hit = engine.pickAt({ x: at.x + at.width / 2, y: at.y + at.height / 2 }, 1)
    expect(hit === null ? null : engine.document.byId.get(hit)!.orderKey >= probe.orderKey).toBe(true)
    engine.undo()
    expect(engine.pickAt({ x: at.x + at.width / 2 + 0.5, y: at.y + at.height / 2 - 0.75 }, 1)).not.toBeNull()
  })

  it("rejects a payload over 32 MB before any write", () => {
    const engine = loadedEngine(makeElements(10, 2))
    const revision = engine.document.revision
    const outcome = engine.run(addElements([{
      type: "text",
      name: "big",
      locked: false,
      visible: true,
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      text: "x".repeat(17_000_000),
      fontSize: 12,
      fill: "#000000",
      bindable: false
    }]))
    expect(outcome.kind).toBe("rejected")
    expect(engine.document.revision).toBe(revision)
    expect(engine.history.undo.length).toBe(0)
  })

  it("evicts by bytes over 64 MiB", () => {
    const engine = loadedEngine(makeElements(10, 2))
    engine.run(addElements([{
      type: "text",
      name: "big",
      locked: false,
      visible: true,
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      text: "",
      fontSize: 12,
      fill: "#000000",
      bindable: false
    }]))
    const id = engine.session.selection.ids[0]!
    for (let i = 0; i < 6; i++) engine.run(setFields([id], { text: String(i).repeat(8_000_000) }))
    expect(engine.history.retainedBytes).toBeLessThanOrEqual(historyLimits.bytes)
    expect(engine.history.evicted).toBeGreaterThan(0)
    expect(engine.history.retainedBytes).toBe(bruteTotal(engine))
  })
})

describe("path history charges", () => {
  it("charges only the chunks a point edit replaced on a 50k-segment path", () => {
    const builder = new PathBuilder().moveTo(0, 0)
    for (let i = 1; i <= 50_000; i++) builder.lineTo(i, i % 7)
    const engine = loadedEngine([])
    engine.run(addElements([{
      type: "path",
      name: "long",
      locked: false,
      visible: true,
      x: 0,
      y: 0,
      path: builder.build(),
      closed: false,
      fill: "none",
      stroke: "#000000",
      strokeWidth: 1,
      bindable: true
    }]))
    const element = engine.document.byId.get(engine.session.selection.ids[0]!)!
    if (element.type !== "path") throw new Error("not a path")
    expect(element.path.chunks.length).toBeGreaterThan(100)
    const after = { ...element, path: setPoint(element.path, 25_000, 0, 5, 5) }
    engine.run(() => ({
      kind: "planned",
      plan: { changeSet: { label: "Point", elements: [{ kind: "update", before: element, after }] } }
    }))
    const entry = engine.history.undo.at(-1)!
    const chunk = element.path.chunks[element.path.locate(25_000)]!
    expect(entry.beforeBytes).toBe(8 + 64 + 64 + chunk.byteLength)
    expect(entry.afterBytes).toBe(entry.beforeBytes)
    expect(entry.beforeBytes).toBeLessThan(element.path.byteLength / 100)
  })
})
