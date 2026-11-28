import type { Element, Point, Rect, Tool } from "../domain/model.ts"
import { PathBuilder } from "../domain/path.ts"
import { addElements } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { emptySelection, type Guide, snapPoint } from "../engine/session.ts"

const ns = "http://www.w3.org/2000/svg"

type Draft = Element extends infer E ? E extends Element ? Omit<E, "id" | "orderKey"> : never : never

export interface ToolCallbacks {
  readonly finished: () => void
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

export const uniqueNames = (core: EngineCore, base: string, count: number): Array<string> => {
  const names = core.indexes.core.names
  const out: Array<string> = []
  let n = 1
  while (out.length < count) {
    if (!names.has(`${base}_${n}`)) out.push(`${base}_${n}`)
    n++
  }
  return out
}

export const uniqueName = (core: EngineCore, base: string): string => uniqueNames(core, base, 1)[0]!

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

export interface DraftView {
  readonly rect: Rect
  readonly guides: ReadonlyArray<Guide>
  readonly sized: boolean
}

export class Tools {
  tool: Tool = "select"
  revision = 0
  private drag: Drag | null = null
  private points: Array<Point> = []
  private ghost: Point | null = null
  private readonly box: SVGRectElement
  private readonly ellipse: SVGEllipseElement
  private readonly line: SVGPolylineElement
  private readonly anchors: SVGGElement
  private readonly engine: EngineCore
  private readonly host: HTMLElement
  private readonly callbacks: ToolCallbacks

  constructor(host: HTMLElement, svg: SVGSVGElement, engine: EngineCore, callbacks: ToolCallbacks) {
    this.host = host
    this.engine = engine
    this.callbacks = callbacks
    this.box = document.createElementNS(ns, "rect")
    this.ellipse = document.createElementNS(ns, "ellipse")
    this.line = document.createElementNS(ns, "polyline")
    this.anchors = document.createElementNS(ns, "g")
    for (const node of [this.box, this.ellipse, this.line]) {
      node.setAttribute("class", "draft")
      node.setAttribute("visibility", "hidden")
    }
    this.anchors.setAttribute("class", "draft-anchors")
    host.dataset["tool"] = this.tool
    svg.append(this.box, this.ellipse, this.line, this.anchors)
  }

  get creating(): boolean {
    return this.tool !== "select" && this.tool !== "hand"
  }

  get busy(): boolean {
    return this.drag !== null || this.points.length > 0
  }

  set(tool: Tool): void {
    if (tool === this.tool) return
    if (this.tool === "path" && this.points.length > 1) this.finishPath(false, false)
    this.cancel()
    this.tool = tool
    this.host.dataset["tool"] = tool
    this.revision++
  }

  cancel(): void {
    this.drag = null
    this.points = []
    this.ghost = null
    this.revision++
  }

  private snapped(at: Point, mod: boolean): { readonly x: number; readonly y: number; readonly snappedX: boolean; readonly snappedY: boolean } {
    const engine = this.engine
    if (mod || !engine.snapping) return { x: at.x, y: at.y, snappedX: false, snappedY: false }
    return snapPoint(engine.indexes.snapTargets(emptySelection), engine.document.canvas, at, engine.camera.zoom)
  }

  down(at: Point, shift: boolean, alt: boolean, double: boolean, mod = false): void {
    if (this.tool === "path") {
      const first = this.points[0]
      const zoom = this.engine.camera.zoom
      if (first !== undefined && this.points.length > 2 && Math.hypot(at.x - first.x, at.y - first.y) * zoom < 8) {
        this.finishPath(true)
        return
      }
      if (double && this.points.length > 1) {
        this.finishPath(false)
        return
      }
      const last = this.points[this.points.length - 1]
      this.points.push(shift && last !== undefined ? constrain(last, at) : at)
      this.revision++
      return
    }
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
  }

  move(at: Point, shift: boolean, alt: boolean, mod = false): void {
    if (this.tool === "path") {
      const last = this.points[this.points.length - 1]
      this.ghost = this.points.length === 0 ? null : shift && last !== undefined ? constrain(last, at) : at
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
    const drag = this.drag
    if (drag === null) return
    this.drag = null
    this.revision++
    const tool = this.tool
    if (tool === "select" || tool === "hand" || tool === "path") return
    const rect = drag.moved ? this.rectOf(drag) : null
    if (tool === "image") {
      this.callbacks.placeImage(rect, { x: drag.x0, y: drag.y0 })
      this.callbacks.finished()
      return
    }
    if (tool === "text") {
      if (rect !== null && rect.width >= 8) this.callbacks.startText({ x: rect.x, y: rect.y }, rect.width)
      else this.callbacks.startText({ x: Math.round(drag.x0), y: drag.y0 }, null)
      this.callbacks.finished()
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
    this.callbacks.finished()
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

  key(key: string): boolean {
    if (this.tool !== "path" || this.points.length === 0) return false
    if (key === "Enter") this.finishPath(false)
    else if (key === "Escape") {
      if (this.points.length > 1) this.finishPath(false)
      else this.cancel()
    } else if (key === "Backspace") {
      this.points.pop()
      this.revision++
    } else return false
    return true
  }

  private finishPath(closed: boolean, done = true): void {
    const points = this.points
    this.points = []
    this.ghost = null
    this.revision++
    if (points.length < 2) return
    let minX = Infinity
    let minY = Infinity
    for (const p of points) {
      if (p.x < minX) minX = p.x
      if (p.y < minY) minY = p.y
    }
    minX = Math.round(minX)
    minY = Math.round(minY)
    const builder = new PathBuilder().moveTo(Math.round(points[0]!.x) - minX, Math.round(points[0]!.y) - minY)
    for (let i = 1; i < points.length; i++) builder.lineTo(Math.round(points[i]!.x) - minX, Math.round(points[i]!.y) - minY)
    if (closed) builder.close()
    this.engine.run(addElements([{
      type: "path",
      name: uniqueName(this.engine, "path"),
      locked: false,
      visible: true,
      x: minX,
      y: minY,
      path: builder.build(),
      closed,
      fill: closed ? contentStyle.fill : "none",
      stroke: contentStyle.stroke,
      strokeWidth: 2,
      bindable: true
    }], "Add"))
    if (done) this.callbacks.finished()
  }

  private rectOf(drag: Drag): Rect {
    let dx = drag.x1 - drag.x0
    let dy = drag.y1 - drag.y0
    if (drag.shift) {
      const side = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * side
      dy = Math.sign(dy || 1) * side
    }
    const x0 = drag.alt ? drag.x0 - Math.abs(dx) : Math.min(drag.x0, drag.x0 + dx)
    const y0 = drag.alt ? drag.y0 - Math.abs(dy) : Math.min(drag.y0, drag.y0 + dy)
    const x1 = drag.alt ? drag.x0 + Math.abs(dx) : Math.max(drag.x0, drag.x0 + dx)
    const y1 = drag.alt ? drag.y0 + Math.abs(dy) : Math.max(drag.y0, drag.y0 + dy)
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
          bindable: true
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
          bindable: true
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
    const points = this.ghost === null ? this.points : [...this.points, this.ghost]
    if (points.length > 0) {
      this.line.setAttribute("visibility", "visible")
      this.line.setAttribute("points", points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" "))
    } else this.line.setAttribute("visibility", "hidden")
    this.anchors.replaceChildren(...this.points.map((p, i) => {
      const node = document.createElementNS(ns, "rect")
      node.setAttribute("class", i === 0 ? "draft-anchor first" : "draft-anchor")
      node.setAttribute("x", String(Number(sx(p.x)) - 3.5))
      node.setAttribute("y", String(Number(sy(p.y)) - 3.5))
      node.setAttribute("width", "7")
      node.setAttribute("height", "7")
      return node
    }))
  }
}

const circleBox = (rect: Rect): Rect => {
  const side = Math.min(rect.width, rect.height)
  return {
    x: rect.x + (rect.width - side) / 2,
    y: rect.y + (rect.height - side) / 2,
    width: side,
    height: side
  }
}

const constrain = (from: Point, to: Point): Point => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  const length = Math.hypot(dx, dy)
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length }
}
