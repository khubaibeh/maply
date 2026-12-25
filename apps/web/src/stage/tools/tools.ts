import { editProblemText } from "../../ui/text.ts"
import { scaleInto } from "../../domain/bounds.ts"
import { shapeRect } from "../../domain/geometry.ts"
import { bindableByDefault, type Element, type ElementType, type Id, type PathElement, type Point, type Rect, type Tool } from "../../domain/model.ts"
import { defaultName, NamePass } from "../../domain/names.ts"
import { pathFromArrays } from "../../domain/path/path.ts"
import { Topology } from "../../domain/path/pathEdit.ts"
import { continueBase, draftRecords, type DraftShape, replaceContour } from "../../domain/path/pathShape.ts"
import { addElements, replacePath } from "../../engine/edits.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { emptySelection, type Guide, type SelectionRef, snapPoint } from "../../engine/session.ts"
import {
  closePx,
  continueState,
  type PenInput,
  type PenMods,
  PenDraft,
  type PenSpan,
  type PenState,
  type PenTarget,
  prefixOf,
  shapeOf,
  spanOf
} from "./pen.ts"

const ns = "http://www.w3.org/2000/svg"

type Draft = Element extends infer E ? E extends Element ? Omit<E, "id" | "orderKey"> : never : never

export interface ToolCallbacks {
  readonly notice: (text: string) => void
  readonly placeImage: (rect: Rect | null, at: Point) => void
  readonly startText: (at: Point, width: number | null) => void
}

export const contentStyle = {
  fill: "#d4d4d4",
  stroke: "#111111",
  strokeWidth: 1,
  text: "#111111"
} as const

const defaults = {
  rect: { width: 100, height: 100 },
  circle: { width: 100, height: 100 }
} as const

export const uniqueNames = (core: EngineCore, type: ElementType, count: number): Array<string> => {
  const pass = new NamePass(core.indexes.core.names)
  const out: Array<string> = []
  for (let i = 0; i < count; i++) out.push(pass.take(defaultName(type)))
  return out
}

export const uniqueName = (core: EngineCore, type: ElementType): string => uniqueNames(core, type, 1)[0]!

interface Drag {
  readonly from: Point
  readonly mod: boolean
  x0: number
  y0: number
  startX: boolean
  startY: boolean
  x1: number
  y1: number
  endX: boolean
  endY: boolean
  shift: boolean
  alt: boolean
  moved: boolean
}

interface PenEnd {
  readonly node: number
  readonly x: number
  readonly y: number
}

interface PenRings {
  readonly element: PathElement
  readonly selection: SelectionRef
  readonly ends: ReadonlyArray<PenEnd>
}

interface PenBase {
  readonly element: PathElement
  readonly contour: number
}

const mouseKnot = 7
const touchKnot = 12

const shiftShape = (shape: DraftShape, dx: number, dy: number): DraftShape => ({
  knots: shape.knots.map((knot) => ({ x: knot.x + dx, y: knot.y + dy, mode: knot.mode })),
  spans: shape.spans.map((span) => ({ tag: span.tag, c: span.c.map((v, i) => v + (i % 2 === 0 ? dx : dy)) })),
  closed: shape.closed
})

export const penElement = (shape: DraftShape): Omit<PathElement, "id" | "orderKey" | "name"> => {
  const records = draftRecords(shape)
  const world = pathFromArrays(records.tags, records.coords, records.meta)
  const box = shapeRect({
    id: "",
    orderKey: "",
    name: "",
    type: "path",
    locked: false,
    visible: true,
    x: 0,
    y: 0,
    path: world,
    closed: shape.closed,
    fill: "none",
    stroke: "none",
    strokeWidth: 0,
    bindable: bindableByDefault.path
  })
  const x = Math.round(box.x)
  const y = Math.round(box.y)
  const local = draftRecords(shiftShape(shape, -x, -y))
  return {
    type: "path",
    locked: false,
    visible: true,
    x,
    y,
    path: pathFromArrays(local.tags, local.coords, local.meta),
    closed: shape.closed,
    fill: shape.closed ? contentStyle.fill : "none",
    stroke: contentStyle.stroke,
    strokeWidth: 2,
    bindable: bindableByDefault.path
  }
}

export interface DraftView {
  readonly rect: Rect
  readonly guides: ReadonlyArray<Guide>
  readonly sized: boolean
}

export class Tools {
  tool: Tool = "select"
  revision = 0
  touch = false
  independent = false
  private drag: Drag | null = null
  private pen: PenDraft | null = null
  private penBase: PenBase | null = null
  private penGeneration = -1
  drafts = 0
  private rings: PenRings | null = null
  private finishedHere = new Set<Id>()
  private mods: PenMods = { shift: false, alt: false, mod: false }
  private pointer: Point | null = null
  private readonly box: SVGRectElement
  private readonly ellipse: SVGEllipseElement
  private readonly penPath: SVGPathElement
  private readonly penLit: SVGPathElement
  private readonly rubber: SVGPathElement
  private readonly arms: SVGPathElement
  private readonly guides: SVGPathElement
  private readonly anchors: SVGGElement
  private readonly ringNodes: SVGGElement
  private readonly engine: EngineCore
  private readonly host: HTMLElement
  private readonly callbacks: ToolCallbacks

  constructor(host: HTMLElement, svg: SVGSVGElement, engine: EngineCore, callbacks: ToolCallbacks) {
    this.host = host
    this.engine = engine
    this.callbacks = callbacks
    this.box = document.createElementNS(ns, "rect")
    this.ellipse = document.createElementNS(ns, "ellipse")
    for (const node of [this.box, this.ellipse]) {
      node.setAttribute("class", "draft [fill:color-mix(in_srgb,var(--accent)_7%,transparent)] stroke-accent stroke-1")
      node.setAttribute("visibility", "hidden")
    }
    this.penPath = document.createElementNS(ns, "path")
    this.penPath.setAttribute("class", "pen-path fill-none [stroke-linecap:round] [stroke-linejoin:round]")
    this.penLit = document.createElementNS(ns, "path")
    this.penLit.setAttribute("class", "pen-lit fill-none stroke-accent stroke-2")
    this.rubber = document.createElementNS(ns, "path")
    this.rubber.setAttribute("class", "pen-rubber fill-none stroke-accent stroke-1")
    this.arms = document.createElementNS(ns, "path")
    this.arms.setAttribute("class", "pen-arm fill-none stroke-accent stroke-1 [stroke-opacity:0.7]")
    this.guides = document.createElementNS(ns, "path")
    this.guides.setAttribute("class", "pen-guide fill-none stroke-[#e5484d] stroke-1")
    this.anchors = document.createElementNS(ns, "g")
    this.anchors.setAttribute("class", "draft-anchors")
    this.ringNodes = document.createElementNS(ns, "g")
    this.ringNodes.setAttribute("class", "pen-rings")
    host.dataset["tool"] = this.tool
    svg.append(this.box, this.ellipse, this.penPath, this.penLit, this.rubber, this.guides, this.arms, this.anchors, this.ringNodes)
  }

  get creating(): boolean {
    return this.tool !== "select" && this.tool !== "hand"
  }

  get busy(): boolean {
    return this.drag !== null || this.pen !== null
  }

  get drafting(): boolean {
    return this.pen !== null
  }

  get pressing(): boolean {
    return this.pen?.pressing ?? false
  }

  get armed(): boolean {
    return this.liveRings() !== null
  }

  penState(): {
    readonly drafting: boolean
    readonly canFinish: boolean
    readonly canClose: boolean
    readonly armed: boolean
    readonly independent: boolean
    readonly continued: boolean
  } {
    const pen = this.pen
    return {
      drafting: pen !== null && pen.state.knots.length > 0,
      canFinish: pen?.canFinish ?? false,
      canClose: pen !== null && !pen.pressing && pen.canClose,
      armed: this.armed,
      independent: this.independent,
      continued: pen?.continued ?? false
    }
  }

  set(tool: Tool): void {
    if (tool === this.tool) return
    if (this.tool === "path") {
      this.pen?.cancelPress()
      if (this.pen?.canFinish === true) this.finishPen()
      this.dropPen()
      this.rings = null
      this.finishedHere.clear()
    }
    this.drag = null
    this.tool = tool
    this.host.dataset["tool"] = tool
    if (tool === "path") this.arm()
    this.revision++
  }

  discard(): void {
    if (this.pen === null) return
    this.pen.cancelPress()
    this.dropPen()
  }

  cancel(): void {
    this.drag = null
    this.pen?.cancelPress()
    this.revision++
  }

  continueFrom(id: Id, node: number): boolean {
    if (this.tool !== "path" || this.pen !== null || this.engine.mode() !== "ready") return false
    const element = this.engine.document.byId.get(id)
    if (element === undefined || element.type !== "path" || element.locked || !element.visible) return false
    return this.startContinue(element, node)
  }

  newPath(): void {
    this.rings = null
    this.revision++
  }

  setIndependent(on: boolean): void {
    this.independent = on
    if (this.pen !== null) {
      this.pen.independent = on
      this.pen.modifiers(this.mods)
    }
    this.revision++
  }

  finishDraft(): boolean {
    const pen = this.pen
    if (pen === null) return false
    pen.cancelPress()
    if (pen.canFinish) this.finishPen()
    else this.dropPen()
    return true
  }

  closeDraft(): boolean {
    const pen = this.pen
    if (pen === null || !pen.close()) return false
    this.finishPen()
    return true
  }

  follow(at: Point): void {
    if (this.tool !== "path") return
    this.move(at, this.mods.shift, this.mods.alt, this.mods.mod)
  }

  modifiers(mods: PenMods): void {
    this.mods = mods
    if (this.pen === null || this.pointer === null) return
    this.pen.modifiers(mods)
    this.revision++
  }

  private arm(): void {
    const selection = this.engine.session.selection
    if (selection.size !== 1 || selection.primary === null) return
    const element = this.engine.document.byId.get(selection.primary)
    if (element === undefined || element.type !== "path" || element.locked || !element.visible) return
    const topo = new Topology(element.path)
    const ends: Array<PenEnd> = []
    for (const node of topo.allNodes()) {
      if (!topo.isEnd(node)) continue
      const p = topo.point(node)
      ends.push({ node, x: element.x + p.x, y: element.y + p.y })
    }
    this.rings = ends.length === 0 ? null : { element, selection, ends }
  }

  private liveRings(): PenRings | null {
    const rings = this.rings
    if (rings === null) return null
    const engine = this.engine
    if (
      this.pen !== null || engine.session.selection !== rings.selection || engine.document.byId.get(rings.element.id) !== rings.element ||
      engine.mode() !== "ready" || this.finishedHere.has(rings.element.id)
    ) {
      this.rings = null
      return null
    }
    return rings
  }

  private ringAt(at: Point): PenEnd | null {
    const rings = this.liveRings()
    if (rings === null) return null
    const zoom = this.engine.camera.zoom
    let best: PenEnd | null = null
    let distance = Infinity
    for (const end of rings.ends) {
      const d = Math.hypot(end.x - at.x, end.y - at.y) * zoom
      if (d <= closePx && d < distance) {
        best = end
        distance = d
      }
    }
    return best
  }

  private startContinue(element: PathElement, node: number): boolean {
    const topo = new Topology(element.path)
    const base = continueBase(topo, node)
    if (base === null) return false
    const ox = element.x
    const oy = element.y
    const knots = base.knots.map((knot) => ({ x: knot.x + ox, y: knot.y + oy, mode: knot.mode }))
    const spans: Array<PenSpan> = base.spans.map((span) => ({
      tag: span.tag,
      c: span.c.map((v, i) => v + (i % 2 === 0 ? ox : oy))
    }))
    const inHandle = base.inHandle === null ? null : { x: base.inHandle.x + ox, y: base.inHandle.y + oy }
    this.startPen(continueState(knots, spans, inHandle), { element, contour: base.contour })
    return true
  }

  private startPen(state: PenState | null, base: PenBase | null): void {
    this.pen = state === null ? new PenDraft() : new PenDraft(state)
    this.drafts++
    this.pen.independent = this.independent
    this.penBase = base
    this.penGeneration = this.engine.document.generation
    this.rings = null
    this.revision++
  }

  private dropPen(): void {
    this.pen = null
    this.drafts++
    this.penBase = null
    this.revision++
  }

  private validPen(): boolean {
    if (this.pen === null) return false
    const engine = this.engine
    const base = this.penBase
    if (
      engine.mode() !== "ready" || engine.document.generation !== this.penGeneration ||
      (base !== null && engine.document.byId.get(base.element.id) !== base.element)
    ) {
      this.dropPen()
      return false
    }
    return true
  }

  private penInput(at: Point, mods: PenMods): PenInput {
    const engine = this.engine
    return {
      at: this.inFrame(at),
      mods,
      zoom: engine.camera.zoom,
      radius: this.touch ? touchKnot : mouseKnot,
      snap: engine.snapOn() ? (p) => this.snapped(p, false) : null,
      frame: engine.document.canvas
    }
  }

  penTarget(): PenTarget | "continue" | "none" {
    if (this.tool !== "path") return "none"
    if (this.pen === null) {
      const at = this.pointer
      if (at !== null && !this.mods.mod && this.ringAt(at) !== null) return "continue"
      return "none"
    }
    return this.pen.preview().target
  }

  private snapped(raw: Point, mod: boolean): { readonly x: number; readonly y: number; readonly snappedX: boolean; readonly snappedY: boolean } {
    const engine = this.engine
    const at = this.inFrame(raw)
    if (mod || !engine.snapOn()) return { x: at.x, y: at.y, snappedX: false, snappedY: false }
    const hit = snapPoint(engine.indexes.snapTargets(emptySelection), engine.document.canvas, at, engine.camera.zoom)
    const kept = this.inFrame(hit)
    return { x: kept.x, y: kept.y, snappedX: hit.snappedX && kept.x === hit.x, snappedY: hit.snappedY && kept.y === hit.y }
  }

  private inFrame(at: Point): Point {
    const frame = this.engine.document.canvas
    return {
      x: Math.min(frame.x + frame.width, Math.max(frame.x, at.x)),
      y: Math.min(frame.y + frame.height, Math.max(frame.y, at.y))
    }
  }

  down(at: Point, shift: boolean, alt: boolean, double: boolean, mod = false): boolean {
    if (this.tool === "path") return this.penDown(at, { shift, alt, mod }, double)
    const start = this.snapped(at, mod)
    this.drag = {
      from: at,
      mod,
      x0: start.x,
      y0: start.y,
      startX: start.snappedX,
      startY: start.snappedY,
      x1: start.x,
      y1: start.y,
      endX: false,
      endY: false,
      shift,
      alt,
      moved: false
    }
    this.revision++
    return true
  }

  private penDown(at: Point, mods: PenMods, double: boolean): boolean {
    this.mods = mods
    this.pointer = at
    this.validPen()
    if (this.pen === null) {
      const end = mods.mod ? null : this.ringAt(at)
      const rings = this.rings
      if (end !== null && rings !== null) {
        if (!this.startContinue(rings.element, end.node)) return false
      } else {
        if (double) return false
        this.startPen(null, null)
      }
    }
    const pen = this.pen!
    const outcome = pen.down(this.penInput(at, mods), double)
    this.revision++
    if (outcome.kind === "finish") {
      this.finishPen()
      return false
    }
    return outcome.kind !== "ignored"
  }

  move(at: Point, shift: boolean, alt: boolean, mod = false): void {
    if (this.tool === "path") {
      this.mods = { shift, alt, mod }
      this.pointer = at
      if (this.validPen()) this.pen!.move(this.penInput(at, this.mods))
      this.revision++
      return
    }
    const drag = this.drag
    if (drag === null) return
    const start = this.snapped(drag.from, drag.mod)
    drag.x0 = start.x
    drag.y0 = start.y
    drag.startX = start.snappedX
    drag.startY = start.snappedY
    const end = this.snapped(at, mod)
    drag.x1 = end.x
    drag.y1 = end.y
    drag.endX = end.snappedX
    drag.endY = end.snappedY
    drag.shift = shift
    drag.alt = alt
    const zoom = this.engine.camera.zoom
    if (Math.abs(drag.x1 - drag.x0) * zoom > 3 || Math.abs(drag.y1 - drag.y0) * zoom > 3) drag.moved = true
    this.revision++
  }

  up(): void {
    if (this.tool === "path") {
      const pen = this.pen
      if (pen === null || !this.validPen()) return
      const outcome = pen.up()
      this.revision++
      if (outcome.kind === "close") this.finishPen()
      return
    }
    const drag = this.drag
    if (drag === null) return
    this.drag = null
    this.revision++
    const tool = this.tool
    if (tool === "select" || tool === "hand") return
    const rect = drag.moved ? this.rectOf(drag) : null
    if (tool === "image") {
      this.callbacks.placeImage(rect, { x: drag.x0, y: drag.y0 })
      return
    }
    if (tool === "text") {
      if (rect !== null && rect.width >= 8) this.callbacks.startText({ x: rect.x, y: rect.y }, rect.width)
      else this.callbacks.startText({ x: Math.round(drag.x0), y: drag.y0 }, null)
      return
    }
    const size = defaults[tool]
    const box = rect ?? {
      x: Math.round(drag.x0),
      y: Math.round(drag.y0),
      width: size.width,
      height: size.height
    }
    this.engine.run(addElements([this.draftFor(tool, box)], "Add"))
  }

  draft(): DraftView | null {
    const drag = this.drag
    const tool = this.tool
    if (drag === null || !drag.moved || tool === "select" || tool === "hand" || tool === "path") return null
    const rect = this.rectOf(drag)
    const shown = tool === "circle" ? circleBox(rect) : rect
    const guides: Array<Guide> = []
    const xs = [drag.startX ? Math.round(drag.x0) : null, drag.endX ? Math.round(drag.x1) : null]
    const ys = [drag.startY ? Math.round(drag.y0) : null, drag.endY ? Math.round(drag.y1) : null]
    for (const at of new Set(xs)) {
      if (at === null || (at !== rect.x && at !== rect.x + rect.width)) continue
      guides.push({ axis: "x", at, from: rect.y, to: rect.y + rect.height })
    }
    for (const at of new Set(ys)) {
      if (at === null || (at !== rect.y && at !== rect.y + rect.height)) continue
      guides.push({ axis: "y", at, from: rect.x, to: rect.x + rect.width })
    }
    return { rect: shown, guides, sized: tool !== "text" }
  }

  key(key: string, shift = false, mod = false): boolean {
    if (this.tool !== "path" || !this.validPen()) return false
    const pen = this.pen!
    const lower = key.length === 1 ? key.toLowerCase() : key
    if (mod && (lower === "z" || lower === "y")) {
      if (lower === "y" || shift) pen.redo()
      else pen.undo()
      this.revision++
      return true
    }
    if (mod) return false
    if (key === "Enter") {
      this.finishDraft()
      return true
    }
    if (key === "Escape") {
      if (!pen.cancelPress()) this.dropPen()
      this.revision++
      return true
    }
    if (key === "Backspace" || key === "Delete") {
      pen.backspace()
      this.revision++
      return true
    }
    return false
  }

  private finishPen(): void {
    const pen = this.pen
    const base = this.penBase
    this.dropPen()
    if (pen === null || !pen.canFinish) return
    const engine = this.engine
    const shape = shapeOf(pen.state)
    if (base === null) {
      const element = penElement(shape)
      const outcome = engine.run(addElements([{ ...element, name: uniqueName(engine, "path") }], "Draw path"))
      if (outcome.kind !== "applied") return
      const id = engine.session.selection.primary
      if (id !== null) this.finishedHere.add(id)
    } else {
      const element = base.element
      if (engine.document.byId.get(element.id) !== element) {
        this.callbacks.notice("The path changed, so the new points were not added")
        return
      }
      const result = replaceContour(new Topology(element.path), base.contour, shiftShape(shape, -element.x, -element.y))
      if (result.kind === "rejected") {
        this.callbacks.notice(editProblemText[result.problem])
        return
      }
      if (result.kind === "unchanged") return
      if (engine.run(replacePath(element, result.path, pen.state.closed ? "Close path" : "Continue path")).kind !== "applied") return
      this.finishedHere.add(element.id)
    }
  }

  private rectOf(drag: Drag): Rect {
    let dx = drag.x1 - drag.x0
    let dy = drag.y1 - drag.y0
    if (drag.shift) {
      const side = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * side
      dy = Math.sign(dy || 1) * side
    }
    const edges = scaleInto({
      x0: drag.alt ? drag.x0 - Math.abs(dx) : Math.min(drag.x0, drag.x0 + dx),
      y0: drag.alt ? drag.y0 - Math.abs(dy) : Math.min(drag.y0, drag.y0 + dy),
      x1: drag.alt ? drag.x0 + Math.abs(dx) : Math.max(drag.x0, drag.x0 + dx),
      y1: drag.alt ? drag.y0 + Math.abs(dy) : Math.max(drag.y0, drag.y0 + dy)
    }, this.engine.document.canvas, drag.x0, drag.y0, drag.shift)
    const x0 = Math.max(this.engine.document.canvas.x, edges.x0)
    const y0 = Math.max(this.engine.document.canvas.y, edges.y0)
    const x1 = Math.min(this.engine.document.canvas.x + this.engine.document.canvas.width, edges.x1)
    const y1 = Math.min(this.engine.document.canvas.y + this.engine.document.canvas.height, edges.y1)
    const rx0 = Math.round(x0)
    const ry0 = Math.round(y0)
    return {
      x: rx0,
      y: ry0,
      width: Math.max(1, Math.round(x1) - rx0),
      height: Math.max(1, Math.round(y1) - ry0)
    }
  }

  private draftFor(tool: "rect" | "circle", box: Rect): Draft {
    const base = { name: uniqueName(this.engine, tool), locked: false, visible: true }
    switch (tool) {
      case "rect":
        return {
          ...base,
          type: "rect",
          ...box,
          fill: contentStyle.fill,
          stroke: contentStyle.stroke,
          strokeWidth: contentStyle.strokeWidth,
          bindable: bindableByDefault.rect
        }
      case "circle": {
        const r = Math.max(1, Math.min(box.width, box.height) / 2)
        return {
          ...base,
          type: "circle",
          cx: box.x + box.width / 2,
          cy: box.y + box.height / 2,
          r,
          fill: contentStyle.fill,
          stroke: contentStyle.stroke,
          strokeWidth: contentStyle.strokeWidth,
          bindable: bindableByDefault.circle
        }
      }
    }
  }

  render(): void {
    const view = this.engine.camera
    const sx = (x: number) => String((x - view.x) * view.zoom)
    const sy = (y: number) => String((y - view.y) * view.zoom)
    const drag = this.drag
    const rect = drag !== null && drag.moved ? this.rectOf(drag) : null
    const showBox = rect !== null && this.tool !== "circle"
    const showEllipse = rect !== null && this.tool === "circle"
    this.box.setAttribute("visibility", showBox ? "visible" : "hidden")
    this.ellipse.setAttribute("visibility", showEllipse ? "visible" : "hidden")
    if (rect !== null) {
      if (showBox) {
        this.box.setAttribute("x", sx(rect.x))
        this.box.setAttribute("y", sy(rect.y))
        this.box.setAttribute("width", String(rect.width * view.zoom))
        this.box.setAttribute("height", String(rect.height * view.zoom))
      } else {
        const r = Math.min(rect.width, rect.height) / 2
        this.ellipse.setAttribute("cx", sx(rect.x + rect.width / 2))
        this.ellipse.setAttribute("cy", sy(rect.y + rect.height / 2))
        this.ellipse.setAttribute("rx", String(r * view.zoom))
        this.ellipse.setAttribute("ry", String(r * view.zoom))
      }
    }
    this.renderPen()
  }

  private renderPen(): void {
    const view = this.engine.camera
    const z = view.zoom
    const sx = (x: number) => fmt((x - view.x) * z)
    const sy = (y: number) => fmt((y - view.y) * z)
    const pen = this.tool === "path" && this.validPen() ? this.pen : null
    const target = this.penTarget()
    this.host.dataset["pen"] = target === "none" ? "" : target
    const rings: Array<SVGElement> = []
    const ring = (x: number, y: number, kind: string) => {
      const node = document.createElementNS(ns, "circle")
      node.setAttribute("class", `pen-ring fill-none stroke-accent stroke-[1.5] [&.continue:not(.hot)]:[stroke-dasharray:3_2] [&.hot]:[stroke-dasharray:none] [&.hot]:stroke-2 ${kind}`)
      node.setAttribute("cx", sx(x))
      node.setAttribute("cy", sy(y))
      node.setAttribute("r", String(closePx))
      rings.push(node)
    }
    if (pen === null) {
      for (const node of [this.penPath, this.penLit, this.rubber, this.arms, this.guides]) node.setAttribute("d", "")
      this.anchors.replaceChildren()
      const live = this.tool === "path" ? this.liveRings() : null
      if (live !== null) {
        const hot = this.pointer === null || this.mods.mod ? null : this.ringAt(this.pointer)
        for (const end of live.ends) ring(end.x, end.y, hot === end ? "continue hot" : "continue")
      }
      this.ringNodes.replaceChildren(...rings)
      return
    }
    const preview = pen.preview()
    const state = preview.state
    const knots = state.knots
    const n = knots.length
    const segment = (i: number, span: PenSpan, end: Point): string => {
      const a = knots[i]!
      const head = `M${sx(a.x)} ${sy(a.y)}`
      if (span.tag === 2) return `${head}C${sx(span.c[0]!)} ${sy(span.c[1]!)} ${sx(span.c[2]!)} ${sy(span.c[3]!)} ${sx(end.x)} ${sy(end.y)}`
      if (span.tag === 3) return `${head}Q${sx(span.c[0]!)} ${sy(span.c[1]!)} ${sx(end.x)} ${sy(end.y)}`
      return `${head}L${sx(end.x)} ${sy(end.y)}`
    }
    const count = state.closed ? n : n - 1
    const parts: Array<string> = []
    for (let i = 0; i < count; i++) parts.push(segment(i, spanOf(state, i), knots[(i + 1) % n]!))
    const style = this.penBase?.element
    this.penPath.setAttribute("d", parts.join(""))
    this.penPath.setAttribute("stroke", style?.stroke ?? contentStyle.stroke)
    this.penPath.setAttribute("stroke-width", fmt(Math.max(1, (style?.strokeWidth ?? 2) * z)))
    this.penLit.setAttribute("d", preview.lit.filter((i) => i < count).map((i) => segment(i, spanOf(state, i), knots[(i + 1) % n]!)).join(""))
    const ghost = preview.ghost
    this.rubber.setAttribute("d", ghost !== null && n > 0 ? segment(n - 1, spanOf(state, n - 1, ghost), ghost) : "")
    const arms: Array<string> = []
    const knobs: Array<SVGElement> = []
    const handle = (p: Point, h: Point | null) => {
      if (h === null || (h.x === p.x && h.y === p.y)) return
      arms.push(`M${sx(p.x)} ${sy(p.y)}L${sx(h.x)} ${sy(h.y)}`)
      const knob = document.createElementNS(ns, "circle")
      knob.setAttribute("class", "pen-knob fill-raised stroke-accent stroke-[1.25]")
      knob.setAttribute("cx", sx(h.x))
      knob.setAttribute("cy", sy(h.y))
      knob.setAttribute("r", "3.5")
      knobs.push(knob)
    }
    const prefix = prefixOf(state)
    if (n > 0) {
      const last = knots[n - 1]!
      if (n - 1 >= prefix || n - 1 === prefix - 1) {
        handle(last, last.inH)
        handle(last, last.outH)
      }
      if (n > 1 && n - 2 >= Math.max(0, prefix - 1)) handle(knots[n - 2]!, knots[n - 2]!.outH)
      if (target === "close" || state.closed) {
        handle(knots[0]!, knots[0]!.inH)
        handle(knots[0]!, knots[0]!.outH)
      }
    }
    this.arms.setAttribute("d", arms.join(""))
    const span = (from: number, to: number, start: number, size: number): readonly [number, number] =>
      [Number.isFinite(from) ? from : start, Number.isFinite(to) ? to : start + size / z]
    const guides = preview.guides.map((guide) => {
      if (guide.axis === "x") {
        const [from, to] = span(guide.from, guide.to, view.y, this.host.clientHeight)
        return `M${sx(guide.at)} ${sy(from)}L${sx(guide.at)} ${sy(to)}`
      }
      const [from, to] = span(guide.from, guide.to, view.x, this.host.clientWidth)
      return `M${sx(from)} ${sy(guide.at)}L${sx(to)} ${sy(guide.at)}`
    })
    this.guides.setAttribute("d", guides.join(""))
    const squares: Array<SVGElement> = []
    knots.forEach((knot, i) => {
      if (prefix > 0 && i > 0 && i < prefix - 1) return
      const node = document.createElementNS(ns, "rect")
      node.setAttribute("class", i === 0 ? "draft-anchor first fill-accent stroke-accent stroke-[1.25]" : "draft-anchor fill-white stroke-accent stroke-[1.25]")
      node.setAttribute("x", fmt((knot.x - view.x) * z - 3.5))
      node.setAttribute("y", fmt((knot.y - view.y) * z - 3.5))
      node.setAttribute("width", "7")
      node.setAttribute("height", "7")
      squares.push(node)
    })
    if (ghost !== null && n > 0 && target === "none") {
      const node = document.createElementNS(ns, "rect")
      node.setAttribute("class", "draft-anchor ghost fill-none stroke-accent stroke-[1.25] [stroke-opacity:0.6]")
      node.setAttribute("x", fmt((ghost.x - view.x) * z - 3))
      node.setAttribute("y", fmt((ghost.y - view.y) * z - 3))
      node.setAttribute("width", "6")
      node.setAttribute("height", "6")
      squares.push(node)
    }
    this.anchors.replaceChildren(...squares, ...knobs)
    if (target === "close" && n > 0) ring(knots[0]!.x, knots[0]!.y, "close")
    this.ringNodes.replaceChildren(...rings)
  }
}

const fmt = (value: number): string => String(Math.round(value * 100) / 100)

const circleBox = (rect: Rect): Rect => {
  const side = Math.min(rect.width, rect.height)
  return {
    x: rect.x + (rect.width - side) / 2,
    y: rect.y + (rect.height - side) / 2,
    width: side,
    height: side
  }
}
