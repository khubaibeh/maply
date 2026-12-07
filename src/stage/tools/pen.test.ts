import { Window } from "happy-dom"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Element, PathElement, Point } from "../../domain/model.ts"
import { sequentialKeys } from "../../domain/order.ts"
import { PathBuilder } from "../../domain/path/path.ts"
import { Topology } from "../../domain/path/pathEdit.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { rotateBy } from "../../engine/edits.ts"
import { type PenInput, type PenMods, PenDraft, shapeOf } from "./pen.ts"
import { penElement, Tools } from "./tools.ts"

const none: PenMods = { shift: false, alt: false, mod: false }

const input = (x: number, y: number, mods: Partial<PenMods> = {}, zoom = 1): PenInput => ({
  at: { x, y },
  mods: { ...none, ...mods },
  zoom,
  radius: 7,
  snap: null,
  frame: null
})

const click = (pen: PenDraft, x: number, y: number, mods: Partial<PenMods> = {}) => {
  pen.down(input(x, y, mods), false)
  return pen.up()
}

const drag = (pen: PenDraft, from: Point, to: Point, mods: Partial<PenMods> = {}) => {
  pen.down(input(from.x, from.y, mods), false)
  pen.move(input(to.x, to.y, mods))
  return pen.up()
}

describe("pen finish and draft history", () => {
  it("undoes a pending press before accepted steps, and redoes after", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 100, 0)
    pen.down(input(200, 0), false)
    expect(pen.state.knots.length).toBe(3)
    expect(pen.undo()).toBe(true)
    expect(pen.state.knots.length).toBe(2)
    expect(pen.pressing).toBe(false)
    pen.undo()
    pen.undo()
    expect(pen.state.knots.length).toBe(0)
    expect(pen.undo()).toBe(false)
    expect(pen.redo()).toBe(true)
    expect(pen.redo()).toBe(true)
    expect(pen.state.knots.length).toBe(2)
  })
})

describe("pen element", () => {
  it("rounds the origin to the tight box and keeps local Float64 coordinates", () => {
    const pen = new PenDraft()
    click(pen, 10.4, 20.6)
    drag(pen, { x: 50.25, y: 80.5 }, { x: 70.25, y: 80.5 })
    const element = penElement(shapeOf(pen.state))
    expect(element.x).toBe(10)
    expect(element.y).toBe(21)
    expect(element.fill).toBe("none")
    expect(element.closed).toBe(false)
    const topo = new Topology(element.path)
    expect(topo.point(0).x + element.x).toBeCloseTo(10.4, 12)
    expect(topo.point(0).y + element.y).toBeCloseTo(20.6, 12)
    expect(topo.point(1).x + element.x).toBeCloseTo(50.25, 12)
  })
})

const keys = sequentialKeys(4)

const openPath = (): PathElement => ({
  id: "p0",
  name: "path_1",
  orderKey: keys[0]!,
  locked: false,
  visible: true,
  type: "path",
  x: 100,
  y: 100,
  path: new PathBuilder().moveTo(0, 0, "corner").lineTo(50, 0, "corner").build(),
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  bindable: true
})

describe("draw tools", () => {
  let win: Window
  const saved: Record<string, unknown> = {}

  beforeAll(() => {
    win = new Window()
    for (const key of ["document", "SVGElement", "HTMLElement", "Node"]) {
      saved[key] = (globalThis as Record<string, unknown>)[key]
      ;(globalThis as Record<string, unknown>)[key] = (win as unknown as Record<string, unknown>)[key]
    }
  })

  afterAll(() => {
    for (const key of Object.keys(saved)) (globalThis as Record<string, unknown>)[key] = saved[key]
    void win.happyDOM.close()
  })

  const setup = (elements: ReadonlyArray<Element> = []) => {
    const engine = loadedEngine(elements)
    const host = win.document.createElement("div") as unknown as HTMLElement
    const svg = win.document.createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as SVGSVGElement
    const events: Array<string> = []
    const tools = new Tools(host, svg, engine, {
      notice: (text) => events.push(`notice:${text}`),
      placeImage: () => {},
      startText: () => {}
    })
    return { engine, tools, events }
  }

  const press = (tools: Tools, x: number, y: number, double = false, mod = false) => {
    if (tools.down({ x, y }, false, false, double, mod)) tools.up()
  }

  const history = (engine: EngineCore) => engine.history.undo.length

  it("draws a path, selects it and keeps the pen for the next one", () => {
    const { engine, tools, events } = setup()
    tools.set("path")
    press(tools, 10, 10)
    press(tools, 60, 10)
    expect(tools.key("Enter")).toBe(true)
    expect(events).toEqual([])
    expect(engine.document.order.length).toBe(1)
    const id = engine.document.order[0]!
    expect(engine.session.selection.primary).toBe(id)
    expect(engine.document.byId.get(id)!.type).toBe("path")
    expect(tools.tool).toBe("path")
    press(tools, 10, 200)
    press(tools, 60, 200)
    expect(tools.key("Enter")).toBe(true)
    expect(engine.document.order.length).toBe(2)
  })

  it("owns undo keys for an empty draft and keeps document history apart", () => {
    const { engine, tools } = setup()
    tools.set("path")
    press(tools, 10, 10)
    expect(tools.key("z", false, true)).toBe(true)
    expect(tools.drafting).toBe(true)
    expect(tools.key("z", false, true)).toBe(true)
    expect(tools.key("z", true, true)).toBe(true)
    expect(history(engine)).toBe(0)
  })

  it("continues a turned Bézier path from its end and undoes each step apart", () => {
    const bent: PathElement = { ...openPath(), path: new PathBuilder().moveTo(0, 0, "corner").cubicTo(10, -20, 40, -20, 50, 0).build() }
    const { engine, tools } = setup([bent])
    engine.select({ kind: "set", ids: [bent.id] })
    expect(engine.run(rotateBy(90)).kind).toBe("applied")
    const turned = engine.document.byId.get(bent.id) as PathElement
    const topo = new Topology(turned.path)
    const ends = topo.allNodes().map((node) => topo.point(node))
    const end = { x: turned.x + ends[ends.length - 1]!.x, y: turned.y + ends[ends.length - 1]!.y }
    const steps = history(engine)
    tools.set("path")
    expect(tools.continueFrom(bent.id, 1)).toBe(true)
    press(tools, end.x + 40, end.y)
    expect(tools.key("Enter")).toBe(true)
    const grown = engine.document.byId.get(bent.id) as PathElement
    const grownTopo = new Topology(grown.path)
    const points = grownTopo.allNodes().map((node) => grownTopo.point(node))
    expect(points.length).toBe(3)
    expect(grown.x + points[1]!.x).toBeCloseTo(end.x, 9)
    expect(grown.y + points[1]!.y).toBeCloseTo(end.y, 9)
    expect(history(engine)).toBe(steps + 1)
    engine.undo()
    expect(new Topology((engine.document.byId.get(bent.id) as PathElement).path).allNodes().length).toBe(2)
    expect(engine.document.byId.get(bent.id)).toEqual(turned)
    engine.undo()
    expect(engine.document.byId.get(bent.id)).toEqual(bent)
  })
})
