import type { Id } from "../domain/model.ts"
import type { View } from "../engine/session.ts"
import { fontFor, textLines } from "./draw.ts"
import { focusQuietly } from "./focus.ts"

export interface TextTarget {
  readonly id: Id | null
  readonly x: number
  readonly y: number
  readonly width: number | null
  readonly fontSize: number
  readonly text: string
  readonly fill: string
}

export interface TextResult {
  readonly target: TextTarget
  readonly text: string
  readonly width: number
  readonly height: number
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
  private closing = false
  private veiled = false

  constructor(host: HTMLElement, onDone: (result: TextResult | null) => void) {
    this.onDone = onDone
    const node = document.createElement("textarea")
    node.className = "stage-text"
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
    node.addEventListener("input", () => this.fit())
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
    node.style.whiteSpace = target.width === null ? "pre" : "pre-wrap"
    this.place(view)
    node.focus({ preventScroll: true })
    if (selectAll) node.select()
    else node.setSelectionRange(node.value.length, node.value.length)
  }

  place(view: View): void {
    const target = this.target
    if (target === null) return
    const zoom = view.zoom
    const size = target.fontSize * zoom
    const style = this.node.style
    style.left = `${(target.x - view.x) * zoom}px`
    style.top = `${(target.y - view.y) * zoom - target.fontSize * 0.125 * zoom}px`
    style.font = `${size}px system-ui, sans-serif`
    style.lineHeight = String(lineStep)
    this.fit()
  }

  veil(on: boolean): void {
    const target = this.target
    if (target === null) return
    const hide = on && target.id !== null && this.node.value === target.text
    if (hide === this.veiled) return
    this.veiled = hide
    this.node.style.color = hide ? "transparent" : target.fill
  }

  private fit(): void {
    const target = this.target
    if (target === null) return
    const zoom = this.zoomOf()
    const box = measureText(this.node.value === "" ? " " : this.node.value, target.fontSize, target.width)
    this.node.style.width = `${box.width * zoom + 4}px`
    this.node.style.height = `${box.height * zoom}px`
  }

  private zoomOf(): number {
    const target = this.target
    if (target === null) return 1
    const size = Number.parseFloat(this.node.style.fontSize)
    return Number.isFinite(size) && target.fontSize > 0 ? size / target.fontSize : 1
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
      this.onDone({ target, text: "", width: 0, height: 0 })
      return
    }
    const box = measureText(text, target.fontSize, target.width)
    this.onDone({ target, text, width: box.width, height: box.height })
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
