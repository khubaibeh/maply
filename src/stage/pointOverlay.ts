import type { PathElement, Rect } from "../domain/model.ts"
import type { PathData } from "../domain/path.ts"
import { handleAt, Topology } from "../domain/pathEdit.ts"
import type { EngineCore } from "../engine/engine.ts"
import { glyphBudget, type PointEditor, type PointMarks, shownHandles } from "../engine/points.ts"
import type { Handle, View } from "../engine/session.ts"

const ns = "http://www.w3.org/2000/svg"
const anchorHalf = 3.5
const handleRadius = 3.5
const glyphMargin = 16
const outlineRecords = 4000
const handleLimit = 400
export const pointBoxHandles: ReadonlyArray<Handle> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]

const make = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(ns, tag)
  for (const key in attrs) node.setAttribute(key, attrs[key]!)
  return node
}

const fmt = (value: number): string => String(Math.round(value * 100) / 100)

export interface PointScene {
  readonly element: PathElement
  readonly topo: Topology
  readonly marks: PointMarks
  readonly reach: ReadonlyArray<number>
  readonly moving: boolean
}

export const pointScene = (engine: EngineCore): PointScene | null => {
  const editor = engine.session.points
  const element = editor.element
  const topo = editor.topo
  if (!editor.active || element === null || topo === null) return null
  const gesture = engine.session.gesture
  const preview = gesture !== null && gesture.preview.kind === "points" ? gesture.preview : null
  if (preview !== null && preview.result.kind === "changed") {
    return { element, topo: candidateTopo(preview.result.path), marks: preview.marks, reach: preview.reach, moving: true }
  }
  const fit = editor.fit
  if (fit !== null && fit.element === element) {
    return { element, topo: candidateTopo(fit.result.path), marks: fit.marks, reach: [], moving: false }
  }
  return { element, topo, marks: preview?.marks ?? editor.marks, reach: preview?.reach ?? [], moving: preview !== null }
}

let lastPath: PathData | null = null
let lastTopo: Topology | null = null

const candidateTopo = (path: PathData): Topology => {
  if (lastPath === path && lastTopo !== null) return lastTopo
  lastPath = path
  lastTopo = new Topology(path)
  return lastTopo
}

export const segmentPath = (topo: Topology, segment: number, ox: number, oy: number, view: View): string => {
  const c = topo.cubic(segment)
  const z = view.zoom
  const sx = (x: number) => fmt((ox + x - view.x) * z)
  const sy = (y: number) => fmt((oy + y - view.y) * z)
  if (!topo.curved(segment)) return `M${sx(c[0])} ${sy(c[1])}L${sx(c[6])} ${sy(c[7])}`
  return `M${sx(c[0])} ${sy(c[1])}C${sx(c[2])} ${sy(c[3])} ${sx(c[4])} ${sy(c[5])} ${sx(c[6])} ${sy(c[7])}`
}

const visibleSegments = (editor: PointEditor, scene: PointScene, world: Rect): ReadonlyArray<number> => {
  const element = scene.element
  if (scene.topo.count <= outlineRecords || editor.topo === null) {
    const out: Array<number> = []
    for (let i = 0; i < scene.topo.count; i++) if (scene.topo.isSegment(i)) out.push(i)
    return out
  }
  const out: Array<number> = []
  editor.parts().segmentsNear(
    world.x - element.x,
    world.y - element.y,
    world.x + world.width - element.x,
    world.y + world.height - element.y,
    (segment) => {
      if (scene.topo.isSegment(segment)) out.push(segment)
    },
    { left: outlineRecords * 4 }
  )
  for (const segment of scene.reach) out.push(segment)
  return out
}

export interface PointBox {
  readonly rect: Rect
  readonly handles: ReadonlyArray<{ readonly handle: Handle; readonly x: number; readonly y: number }>
}

export const pointBox = (editor: PointEditor, box: Rect | null): PointBox | null => {
  if (!editor.boxOn || box === null) return null
  const out: Array<{ handle: Handle; x: number; y: number }> = []
  for (const handle of pointBoxHandles) {
    const side = handle.length === 1
    const usesX = handle.includes("e") || handle.includes("w")
    const usesY = handle.includes("n") || handle.includes("s")
    if (usesX && box.width === 0 && (side || box.height === 0)) continue
    if (usesY && box.height === 0 && (side || box.width === 0)) continue
    if (!side && (box.width === 0 || box.height === 0)) continue
    const x = handle.includes("w") ? box.x : handle.includes("e") ? box.x + box.width : box.x + box.width / 2
    const y = handle.includes("n") ? box.y : handle.includes("s") ? box.y + box.height : box.y + box.height / 2
    out.push({ handle, x, y })
  }
  return { rect: box, handles: out }
}

const boxOf = (topo: Topology, nodes: ReadonlyArray<number>, ox: number, oy: number): Rect | null => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const node of nodes) {
    if (!topo.isNode(node)) continue
    const p = topo.point(node)
    x0 = Math.min(x0, ox + p.x)
    y0 = Math.min(y0, oy + p.y)
    x1 = Math.max(x1, ox + p.x)
    y1 = Math.max(y1, oy + p.y)
  }
  return x0 === Infinity ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

const ringGap = 3
const collapsedReach = 14

const sideDirection = (topo: Topology, node: number, side: "in" | "out"): { x: number; y: number } => {
  const segment = side === "in" ? topo.incoming(node) : topo.outgoing(node)
  const p = topo.point(node)
  if (segment >= 0 && topo.isSegment(segment)) {
    const other = topo.point(side === "in" ? topo.from(segment) : topo.to(segment))
    const length = Math.hypot(other.x - p.x, other.y - p.y)
    if (length > 0) return { x: (other.x - p.x) / length, y: (other.y - p.y) / length }
  }
  return { x: side === "in" ? -1 : 1, y: 0 }
}

const focusRing = (
  topo: Topology,
  focus: PointMarks["focus"],
  sx: (x: number) => number,
  sy: (y: number) => number,
  ox: number,
  oy: number,
  view: View
): Array<SVGElement> => {
  if (focus === null) return []
  if (focus.kind === "segment") {
    if (!topo.isSegment(focus.segment)) return []
    return [make("path", { class: "ov-pt-ring-seg", d: segmentPath(topo, focus.segment, ox, oy, view) })]
  }
  if (!topo.isNode(focus.node)) return []
  const p = topo.point(focus.node)
  const px = sx(p.x)
  const py = sy(p.y)
  if (focus.kind === "anchor") {
    const half = anchorHalf + ringGap
    return [make("rect", { class: "ov-pt-ring", x: fmt(px - half), y: fmt(py - half), width: fmt(half * 2), height: fmt(half * 2) })]
  }
  const h = handleAt(topo, focus)
  if (h !== null && (h.x !== p.x || h.y !== p.y)) {
    return [make("circle", { class: "ov-pt-ring", cx: fmt(sx(h.x)), cy: fmt(sy(h.y)), r: fmt(handleRadius + ringGap) })]
  }
  const dir = sideDirection(topo, focus.node, focus.side)
  const kx = px + dir.x * collapsedReach
  const ky = py + dir.y * collapsedReach
  return [
    make("path", { class: "ov-pt-ring-arm", d: `M${fmt(px)} ${fmt(py)}L${fmt(kx)} ${fmt(ky)}` }),
    make("circle", { class: "ov-pt-knob focus", cx: fmt(kx), cy: fmt(ky), r: String(handleRadius) }),
    make("circle", { class: "ov-pt-ring", cx: fmt(kx), cy: fmt(ky), r: fmt(handleRadius + ringGap) })
  ]
}

export class PointOverlay {
  readonly root: SVGGElement
  private readonly ghost: SVGPathElement
  private readonly line: SVGPathElement
  private readonly lit: SVGPathElement
  private readonly hoverLine: SVGPathElement
  private readonly arms: SVGPathElement
  private readonly knobs: SVGGElement
  private readonly anchors: SVGGElement
  private readonly box: SVGRectElement
  private readonly boxKnobs: SVGGElement
  private readonly ring: SVGGElement
  private key = ""

  constructor() {
    this.root = make("g", { class: "ov-points" })
    this.ghost = make("path", { class: "ov-pt-ghost" })
    this.line = make("path", { class: "ov-pt-line" })
    this.lit = make("path", { class: "ov-pt-lit" })
    this.hoverLine = make("path", { class: "ov-pt-hover" })
    this.arms = make("path", { class: "ov-pt-arm" })
    this.knobs = make("g", { class: "ov-pt-knobs" })
    this.anchors = make("g", { class: "ov-pt-anchors" })
    this.box = make("rect", { class: "ov-pt-box", visibility: "hidden" })
    this.boxKnobs = make("g", { class: "ov-pt-box-knobs" })
    this.ring = make("g", { class: "ov-pt-rings" })
    this.root.append(this.ghost, this.line, this.lit, this.hoverLine, this.arms, this.box, this.knobs, this.anchors, this.boxKnobs, this.ring)
  }

  update(engine: EngineCore, view: View, width: number, height: number, key: string): void {
    if (key === this.key) return
    this.key = key
    const editor = engine.session.points
    const scene = pointScene(engine)
    if (scene === null) {
      this.root.setAttribute("visibility", "hidden")
      return
    }
    this.root.setAttribute("visibility", "visible")
    const { element, topo, marks } = scene
    const ox = element.x
    const oy = element.y
    const world = { x: view.x, y: view.y, width: width / view.zoom, height: height / view.zoom }
    const z = view.zoom
    const sx = (x: number) => (ox + x - view.x) * z
    const sy = (y: number) => (oy + y - view.y) * z
    const parts: Array<string> = []
    for (const segment of visibleSegments(editor, scene, world)) parts.push(segmentPath(topo, segment, ox, oy, view))
    this.line.setAttribute("d", parts.join(""))
    const before = editor.topo
    const ghostParts: Array<string> = []
    if (editor.fit !== null && before !== null && before !== topo) {
      for (const segment of visibleSegments(editor, { ...scene, topo: before, reach: [] }, world)) {
        ghostParts.push(segmentPath(before, segment, ox, oy, view))
      }
    }
    this.ghost.setAttribute("d", ghostParts.join(""))
    const gesture = engine.session.gesture
    const sweep = gesture !== null && gesture.preview.kind === "point-marquee" && gesture.moved ? gesture.preview : null
    const lit = new Set<number>([...scene.reach, ...(sweep !== null && !sweep.add ? [] : marks.segments)])
    if (marks.focus !== null && marks.focus.kind === "segment") lit.add(marks.focus.segment)
    const litParts: Array<string> = []
    for (const segment of lit) if (topo.isSegment(segment)) litParts.push(segmentPath(topo, segment, ox, oy, view))
    this.lit.setAttribute("d", litParts.join(""))
    const hover = editor.hover
    const hoverSegment = hover !== null && hover.kind === "segment" && !scene.moving && topo.isSegment(hover.segment) ? hover.segment : null
    this.hoverLine.setAttribute("d", hoverSegment === null ? "" : segmentPath(topo, hoverSegment, ox, oy, view))
    const active = hoverSegment ?? (marks.focus !== null && marks.focus.kind === "segment" ? marks.focus.segment : null)
    const refs = shownHandles(topo, marks, active, handleLimit)
    const armParts: Array<string> = []
    const knobs: Array<SVGElement> = []
    const focus = marks.focus
    for (const ref of refs) {
      const h = handleAt(topo, ref)
      if (h === null || !topo.isNode(ref.node)) continue
      const p = topo.point(ref.node)
      if (h.x === p.x && h.y === p.y) continue
      armParts.push(`M${fmt(sx(p.x))} ${fmt(sy(p.y))}L${fmt(sx(h.x))} ${fmt(sy(h.y))}`)
      const focused = focus !== null && focus.kind === "handle" && focus.node === ref.node && focus.side === ref.side
      const hovered = hover !== null && hover.kind === "handle" && hover.node === ref.node && hover.side === ref.side
      knobs.push(make("circle", {
        class: `ov-pt-knob${focused ? " focus" : ""}${hovered ? " hover" : ""}`,
        cx: fmt(sx(h.x)),
        cy: fmt(sy(h.y)),
        r: String(handleRadius)
      }))
    }
    this.arms.setAttribute("d", armParts.join(""))
    this.knobs.replaceChildren(...knobs)
    const glyphs = editor.glyphs(world, glyphMargin / z, glyphBudget)
    const chosen = new Set(sweep !== null && !sweep.add ? [] : marks.anchors)
    if (sweep !== null) {
      const r = sweep.rect
      for (const node of glyphs.anchors) {
        if (!topo.isNode(node)) continue
        const p = topo.point(node)
        const x = ox + p.x
        const y = oy + p.y
        if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) chosen.add(node)
      }
    }
    const squares: Array<SVGElement> = []
    for (const node of glyphs.anchors) {
      if (!topo.isNode(node)) continue
      const p = topo.point(node)
      const selected = chosen.has(node)
      const focused = focus !== null && focus.kind === "anchor" && focus.node === node
      const hovered = hover !== null && hover.kind === "anchor" && hover.node === node
      squares.push(make("rect", {
        class: `ov-pt-anchor${selected ? " on" : ""}${focused ? " focus" : ""}${hovered ? " hover" : ""}`,
        x: fmt(sx(p.x) - anchorHalf),
        y: fmt(sy(p.y) - anchorHalf),
        width: String(anchorHalf * 2),
        height: String(anchorHalf * 2)
      }))
    }
    this.anchors.replaceChildren(...squares)
    this.ring.replaceChildren(...focusRing(topo, focus, sx, sy, ox, oy, view))
    const box = editor.boxOn ? boxOf(topo, marks.anchors, ox, oy) : null
    const shown = pointBox(editor, box)
    if (shown === null) {
      this.box.setAttribute("visibility", "hidden")
      this.boxKnobs.replaceChildren()
      return
    }
    this.box.setAttribute("visibility", "visible")
    this.box.setAttribute("x", fmt((shown.rect.x - view.x) * z))
    this.box.setAttribute("y", fmt((shown.rect.y - view.y) * z))
    this.box.setAttribute("width", fmt(shown.rect.width * z))
    this.box.setAttribute("height", fmt(shown.rect.height * z))
    this.boxKnobs.replaceChildren(...shown.handles.map((h) =>
      make("rect", {
        class: "ov-handle",
        x: fmt((h.x - view.x) * z - 4),
        y: fmt((h.y - view.y) * z - 4),
        width: "8",
        height: "8",
        rx: "1.5"
      })
    ))
  }
}
