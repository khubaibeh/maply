import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import type { EngineCore } from "./engine.ts"
import { fixNames } from "./nameEdits.ts"
import { loadedEngine } from "./testing.ts"
import { nameMissing, nameless, parseShape } from "../transfer/shape.ts"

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
