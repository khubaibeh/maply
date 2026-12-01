import { it as effectIt } from "@effect/vitest"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { addElements, moveBy, removeElements, rename, reorder, restack, setFields } from "./edits.ts"
import { EngineInstance } from "./service.ts"
import { loadedEngine, project, testEngine } from "./testing.ts"
import { makeElements } from "../domain/demo.ts"
import { Topic } from "./topics.ts"

const sample = (x: number, y: number) => ({ x, y, shift: false, alt: false, mod: true })

describe("engine", () => {
  it("follows the mode table", () => {
    const engine = testEngine()
    expect(engine.mode()).toBe("loading")
    expect(engine.run(moveBy(1, 1))).toEqual({ kind: "rejected", error: { kind: "loading" } })
    expect(engine.select({ kind: "all" }).kind).toBe("rejected")
    expect(engine.pickAt({ x: 0, y: 0 }, 1)).toBeNull()
    engine.setMode("read-only")
    expect(engine.select({ kind: "all" }).kind).toBe("selected")
    expect(engine.run(moveBy(1, 1))).toEqual({ kind: "rejected", error: { kind: "read-only" } })
    engine.setMode("ready")
    expect(engine.applyRemote(engine.document.generation, { elements: [], removed: [] }).kind).toBe("rejected")
    engine.close()
    engine.setMode("ready")
    expect(engine.mode()).toBe("closed")
    expect(engine.slice({ generation: engine.document.generation, topic: "doc" })).toBeNull()
  })

  it("keeps a gesture in the preview until commit, and cancel writes nothing", () => {
    const engine = loadedEngine(makeElements(200, 1))
    const commits: Array<number> = []
    engine.onCommit((commit) => commits.push(commit.revision))
    engine.select({ kind: "set", ids: ["e1", "e2"] })
    const before = engine.document.byId.get("e1")
    const started = engine.startGesture({ kind: "move", at: { x: 0, y: 0 } })
    if (started.kind !== "started") throw new Error("not started")
    expect(engine.moveGesture(started.id, sample(10, 10)).kind).toBe("moved")
    expect(engine.document.byId.get("e1")).toBe(before)
    expect(engine.select({ kind: "none" })).toEqual({ kind: "rejected", error: { kind: "busy" } })
    expect(engine.run(moveBy(1, 1))).toEqual({ kind: "rejected", error: { kind: "busy" } })
    expect(engine.cancelGesture(started.id).kind).toBe("cancelled")
    expect(engine.document.byId.get("e1")).toBe(before)
    expect(commits).toEqual([])
    expect(engine.moveGesture(started.id, sample(1, 1))).toEqual({ kind: "rejected", error: { kind: "stale" } })

    engine.setSnap(false)
    const again = engine.startGesture({ kind: "move", at: { x: 0, y: 0 } })
    if (again.kind !== "started") throw new Error("not started")
    expect(again.id).not.toBe(started.id)
    engine.moveGesture(again.id, sample(5, 5))
    const outcome = engine.commitGesture(again.id, sample(20, 30))
    expect(outcome.kind).toBe("applied")
    const after = engine.document.byId.get("e1")!
    if (after.type === "rect" && before?.type === "rect") {
      expect(Math.abs(after.x - before.x - 20)).toBeLessThan(1)
      expect(Math.abs(after.y - before.y - 30)).toBeLessThan(1)
    }
    expect(commits.length).toBe(1)
    expect(engine.history.undo.length).toBe(1)
    expect(engine.commitGesture(again.id)).toEqual({ kind: "rejected", error: { kind: "stale" } })
    engine.undo()
    expect(engine.document.byId.get("e1")).toBe(before)
  })

  it("blocks move and resize on locked elements", () => {
    const engine = loadedEngine(makeElements(20, 2))
    engine.run(setFields(["e3"], { locked: true }))
    engine.select({ kind: "set", ids: ["e3", "e4"] })
    expect(engine.startGesture({ kind: "move", at: { x: 0, y: 0 } })).toEqual({
      kind: "rejected",
      error: { kind: "locked", ids: ["e3"] }
    })
    expect(engine.pickHandle({ x: 0, y: 0 })).toBeNull()
    engine.select({ kind: "all" })
    expect(engine.session.selection.membership.has("e3")).toBe(false)
  })

  it("rejects edits to missing ids and edits during planning", () => {
    const engine = loadedEngine(makeElements(20, 2))
    expect(engine.run(rename("nope", "x")).kind).toBe("rejected")
    let inner: unknown = null
    engine.run(() => {
      inner = engine.run(moveBy(1, 1))
      return { kind: "planned", plan: { changeSet: { label: "x", elements: [] } } }
    })
    expect(inner).toEqual({ kind: "rejected", error: { kind: "busy" } })
    let nested: unknown = null
    engine.onCommit(() => {
      nested = engine.undo()
    })
    engine.run(rename("e1", "fresh_name"))
    expect(nested).toEqual({ kind: "rejected", error: { kind: "busy" } })
  })

  it("selects by intent, including a range over rows", () => {
    const engine = loadedEngine(makeElements(100, 3))
    const filter = { search: "", types: [], issuesOnly: false }
    const order = engine.projections.order(filter)
    engine.select({ kind: "set", ids: [order.idAt(10)] })
    engine.select({ kind: "range", to: order.idAt(20), filter })
    expect(engine.session.selection.size).toBe(11)
    engine.select({ kind: "range", to: order.idAt(5), filter })
    expect(engine.session.selection.size).toBe(6)
    engine.select({ kind: "toggle", id: order.idAt(5) })
    expect(engine.session.selection.size).toBe(5)
    engine.select({ kind: "rect", rect: { x: 0, y: 0, width: 5000, height: 5000 }, inside: true, add: false })
    expect(engine.session.selection.size).toBeGreaterThan(0)
  })

  it("selects the listed rows that pass the filter, without locked or hidden ones", () => {
    const engine = loadedEngine(makeElements(100, 3))
    const filter = { search: "", types: ["rect" as const], issuesOnly: false }
    const listed = engine.projections.order(filter)
    engine.run(setFields([listed.idAt(0)], { locked: true }))
    engine.run(setFields([listed.idAt(1)], { visible: false }))
    engine.select({ kind: "listed", filter })
    const picked = engine.session.selection.ids
    expect(picked.length).toBe(listed.length - 2)
    expect(picked.every((id) => engine.document.byId.get(id)!.type === "rect")).toBe(true)
    expect(engine.session.selection.membership.has(listed.idAt(0))).toBe(false)
    expect(engine.session.selection.membership.has(listed.idAt(1))).toBe(false)
    engine.select({ kind: "all" })
    expect(engine.session.selection.size).toBe(98)
  })

  it("selects all unlocked, shown elements in document order, before and after an undone delete", () => {
    const elements = makeElements(9000, 4).map((element, i) =>
      i % 13 === 2 ? { ...element, locked: true } : i % 17 === 5 ? { ...element, visible: false } : element
    )
    const engine = loadedEngine(elements)
    const want = () => [...engine.document.byId.values()].filter((element) => !element.locked && element.visible).map((e) => e.id)
    const check = () => {
      engine.select({ kind: "all" })
      const selection = engine.session.selection
      expect(selection.ids).toEqual(want())
      expect(selection.primary).toBe(want().at(-1))
      expect([...selection.slots]).toEqual(selection.ids.map((id) => engine.indexes.slotOf.get(id)))
      expect(selection.membership.has(selection.ids[0]!)).toBe(true)
      expect(selection.membership.has(elements[2]!.id)).toBe(false)
    }
    check()
    engine.run(setFields([elements[40]!.id], { locked: true }))
    engine.run(addElements([{ type: "rect", name: "late", locked: false, visible: true, x: 1, y: 2, width: 3, height: 4, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }]))
    check()
    engine.select({ kind: "set", ids: [elements[100]!.id, elements[3]!.id] })
    engine.run(removeElements())
    check()
    engine.undo()
    check()
    engine.select({ kind: "set", ids: [elements[7]!.id] })
    engine.run(removeElements())
    check()
  })

  it("publishes frame marks once per flush", () => {
    const engine = loadedEngine(makeElements(10, 4))
    const seen: Array<number> = []
    engine.onFrame(Topic.selection | Topic.hover, (changed) => seen.push(changed))
    engine.flush()
    seen.length = 0
    engine.hover("e1")
    engine.select({ kind: "set", ids: ["e2"] })
    engine.hover("e2")
    engine.flush()
    engine.flush()
    expect(seen).toEqual([Topic.selection | Topic.hover])
  })

  it("serves windows of rows and cells with a generation check", () => {
    const engine = loadedEngine(makeElements(2000, 5))
    const generation = engine.document.generation
    const window = engine.rows({ generation, filter: { search: "rect_1", types: [], issuesOnly: false }, start: 0, count: 50 })
    expect(window?.rows.length).toBe(50)
    expect(window?.rows.every((row) => row.name.includes("rect_1"))).toBe(true)
    expect(window?.rows.slice(0, 4).map((row) => row.name)).toEqual(["rect_1", "rect_10", "rect_11", "rect_12"])
    expect(engine.rows({ generation: generation + 99, filter: { search: "", types: [], issuesOnly: false }, start: 0, count: 5 }))
      .toBeNull()
    engine.run(rename("e1", "bad name"))
    const issues = engine.rows({ generation, filter: { search: "", types: [], issuesOnly: true }, start: 0, count: 10 })
    expect(issues?.rows.map((row) => row.id)).toContain("e1")
    expect(issues?.rows.find((row) => row.id === "e1")?.issues).toContain("spaces")
    engine.run(rename("e2", engine.document.byId.get("e3")!.name))
    expect(engine.indexes.issuesOf("e3")).toContain("duplicate")
  })

  it("narrows a longer search from the last list in the fresh order", () => {
    const elements = makeElements(400, 5).map((element, i) => i % 7 === 0 ? { ...element, name: "Rect_1" } : element)
    const listed = (engine: ReturnType<typeof loadedEngine>, search: string) =>
      engine.rows({ generation: engine.document.generation, filter: { search, types: [], issuesOnly: false }, start: 0, count: 500 })
        ?.rows.map((row) => row.id)
    const typed = loadedEngine(elements)
    for (const search of ["e", "e_"]) listed(typed, search)
    expect(listed(typed, "e_1")).toEqual(listed(loadedEngine(elements), "e_1"))
    typed.run(rename("e3", "rect_12"))
    const fresh = loadedEngine(elements)
    fresh.run(rename("e3", "rect_12"))
    listed(typed, "e_1")
    expect(listed(typed, "e_12")).toEqual(listed(fresh, "e_12"))
  })

  it("ranks a search by match, length, name and stack, however its rows are read", () => {
    const names = ["Wall", "wall", "wall_2", "Wall_10", "door", "a_wall", "wall", "WALL_2", "x", "wall_b", "big_wall"]
    const elements = makeElements(300, 9).map((element, i) => ({ ...element, name: names[i % names.length]! }))
    const ranked = (engine: ReturnType<typeof loadedEngine>, search: string) => {
      const lower = search.toLowerCase()
      const stack = [...engine.document.order].reverse()
      return stack
        .map((id, at) => ({ id, at, name: engine.document.byId.get(id)!.name.toLowerCase() }))
        .filter((row) => row.name.includes(lower))
        .map((row) => ({ ...row, score: row.name === lower ? 0 : row.name.startsWith(lower) ? 1 : 2 }))
        .sort((a, b) =>
          a.score - b.score || a.name.length - b.name.length || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
          a.at - b.at
        )
        .map((row) => row.id)
    }
    const engine = loadedEngine(elements)
    for (const search of ["WALL", "wall_", "a", "wall_1"]) {
      const want = ranked(engine, search)
      const filter = { search, types: [], issuesOnly: false }
      const list = engine.projections.order(filter)
      expect(list.length).toBe(want.length)
      for (let i = want.length - 1; i >= 0; i -= 7) expect(list.indexOf(want[i]!)).toBe(i)
      expect(list.slice(3, 40)).toEqual(want.slice(3, 40))
      expect([...list]).toEqual(want)
      expect(list.indexOf("missing")).toBe(-1)
    }
    engine.run(rename(engine.document.order[5]!, "wall_0"))
    expect([...engine.projections.order({ search: "wall_", types: [], issuesOnly: false })]).toEqual(ranked(engine, "wall_"))
    engine.select({ kind: "set", ids: [engine.document.order[20]!, engine.document.order[42]!] })
    expect(engine.run(reorder("front")).kind).toBe("applied")
    expect([...engine.projections.order({ search: "Wall", types: [], issuesOnly: false })]).toEqual(ranked(engine, "wall"))
  })

  it("reorders and keeps paint order", () => {
    const engine = loadedEngine(makeElements(50, 6))
    engine.select({ kind: "set", ids: ["e0"] })
    engine.run(reorder("front"))
    expect(engine.document.order[engine.document.order.length - 1]).toBe("e0")
    engine.undo()
    expect(engine.document.order[0]).toBe("e0")
  })

  it("restacks a group next to a target in one undo step", () => {
    const engine = loadedEngine(makeElements(6, 8))
    const start = [...engine.document.order]
    const [a, b, c, d, e, f] = start as [string, string, string, string, string, string]
    engine.run(setFields([b], { locked: true }))
    const outcome = engine.run(restack([e, b], f, "above"))
    expect(outcome.kind).toBe("applied")
    expect(engine.document.order).toEqual([a, c, d, f, b, e])
    expect(engine.session.selection.ids).toEqual([b, e])
    engine.undo()
    expect(engine.document.order).toEqual(start)
    engine.run(restack([d, f], a, "below"))
    expect(engine.document.order).toEqual([d, f, a, b, c, e])
    engine.undo()
    engine.run(restack([b, c], c, "above"))
    expect(engine.document.order).toEqual(start)
    expect(engine.run(restack([b, c], a, "above")).kind).toBe("unchanged")
    expect(engine.run(restack([b, c], d, "below")).kind).toBe("unchanged")
    expect(engine.run(restack([b], "nope", "above")).kind).toBe("rejected")
  })

  it("applies remote patches only when read-only, and reconciles selection", () => {
    const engine = loadedEngine(makeElements(50, 7))
    engine.setMode("read-only")
    engine.select({ kind: "set", ids: ["e1", "e2"] })
    engine.hover("e1")
    const scenes: Array<string> = []
    engine.onScene((change) => scenes.push(change.kind))
    const commits: Array<unknown> = []
    engine.onCommit((commit) => commits.push(commit))
    const outcome = engine.applyRemote(engine.document.generation, { elements: [], removed: ["e1"] })
    expect(outcome.kind).toBe("installed")
    expect(engine.document.byId.has("e1")).toBe(false)
    expect(engine.session.selection.ids).toEqual(["e2"])
    expect(engine.session.hovered).toBeNull()
    expect(scenes).toEqual(["remote"])
    expect(commits).toEqual([])
    expect(engine.history.undo.length).toBe(0)
    expect(engine.applyRemote(engine.document.generation - 1, { elements: [], removed: [] })).toEqual({
      kind: "rejected",
      error: { kind: "stale" }
    })
  })

  it("prepares in slices and installs with the surviving selection", () => {
    const engine = loadedEngine(makeElements(500, 8))
    engine.setMode("read-only")
    engine.select({ kind: "set", ids: ["e1", "e2"] })
    const next = makeElements(500, 9).filter((element) => element.id !== "e2")
    const prepared = engine.prepare({ kind: "load", project: project(next.reverse()) }, "session")
    let slices = 0
    while (!prepared.step(0.05)) slices++
    expect(slices).toBeGreaterThan(1)
    const generation = engine.document.generation
    const installed = engine.install(prepared)
    expect(installed).toBe(generation + 1)
    expect(engine.session.selection.ids).toEqual(["e1"])
    expect(engine.history.undo.length).toBe(0)
    const order = engine.document.order
    for (let i = 1; i < order.length; i++) {
      expect(engine.document.byId.get(order[i - 1]!)!.orderKey <= engine.document.byId.get(order[i]!)!.orderKey)
        .toBe(true)
    }
  })

  it("returns stale for an install after the selection moved", () => {
    const engine = loadedEngine(makeElements(50, 8))
    const prepared = engine.prepare({ kind: "load", project: project(makeElements(50, 1)) }, "session")
    while (!prepared.step(5)) continue
    engine.select({ kind: "set", ids: ["e3"] })
    expect(engine.install(prepared)).toEqual({ kind: "rejected", error: { kind: "stale" } })
  })

  it("adds, removes and undoes a delete", () => {
    const engine = loadedEngine(makeElements(30, 10))
    engine.run(addElements([{
      type: "circle",
      name: "c",
      locked: false,
      visible: true,
      cx: 5,
      cy: 5,
      r: 3,
      fill: "#000000",
      stroke: "none",
      strokeWidth: 1,
      bindable: true
    }]))
    const id = engine.session.selection.ids[0]!
    expect(engine.pickAt({ x: 5, y: 5 }, 0)).toBe(id)
    engine.run(removeElements())
    expect(engine.document.byId.has(id)).toBe(false)
    engine.undo()
    expect(engine.document.byId.has(id)).toBe(true)
    expect(engine.session.selection.ids).toEqual([id])
  })
})

describe("engine service", () => {
  effectIt.effect("provides one scoped engine instance", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const prepared = engine.prepare({ kind: "load", project: project(makeElements(20, 1)) }, "fresh")
      while (!prepared.step(5)) continue
      expect(typeof engine.install(prepared)).toBe("number")
      engine.setMode("ready")
      expect(engine.select({ kind: "all" }).kind).toBe("selected")
    }).pipe(Effect.provide(EngineInstance.layerWith({ schedule: () => () => {} }))))
})
