import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { readingOrder } from "../domain/reading.ts"
import { EngineAction } from "../components/engineAction.ts"
import { applyAction, type ClipPort } from "./actions.ts"
import type { EngineCore } from "./engine.ts"
import { replaceGrid } from "./gridEdits.ts"
import { type KeyList, rankKeys } from "./keyAssign.ts"
import { loadedEngine } from "./testing.ts"

const clip: ClipPort = { copy: () => undefined, cut: () => undefined }

const shapes = (
  names: ReadonlyArray<string>,
  place: (i: number) => { x: number; y: number } = (i) => ({ x: i * 50, y: 0 }),
  bindable: (i: number) => boolean = () => true
): Array<Element> =>
  makeElements(names.length).map((element, i) => ({
    id: element.id,
    orderKey: element.orderKey,
    name: names[i]!,
    locked: false,
    visible: true,
    type: "rect",
    ...place(i),
    width: 20,
    height: 20,
    fill: "#000000",
    stroke: "none",
    strokeWidth: 0,
    bindable: bindable(i)
  }))

const names = (engine: EngineCore): Array<string> => engine.document.order.map((id) => engine.document.byId.get(id)!.name)

const keyGrid = (keys: ReadonlyArray<string>) => replaceGrid({ headers: ["name"], rows: keys.map((key) => [key]) })

const listOf = (keys: ReadonlyArray<string>): KeyList => ({ keys, lower: keys.map((key) => key.toLowerCase()) })

describe("key ranking", () => {
  it("puts exact, then prefix, then contains, shorter first, then grid order", () => {
    const list = listOf(["Room_12", "room_1", "bedroom", "room", "room_2", "hall"])
    expect(rankKeys(list, "room", () => false, 8)).toEqual(["room", "room_1", "room_2", "Room_12", "bedroom"])
    expect(rankKeys(list, "ROOM_1", () => false, 8)).toEqual(["room_1", "Room_12"])
    expect(rankKeys(list, "room", () => false, 2)).toEqual(["room", "room_1"])
  })

  it("skips taken keys and lists grid order for an empty draft", () => {
    const list = listOf(["a", "b", "c"])
    expect(rankKeys(list, "", (key) => key === "b", 8)).toEqual(["a", "c"])
    expect(rankKeys(list, "zzz", () => false, 8)).toEqual([])
  })
})

describe("free keys", () => {
  it("suggests missing keys only, once each, and only for bindable elements", () => {
    const engine = loadedEngine(shapes(["door_1", "label"], undefined, (i) => i === 0))
    engine.run(keyGrid(["door_1", "door_2", "door_2", "door 3", "", "label", "door_4"]))
    const [door, label] = engine.document.order as [string, string]
    expect(engine.keySuggestions(door, "door", 8)).toEqual(["door_2", "door_4"])
    expect(engine.keySuggestions(label, "door", 8)).toEqual([])
  })

  it("follows grid edits through the binding revision", () => {
    const engine = loadedEngine(shapes(["a"]))
    engine.run(keyGrid(["k_1", "k_2"]))
    const id = engine.document.order[0]!
    expect(engine.keySuggestions(id, "k", 8)).toEqual(["k_1", "k_2"])
    applyAction(engine, EngineAction.RenameTo({ id, name: "k_1" }), clip)
    expect(engine.keySuggestions(id, "k", 8)).toEqual(["k_2"])
    expect(engine.history.undo.at(-1)?.label).toBe("Rename")
  })
})

describe("assign keys", () => {
  it("assigns free keys in reading order in one undo step and reports what did not fit", () => {
    const engine = loadedEngine(shapes(["c", "a", "b", "t"], (i) => [{ x: 100, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 100 }, { x: 50, y: 0 }][i]!, (i) => i < 3))
    engine.run(keyGrid(["c", "k_1", "k_2"]))
    engine.select({ kind: "set", ids: [...engine.document.order] })
    applyAction(engine, EngineAction.PreviewKeys({ order: "grid", start: 1 }), clip)
    const plan = engine.keyPlan()!
    expect(plan.pairs.map((pair) => engine.document.byId.get(pair.id)!.name)).toEqual(["a", "c"])
    expect(plan.pairs.map((pair) => pair.name)).toEqual(["k_1", "k_2"])
    expect(plan.left).toBe(1)
    expect(plan.skipped).toBe(1)
    const before = names(engine)
    applyAction(engine, EngineAction.ApplyKeys(), clip)
    expect(names(engine)).toEqual(["k_2", "k_1", "b", "t"])
    expect(engine.keyPlan()).toBeNull()
    expect(engine.history.undo.at(-1)?.label).toBe("Assign keys")
    engine.undo()
    expect(names(engine)).toEqual(before)
  })

  it("starts at a row and reads the Names view order", () => {
    const engine = loadedEngine(shapes(["x", "y"]))
    engine.run(keyGrid(["k_1", "k_2", "k_3"]))
    engine.select({ kind: "set", ids: [...engine.document.order] })
    applyAction(engine, EngineAction.PreviewKeys({ order: "grid", start: 2 }), clip)
    expect(engine.keyPlan()!.pairs.map((pair) => pair.name)).toEqual(["k_2", "k_3"])
    engine.gridRows({ generation: engine.document.generation, search: "", filter: "all", sort: { col: 0, dir: "desc" }, start: 0, count: 10, colStart: 0, colCount: 1 })
    applyAction(engine, EngineAction.PreviewKeys({ order: "view", start: 1 }), clip)
    expect(engine.keyPlan()!.pairs.map((pair) => pair.name)).toEqual(["k_3", "k_2"])
    applyAction(engine, EngineAction.ClearKeys(), clip)
    expect(engine.keyPlan()).toBeNull()
  })

  it("never hands out a key that another element holds", () => {
    const engine = loadedEngine(shapes(["x", "y", "k_1"], undefined, (i) => i < 2))
    engine.run(keyGrid(["k_1", "k_2"]))
    engine.select({ kind: "set", ids: engine.document.order.slice(0, 2) })
    applyAction(engine, EngineAction.PreviewKeys({ order: "grid", start: 1 }), clip)
    expect(engine.keyPlan()!.pairs.map((pair) => pair.name)).toEqual(["k_2"])
    expect(engine.keyPlan()!.left).toBe(1)
  })
})

describe("reading order", () => {
  const box = (x: number, y: number, width = 10, height = 10) => ({ x, y, width, height })

  it("reads a grid row by row", () => {
    const placed = [
      { id: "b2", box: box(20, 20) },
      { id: "a1", box: box(0, 0) },
      { id: "b1", box: box(0, 20) },
      { id: "a2", box: box(20, 0) }
    ]
    expect(readingOrder(placed)).toEqual(["a1", "a2", "b1", "b2"])
  })

  it("keeps ragged rows together and splits rows far apart", () => {
    const placed = [
      { id: "r1c", box: box(60, 4) },
      { id: "r1a", box: box(0, 0) },
      { id: "r1b", box: box(30, -3) },
      { id: "r2a", box: box(5, 30) },
      { id: "r2b", box: box(40, 26, 10, 18) }
    ]
    expect(readingOrder(placed)).toEqual(["r1a", "r1b", "r1c", "r2a", "r2b"])
  })

  it("uses turned bounds for rotated shapes", () => {
    const engine = loadedEngine(
      shapes(["tall", "left", "right"], (i) => [{ x: 40, y: 0 }, { x: 0, y: 30 }, { x: 80, y: 30 }][i]!).map((element, i) =>
        i === 0 && element.type === "rect" ? { ...element, width: 80, height: 10, rotation: 90 } : element
      )
    )
    engine.run(keyGrid(["k_1", "k_2", "k_3"]))
    engine.select({ kind: "set", ids: [...engine.document.order] })
    applyAction(engine, EngineAction.PreviewKeys({ order: "grid", start: 1 }), clip)
    applyAction(engine, EngineAction.ApplyKeys(), clip)
    expect(names(engine)).toEqual(["k_2", "k_1", "k_3"])
  })
})
