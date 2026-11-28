import { shapeRect } from "../domain/geometry.ts"
import type { Rect } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import type { Handle, View } from "../engine/session.ts"

const ns = "http://www.w3.org/2000/svg"
const handles: ReadonlyArray<Handle> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]
const accent = "#2f6bff"
const outlineLimit = 200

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

export class Overlay {
  readonly svg: SVGSVGElement
  private readonly selection: SVGRectElement
  private readonly hover: SVGRectElement
  private readonly marquee: SVGRectElement
  private readonly gestureBox: SVGRectElement
  private readonly handleNodes: Array<SVGRectElement>
  private readonly guides: SVGGElement
  private readonly outlines: SVGGElement
  private outlineRevision = -1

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
    this.outlines = make("g", { fill: "none", stroke: accent, "stroke-width": "1", opacity: "0.6" })
    this.hover = make("rect", { fill: "none", stroke: accent, "stroke-width": "1.5", visibility: "hidden" })
    this.selection = make("rect", { fill: "none", stroke: accent, "stroke-width": "1", visibility: "hidden" })
    this.gestureBox = make("rect", {
      fill: "none",
      stroke: accent,
      "stroke-width": "1",
      "stroke-dasharray": "4 3",
      visibility: "hidden"
    })
    this.marquee = make("rect", {
      fill: "rgba(47,107,255,0.08)",
      stroke: accent,
      "stroke-width": "1",
      visibility: "hidden"
    })
    this.guides = make("g", { stroke: "#ff3d7f", "stroke-width": "1" })
    this.handleNodes = handles.map(() =>
      make("rect", { fill: "#ffffff", stroke: accent, "stroke-width": "1", width: "8", height: "8", visibility: "hidden" })
    )
    this.svg.append(this.outlines, this.hover, this.selection, this.gestureBox, this.marquee, this.guides, ...this.handleNodes)
    host.append(this.svg)
  }

  update(engine: EngineCore): void {
    const view = engine.camera
    const slices = engine.view()
    const gesture = engine.session.gesture
    const selection = slices.selection
    const moving = gesture !== null && gesture.preview.kind === "transform"
    const hoveredId = gesture === null ? engine.session.hovered : null
    const hovered = hoveredId === null ? undefined : engine.document.byId.get(hoveredId)
    place(this.hover, hovered === undefined || engine.session.selection.membership.has(hovered.id) ? null : shapeRect(hovered), view)
    const box = moving ? slices.gesture.box : selection.box
    place(this.selection, gesture !== null && !moving ? null : box, view)
    place(this.gestureBox, moving ? slices.gesture.box : null, view)
    const marquee = gesture !== null && gesture.preview.kind === "marquee" ? gesture.preview.rect : null
    place(this.marquee, marquee, view)
    const showHandles = box !== null && !selection.locked && gesture === null
    for (let i = 0; i < handles.length; i++) {
      const node = this.handleNodes[i]!
      if (!showHandles) {
        node.setAttribute("visibility", "hidden")
        continue
      }
      const h = handles[i]!
      const x = h.includes("w") ? box!.x : h.includes("e") ? box!.x + box!.width : box!.x + box!.width / 2
      const y = h.includes("n") ? box!.y : h.includes("s") ? box!.y + box!.height : box!.y + box!.height / 2
      node.setAttribute("visibility", "visible")
      node.setAttribute("x", String((x - view.x) * view.zoom - 4))
      node.setAttribute("y", String((y - view.y) * view.zoom - 4))
    }
    this.guides.replaceChildren()
    if (gesture !== null) {
      for (const guide of gesture.guides) {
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
    }
    const key = moving ? -2 : engine.session.selection.revision * 1_000_003 + engine.document.revision +
      view.x * 7 + view.y * 13 + view.zoom * 17
    if (key !== this.outlineRevision) {
      this.outlineRevision = key
      this.outlines.replaceChildren()
      const ref = engine.session.selection
      if (!moving && ref.size > 1 && ref.size <= outlineLimit) {
        for (const id of ref.ids) {
          const element = engine.document.byId.get(id)
          if (element === undefined) continue
          const node = make("rect", {})
          place(node, shapeRect(element), view)
          this.outlines.append(node)
        }
      }
    }
  }

  remove(): void {
    this.svg.remove()
  }
}
