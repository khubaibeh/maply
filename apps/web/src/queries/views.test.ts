import { describe, expect, it } from "vitest"
import { applyAction, type ClipPort } from "../engine/actions.ts"
import { EngineAction } from "../components/engineAction.ts"
import { loadedEngine } from "../engine/testing.ts"
import { makeElements } from "../domain/demo.ts"
import { holds } from "../domain/bounds.ts"
import { shapeRect } from "../domain/geometry.ts"
import { canBind, type Element } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import { moveBy, removeElements, rename, setCanvas, setFields } from "../engine/edits.ts"
import { hasNameError, nameIssues } from "../domain/names.ts"
import { makeDocReader, readSelection } from "./views.ts"

const count = 50_000

const readDoc = makeDocReader()

const clip: ClipPort = { copy: () => undefined, cut: () => undefined }

describe("panel views at 50k", () => {
  const engine = loadedEngine(makeElements(count, 7))
  engine.flush()

  it("applies panel edits to the whole selection", () => {
    applyAction(engine, EngineAction.SelectAll(), clip)
    applyAction(engine, EngineAction.Patch({ ids: null, patch: { fill: "#111111" }, label: "Fill" }), clip)
    engine.flush()
    const selection = readSelection(engine)
    expect(selection.fields["fill"]).toEqual({ kind: "same", value: "#111111" })
    expect(readDoc(engine).undo).toBe("Fill")
    applyAction(engine, EngineAction.Align({ to: "left" }), clip)
    engine.flush()
    expect(readSelection(engine).box?.x).toBeCloseTo(selection.box!.x, 6)
    applyAction(engine, EngineAction.Undo(), clip)
    applyAction(engine, EngineAction.Undo(), clip)
    engine.flush()
    expect(readDoc(engine).undo).toBeNull()
  })
})

const summaryKeys = ["name", "fill", "stroke", "strokeWidth", "x", "y", "width", "height", "locked", "visible", "bindable", "fontSize", "text"]

const scanned = (engine: EngineCore) => {
  const fields: Record<string, { kind: "same"; value: unknown } | { kind: "mixed" }> = {}
  const types = new Set<string>()
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null
  let locked = false
  for (const id of engine.session.selection.ids) {
    const element = engine.document.byId.get(id)
    if (element === undefined) continue
    types.add(element.type)
    if (element.locked) locked = true
    const r = shapeRect(element)
    box = box === null
      ? { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height }
      : { x0: Math.min(box.x0, r.x), y0: Math.min(box.y0, r.y), x1: Math.max(box.x1, r.x + r.width), y1: Math.max(box.y1, r.y + r.height) }
    for (const key of summaryKeys) {
      if (key === "bindable" && !canBind(element.type)) continue
      const value = (element as unknown as Record<string, unknown>)[key]
      if (value === undefined) continue
      const prior = fields[key]
      if (prior === undefined) fields[key] = { kind: "same", value }
      else if (prior.kind === "same" && prior.value !== value) fields[key] = { kind: "mixed" }
    }
  }
  let bindable = 0
  let rowless = 0
  if (engine.session.selection.size > 1) {
    for (const id of engine.session.selection.ids) {
      const element = engine.document.byId.get(id)
      if (element === undefined || !element.bindable) continue
      bindable++
      if (element.name !== "" && engine.indexes.core.bindStatus(element) === "unbound" && !hasNameError(nameIssues(element.name))) rowless++
    }
  }
  return {
    fields,
    types: [...types].sort(),
    locked,
    bindable,
    rowless,
    box: box === null ? null : { x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }
  }
}

const matchesScan = (engine: EngineCore) => {
  engine.flush()
  const read = readSelection(engine)
  const scan = scanned(engine)
  expect(read.fields).toEqual(scan.fields)
  expect([...read.types].sort()).toEqual(scan.types)
  expect(read.locked).toBe(scan.locked)
  expect(read.box).toEqual(scan.box)
  expect({ bindable: read.bindable, rowless: read.rowless }).toEqual({ bindable: scan.bindable, rowless: scan.rowless })
}

describe("selection summary", () => {
  const mixed: ReadonlyArray<Element> = makeElements(6000, 7).map((element, i) =>
    i % 7 === 3 ? { ...element, locked: true } : i % 11 === 4 ? { ...element, visible: false } : element
  )

  it("matches a full scan of each selected element", () => {
    const engine = loadedEngine(mixed)
    const ids = engine.document.order
    engine.select({ kind: "all" })
    matchesScan(engine)
    engine.run(moveBy(25, -40))
    matchesScan(engine)
    engine.undo()
    matchesScan(engine)
    engine.run(setFields([ids[0]!, ids[1]!], { locked: true, fill: "#123456" }, { label: "Lock" }))
    matchesScan(engine)
    engine.run(setFields([ids[2]!, ids[5]!], { bindable: false }, { label: "Unbind" }))
    matchesScan(engine)
    engine.run(rename(ids[6]!, "bad name"))
    matchesScan(engine)
    engine.undo()
    matchesScan(engine)
    engine.select({ kind: "set", ids: ids.slice(0, 5000) })
    matchesScan(engine)
    for (const type of ["rect", "circle", "path", "text", "image"]) {
      engine.select({ kind: "set", ids: ids.filter((id) => engine.document.byId.get(id)!.type === type).slice(0, 3) })
      matchesScan(engine)
    }
    engine.select({ kind: "set", ids: [ids[3]!, ids[4]!, ids[3]!, ids[10]!] })
    expect(engine.session.selection.size).toBe(3)
    matchesScan(engine)
    engine.select({ kind: "set", ids: ids.filter((_, i) => i % 7 === 3 || i % 11 === 4).slice(0, 40) })
    matchesScan(engine)
  })
})

const heldScan = (engine: EngineCore) => {
  const canvas = engine.document.canvas
  let box: { x0: number; y0: number; x1: number; y1: number; right: string; bottom: string } | null = null
  for (const element of engine.document.byId.values()) {
    const r = shapeRect(element)
    if (!holds(canvas, r)) continue
    const x1 = r.x + r.width
    const y1 = r.y + r.height
    if (box === null) box = { x0: r.x, y0: r.y, x1, y1, right: element.id, bottom: element.id }
    else {
      box.x0 = Math.min(box.x0, r.x)
      box.y0 = Math.min(box.y0, r.y)
      if (x1 > box.x1) {
        box.x1 = x1
        box.right = element.id
      }
      if (y1 > box.y1) {
        box.y1 = y1
        box.bottom = element.id
      }
    }
  }
  return box
}

const heldMatches = (engine: EngineCore) => {
  const scan = heldScan(engine)
  const held = engine.indexes.heldBox(engine.document.canvas)
  expect(held).toEqual(scan === null ? null : { x: scan.x0, y: scan.y0, width: scan.x1 - scan.x0, height: scan.y1 - scan.y0 })
  return scan!
}

describe("held box", () => {
  it("matches a full scan after each kind of edit", () => {
    const engine = loadedEngine(makeElements(3000, 7))
    const canvas = engine.document.canvas
    engine.run(setCanvas({ ...canvas, width: canvas.width / 2, height: canvas.height / 2 }, { held: null }))
    let scan = heldMatches(engine)
    expect(engine.document.byId.size - [...engine.document.byId.values()].filter((e) => holds(engine.document.canvas, shapeRect(e))).length).toBeGreaterThan(0)
    engine.select({ kind: "set", ids: [scan.right] })
    engine.run(moveBy(-30, 0))
    scan = heldMatches(engine)
    engine.select({ kind: "set", ids: [engine.document.order[100]!] })
    engine.run(moveBy(5, 5))
    scan = heldMatches(engine)
    engine.select({ kind: "set", ids: [scan.bottom] })
    engine.run(removeElements())
    scan = heldMatches(engine)
    engine.undo()
    scan = heldMatches(engine)
    engine.run(setFields([scan.right], { width: 1 }, { label: "Width" }))
    scan = heldMatches(engine)
    engine.select({ kind: "all" })
    engine.run(moveBy(-12, 7))
    scan = heldMatches(engine)
    engine.undo()
    scan = heldMatches(engine)
    engine.run(setCanvas({ ...engine.document.canvas, x: engine.document.canvas.x + 40 }, { held: null }))
    heldMatches(engine)
  })
})
