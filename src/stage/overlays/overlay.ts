import { isTranslation, marqueeHit, ownRect, shapeRect } from "../../domain/geometry.ts"
import type { Affine, Element, Id, Rect, View } from "../../domain/model.ts"
import { forEachSegment } from "../../domain/path/path.ts"
import type { EngineCore } from "../../engine/engine.ts"
import type { TurnFrame } from "../../engine/projections.ts"
import type { Guide, Handle } from "../../engine/session.ts"
import { cornersOf } from "../../domain/rotation.ts"
import { innerCornerMin, sideHandleMin } from "../../engine/steps.ts"
import { type HandleDensity, PointOverlay } from "../points/pointOverlay.ts"

const ns = "http://www.w3.org/2000/svg"
const handles: ReadonlyArray<Handle> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]
const outlineLimit = 200
const hitSearchLimit = outlineLimit * 4
const handleSize = 8
const keyLabelLimit = 400

export interface OverlayState {
  readonly editing: Id | null
  readonly points: boolean
  readonly pen: boolean
  readonly draft: { readonly rect: Rect; readonly guides: ReadonlyArray<Guide>; readonly sized: boolean } | null
  readonly width: number
  readonly height: number
  readonly live: boolean
  readonly frame: Rect | null
}

const pillGap = 8
const pillHeight = 20
const pillMargin = 4
const pillChar = 6.7
const pillPad = 14
const pointReach = 5

const pillSpot = (
  text: string,
  box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  width: number,
  height: number,
  above = false
): { readonly x: number; readonly y: number } => {
  const half = (text.length * pillChar + pillPad) / 2
  const below = box.bottom + pillGap
  const over = box.top - pillGap - pillHeight
  const y = above ? over >= pillMargin ? over : below : below + pillHeight <= height - pillMargin ? below : over
  return {
    x: Math.min(Math.max((box.left + box.right) / 2, pillMargin + half), Math.max(pillMargin + half, width - pillMargin - half)),
    y: Math.min(Math.max(y, pillMargin), Math.max(pillMargin, height - pillMargin - pillHeight))
  }
}

const pillText = (kind: "move" | "size", box: Rect): string =>
  kind === "move"
    ? `${Math.round(box.x)}, ${Math.round(box.y)}`
    : `${Math.round(box.width)} × ${Math.round(box.height)}`

const angleText = (angle: number): string => `${angle === 0 ? 0 : angle}°`

const make = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(ns, tag)
  for (const key in attrs) node.setAttribute(key, attrs[key]!)
  return node
}

const place = (node: SVGRectElement, rect: Rect | null, view: View): void => {
  if (rect === null) {
    node.setAttribute("visibility", "hidden")
    return
  }
  node.setAttribute("visibility", "visible")
  node.setAttribute("x", String((rect.x - view.x) * view.zoom))
  node.setAttribute("y", String((rect.y - view.y) * view.zoom))
  node.setAttribute("width", String(Math.max(0, rect.width * view.zoom)))
  node.setAttribute("height", String(Math.max(0, rect.height * view.zoom)))
}

const fmt = (value: number): string => String(Math.round(value * 100) / 100)

const shapeOutline = (element: Element, view: View): string => {
  const zoom = view.zoom
  const sx = (x: number) => fmt((x - view.x) * zoom)
  const sy = (y: number) => fmt((y - view.y) * zoom)
  switch (element.type) {
    case "circle": {
      const r = fmt(element.r * zoom)
      const cx = (element.cx - view.x) * zoom
      const cy = sy(element.cy)
      return `M${fmt(cx - element.r * zoom)} ${cy}a${r} ${r} 0 1 0 ${fmt(element.r * zoom * 2)} 0a${r} ${r} 0 1 0 ${
        fmt(-element.r * zoom * 2)
      } 0Z`
    }
    case "path": {
      const parts: Array<string> = []
      const ox = element.x
      const oy = element.y
      forEachSegment(element.path, (code, coords, offset) => {
        const p = (slot: number) => `${sx(ox + coords[offset + slot * 2]!)} ${sy(oy + coords[offset + slot * 2 + 1]!)}`
        if (code === 0) parts.push(`M${p(0)}`)
        else if (code === 1) parts.push(`L${p(0)}`)
        else if (code === 2) parts.push(`C${p(0)} ${p(1)} ${p(2)}`)
        else if (code === 3) parts.push(`Q${p(0)} ${p(1)}`)
        else parts.push("Z")
      })
      return parts.join("")
    }
    default: {
      if (element.rotation !== undefined) {
        const [a, b, c, d] = cornersOf(ownRect(element), element.rotation)
        return `M${sx(a!.x)} ${sy(a!.y)}L${sx(b!.x)} ${sy(b!.y)}L${sx(c!.x)} ${sy(c!.y)}L${sx(d!.x)} ${sy(d!.y)}Z`
      }
      const x = sx(element.x)
      const y = sy(element.y)
      const w = fmt(element.width * zoom)
      const h = fmt(element.height * zoom)
      return `M${x} ${y}h${w}v${h}h${-Number(w)}Z`
    }
  }
}

const turnAttr = (node: SVGGElement, frame: TurnFrame | null, view: View): void => {
  if (frame === null) {
    node.removeAttribute("transform")
    return
  }
  const cx = (frame.box.x + frame.box.width / 2 - view.x) * view.zoom
  const cy = (frame.box.y + frame.box.height / 2 - view.y) * view.zoom
  node.setAttribute("transform", `rotate(${frame.angle} ${fmt(cx)} ${fmt(cy)})`)
}

const marqueeScratch: Array<Id> = []

const previewSeq = (preview: { readonly kind: string; readonly seq?: number; readonly rect?: Rect }): string =>
  preview.kind === "points" ? String(preview.seq) : preview.rect === undefined ? preview.kind : `${preview.rect.x},${preview.rect.y},${preview.rect.width},${preview.rect.height}`

export class Overlay {
  readonly svg: SVGSVGElement
  private readonly selection: SVGRectElement
  private readonly hover: SVGPathElement
  private readonly marquee: SVGRectElement
  private readonly gestureBox: SVGRectElement
  private readonly handleNodes: Array<SVGRectElement>
  private readonly selectionTurn: SVGGElement
  private readonly handleTurn: SVGGElement
  private readonly gestureTurn: SVGGElement
  private readonly guides: SVGGElement
  private readonly outlines: SVGGElement
  private readonly hits: SVGGElement
  private readonly keys: SVGGElement
  private keysKey = ""
  private readonly points: PointOverlay
  private readonly pill: HTMLDivElement
  private outlineKey = ""
  private hitsKey = ""
  private pillShown = ""

  get pointsCrowded(): boolean {
    return this.points.crowded
  }

  get pointsDensity(): HandleDensity {
    return this.points.density
  }

  constructor(host: HTMLElement) {
    this.svg = make("svg", { class: "stage-overlay" })
    Object.assign(this.svg.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      overflow: "visible"
    })
    this.outlines = make("g", { class: "ov-outlines fill-none stroke-accent stroke-1 opacity-70" })
    this.hits = make("g", { class: "ov-hits fill-ring stroke-accent stroke-[1.5]" })
    this.keys = make("g", { class: "ov-keys" })
    this.hover = make("path", { class: "ov-hover fill-none stroke-accent stroke-[1.5]", visibility: "hidden" })
    this.selection = make("rect", { class: "ov-selection fill-none stroke-accent stroke-1", visibility: "hidden" })
    this.gestureBox = make("rect", { class: "ov-gesture fill-none stroke-accent stroke-1 [stroke-dasharray:4_3]", visibility: "hidden" })
    this.marquee = make("rect", { class: "ov-marquee [fill:color-mix(in_srgb,var(--accent)_7%,transparent)] stroke-accent stroke-1", visibility: "hidden" })
    this.guides = make("g", { class: "ov-guides fill-none stroke-[#e5484d] stroke-1" })
    this.points = new PointOverlay()
    this.handleNodes = handles.map((handle) =>
      make("rect", {
        class: `ov-handle fill-white stroke-accent stroke-[1.25] [filter:drop-shadow(0_0_1.5px_var(--ring))_drop-shadow(0_1px_1px_rgba(0,0,0,0.18))] ov-handle-${handle}`,
        width: String(handleSize),
        height: String(handleSize),
        rx: "1.5",
        visibility: "hidden"
      })
    )
    this.selectionTurn = make("g", { class: "ov-turn" })
    this.selectionTurn.append(this.selection)
    this.handleTurn = make("g", { class: "ov-turn" })
    this.handleTurn.append(...this.handleNodes)
    this.gestureTurn = make("g", { class: "ov-turn" })
    this.gestureTurn.append(this.gestureBox)
    this.svg.append(
      this.outlines,
      this.hits,
      this.hover,
      this.selectionTurn,
      this.gestureTurn,
      this.marquee,
      this.guides,
      this.handleTurn,
      this.points.root,
      this.keys
    )
    this.pill = document.createElement("div")
    this.pill.className = "stage-pill absolute left-0 top-0 h-5 p-[0_6px] rounded-sm bg-accent text-on-accent font-sans text-xs leading-5 font-medium [font-feature-settings:'tnum','zero','cv11'] whitespace-nowrap pointer-events-none"
    this.pill.hidden = true
    this.pill.setAttribute("aria-live", "polite")
    host.append(this.svg, this.pill)
  }

  update(engine: EngineCore, state: OverlayState): void {
    const view = engine.camera
    const slices = engine.view()
    const gesture = engine.session.gesture
    const selection = slices.selection
    const moving = gesture !== null && gesture.preview.kind === "transform"
    const pointTarget = state.points ? engine.session.points.target : null
    const quiet = state.editing !== null || state.points
    const hoveredId = gesture === null && state.editing === null ? engine.session.hovered : null
    const hovered = hoveredId === null ? undefined : engine.document.byId.get(hoveredId)
    if (hovered === undefined || engine.session.selection.membership.has(hovered.id) || hovered.id === pointTarget) {
      this.hover.setAttribute("visibility", "hidden")
    } else {
      this.hover.setAttribute("visibility", "visible")
      this.hover.setAttribute("d", shapeOutline(hovered, view))
    }
    const turning = slices.gesture.frame
    const frame = turning ?? this.frameFor(selection.frame, moving ? gesture.preview : null)
    const box = frame !== null ? frame.box : moving ? slices.gesture.box : selection.box
    turnAttr(this.selectionTurn, frame, view)
    turnAttr(this.handleTurn, frame, view)
    turnAttr(this.gestureTurn, turning, view)
    place(this.selection, (gesture !== null && !moving) || quiet ? null : box, view)
    place(this.gestureBox, moving && !state.live ? turning?.box ?? slices.gesture.box : null, view)
    const marquee = gesture !== null && gesture.preview.kind === "marquee" ? gesture.preview : null
    const pointMarquee = gesture !== null && gesture.preview.kind === "point-marquee" ? gesture.preview : null
    place(this.marquee, marquee?.rect ?? pointMarquee?.rect ?? null, view)
    this.drawHits(engine, marquee, view)
    this.drawKeys(engine, view, state)
    const showHandles = box !== null && !selection.locked && gesture === null && !quiet && !state.pen && engine.mode() === "ready"
    const screenW = box === null ? 0 : box.width * view.zoom
    const screenH = box === null ? 0 : box.height * view.zoom
    const sides = screenW >= sideHandleMin && screenH >= sideHandleMin
    const outward = screenW < innerCornerMin || screenH < innerCornerMin
    for (let i = 0; i < handles.length; i++) {
      const node = this.handleNodes[i]!
      const h = handles[i]!
      const side = h.length === 1
      if (!showHandles || (side && !sides)) {
        node.setAttribute("visibility", "hidden")
        continue
      }
      const x = h.includes("w") ? box!.x : h.includes("e") ? box!.x + box!.width : box!.x + box!.width / 2
      const y = h.includes("n") ? box!.y : h.includes("s") ? box!.y + box!.height : box!.y + box!.height / 2
      const half = handleSize / 2
      const push = outward && !side ? half : 0
      const px = h.includes("w") ? -push : h.includes("e") ? push : 0
      const py = h.includes("n") ? -push : h.includes("s") ? push : 0
      node.setAttribute("visibility", "visible")
      node.setAttribute("x", String((x - view.x) * view.zoom - half + px))
      node.setAttribute("y", String((y - view.y) * view.zoom - half + py))
    }
    this.guides.replaceChildren()
    const guides = gesture !== null ? gesture.guides : state.draft?.guides ?? []
    for (const guide of guides) {
      const line = guide.axis === "x"
        ? make("line", {
          x1: String((guide.at - view.x) * view.zoom),
          x2: String((guide.at - view.x) * view.zoom),
          y1: String((guide.from - view.y) * view.zoom),
          y2: String((guide.to - view.y) * view.zoom)
        })
        : make("line", {
          y1: String((guide.at - view.y) * view.zoom),
          y2: String((guide.at - view.y) * view.zoom),
          x1: String((guide.from - view.x) * view.zoom),
          x2: String((guide.to - view.x) * view.zoom)
        })
      this.guides.append(line)
    }
    const ref = engine.session.selection
    const key = moving || quiet
      ? "-"
      : `${ref.revision}|${engine.document.revision}|${view.x}|${view.y}|${view.zoom}`
    if (key !== this.outlineKey) {
      this.outlineKey = key
      this.outlines.replaceChildren()
      if (key !== "-" && ref.size > 1 && ref.size <= outlineLimit) {
        for (const id of ref.ids) {
          const element = engine.document.byId.get(id)
          if (element === undefined) continue
          this.outlines.append(make("path", { d: shapeOutline(element, view) }))
        }
      }
    }
    this.points.update(
      engine,
      view,
      state.width,
      state.height,
      state.points
        ? `${engine.session.points.revision}|${gesture?.id ?? "-"}|${gesture !== null ? previewSeq(gesture.preview) : "-"}|${view.x}|${view.y}|${view.zoom}|${state.width}|${state.height}|${engine.document.revision}`
        : "-"
    )
    const intent = gesture?.intent.kind
    const readout = gesture !== null && gesture.preview.kind === "points" && gesture.moved ? gesture.preview.readout : null
    if (readout !== null) {
      this.placePill(readout.box, pillText(readout.kind, readout.box), view, state)
      return
    }
    if (state.frame !== null) {
      this.placePill(state.frame, pillText("size", state.frame), view, state)
      return
    }
    const picked = slices.points
    if (state.points && gesture === null && picked.place !== null && picked.point !== null) {
      const at = { x: picked.point.x - pointReach / view.zoom, y: picked.point.y - pointReach / view.zoom, width: pointReach * 2 / view.zoom, height: pointReach * 2 / view.zoom }
      this.placePill(at, `${picked.place} / ${picked.total}`, view, state, true)
      return
    }
    const gestureBox = moving ? slices.gesture.box : null
    const pillBox = gestureBox !== null ? gestureBox : state.draft !== null && state.draft.sized ? state.draft.rect : null
    const shown = pillBox === null || (gestureBox !== null && !gesture!.moved) ? null : pillBox
    const still = gesture === null || (moving && !gesture.moved)
    if (shown === null && still && !quiet && !state.pen && selection.box !== null && engine.mode() === "ready") {
      this.placePill(selection.box, pillText("size", selection.frame?.box ?? selection.box), view, state)
      return
    }
    const angle = slices.gesture.angle
    const text = shown === null
      ? ""
      : angle !== null
      ? angleText(angle)
      : turning !== null && intent === "resize"
      ? pillText("size", turning.box)
      : pillText(gestureBox !== null && intent === "move" ? "move" : "size", shown)
    this.placePill(shown, text, view, state)
  }

  private frameFor(frame: TurnFrame | null, preview: { readonly kind: string; readonly matrix?: Affine } | null): TurnFrame | null {
    if (frame === null || preview === null) return frame
    const m = preview.matrix
    if (m === undefined || !isTranslation(m)) return null
    return { box: { ...frame.box, x: frame.box.x + m.e, y: frame.box.y + m.f }, angle: frame.angle }
  }

  private placePill(box: Rect | null, text: string, view: View, state: OverlayState, above = false): void {
    if (box === null) {
      if (this.pillShown !== "") {
        this.pillShown = ""
        this.pill.hidden = true
      }
      return
    }
    const left = (box.x - view.x) * view.zoom
    const top = (box.y - view.y) * view.zoom
    const { x, y } = pillSpot(text, {
      left,
      top,
      right: left + box.width * view.zoom,
      bottom: top + box.height * view.zoom
    }, state.width, state.height, above)
    const shown = `${text}|${x}|${y}`
    if (shown === this.pillShown) return
    this.pillShown = shown
    this.pill.hidden = false
    this.pill.textContent = text
    this.pill.style.transform = `translate(${x}px, ${y}px) translateX(-50%)`
  }

  private drawHits(engine: EngineCore, marquee: { readonly rect: Rect; readonly inside: boolean; readonly add: boolean } | null, view: View): void {
    const key = marquee === null
      ? ""
      : `${marquee.rect.x}|${marquee.rect.y}|${marquee.rect.width}|${marquee.rect.height}|${marquee.inside}|${view.x}|${view.y}|${view.zoom}`
    if (key === this.hitsKey) return
    this.hitsKey = key
    this.hits.replaceChildren()
    if (marquee === null || marquee.rect.width === 0 || marquee.rect.height === 0) return
    marqueeScratch.length = 0
    const count = engine.queryRect(marquee.rect, marqueeScratch, hitSearchLimit + 1)
    if (count > hitSearchLimit) {
      marqueeScratch.length = 0
      return
    }
    const nodes: Array<SVGPathElement> = []
    for (const id of marqueeScratch) {
      const element = engine.document.byId.get(id)
      if (element === undefined || element.locked || !element.visible) continue
      if (!marqueeHit(element, marquee.rect, marquee.inside)) continue
      nodes.push(make("path", { d: shapeOutline(element, view) }))
      if (nodes.length > outlineLimit) break
    }
    marqueeScratch.length = 0
    if (nodes.length <= outlineLimit) this.hits.replaceChildren(...nodes)
  }

  private drawKeys(engine: EngineCore, view: View, state: OverlayState): void {
    const plan = engine.keyPlan()
    const key = plan === null ? "" : `${engine.keyRevision}|${engine.document.revision}|${engine.session.selection.revision}|${view.x}|${view.y}|${view.zoom}|${state.width}|${state.height}`
    if (key === this.keysKey) return
    this.keysKey = key
    if (plan === null) {
      this.keys.replaceChildren()
      return
    }
    const byId = engine.document.byId
    const nodes: Array<SVGTextElement> = []
    for (const pair of plan.pairs) {
      const element = byId.get(pair.id)
      if (element === undefined) continue
      const box = shapeRect(element)
      const x = (box.x + box.width / 2 - view.x) * view.zoom
      const y = (box.y + box.height / 2 - view.y) * view.zoom
      if (x < 0 || y < 0 || x > state.width || y > state.height) continue
      const text = make("text", { class: "fill-accent stroke-raised [stroke-width:3px] [stroke-linejoin:round] [paint-order:stroke] [font:600_11px_var(--sans)] [text-anchor:middle] [dominant-baseline:central]", x: fmt(x), y: fmt(y) })
      text.textContent = pair.name
      nodes.push(text)
      if (nodes.length >= keyLabelLimit) break
    }
    this.keys.replaceChildren(...nodes)
  }

  remove(): void {
    this.svg.remove()
    this.pill.remove()
  }
}
