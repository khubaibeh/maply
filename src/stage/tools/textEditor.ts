import type { Id, Point, Rect, View } from "../../domain/model.ts"
import { cosSin } from "../../domain/rotation.ts"
import { fontFor, textLines } from "../raster/draw.ts"
import { focusQuietly } from "../../ui/focus.ts"

export interface TextTarget {
  readonly id: Id | null
  readonly x: number
  readonly y: number
  readonly width: number | null
  readonly fontSize: number
  readonly text: string
  readonly fill: string
  readonly turn?: { readonly angle: number; readonly pin: Point }
}

export const pinnedSpot = (turn: { readonly angle: number; readonly pin: Point }, width: number, height: number): Point => {
  const [c, s] = cosSin(turn.angle)
  return {
    x: turn.pin.x + (c * width) / 2 - (s * height) / 2 - width / 2,
    y: turn.pin.y + (s * width) / 2 + (c * height) / 2 - height / 2
  }
}

export interface TextResult {
  readonly target: TextTarget
  readonly text: string
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface TextLayout {
  readonly y: number
  readonly wrap: number | null
  readonly width: number
  readonly height: number
}

export const layoutText = (text: string, target: TextTarget, frame: Rect | null): TextLayout => {
  let wrap = target.width
  let box = measureText(text, target.fontSize, wrap)
  if (frame === null || target.x < frame.x || target.x >= frame.x + frame.width) return { y: target.y, wrap, ...box }
  const room = frame.x + frame.width - target.x
  if (box.width > room + 1e-6 && room >= target.fontSize) {
    wrap = room
    box = measureText(text, target.fontSize, wrap)
  }
  const bottom = frame.y + frame.height
  const y = target.y + box.height > bottom && target.y >= frame.y ? Math.max(frame.y, bottom - box.height) : target.y
  return { y, wrap, ...box }
}

export const lineStep = 1.25
export const newTextSize = 24

let measurer: CanvasRenderingContext2D | null = null

const context = (): CanvasRenderingContext2D => {
  if (measurer === null) {
    const ctx = document.createElement("canvas").getContext("2d")
    if (ctx === null) throw new Error("no 2d context")
    measurer = ctx
  }
  return measurer
}

export const measureText = (text: string, fontSize: number, width: number | null): { width: number; height: number } => {
  const ctx = context()
  ctx.font = fontFor(fontSize)
  const step = fontSize * lineStep
  if (width !== null) {
    const lines = textLines(ctx, text, width, fontSize)
    return { width, height: Math.ceil(Math.max(1, lines.length) * step) }
  }
  const lines = text.split("\n")
  let widest = 0
  for (const line of lines) widest = Math.max(widest, ctx.measureText(line).width)
  return { width: Math.max(1, Math.ceil(widest) + 2), height: Math.ceil(Math.max(1, lines.length) * step) }
}

export class TextEditor {
  readonly node: HTMLTextAreaElement
  target: TextTarget | null = null
  private readonly onDone: (result: TextResult | null) => void
  private readonly frame: () => Rect | null
  private closing = false
  private veiled = false
  private cover = false

  constructor(host: HTMLElement, onDone: (result: TextResult | null) => void, frame: () => Rect | null = () => null) {
    this.onDone = onDone
    this.frame = frame
    const node = document.createElement("textarea")
    node.className = "stage-text absolute z-2 m-0 p-[0_2px_0_0] border-0 outline-1 outline-accent outline-offset-2 rounded-[1px] [background:transparent] resize-none overflow-hidden caret-accent [font-kerning:normal] tracking-[0] tab-4 [&[hidden]]:hidden"
    node.spellcheck = false
    node.setAttribute("aria-label", "Text on the canvas")
    node.setAttribute("autocomplete", "off")
    node.hidden = true
    node.addEventListener("keydown", (event) => {
      event.stopPropagation()
      if (event.isComposing) return
      if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
        event.preventDefault()
        this.commit()
        focusQuietly(host)
      }
    })
    node.addEventListener("keyup", (event) => event.stopPropagation())
    node.addEventListener("input", () => {
      this.fit()
      this.veil(this.cover)
    })
    node.addEventListener("blur", () => this.commit())
    node.addEventListener("pointerdown", (event) => event.stopPropagation())
    node.addEventListener("wheel", (event) => event.stopPropagation(), { passive: true })
    host.append(node)
    this.node = node
  }

  get open(): boolean {
    return this.target !== null
  }

  start(target: TextTarget, view: View, selectAll: boolean): void {
    if (this.target !== null) this.commit()
    this.target = target
    const node = this.node
    node.value = target.text
    node.hidden = false
    this.veiled = false
    node.style.color = target.fill
    node.style.caretColor = target.fill
    this.place(view)
    node.focus({ preventScroll: true })
    if (selectAll) node.select()
    else node.setSelectionRange(node.value.length, node.value.length)
  }

  private view: View = { x: 0, y: 0, zoom: 1 }

  place(view: View): void {
    this.view = view
    const target = this.target
    if (target === null) return
    const style = this.node.style
    style.font = `${target.fontSize * view.zoom}px system-ui, sans-serif`
    style.lineHeight = String(lineStep)
    this.fit()
  }

  veil(on: boolean): void {
    this.cover = on
    const target = this.target
    if (target === null) return
    const hide = on && target.id !== null && this.node.value === target.text
    if (hide === this.veiled) return
    this.veiled = hide
    this.node.style.color = hide ? "transparent" : target.fill
  }

  layout(): TextLayout | null {
    const target = this.target
    if (target === null) return null
    return layoutText(this.node.value === "" ? " " : this.node.value, target, target.turn === undefined ? this.frame() : null)
  }

  private fit(): void {
    const target = this.target
    const layout = this.layout()
    if (target === null || layout === null) return
    const view = this.view
    const zoom = view.zoom
    const style = this.node.style
    style.whiteSpace = layout.wrap === null ? "pre" : "pre-wrap"
    const turn = target.turn
    const lift = target.fontSize * 0.125 * zoom
    if (turn === undefined) {
      style.transform = ""
      style.left = `${(target.x - view.x) * zoom}px`
      style.top = `${(layout.y - view.y) * zoom - lift}px`
    } else {
      style.transformOrigin = "0 0"
      style.transform = `rotate(${turn.angle}deg) translateY(${-lift}px)`
      style.left = `${(turn.pin.x - view.x) * zoom}px`
      style.top = `${(turn.pin.y - view.y) * zoom}px`
    }
    style.paddingRight = layout.wrap === null ? "" : "0px"
    style.width = layout.wrap === null ? `${layout.width * zoom + 4}px` : `${layout.wrap * zoom}px`
    style.height = `${layout.height * zoom}px`
  }

  commit(): void {
    const target = this.target
    if (target === null || this.closing) return
    this.closing = true
    const text = this.node.value
    this.target = null
    this.node.hidden = true
    this.closing = false
    if (text.trim() === "") {
      this.onDone({ target, text: "", y: target.y, width: 0, height: 0 })
      return
    }
    const layout = layoutText(text, target, target.turn === undefined ? this.frame() : null)
    this.onDone({ target, text, y: layout.y, width: layout.width, height: layout.height })
  }

  cancel(): void {
    if (this.target === null) return
    this.target = null
    this.node.hidden = true
    this.onDone(null)
  }

  remove(): void {
    this.target = null
    this.node.remove()
  }
}
