import type { EngineCore } from "../../engine/engine.ts"

const hintMs = 2400

export class PointChip {
  readonly node: HTMLDivElement
  private readonly label: HTMLSpanElement
  private readonly done: HTMLButtonElement
  private readonly fit: HTMLDivElement
  private readonly fitNote: HTMLSpanElement
  private readonly apply: HTMLButtonElement
  private readonly cancel: HTMLButtonElement
  private readonly live: HTMLDivElement
  private hint = ""
  private hintTimer: ReturnType<typeof setTimeout> | null = null
  private key = ""
  private spoken = ""
  private heard = ""

  constructor(host: HTMLElement, engine: EngineCore, wake: () => void) {
    this.node = document.createElement("div")
    this.node.className = "stage-points"
    this.node.hidden = true
    this.label = document.createElement("span")
    this.label.className = "stage-points-label"
    this.done = document.createElement("button")
    this.done.type = "button"
    this.done.className = "btn small solid stage-points-done"
    this.done.textContent = "Done"
    this.fit = document.createElement("div")
    this.fit.className = "stage-points-fit"
    this.fit.setAttribute("role", "group")
    this.fit.setAttribute("aria-label", "Approximate curve fit")
    this.fitNote = document.createElement("span")
    this.fitNote.className = "stage-points-note"
    this.apply = document.createElement("button")
    this.apply.type = "button"
    this.apply.className = "btn small solid stage-points-done"
    this.apply.textContent = "Apply"
    this.cancel = document.createElement("button")
    this.cancel.type = "button"
    this.cancel.className = "btn small"
    this.cancel.textContent = "Cancel"
    this.fit.append(this.fitNote, this.apply, this.cancel)
    this.fit.hidden = true
    this.live = document.createElement("div")
    this.live.className = "sr-only stage-points-live"
    this.live.setAttribute("aria-live", "polite")
    this.node.append(this.label, this.done, this.fit)
    const own = (event: Event) => event.stopPropagation()
    for (const button of [this.done, this.apply, this.cancel]) {
      button.addEventListener("pointerdown", own)
      button.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " " || event.key === "Escape") event.stopPropagation()
        if (event.key === "Escape") {
          if (!engine.cancelFit()) engine.exitPoints()
          host.focus({ preventScroll: true })
          wake()
        }
      })
    }
    this.done.addEventListener("click", () => {
      engine.exitPoints()
      host.focus({ preventScroll: true })
      wake()
    })
    this.apply.addEventListener("click", () => {
      engine.applyFit()
      host.focus({ preventScroll: true })
      wake()
    })
    this.cancel.addEventListener("click", () => {
      engine.cancelFit()
      host.focus({ preventScroll: true })
      wake()
    })
    host.append(this.node, this.live)
  }

  owns(target: EventTarget | null): boolean {
    return target instanceof Node && this.node.contains(target)
  }

  showHint(text: string, wake: () => void): void {
    this.hint = text
    if (this.hintTimer !== null) clearTimeout(this.hintTimer)
    this.hintTimer = setTimeout(() => {
      this.hintTimer = null
      this.hint = ""
      wake()
    }, hintMs)
    this.live.textContent = text
  }

  clearHint(): void {
    if (this.hintTimer !== null) clearTimeout(this.hintTimer)
    this.hintTimer = null
    this.hint = ""
  }

  render(engine: EngineCore, extra: string): void {
    const info = engine.projections.get("points")
    const fit = info.fit
    const key = `${info.active}|${info.summary}|${fit.open}|${fit.fallback}|${this.hint}|${extra}|${info.deleteNote}|${info.focus}`
    if (key === this.key) return
    this.key = key
    this.node.hidden = !info.active
    if (!info.active) {
      this.spoken = ""
      this.heard = ""
      return
    }
    const hint = this.hint !== "" ? this.hint : extra
    this.fit.hidden = !fit.open
    this.done.hidden = fit.open
    if (fit.open) {
      this.label.textContent = "Approximate curve fit · Enter to apply · Esc to cancel"
      const note = fit.fallback ? "No fit found, plain delete shown" : info.deleteNote ?? ""
      this.fitNote.textContent = note
      this.fitNote.hidden = note === ""
    } else {
      this.label.textContent = hint === "" ? "Editing points · Esc to finish" : `Editing points · ${hint}`
    }
    const told = info.summary !== this.spoken
    const moved = info.focus !== this.heard
    this.spoken = info.summary
    this.heard = info.focus
    if (moved && info.focus !== "") this.live.textContent = info.focus
    else if (told) this.live.textContent = info.summary
  }

  remove(): void {
    if (this.hintTimer !== null) clearTimeout(this.hintTimer)
    this.node.remove()
    this.live.remove()
  }
}
