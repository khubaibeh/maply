import { describe, expect, it } from "vitest"
import { addElements, moveBy, removeElements, rename, reorder, setFields } from "./edits.ts"
import { loadedEngine, project, testEngine } from "./testing.ts"
import { makeElements } from "../domain/demo.ts"
import { sizeOf } from "../domain/geometry.ts"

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
    const names = ["Wall", "wall", "wall_2", "Wall_10", "door", "a_wall", "wall", "WALL_2", "x", "wall_b", "big_wall", "İwall", "wallİ", "WALLİ_2", "Straße"]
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
    for (const search of ["WALL", "wall_", "a", "wall_1", "İ", "wallİ", "ß"]) {
      const want = ranked(engine, search)
      const filter = { search, types: [], issuesOnly: false }
      const list = engine.projections.order(filter)
      expect(list.length).toBe(want.length)
      for (let i = want.length - 1; i >= 0; i -= 7) expect(list.indexOf(want[i]!)).toBe(i)
      expect(list.slice(3, 40)).toEqual(want.slice(3, 40))
      expect([...list]).toEqual(want)
      for (let i = 0; i < want.length; i++) expect(list.indexOf(want[i]!)).toBe(i)
      expect(list.indexOf("missing")).toBe(-1)
    }
    engine.run(rename(engine.document.order[5]!, "wall_0"))
    expect([...engine.projections.order({ search: "wall_", types: [], issuesOnly: false })]).toEqual(ranked(engine, "wall_"))
    engine.select({ kind: "set", ids: [engine.document.order[20]!, engine.document.order[42]!] })
    expect(engine.run(reorder("front")).kind).toBe("applied")
    expect([...engine.projections.order({ search: "Wall", types: [], issuesOnly: false })]).toEqual(ranked(engine, "wall"))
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

  it("lists each id once when a patch prepares over several slices", () => {
    const engine = loadedEngine(makeElements(5000, 8))
    engine.setMode("read-only")
    const changed = { ...engine.document.byId.get("e1")!, name: "changed" }
    const patch = { elements: [changed], removed: ["e3"] }
    const prepared = engine.prepare({ kind: "patch", expectedGeneration: engine.document.generation, patch }, "session")
    let slices = 0
    while (!prepared.step(0)) slices++
    expect(slices).toBeGreaterThan(1)
    expect(typeof engine.install(prepared)).toBe("number")
    const order = engine.document.order
    expect(new Set(order).size).toBe(order.length)
    expect(order.length).toBe(4999)
    expect(engine.document.byId.get("e1")?.name).toBe("changed")
  })

  it("keeps the largest element size after load and after edits", () => {
    const engine = loadedEngine(makeElements(3000, 4))
    const check = () => {
      let width = 0
      let height = 0
      for (const element of engine.document.byId.values()) {
        const size = sizeOf(element)
        width = Math.max(width, size.width)
        height = Math.max(height, size.height)
      }
      expect(engine.slice({ generation: engine.document.generation, topic: "doc" })?.minSize).toEqual({ width, height })
    }
    check()
    const widest = [...engine.document.byId.values()].reduce((a, b) => sizeOf(a).width >= sizeOf(b).width ? a : b)
    engine.run(removeElements([widest.id]))
    check()
    engine.undo()
    check()
  })
})
