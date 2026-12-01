import { describe, expect, it } from "vitest"
import { applyAction, type ClipPort } from "../engine/actions.ts"
import { EngineAction } from "../components/engineAction.ts"
import { loadedEngine } from "../engine/testing.ts"
import { makeElements } from "../domain/demo.ts"
import { makeDocReader, readRows, readSelection, rowsPageSize } from "./views.ts"

const count = 50_000
const all = { search: "", types: [], issuesOnly: false } as const

const readDoc = makeDocReader()

const clip: ClipPort = { copy: () => undefined, cut: () => undefined }

describe("panel views at 50k", () => {
  const engine = loadedEngine(makeElements(count, 7))
  engine.flush()

  it("reads the doc counts", () => {
    const doc = readDoc(engine)
    expect(doc.total).toBe(count)
    expect(doc.types.rect + doc.types.circle + doc.types.path + doc.types.text + doc.types.image).toBe(count)
    expect(doc.mode).toBe("ready")
    expect(doc.undo).toBeNull()
  })

  it("pages rows for the list", () => {
    const first = readRows(engine, { ...all, page: 0 })
    expect(first.total).toBe(count)
    expect(first.start).toBe(0)
    expect(first.rows.length).toBe(rowsPageSize)
    const lastPage = Math.floor((count - 1) / rowsPageSize)
    const last = readRows(engine, { ...all, page: lastPage })
    expect(last.start).toBe(lastPage * rowsPageSize)
    expect(last.start + last.rows.length).toBe(count)
    const ids = new Set(first.rows.map((row) => row.id))
    expect(last.rows.some((row) => ids.has(row.id))).toBe(false)
  })

  it("filters rows by name and type", () => {
    const named = readRows(engine, { ...all, search: "rect_4999", page: 0 })
    expect(named.total).toBeGreaterThan(0)
    expect(named.rows.every((row) => row.name.includes("rect_4999"))).toBe(true)
    const doc = readDoc(engine)
    const circles = readRows(engine, { ...all, types: ["circle"], page: 0 })
    expect(circles.total).toBe(doc.types.circle)
    expect(circles.rows.every((row) => row.type === "circle")).toBe(true)
  })

  it("reads the selection for the right panel", () => {
    applyAction(engine, EngineAction.SelectAll(), clip)
    engine.flush()
    const all = readSelection(engine)
    expect(all.size).toBe(count)
    expect(all.box).not.toBeNull()
    expect(all.types.length).toBeGreaterThan(1)
    expect(all.fields["fill"]?.kind).toBe("mixed")
    const page = readRows(engine, { search: "", types: [], issuesOnly: false, page: 3 })
    expect(page.rows.every((row) => row.selected)).toBe(true)

    applyAction(engine, EngineAction.SelectSet({ ids: ["e10"] }), clip)
    engine.flush()
    const one = readSelection(engine)
    expect(one.size).toBe(1)
    expect(one.primary).toBe("e10")
  })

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

  it("keeps edits out while read-only but allows selection", () => {
    engine.setMode("read-only")
    applyAction(engine, EngineAction.SelectSet({ ids: ["e1"] }), clip)
    applyAction(engine, EngineAction.Remove(), clip)
    engine.flush()
    expect(readSelection(engine).primary).toBe("e1")
    expect(readDoc(engine).total).toBe(count)
    engine.setMode("ready")
  })
})
