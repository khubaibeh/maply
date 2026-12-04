import { Window } from "happy-dom"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Element, PathElement, Point } from "../../domain/model.ts"
import { sequentialKeys } from "../../domain/order.ts"
import { modeCodes, PathBuilder } from "../../domain/path/path.ts"
import { Topology } from "../../domain/path/pathEdit.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { rotateBy } from "../../engine/edits.ts"
import { continueState, emptyPen, type PenInput, type PenMods, PenDraft, shapeOf } from "./pen.ts"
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

const { corner, smooth, symmetric } = modeCodes

describe("pen placement", () => {
  it("shortens a pull so both handles stay inside the frame", () => {
    const pen = new PenDraft()
    const frame = { x: 0, y: 0, width: 500, height: 400 }
    pen.down({ ...input(100, 100), frame }, false)
    pen.move({ ...input(100, 300), frame })
    pen.up()
    const knot = pen.state.knots[0]!
    expect(knot.outH).toEqual({ x: 100, y: 200 })
    expect(knot.inH).toEqual({ x: 100, y: 0 })
  })

  it("adds corners on click and lines between them", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 100, 0)
    const shape = shapeOf(pen.state)
    expect(shape.knots.map((knot) => knot.mode)).toEqual([corner, corner])
    expect(shape.spans).toEqual([{ tag: 1, c: [] }])
    expect(pen.canFinish).toBe(true)
  })

  it("treats a tremor under 3 px as a click", () => {
    const pen = new PenDraft()
    drag(pen, { x: 0, y: 0 }, { x: 2, y: 1 })
    expect(pen.state.knots[0]).toEqual({ x: 0, y: 0, inH: null, outH: null, mode: corner })
  })

  it("adds a symmetric knot on a drag and only gives handles to sides with neighbours", () => {
    const pen = new PenDraft()
    drag(pen, { x: 0, y: 0 }, { x: 0, y: -40 })
    click(pen, 100, 0)
    drag(pen, { x: 200, y: 0 }, { x: 200, y: 40 })
    const knots = pen.state.knots
    expect(knots[0]!.mode).toBe(symmetric)
    expect(knots[0]!.outH).toEqual({ x: 0, y: -40 })
    expect(knots[0]!.inH).toEqual({ x: 0, y: 40 })
    const shape = shapeOf(pen.state)
    expect(shape.spans[0]).toEqual({ tag: 2, c: [0, -40, 100, 0] })
    expect(shape.spans[1]).toEqual({ tag: 2, c: [100, 0, 200, -40] })
    expect(shape.spans.length).toBe(2)
  })

  it("keeps Float64 positions", () => {
    const pen = new PenDraft()
    click(pen, 0.125, 0.3)
    click(pen, 10.7, 3.33)
    expect(shapeOf(pen.state).knots[1]).toEqual({ x: 10.7, y: 3.33, mode: corner })
  })

  it("steps by 45 degrees from the previous knot with Shift", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 100, 8, { shift: true })
    const knot = pen.state.knots[1]!
    expect(knot.y).toBeCloseTo(0)
    expect(knot.x).toBeCloseTo(Math.hypot(100, 8))
  })

  it("frees the outgoing side under live Alt and recouples when Alt goes up", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    pen.down(input(100, 0), false)
    pen.move(input(140, 20, { alt: true }))
    expect(pen.state.knots[1]).toMatchObject({ inH: null, outH: { x: 140, y: 20 }, mode: corner })
    pen.modifiers({ ...none })
    expect(pen.state.knots[1]).toMatchObject({ inH: { x: 60, y: -20 }, outH: { x: 140, y: 20 }, mode: symmetric })
    pen.up()
    expect(pen.state.knots[1]!.mode).toBe(symmetric)
  })

  it("holds the arriving handle where it was when Alt goes down mid-pull", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    pen.down(input(100, 0), false)
    pen.move(input(140, 20))
    pen.modifiers({ ...none, alt: true })
    expect(pen.state.knots[1]).toMatchObject({ inH: { x: 60, y: -20 }, outH: { x: 140, y: 20 }, mode: corner })
    pen.move(input(160, 0, { alt: true }))
    const preview = pen.state.knots[1]
    expect(preview).toMatchObject({ inH: { x: 60, y: -20 }, outH: { x: 160, y: 0 }, mode: corner })
    pen.up()
    expect(pen.state.knots[1]).toEqual(preview)
    const shape = shapeOf(pen.state)
    expect(shape.knots[1]!.mode).toBe(corner)
  })

  it("recouples a held handle when Alt goes up", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    pen.down(input(100, 0), false)
    pen.move(input(140, 20))
    pen.move(input(160, 0, { alt: true }))
    pen.modifiers({ ...none })
    expect(pen.state.knots[1]).toMatchObject({ inH: { x: 40, y: 0 }, outH: { x: 160, y: 0 }, mode: symmetric })
  })

  it("frees the handle from the visible Independent control", () => {
    const pen = new PenDraft()
    pen.independent = true
    drag(pen, { x: 0, y: 0 }, { x: 30, y: 0 })
    expect(pen.state.knots[0]).toMatchObject({ inH: null, mode: corner })
  })

  it("snaps anchors to its own still knots and not with Mod", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 100, 50)
    pen.down({ ...input(203, 3), snap: () => ({ x: 203, y: 3, snappedX: false, snappedY: false }) }, false)
    pen.up()
    expect(pen.state.knots[2]).toMatchObject({ x: 203, y: 0 })
    pen.down({ ...input(303, 52, { mod: true }), snap: () => ({ x: 300, y: 50, snappedX: true, snappedY: true }) }, false)
    pen.up()
    expect(pen.state.knots[3]).toMatchObject({ x: 303, y: 52 })
  })

  it("snaps only to targets on the Shift line", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    pen.down({ ...input(97, 3, { shift: true }), snap: () => ({ x: 100, y: 3, snappedX: true, snappedY: false }) }, false)
    pen.up()
    const knot = pen.state.knots[1]!
    expect(knot.x).toBe(100)
    expect(knot.y).toBeCloseTo(0)
  })

  it("pulls the handle by the pointer travel from a snapped anchor", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    const snap = () => ({ x: 202, y: 100, snappedX: true, snappedY: false })
    pen.down({ ...input(200, 100), snap }, false)
    pen.move({ ...input(200, 160), snap })
    pen.up()
    expect(pen.state.knots[1]).toMatchObject({ x: 202, y: 100, outH: { x: 202, y: 160 }, inH: { x: 202, y: 40 } })
  })

  it("shows a guide across the view on hover when the next click snaps to another shape", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    pen.hover({ ...input(198, 50), snap: () => ({ x: 200, y: 50, snappedX: true, snappedY: false }) })
    const preview = pen.preview()
    expect(preview.ghost).toEqual({ x: 200, y: 50 })
    expect(preview.guides).toEqual([{ axis: "x", at: 200, from: -Infinity, to: Infinity }])
  })
})

describe("pen ends", () => {
  it("retracts the last out-handle on a click and writes nothing for a no-op", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    drag(pen, { x: 100, y: 0 }, { x: 140, y: 0 })
    expect(click(pen, 100, 0).kind).toBe("step")
    expect(pen.state.knots[1]).toMatchObject({ outH: null, mode: corner })
    expect(click(pen, 100, 0).kind).toBe("none")
  })

  it("pulls a free out-handle from the last knot", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    drag(pen, { x: 100, y: 0 }, { x: 140, y: 0 })
    drag(pen, { x: 100, y: 0 }, { x: 100, y: 50 })
    expect(pen.state.knots.length).toBe(2)
    expect(pen.state.knots[1]).toMatchObject({ inH: { x: 60, y: 0 }, outH: { x: 100, y: 50 }, mode: corner })
  })

  it("closes a two-knot lens through the ring, which wins over the last knot", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 30, 0)
    const middle = input(15, 0, {}, 0.25)
    expect(pen.targetOf(middle)).toBe("close")
    pen.down(middle, false)
    expect(pen.up().kind).toBe("close")
    const shape = shapeOf(pen.state)
    expect(shape.closed).toBe(true)
    expect(shape.spans).toEqual([{ tag: 1, c: [] }, { tag: 4, c: [] }])
  })

  it("has no close with one knot", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    expect(pen.targetOf(input(0, 0))).toBe("last")
    expect(pen.canClose).toBe(false)
    expect(pen.canFinish).toBe(false)
  })

  it("edits the first in-handle under its mode on a close drag", () => {
    const pen = new PenDraft()
    drag(pen, { x: 0, y: 0 }, { x: 40, y: 0 })
    click(pen, 100, 100)
    pen.down(input(0, 0), false)
    pen.move(input(0, -30))
    expect(pen.state.knots[0]).toMatchObject({ inH: { x: 0, y: 30 }, outH: { x: 0, y: -30 }, mode: symmetric })
    expect(pen.preview().lit).toEqual([0, 1])
    expect(shapeOf(pen.state).spans[1]).toEqual({ tag: 2, c: [100, 100, 0, 30] })
    pen.move(input(0, -30, { alt: true }))
    expect(pen.state.knots[0]).toMatchObject({ inH: { x: 0, y: 30 }, outH: { x: 40, y: 0 }, mode: corner })
    expect(pen.up().kind).toBe("close")
    const shape = shapeOf(pen.state)
    expect(shape.spans[1]).toEqual({ tag: 2, c: [100, 100, 0, 30] })
  })

  it("keeps a smooth first knot smooth on a close drag", () => {
    const start = { ...emptyPen, knots: [{ x: 0, y: 0, inH: null, outH: { x: 20, y: 0 }, mode: smooth }, { x: 50, y: 50, inH: null, outH: null, mode: corner }] }
    const pen = new PenDraft(start)
    pen.down(input(0, 0), false)
    pen.move(input(0, 10))
    const first = pen.state.knots[0]!
    expect(first.mode).toBe(smooth)
    expect(first.outH!.x).toBeCloseTo(0)
    expect(first.outH!.y).toBeCloseTo(20)
  })
})

describe("pen finish and draft history", () => {
  it("finishes on the second press of a double-click with no extra knot", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 100, 0)
    expect(pen.down(input(100, 0), true).kind).toBe("finish")
    expect(pen.state.knots.length).toBe(2)
  })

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

  it("removes the last knot with Backspace as an undoable step", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    click(pen, 100, 0)
    expect(pen.backspace()).toBe(true)
    expect(pen.state.knots.length).toBe(1)
    pen.undo()
    expect(pen.state.knots.length).toBe(2)
  })

  it("re-evaluates the last sample on a modifier change with no motion", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    pen.down(input(100, 8), false)
    pen.modifiers({ ...none, shift: true })
    expect(pen.state.knots[1]!.y).toBeCloseTo(0)
  })
})

describe("pen continue", () => {
  const smoothEnd = () =>
    continueState(
      [{ x: 0, y: 0, mode: corner }, { x: 30, y: 0, mode: smooth }],
      [{ tag: 2, c: [0, -10, 20, -10] }],
      { x: 20, y: -10 }
    )

  it("starts the first new handle opposite a smooth end at chord/3", () => {
    const pen = new PenDraft(smoothEnd())
    expect(pen.continued).toBe(true)
    expect(pen.canFinish).toBe(false)
    click(pen, 30, 0)
    expect(pen.state.knots.length).toBe(2)
    click(pen, 90, 60)
    const shape = shapeOf(pen.state)
    const span = shape.spans[1]!
    const length = Math.hypot(60, 60) / 3
    const dir = { x: 10 / Math.hypot(10, 10), y: 10 / Math.hypot(10, 10) }
    expect(span.tag).toBe(2)
    expect(span.c[0]).toBeCloseTo(30 + dir.x * length)
    expect(span.c[1]).toBeCloseTo(dir.y * length)
    expect(shape.knots[1]!.mode).toBe(smooth)
    expect(shape.spans[0]).toEqual({ tag: 2, c: [0, -10, 20, -10] })
  })

  it("sets the end handle on a press-drag and reconciles its mode", () => {
    const pen = new PenDraft(smoothEnd())
    drag(pen, { x: 30, y: 0 }, { x: 30, y: 40 })
    click(pen, 90, 60)
    const shape = shapeOf(pen.state)
    expect(shape.spans[1]!.c.slice(0, 2)).toEqual([30, 40])
    expect(shape.knots[1]!.mode).toBe(corner)
  })

  it("keeps the prefix when Backspace runs out of new knots", () => {
    const pen = new PenDraft(smoothEnd())
    click(pen, 90, 60)
    pen.backspace()
    expect(pen.backspace()).toBe(false)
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

  it("fills a closed pen path", () => {
    const pen = new PenDraft()
    click(pen, 0, 0)
    drag(pen, { x: 100, y: 0 }, { x: 100, y: 40 })
    click(pen, 0, 0)
    const element = penElement(shapeOf(pen.state))
    expect(element.closed).toBe(true)
    expect(element.fill).not.toBe("none")
    const topo = new Topology(element.path)
    expect(topo.contours[0]!.close).toBeGreaterThanOrEqual(0)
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

  it("keeps the rect tool after each click", () => {
    const { engine, tools, events } = setup()
    tools.set("rect")
    press(tools, 10, 10)
    press(tools, 200, 10)
    expect(engine.document.order.length).toBe(2)
    expect(tools.tool).toBe("rect")
    expect(events).toEqual([])
  })

  it("adds nothing for a one-knot draft and leaves no history", () => {
    const { engine, tools } = setup()
    tools.set("path")
    press(tools, 10, 10)
    tools.set("select")
    expect(engine.document.order.length).toBe(0)
    expect(history(engine)).toBe(0)
  })

  it("finishes a valid draft on a tool switch and discards on Escape", () => {
    const { engine, tools } = setup()
    tools.set("path")
    press(tools, 10, 10)
    press(tools, 60, 10)
    tools.set("rect")
    expect(engine.document.order.length).toBe(1)
    tools.set("path")
    press(tools, 200, 10)
    press(tools, 260, 10)
    expect(tools.key("Escape")).toBe(true)
    expect(tools.drafting).toBe(false)
    expect(engine.document.order.length).toBe(1)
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

  it("reads as idle after undo back to no knots, and redo brings the knot back", () => {
    const { tools } = setup()
    tools.set("path")
    press(tools, 10, 10)
    expect(tools.penState().drafting).toBe(true)
    expect(tools.key("z", false, true)).toBe(true)
    expect(tools.penState()).toMatchObject({ drafting: false, canFinish: false, canClose: false })
    expect(tools.key("z", true, true)).toBe(true)
    expect(tools.penState().drafting).toBe(true)
  })

  it("arms continue rings for the path selected on entry", () => {
    const element = openPath()
    const { engine, tools } = setup([element])
    engine.select({ kind: "set", ids: [element.id] })
    tools.set("path")
    expect(tools.armed).toBe(true)
    press(tools, 150, 100)
    expect(tools.penState().continued).toBe(true)
    press(tools, 150, 150)
    expect(tools.key("Enter")).toBe(true)
    const after = engine.document.byId.get(element.id) as PathElement
    expect(engine.document.order.length).toBe(1)
    expect(new Topology(after.path).allNodes().length).toBe(3)
    expect(after.x).toBe(100)
    expect(engine.session.selection.primary).toBe(element.id)
  })

  it("skips the rings with Mod and disarms them with New path or a selection change", () => {
    const element = openPath()
    const { engine, tools } = setup([element])
    engine.select({ kind: "set", ids: [element.id] })
    tools.set("path")
    press(tools, 150, 100, false, true)
    expect(tools.penState().continued).toBe(false)
    tools.key("Escape")
    expect(tools.armed).toBe(false)
    tools.set("select")
    engine.select({ kind: "set", ids: [element.id] })
    tools.set("path")
    tools.newPath()
    expect(tools.armed).toBe(false)
    tools.set("select")
    tools.set("path")
    expect(tools.armed).toBe(true)
    engine.select({ kind: "none" })
    expect(tools.armed).toBe(false)
  })

  it("never arms rings for a path finished in this tool session", () => {
    const { engine, tools } = setup()
    tools.set("path")
    press(tools, 10, 10)
    press(tools, 60, 10)
    tools.key("Enter")
    expect(engine.session.selection.size).toBe(1)
    expect(tools.armed).toBe(false)
    press(tools, 60, 10)
    expect(tools.penState().continued).toBe(false)
  })

  it("continues from the start end and never overwrites a pending draft", () => {
    const element = openPath()
    const { engine, tools } = setup([element])
    tools.set("path")
    expect(tools.continueFrom(element.id, 0)).toBe(true)
    expect(tools.penState().continued).toBe(true)
    expect(tools.continueFrom(element.id, 1)).toBe(false)
    press(tools, 100, 150)
    expect(tools.key("Enter")).toBe(true)
    const after = engine.document.byId.get(element.id) as PathElement
    const nodes = new Topology(after.path).allNodes().map((node) => new Topology(after.path).point(node))
    expect(nodes.length).toBe(3)
    expect(nodes.some((p) => p.x === 0 && p.y === 50)).toBe(true)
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

  it("refuses Continue without edit access or on a locked path", () => {
    const element = openPath()
    const { engine, tools } = setup([element, { ...openPath(), id: "p1", name: "path_2", orderKey: keys[1]!, locked: true }])
    tools.set("path")
    expect(tools.continueFrom("p1", 0)).toBe(false)
    engine.setMode("read-only")
    expect(tools.continueFrom(element.id, 0)).toBe(false)
    expect(tools.drafting).toBe(false)
  })

  it("drops the draft when access leaves ready", () => {
    const { engine, tools } = setup()
    tools.set("path")
    press(tools, 10, 10)
    press(tools, 60, 10)
    engine.setMode("read-only")
    expect(tools.key("Enter")).toBe(false)
    expect(tools.drafting).toBe(false)
    expect(engine.document.order.length).toBe(0)
  })
})
