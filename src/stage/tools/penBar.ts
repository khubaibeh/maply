import { altKey, shiftKey } from "../../ui/keys.ts"
import type { Tools } from "./tools.ts"
import { pointsBar, pointsBarLabel } from "../points/pointChip.ts"
import { btn } from "../../ui/styles.ts"

export const penHint = "Enter to finish · Esc to discard"
export const ringHint = "Click a ring to continue the path"
export const idleHint = "Click for a corner · drag for a curve"
export const pressHint = `${altKey}: independent handle · ${shiftKey}: 45°`

export class PenBar {
  readonly node: HTMLDivElement
  private readonly label: HTMLSpanElement
  private readonly finish: HTMLButtonElement
  private readonly close: HTMLButtonElement
  private readonly free: HTMLButtonElement
  private readonly fresh: HTMLButtonElement
  private readonly live: HTMLDivElement
  private key = ""
  private spoken = ""

  constructor(host: HTMLElement, tools: Tools, wake: () => void) {
    this.node = document.createElement("div")
    this.node.className = `${pointsBar} top-3 stage-pen`
    this.node.hidden = true
    this.label = document.createElement("span")
    this.label.className = pointsBarLabel
    const button = (text: string, run: () => void) => {
      const node = document.createElement("button")
      node.type = "button"
      node.className = btn({ size: "small" })
      node.textContent = text
      node.addEventListener("pointerdown", (event) => event.stopPropagation())
      node.addEventListener("click", () => {
        run()
        host.focus({ preventScroll: true })
        wake()
      })
      return node
    }
    this.finish = button("Finish", () => tools.finishDraft())
    this.finish.className = `${btn({ size: "small", look: "solid" })} stage-points-done`
    this.close = button("Close", () => tools.closeDraft())
    this.free = button("Independent", () => tools.setIndependent(!tools.independent))
    this.fresh = button("New path", () => tools.newPath())
    this.live = document.createElement("div")
    this.live.className = "sr-only"
    this.live.setAttribute("aria-live", "polite")
    this.node.append(this.label, this.free, this.close, this.fresh, this.finish)
    host.append(this.node, this.live)
  }

  owns(target: EventTarget | null): boolean {
    return target instanceof Node && this.node.contains(target)
  }

  render(tools: Tools): void {
    const state = tools.penState()
    const shown = tools.tool === "path"
    const text = !shown ? "" : tools.pressing ? pressHint : state.drafting ? penHint : state.armed ? ringHint : idleHint
    const key = `${shown}|${text}|${state.canFinish}|${state.canClose}|${state.independent}|${state.armed}|${state.drafting}`
    if (key === this.key) return
    this.key = key
    this.node.hidden = !shown
    if (!shown) {
      this.spoken = ""
      this.live.textContent = ""
      return
    }
    this.label.textContent = text
    this.finish.hidden = !state.drafting
    this.finish.disabled = !state.canFinish
    this.close.hidden = !state.drafting
    this.close.disabled = !state.canClose
    this.free.setAttribute("aria-pressed", state.independent ? "true" : "false")
    this.free.classList.toggle("on", state.independent)
    this.fresh.hidden = !state.armed
    const spoken = state.drafting ? penHint : state.armed ? ringHint : idleHint
    if (spoken !== this.spoken) {
      this.spoken = spoken
      this.live.textContent = spoken
    }
  }

  remove(): void {
    this.node.remove()
    this.live.remove()
  }
}
