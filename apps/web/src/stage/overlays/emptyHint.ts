import type { Rect, View } from "../../domain/model.ts"
import { kbd } from "../../ui/styles.ts"

export class EmptyHint {
  readonly node: HTMLDivElement
  private placed = ""

  constructor(host: HTMLElement) {
    this.node = document.createElement("div")
    this.node.className = "stage-hint absolute left-0 top-0 z-2 flex flex-col items-center justify-center gap-1.5 p-6 text-muted text-center pointer-events-none [container-type:size] [&[hidden]]:hidden [&>span]:max-w-[260px] [&>span]:text-[#8a8a8a] [&>span]:text-balance [&_strong]:text-[#171717] [&_strong]:font-medium [.stage-wrap:has(.stage.dropping)_&]:invisible"
    this.node.hidden = true
    const title = document.createElement("strong")
    title.textContent = "Start drawing"
    const key = document.createElement("span")
    key.className = kbd({ border: "border border-[#e2e2e2]", bg: "[background:#f2f2f2]", color: "text-[#4f4f4f]" })
    key.textContent = "R"
    const line = document.createElement("span")
    line.append("Pick a tool, or press ", key, " for a rectangle.")
    this.node.append(title, line)
    host.append(this.node)
  }

  render(shown: boolean, frame: Rect, view: View): void {
    const x = Math.round((frame.x - view.x) * view.zoom)
    const y = Math.round((frame.y - view.y) * view.zoom)
    const width = Math.round(frame.width * view.zoom)
    const height = Math.round(frame.height * view.zoom)
    const key = shown ? `${x}|${y}|${width}|${height}` : ""
    if (key === this.placed) return
    this.placed = key
    this.node.hidden = !shown
    if (!shown) return
    this.node.style.transform = `translate(${x}px, ${y}px)`
    this.node.style.width = `${width}px`
    this.node.style.height = `${height}px`
  }

  remove(): void {
    this.node.remove()
  }
}
