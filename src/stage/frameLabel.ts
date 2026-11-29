import type { Rect } from "../domain/model.ts"
import type { View } from "../engine/session.ts"

const labelGap = 6
const labelHeight = 16
const labelInset = 4

export const frameLabelText = (frame: Rect): string => `Canvas · ${Math.round(frame.width)} × ${Math.round(frame.height)}`

export class FrameLabel {
  readonly node: HTMLButtonElement
  private placed = ""

  constructor(host: HTMLElement, onClick: () => void) {
    this.node = document.createElement("button")
    this.node.type = "button"
    this.node.className = "stage-frame-label"
    this.node.dataset.tip = "Show canvas settings"
    this.node.addEventListener("click", onClick)
    host.append(this.node)
  }

  render(frame: Rect, view: View): void {
    const x = (frame.x - view.x) * view.zoom + labelInset
    const y = (frame.y - view.y) * view.zoom - labelGap - labelHeight
    const text = frameLabelText(frame)
    const key = `${text}|${x}|${y}`
    if (key === this.placed) return
    this.placed = key
    this.node.textContent = text
    this.node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  remove(): void {
    this.node.remove()
  }
}
