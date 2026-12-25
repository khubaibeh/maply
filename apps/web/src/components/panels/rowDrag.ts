import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import type { StackSide } from "../../engine/edits.ts"

export type RowBox = { readonly index: number; readonly id: string | null; readonly top: number; readonly bottom: number }

export type DropSpot = { readonly y: number; readonly target: string; readonly side: StackSide }

export type RowDrop = { readonly id: string; readonly target: string; readonly side: StackSide }

export const dragStart = 4
const scrollEdge = 28
const scrollStep = 18

export const movingOpacity = 0.45

const movingRule = (id: string, group: boolean): string =>
  `.row-dragging li.row${group ? ".selected" : `[data-id="${CSS.escape(id)}"]`} { opacity: ${movingOpacity}; }`

const dropSpot = (rows: ReadonlyArray<RowBox>, y: number): DropSpot | null => {
  if (rows.length === 0) return null
  const sorted = [...rows].sort((a, b) => a.index - b.index)
  let hit = sorted[0]!
  for (const row of sorted) {
    if (y >= row.top) hit = row
    else break
  }
  const gap = y < (hit.top + hit.bottom) / 2 ? hit.index : hit.index + 1
  const below = sorted.find((row) => row.index === gap)
  if (below !== undefined && below.id !== null) return { y: below.top, target: below.id, side: "above" }
  const above = sorted.find((row) => row.index === gap - 1)
  if (above !== undefined && above.id !== null) return { y: above.bottom, target: above.id, side: "below" }
  return null
}

const edgeSpeed = (y: number, top: number, bottom: number): number => {
  if (y < top + scrollEdge) return -Math.ceil(((top + scrollEdge - y) / scrollEdge) * scrollStep)
  if (y > bottom - scrollEdge) return Math.ceil(((y - bottom + scrollEdge) / scrollEdge) * scrollStep)
  return 0
}

const rowBoxes = (viewport: HTMLElement): Array<RowBox> =>
  Array.from(viewport.querySelectorAll<HTMLElement>("li[data-index]")).map((item) => {
    const rect = item.getBoundingClientRect()
    return { index: Number(item.dataset.index), id: item.dataset.id ?? null, top: rect.top, bottom: rect.bottom }
  })

type Press = {
  readonly id: string
  readonly group: boolean
  readonly pointer: number
  readonly y: number
  dragging: boolean
  lastY: number
}

const attach = (node: HTMLElement, read: () => boolean, send: (drop: RowDrop) => void): () => void => {
  let press: Press | null = null
  let spot: DropSpot | null = null
  let line: HTMLElement | null = null
  let mark: HTMLStyleElement | null = null
  let frame = 0
  const viewport = () => node.querySelector<HTMLElement>(".list-viewport")
  const place = () => {
    const view = viewport()
    if (press === null || view === null) return
    const rect = view.getBoundingClientRect()
    const y = Math.min(Math.max(press.lastY, rect.top), rect.bottom - 1)
    spot = dropSpot(rowBoxes(view), y)
    if (line === null) return
    if (spot === null || spot.y < rect.top - 1 || spot.y > rect.bottom + 1) {
      line.hidden = true
      return
    }
    line.hidden = false
    line.style.left = `${rect.left + 4}px`
    line.style.width = `${rect.width - 8}px`
    line.style.top = `${Math.round(spot.y) - 1}px`
  }
  const tick = () => {
    frame = 0
    const view = viewport()
    if (press === null || !press.dragging || view === null) return
    const rect = view.getBoundingClientRect()
    const speed = edgeSpeed(press.lastY, rect.top, rect.bottom)
    if (speed !== 0) {
      const before = view.scrollTop
      view.scrollTop = before + speed
      if (view.scrollTop !== before) place()
    }
    frame = requestAnimationFrame(tick)
  }
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const end = () => {
    const dragged = press?.dragging === true
    press = null
    spot = null
    line?.remove()
    line = null
    mark?.remove()
    mark = null
    if (frame !== 0) cancelAnimationFrame(frame)
    frame = 0
    node.classList.remove("row-dragging")
    window.removeEventListener("pointermove", onMove)
    window.removeEventListener("pointerup", onUp)
    window.removeEventListener("pointercancel", onCancel)
    window.removeEventListener("keydown", onKey, true)
    if (dragged) {
      window.addEventListener("click", swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener("click", swallow, true), 0)
    }
  }
  const onMove = (event: PointerEvent) => {
    if (press === null || event.pointerId !== press.pointer) return
    press.lastY = event.clientY
    if (!press.dragging) {
      if (Math.abs(event.clientY - press.y) < dragStart) return
      press.dragging = true
      node.classList.add("row-dragging")
      line = document.createElement("div")
      line.className = "drop-line fixed z-60 h-0.5 rounded-[1px] bg-accent pointer-events-none before:content-[''] before:absolute before:top-[-3px] before:left-[-2px] before:w-2 before:h-2 before:box-border before:rounded-full before:border-2 before:border-solid before:border-accent before:bg-chrome"
      line.setAttribute("aria-hidden", "true")
      document.body.append(line)
      mark = document.createElement("style")
      mark.textContent = movingRule(press.id, press.group)
      document.head.append(mark)
      frame = requestAnimationFrame(tick)
    }
    event.preventDefault()
    place()
  }
  const onUp = (event: PointerEvent) => {
    if (press === null || event.pointerId !== press.pointer) return
    const id = press.id
    const dragged = press.dragging
    if (dragged) {
      press.lastY = event.clientY
      place()
    }
    const drop = spot
    end()
    if (dragged && drop !== null && !read()) send({ id, target: drop.target, side: drop.side })
  }
  const onCancel = (event: PointerEvent) => {
    if (press !== null && event.pointerId === press.pointer) end()
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || press === null || !press.dragging) return
    event.preventDefault()
    event.stopPropagation()
    end()
  }
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 || press !== null || read()) return
    const target = event.target as Element | null
    const main = target?.closest(".row-main")
    const row = main?.closest<HTMLElement>("li[data-id]")
    if (row === null || row === undefined || !node.contains(row)) return
    press = { id: row.dataset.id!, group: row.classList.contains("selected"), pointer: event.pointerId, y: event.clientY, dragging: false, lastY: event.clientY }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKey, true)
  }
  node.addEventListener("pointerdown", onDown)
  return () => {
    end()
    node.removeEventListener("pointerdown", onDown)
  }
}

export const RowDrag = Mount.makeStream(
  "RowDrag",
  { args: { frozen: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<RowDrop>((queue) =>
      Effect.gen(function*() {
        let frozen = args.frozen
        yield* Effect.forkScoped(Stream.runForEach(changes, (next) => Effect.sync(() => frozen = next.frozen)))
        yield* Effect.acquireRelease(
          Effect.sync(() => attach(node, () => frozen, (drop) => Queue.offerUnsafe(queue, drop))),
          (detach) => Effect.sync(detach)
        )
      })
    )
)
