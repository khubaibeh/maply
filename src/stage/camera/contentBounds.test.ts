import { describe, expect, it } from "vitest"
import { makeElements } from "../../domain/demo.ts"
import { placeElement, shapeRect } from "../../domain/geometry.ts"
import type { Element, Rect } from "../../domain/model.ts"
import { addElements, moveBy, removeElements, shiftFloor } from "../../engine/edits.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { ContentBounds } from "./contentBounds.ts"

const fullScan = (engine: EngineCore): Rect | null => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const element of engine.document.byId.values()) {
    if (!element.visible) continue
    const rect = shapeRect(element)
    x0 = Math.min(x0, rect.x)
    y0 = Math.min(y0, rect.y)
    x1 = Math.max(x1, rect.x + rect.width)
    y1 = Math.max(y1, rect.y + rect.height)
  }
  return x0 === Infinity ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

describe("content bounds", () => {
  it("matches a full scan across add, move, delete, undo and a pending group move", () => {
    const elements = makeElements(shiftFloor + 500, 21, 5000)
    const edge = placeElement(elements[0]!, -3000, -2500)
    const hidden: Element = { ...placeElement(elements[1]!, -6000, -6000), visible: false }
    const engine = loadedEngine([edge, hidden, ...elements.slice(2)])
    const bounds = new ContentBounds()
    engine.onScene((change) => bounds.apply(change, engine.document))
    const check = () => expect(bounds.rect(engine.document)).toEqual(fullScan(engine))
    check()

    engine.select({ kind: "set", ids: Array.from(engine.document.byId.keys()).filter((id) => id !== edge.id && id !== hidden.id) })
    expect(engine.run(moveBy(300, 200)).kind).toBe("applied")
    expect(engine.indexes.core.driftCount).toBeGreaterThan(0)
    const pending = bounds.rect(engine.document)
    expect(engine.indexes.core.driftCount).toBeGreaterThan(0)
    expect(pending).toEqual(fullScan(engine))

    engine.undo()
    check()
    engine.redo()
    check()
    expect(engine.run(moveBy(-100, 0)).kind).toBe("applied")
    check()

    const sample = elements.find((element) => element.type === "rect")!
    const { id: _id, orderKey: _key, ...draft } = placeElement(sample, -4000, 7000)
    expect(engine.run(addElements([draft])).kind).toBe("applied")
    check()

    engine.select({ kind: "set", ids: [edge.id] })
    engine.run(moveBy(5000, 4000))
    check()
    engine.run(moveBy(-1500, 900))
    check()
    engine.run(removeElements([edge.id]))
    check()
    engine.undo()
    check()
    engine.undo()
    check()
  })
})
