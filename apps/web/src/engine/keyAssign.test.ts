import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { EngineAction } from "../components/engineAction.ts"
import { applyAction, type ClipPort } from "./actions.ts"
import type { EngineCore } from "./engine.ts"
import { replaceGrid } from "./gridEdits.ts"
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

  it("never hands out a key that another element holds", () => {
    const engine = loadedEngine(shapes(["x", "y", "k_1"], undefined, (i) => i < 2))
    engine.run(keyGrid(["k_1", "k_2"]))
    engine.select({ kind: "set", ids: engine.document.order.slice(0, 2) })
    applyAction(engine, EngineAction.PreviewKeys({ order: "grid", start: 1 }), clip)
    expect(engine.keyPlan()!.pairs.map((pair) => pair.name)).toEqual(["k_2"])
    expect(engine.keyPlan()!.left).toBe(1)
  })
})
