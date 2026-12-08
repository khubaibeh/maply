import type { PathElement, Rect, View } from "../../domain/model.ts"
import type { PathData } from "../../domain/path/path.ts"
import { Topology } from "../../domain/path/pathEdit.ts"
import { handleAt, type HandleRef } from "../../domain/path/pathNodes.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { glyphBudget, type PointMarks, type PointsRead, shownHandles } from "../../engine/points.ts"
import type { Handle } from "../../engine/session.ts"

const ns = "http://www.w3.org/2000/svg"
const anchorHalf = 3.5
const handleRadius = 3.5
const glyphMargin = 16
const outlineRecords = 4000
const handleLimit = 400
const crowdGap = anchorHalf * 2 + 1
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

const noReach: ReadonlyArray<number> = []
const handleClass = "ov-handle fill-white stroke-accent stroke-[1.25] [filter:drop-shadow(0_0_1.5px_var(--ring))_drop-shadow(0_1px_1px_rgba(0,0,0,0.18))]"
const knobClass = "ov-pt-knob fill-white stroke-accent stroke-[1.25] [&.hover:not(.focus)]:stroke-2 [&.focus]:fill-accent [&.focus]:stroke-white [&.focus]:stroke-[1.5] [&.focus]:[filter:drop-shadow(0_0_0_var(--accent))_drop-shadow(0_0_1.5px_var(--accent))]"
const anchorClass = "ov-pt-anchor fill-white stroke-accent stroke-[1.25] [&.on]:fill-accent [&.hover:not(.focus)]:stroke-[2.25] [&.focus]:outline-none [&.focus]:stroke-[#111111] [&.focus]:stroke-[1.75]"
const ringClass = "ov-pt-ring fill-none stroke-ink stroke-2 [filter:drop-shadow(0_0_1px_var(--raised))]"

class TopologyMemo {
  #path: PathData | null = null
  #topo: Topology | null = null

  of(path: PathData): Topology {
    if (this.#path === path && this.#topo !== null) return this.#topo
    this.#path = path
    this.#topo = new Topology(path)
    return this.#topo
  }
}

const pointScene = (engine: EngineCore, memo: TopologyMemo): PointScene | null => {
  const editor = engine.session.points
  const element = editor.element
  const topo = editor.topo
  if (!editor.active || element === null || topo === null) return null
  const gesture = engine.session.gesture
  const preview = gesture !== null && gesture.preview.kind === "points" ? gesture.preview : null
  if (preview !== null && preview.result.kind === "changed") {
    return { element, topo: memo.of(preview.result.path), marks: preview.marks, reach: preview.reach, moving: true }
  }
  const fit = editor.fit
  if (fit !== null && fit.element === element) {
    return { element, topo: memo.of(fit.result.path), marks: fit.marks, reach: [], moving: false }
  }
  return { element, topo, marks: preview?.marks ?? editor.marks, reach: preview?.reach ?? noReach, moving: preview !== null }
}

export const segmentPath = (topo: Topology, segment: number, ox: number, oy: number, view: View): string => {
  const c = topo.cubic(segment)
  const z = view.zoom
  const sx = (x: number) => fmt((ox + x - view.x) * z)
  const sy = (y: number) => fmt((oy + y - view.y) * z)
  if (!topo.curved(segment)) return `M${sx(c[0])} ${sy(c[1])}L${sx(c[6])} ${sy(c[7])}`
  return `M${sx(c[0])} ${sy(c[1])}C${sx(c[2])} ${sy(c[3])} ${sx(c[4])} ${sy(c[5])} ${sx(c[6])} ${sy(c[7])}`
}

const visibleSegments = (editor: PointsRead, scene: PointScene, world: Rect): ReadonlyArray<number> => {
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

export const pointBoxPad = 10

export const padBox = (box: Rect, pad: number): Rect =>
  ({ x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 })

export const pointBox = (editor: PointsRead, anchors: Rect | null, pad: number): PointBox | null => {
  if (!editor.boxShown || anchors === null) return null
  const box = padBox(anchors, pad)
  const out: Array<{ handle: Handle; x: number; y: number }> = []
  for (const handle of pointBoxHandles) {
    const side = handle.length === 1
    const usesX = handle.includes("e") || handle.includes("w")
    const usesY = handle.includes("n") || handle.includes("s")
    if (usesX && anchors.width === 0 && (side || anchors.height === 0)) continue
    if (usesY && anchors.height === 0 && (side || anchors.width === 0)) continue
    if (!side && (anchors.width === 0 || anchors.height === 0)) continue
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
    return [make("path", { class: "ov-pt-ring-seg fill-none stroke-accent [stroke-width:7] [stroke-opacity:0.25] [stroke-linecap:round]", d: segmentPath(topo, focus.segment, ox, oy, view) })]
  }
  if (!topo.isNode(focus.node)) return []
  const p = topo.point(focus.node)
  const px = sx(p.x)
  const py = sy(p.y)
  if (focus.kind === "anchor") {
    const half = anchorHalf + ringGap
    return [make("rect", { class: ringClass, x: fmt(px - half), y: fmt(py - half), width: fmt(half * 2), height: fmt(half * 2) })]
  }
  const h = handleAt(topo, focus)
  if (h !== null && (h.x !== p.x || h.y !== p.y)) {
    return [make("circle", { class: ringClass, cx: fmt(sx(h.x)), cy: fmt(sy(h.y)), r: fmt(handleRadius + ringGap) })]
  }
  const dir = sideDirection(topo, focus.node, focus.side)
  const kx = px + dir.x * collapsedReach
  const ky = py + dir.y * collapsedReach
  return [
    make("path", { class: "ov-pt-ring-arm fill-none stroke-ink stroke-1 [stroke-dasharray:2_2]", d: `M${fmt(px)} ${fmt(py)}L${fmt(kx)} ${fmt(ky)}` }),
    make("circle", { class: `${knobClass} focus`, cx: fmt(kx), cy: fmt(ky), r: String(handleRadius) }),
    make("circle", { class: ringClass, cx: fmt(kx), cy: fmt(ky), r: fmt(handleRadius + ringGap) })
  ]
}

export type HandleDensity = "clear" | "crowded"

export const pointHandles = (topo: Topology, marks: PointMarks, active: number | null, density: HandleDensity): Array<HandleRef> =>
  shownHandles(topo, density === "crowded" ? { ...marks, anchors: [] } : marks, active, handleLimit)

const crowdedAt = (topo: Topology, nodes: ReadonlyArray<number>, z: number): boolean => {
  const shown = new Set(nodes)
  let pairs = 0
  let close = 0
  for (const node of nodes) {
    if (!topo.isNode(node)) continue
    const segment = topo.outgoing(node)
    if (segment < 0) continue
    const next = topo.to(segment)
    if (!shown.has(next)) continue
    const a = topo.point(node)
    const b = topo.point(next)
    pairs++
    if (Math.hypot(a.x - b.x, a.y - b.y) * z < crowdGap) close++
  }
  return pairs > 0 && close * 2 > pairs
}

const sameParts = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i])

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
  private readonly hoverArms: SVGPathElement
  private readonly hoverGlyphs: SVGGElement
  private readonly ring: SVGGElement
  private key = ""
  private parts: ReadonlyArray<unknown> = []
  private handleKeys = new Set<string>()
  readonly #topologies = new TopologyMemo()

  constructor() {
    this.root = make("g", { class: "ov-points" })
    this.ghost = make("path", { class: "ov-pt-ghost fill-none stroke-muted stroke-1 [stroke-dasharray:4_3] [stroke-opacity:0.8]" })
    this.line = make("path", { class: "ov-pt-line fill-none stroke-accent stroke-1" })
    this.lit = make("path", { class: "ov-pt-lit fill-none stroke-accent stroke-[2.5]" })
    this.hoverLine = make("path", { class: "ov-pt-hover fill-none stroke-accent stroke-2 [stroke-opacity:0.6]" })
    this.arms = make("path", { class: "ov-pt-arm fill-none stroke-accent stroke-1 [stroke-opacity:0.7]" })
    this.knobs = make("g", { class: "ov-pt-knobs" })
    this.anchors = make("g", { class: "ov-pt-anchors" })
    this.box = make("rect", { class: "ov-pt-box fill-none stroke-accent stroke-1 [stroke-dasharray:4_3]", visibility: "hidden" })
    this.boxKnobs = make("g", { class: "ov-pt-box-knobs" })
    this.hoverArms = make("path", { class: "ov-pt-arm fill-none stroke-accent stroke-1 [stroke-opacity:0.7]" })
    this.hoverGlyphs = make("g", { class: "ov-pt-hovers" })
    this.ring = make("g", { class: "ov-pt-rings" })
    this.root.append(
      this.ghost,
      this.line,
      this.lit,
      this.hoverLine,
      this.arms,
      this.box,
      this.knobs,
      this.anchors,
      this.hoverArms,
      this.hoverGlyphs,
      this.boxKnobs,
      this.ring
    )
  }

  get crowded(): boolean {
    return this.root.getAttribute("visibility") === "visible" && this.crowdedNow
  }

  get density(): HandleDensity {
    return this.crowdedNow ? "crowded" : "clear"
  }

  private crowdedNow = false

  update(engine: EngineCore, view: View, width: number, height: number, key: string): void {
    if (key === this.key) return
    this.key = key
    const editor = engine.session.points
    const scene = pointScene(engine, this.#topologies)
    if (scene === null) {
      this.root.setAttribute("visibility", "hidden")
      this.parts = []
      return
    }
    this.root.setAttribute("visibility", "visible")
    const gesture = engine.session.gesture
    const sweep = gesture !== null && gesture.preview.kind === "point-marquee" && gesture.moved ? gesture.preview : null
    const parts = [
      scene.element,
      scene.topo,
      scene.marks,
      scene.reach,
      scene.moving,
      editor.topo,
      editor.fit,
      editor.boxShown,
      sweep?.rect ?? null,
      sweep?.add ?? null,
      view.x,
      view.y,
      view.zoom,
      width,
      height
    ]
    if (!sameParts(parts, this.parts)) {
      this.parts = parts
      this.drawStill(editor, scene, sweep, view, width, height)
    }
    this.drawLive(editor, scene, view)
  }

  private drawStill(
    editor: PointsRead,
    scene: PointScene,
    sweep: { readonly rect: Rect; readonly add: boolean } | null,
    view: View,
    width: number,
    height: number
  ): void {
    const { element, topo, marks } = scene
    const ox = element.x
    const oy = element.y
    const world = { x: view.x, y: view.y, width: width / view.zoom, height: height / view.zoom }
    const z = view.zoom
    const sx = (x: number) => (ox + x - view.x) * z
    const sy = (y: number) => (oy + y - view.y) * z
    const lines: Array<string> = []
    for (const segment of visibleSegments(editor, scene, world)) lines.push(segmentPath(topo, segment, ox, oy, view))
    this.line.setAttribute("d", lines.join(""))
    const before = editor.topo
    const ghostParts: Array<string> = []
    if (editor.fit !== null && before !== null && before !== topo) {
      for (const segment of visibleSegments(editor, { ...scene, topo: before, reach: noReach }, world)) {
        ghostParts.push(segmentPath(before, segment, ox, oy, view))
      }
    }
    this.ghost.setAttribute("d", ghostParts.join(""))
    const lit = new Set<number>([...scene.reach, ...(sweep !== null && !sweep.add ? [] : marks.segments)])
    if (marks.focus !== null && marks.focus.kind === "segment") lit.add(marks.focus.segment)
    const litParts: Array<string> = []
    for (const segment of lit) if (topo.isSegment(segment)) litParts.push(segmentPath(topo, segment, ox, oy, view))
    this.lit.setAttribute("d", litParts.join(""))
    const glyphs = editor.glyphs(world, glyphMargin / z, glyphBudget)
    const crowded = glyphs.more || crowdedAt(topo, glyphs.anchors, z)
    this.crowdedNow = crowded
    const focus = marks.focus
    const active = focus !== null && focus.kind === "segment" ? focus.segment : null
    const refs = pointHandles(topo, marks, active, crowded ? "crowded" : "clear")
    const armParts: Array<string> = []
    const knobs: Array<SVGElement> = []
    this.handleKeys = new Set()
    for (const ref of refs) {
      const h = handleAt(topo, ref)
      if (h === null || !topo.isNode(ref.node)) continue
      const p = topo.point(ref.node)
      if (h.x === p.x && h.y === p.y) continue
      this.handleKeys.add(`${ref.node}${ref.side}`)
      armParts.push(`M${fmt(sx(p.x))} ${fmt(sy(p.y))}L${fmt(sx(h.x))} ${fmt(sy(h.y))}`)
      const focused = focus !== null && focus.kind === "handle" && focus.node === ref.node && focus.side === ref.side
      knobs.push(make("circle", {
        class: `${knobClass}${focused ? " focus" : ""}`,
        cx: fmt(sx(h.x)),
        cy: fmt(sy(h.y)),
        r: String(handleRadius)
      }))
    }
    this.arms.setAttribute("d", armParts.join(""))
    this.knobs.replaceChildren(...knobs)
    const chosen = new Set(sweep !== null && !sweep.add ? [] : marks.anchors)
    if (sweep !== null && !crowded) {
      const r = sweep.rect
      for (const node of glyphs.anchors) {
        if (!topo.isNode(node)) continue
        const p = topo.point(node)
        const x = ox + p.x
        const y = oy + p.y
        if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) chosen.add(node)
      }
    }
    const shown = !crowded ? glyphs.anchors : glyphs.more && glyphs.selected >= glyphBudget ? [] : glyphs.anchors.slice(0, glyphs.selected)
    const squares: Array<SVGElement> = []
    for (const node of shown) {
      if (!topo.isNode(node)) continue
      const p = topo.point(node)
      const selected = chosen.has(node)
      const focused = focus !== null && focus.kind === "anchor" && focus.node === node
      if (crowded && !selected && !focused) continue
      squares.push(make("rect", {
        class: `${anchorClass}${selected ? " on" : ""}${focused ? " focus" : ""}`,
        x: fmt(sx(p.x) - anchorHalf),
        y: fmt(sy(p.y) - anchorHalf),
        width: String(anchorHalf * 2),
        height: String(anchorHalf * 2)
      }))
    }
    this.anchors.replaceChildren(...squares)
    const box = editor.boxShown ? boxOf(topo, marks.anchors, ox, oy) : null
    const boxShown = pointBox(editor, box, pointBoxPad / z)
    if (boxShown === null) {
      this.box.setAttribute("visibility", "hidden")
      this.boxKnobs.replaceChildren()
      return
    }
    this.box.setAttribute("visibility", "visible")
    this.box.setAttribute("x", fmt((boxShown.rect.x - view.x) * z))
    this.box.setAttribute("y", fmt((boxShown.rect.y - view.y) * z))
    this.box.setAttribute("width", fmt(boxShown.rect.width * z))
    this.box.setAttribute("height", fmt(boxShown.rect.height * z))
    this.boxKnobs.replaceChildren(...boxShown.handles.map((h) =>
      make("rect", {
        class: handleClass,
        x: fmt((h.x - view.x) * z - 4),
        y: fmt((h.y - view.y) * z - 4),
        width: "8",
        height: "8",
        rx: "1.5"
      })
    ))
  }

  private drawLive(editor: PointsRead, scene: PointScene, view: View): void {
    const { element, topo, marks } = scene
    const ox = element.x
    const oy = element.y
    const z = view.zoom
    const sx = (x: number) => (ox + x - view.x) * z
    const sy = (y: number) => (oy + y - view.y) * z
    const hover = scene.moving ? null : editor.hover
    const focus = marks.focus
    const hoverSegment = hover !== null && hover.kind === "segment" && topo.isSegment(hover.segment) ? hover.segment : null
    this.hoverLine.setAttribute("d", hoverSegment === null ? "" : segmentPath(topo, hoverSegment, ox, oy, view))
    const armParts: Array<string> = []
    const glyphs: Array<SVGElement> = []
    const anchorGlyph = (node: number) => {
      if (!topo.isNode(node)) return
      const p = topo.point(node)
      const selected = marks.anchors.includes(node)
      const focused = focus !== null && focus.kind === "anchor" && focus.node === node
      const hovered = hover !== null && hover.kind === "anchor" && hover.node === node
      glyphs.push(make("rect", {
        class: `${anchorClass}${selected ? " on" : ""}${focused ? " focus" : ""}${hovered ? " hover" : ""}`,
        x: fmt(sx(p.x) - anchorHalf),
        y: fmt(sy(p.y) - anchorHalf),
        width: String(anchorHalf * 2),
        height: String(anchorHalf * 2)
      }))
    }
    if (hoverSegment !== null) {
      for (const ref of shownHandles(topo, { anchors: [], segments: [], focus: null }, hoverSegment)) {
        if (this.handleKeys.has(`${ref.node}${ref.side}`)) continue
        const h = handleAt(topo, ref)
        if (h === null || !topo.isNode(ref.node)) continue
        const p = topo.point(ref.node)
        if (h.x === p.x && h.y === p.y) continue
        armParts.push(`M${fmt(sx(p.x))} ${fmt(sy(p.y))}L${fmt(sx(h.x))} ${fmt(sy(h.y))}`)
        glyphs.push(make("circle", { class: knobClass, cx: fmt(sx(h.x)), cy: fmt(sy(h.y)), r: String(handleRadius) }))
      }
      if (this.crowdedNow) {
        anchorGlyph(topo.from(hoverSegment))
        anchorGlyph(topo.to(hoverSegment))
      }
    }
    if (hover !== null && hover.kind === "anchor") anchorGlyph(hover.node)
    if (hover !== null && hover.kind === "handle" && topo.isNode(hover.node)) {
      const h = handleAt(topo, hover)
      const p = topo.point(hover.node)
      if (h !== null && (h.x !== p.x || h.y !== p.y)) {
        const focused = focus !== null && focus.kind === "handle" && focus.node === hover.node && focus.side === hover.side
        glyphs.push(make("circle", {
          class: `${knobClass} hover${focused ? " focus" : ""}`,
          cx: fmt(sx(h.x)),
          cy: fmt(sy(h.y)),
          r: String(handleRadius)
        }))
      }
    }
    this.hoverArms.setAttribute("d", armParts.join(""))
    this.hoverGlyphs.replaceChildren(...glyphs)
    this.ring.replaceChildren(...focusRing(topo, focus, sx, sy, ox, oy, view))
  }
}
