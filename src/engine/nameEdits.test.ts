import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { applyAction, type ClipPort } from "./actions.ts"
import { EngineAction } from "../components/engineAction.ts"
import { replaceGrid } from "./gridEdits.ts"
import type { EngineCore } from "./engine.ts"
import { fixNames, renameEach } from "./nameEdits.ts"
import { loadedEngine } from "./testing.ts"
import { nameMissing, nameless, parseShape } from "../transfer/shape.ts"

const clip: ClipPort = { copy: () => undefined, cut: () => undefined }

const rects = (names: ReadonlyArray<string>, place: (i: number) => { x: number; y: number } = (i) => ({ x: i * 50, y: 0 })): Array<Element> =>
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
    bindable: true
  }))

const names = (engine: EngineCore): Array<string> => engine.document.order.map((id) => engine.document.byId.get(id)!.name)

describe("fix names", () => {
  it("fixes every error in one step and leaves notes and the first holder alone", () => {
    const engine = loadedEngine(rects(["door 1", "door-1", "dup", "dup", "dup_1", "", "mappd-x", "1st", "wall"]))
    expect(engine.indexes.core.issueCount).toBe(5)
    engine.run(fixNames(null))
    expect(names(engine)).toEqual(["door-1_1", "door-1", "dup", "dup_2", "dup_1", "rect_1", "_mappd-x", "1st", "wall"])
    expect(engine.indexes.core.issueCount).toBe(0)
    expect(engine.history.undo.at(-1)?.label).toBe("Fix names")
    engine.undo()
    expect(names(engine)).toEqual(["door 1", "door-1", "dup", "dup", "dup_1", "", "mappd-x", "1st", "wall"])
    expect(engine.history.undo).toHaveLength(0)
  })

  it("skips names that equal a grid key, and fixes only the selection when asked", () => {
    const engine = loadedEngine(rects(["bad name", "worse name", "also bad"]))
    engine.run(replaceGrid({ headers: ["name"], rows: [["bad name"]] }))
    engine.select({ kind: "set", ids: [engine.document.order[0]!, engine.document.order[1]!] })
    applyAction(engine, EngineAction.FixNames({ scope: "selection" }), clip)
    expect(names(engine)).toEqual(["bad name", "worse-name", "also bad"])
    applyAction(engine, EngineAction.FixNames({ scope: "all" }), clip)
    expect(names(engine)).toEqual(["bad name", "worse-name", "also-bad"])
  })

  it("does nothing when no name has an error", () => {
    const engine = loadedEngine(rects(["a", "1b", "c.d"]))
    expect(engine.run(fixNames(null)).kind).toBe("unchanged")
  })
})

describe("rename", () => {
  it("keeps the old name for an empty field and cleans what it stores", () => {
    const engine = loadedEngine(rects(["a", "b"]))
    const id = engine.document.order[0]!
    applyAction(engine, EngineAction.Patch({ ids: [id], patch: { name: "   " }, label: "Rename" }), clip)
    expect(names(engine)).toEqual(["a", "b"])
    applyAction(engine, EngineAction.Patch({ ids: [id], patch: { name: " gate\u0007 " }, label: "Rename" }), clip)
    expect(names(engine)).toEqual(["gate", "b"])
  })

  it("names several elements base_1 to base_n in reading order as one step", () => {
    const spots = [{ x: 100, y: 0 }, { x: 0, y: 100 }, { x: 0, y: 2 }, { x: 200, y: 98 }]
    const engine = loadedEngine(rects(["a", "b", "seat_2", "d", "seat_5"], (i) => spots[i] ?? { x: 500, y: 500 }))
    const ids = engine.document.order.slice(0, 4)
    engine.select({ kind: "set", ids })
    applyAction(engine, EngineAction.Patch({ ids: null, patch: { name: "seat" }, label: "Rename" }), clip)
    expect(names(engine)).toEqual(["seat_2", "seat_3", "seat_1", "seat_4", "seat_5"])
    expect(engine.history.undo).toHaveLength(1)
    engine.undo()
    expect(names(engine)).toEqual(["a", "b", "seat_2", "d", "seat_5"])
    expect(engine.run(renameEach(ids, "  ")).kind).toBe("unchanged")
  })
})

describe("suggestions", () => {
  it("suggests a free, error-free name only when one is needed", () => {
    const engine = loadedEngine(rects(["door 1", "wall", "wall_1", "ok"]))
    const [bad, wall, , ok] = engine.document.order
    expect(engine.suggest(bad!, null)).toBe("door-1")
    expect(engine.suggest(ok!, null)).toBeNull()
    expect(engine.suggest(ok!, "wall")).toBe("wall_2")
    expect(engine.suggest(wall!, "wall")).toBeNull()
    expect(engine.suggest(ok!, "1x")).toBeNull()
    applyAction(engine, EngineAction.ApplySuggestion({ id: bad!, draft: null }), clip)
    expect(engine.document.byId.get(bad!)!.name).toBe("door-1")
    applyAction(engine, EngineAction.ApplySuggestion({ id: ok!, draft: "wall" }), clip)
    expect(engine.document.byId.get(ok!)!.name).toBe("wall_2")
  })
})

describe("loading names", () => {
  it("gives a shape with no name the next free default name", () => {
    const shape = (name: unknown) => parseShape({ type: "rect", name, locked: false, visible: true, x: 0, y: 0, width: 1, height: 1, fill: "none", stroke: "none", strokeWidth: 0, bindable: true })!
    expect(shape(" a\u0001b ").name).toBe("ab")
    expect(shape(undefined).name).toBe(nameless)
    const { shapes, named } = nameMissing([shape("rect_1"), shape(42), shape(undefined)])
    expect(named).toBe(2)
    expect(shapes.map((s) => s.name)).toEqual(["rect_1", "rect_2", "rect_3"])
  })
})
