import type { Rect, View } from "../../domain/model.ts"

const labelGap = 6
const labelHeight = 16
const labelInset = -2

const frameLabelText = (frame: Rect): string => `Canvas · ${Math.round(frame.width)} × ${Math.round(frame.height)}`

export class FrameLabel {
  readonly node: HTMLButtonElement
  private placed = ""

  constructor(host: HTMLElement, onClick: () => void) {
    this.node = document.createElement("button")
    this.node.type = "button"
    this.node.className = "stage-frame-label absolute left-0 top-0 h-4 p-[0_2px] border-0 rounded-xs [background:none] text-muted font-sans text-xs leading-4 font-medium [font-feature-settings:'tnum','zero','cv11'] whitespace-nowrap cursor-default hover:text-text focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-1"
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
