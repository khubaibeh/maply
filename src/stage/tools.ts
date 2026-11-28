import type { Element, Point, Rect, Tool } from "../domain/model.ts"
import { PathBuilder } from "../domain/path.ts"
import { addElements } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"

const ns = "http://www.w3.org/2000/svg"

type Draft = Element extends infer E ? E extends Element ? Omit<E, "id" | "orderKey"> : never : never

export interface ToolCallbacks {
  readonly finished: () => void
  readonly placeImage: (rect: Rect | null, at: Point) => void
}

export const contentStyle = {
  fill: "#d4d4d4",
  stroke: "#111111",
  strokeWidth: 1,
  text: "#111111"
} as const

const defaults = {
  rect: { width: 160, height: 100 },
  circle: { width: 100, height: 100 },
  text: { width: 220, height: 40 },
  image: { width: 0, height: 0 }
} as const


export const uniqueName = (core: EngineCore, base: string): string => {
  const names = core.indexes.core.names
  let n = 1
  while (names.has(`${base}_${n}`)) n++
  return `${base}_${n}`
}

interface Drag {
  readonly x0: number
  readonly y0: number
  x1: number
  y1: number
  shift: boolean
  alt: boolean
  moved: boolean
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

  down(at: Point, shift: boolean, alt: boolean, double: boolean): void {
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
    this.drag = { x0: at.x, y0: at.y, x1: at.x, y1: at.y, shift, alt, moved: false }
    this.revision++
  }

  move(at: Point, shift: boolean, alt: boolean): void {
    if (this.tool === "path") {
      const last = this.points[this.points.length - 1]
      this.ghost = this.points.length === 0 ? null : shift && last !== undefined ? constrain(last, at) : at
      this.revision++
      return
    }
    const drag = this.drag
    if (drag === null) return
    drag.x1 = at.x
    drag.y1 = at.y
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
    const size = defaults[tool]
    const zoom = this.engine.camera.zoom
    const box = rect ?? {
      x: drag.x0 - size.width / zoom / 2,
      y: drag.y0 - size.height / zoom / 2,
      width: size.width / zoom,
      height: size.height / zoom
    }
    this.engine.run(addElements([this.draftFor(tool, box)], "Add"))
    this.callbacks.finished()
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

  private finishPath(closed: boolean): void {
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
    const builder = new PathBuilder().moveTo(points[0]!.x - minX, points[0]!.y - minY)
    for (let i = 1; i < points.length; i++) builder.lineTo(points[i]!.x - minX, points[i]!.y - minY)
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
    this.callbacks.finished()
  }

  private rectOf(drag: Drag): Rect {
    let dx = drag.x1 - drag.x0
    let dy = drag.y1 - drag.y0
    if (drag.shift) {
      const side = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * side
      dy = Math.sign(dy || 1) * side
    }
    if (drag.alt) {
      return { x: drag.x0 - Math.abs(dx), y: drag.y0 - Math.abs(dy), width: Math.abs(dx) * 2, height: Math.abs(dy) * 2 }
    }
    return {
      x: Math.min(drag.x0, drag.x0 + dx),
      y: Math.min(drag.y0, drag.y0 + dy),
      width: Math.abs(dx),
      height: Math.abs(dy)
    }
  }

  private draftFor(tool: "rect" | "circle" | "text", box: Rect): Draft {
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
      case "text":
        return {
          ...base,
          type: "text",
          ...box,
          text: "Text",
          fontSize: Math.max(8, Math.round(Math.min(96, box.height * 0.6))),
          fill: contentStyle.text,
          bindable: false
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

const constrain = (from: Point, to: Point): Point => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  const length = Math.hypot(dx, dy)
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length }
}
