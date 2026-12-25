import { Effect } from "effect"
import { canvasCursor, resizeCursor } from "../cursors/cursors.ts"
import type { AssetSource } from "../assets.ts"
import type { Id, ImageElement, Point, Rect, View } from "../../domain/model.ts"
import type { Handle } from "../../engine/session.ts"
import { turnHandle } from "../../engine/steps.ts"
import { centreOf, turnPoint } from "../../domain/rotation.ts"
import { iconNode, type IconName } from "../../components/Icon.ts"
import { pointsBar, pointsBarLabel } from "../points/pointChip.ts"
import { btn } from "../../ui/styles.ts"

export const cropMin = 4

const grabReach = 6

export type CropGrab = Handle | "pan"

export interface CropActions {
  readonly apply: () => void
  readonly cancel: () => void
  readonly changed: () => void
}

export interface CropDraft {
  readonly box: Rect
  readonly full: Rect
}

const fullRect = (box: Rect, crop: Rect): Rect => {
  const width = box.width / Math.max(crop.width, 1e-6)
  const height = box.height / Math.max(crop.height, 1e-6)
  return { x: box.x - crop.x * width, y: box.y - crop.y * height, width, height }
}

const cropOf = (draft: CropDraft): Rect => {
  const { box, full } = draft
  return {
    x: (box.x - full.x) / full.width,
    y: (box.y - full.y) / full.height,
    width: box.width / full.width,
    height: box.height / full.height
  }
}

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value))

const inner = (lo: number, hi: number): { lo: number; hi: number } => {
  const a = Math.ceil(lo - 1e-6)
  const b = Math.floor(hi + 1e-6)
  return a <= b ? { lo: a, hi: b } : { lo, hi }
}

const resizeCrop = (start: CropDraft, handle: Handle, dx: number, dy: number): CropDraft => {
  const { box, full } = start
  const min = Math.min(cropMin, full.width, full.height)
  const xs = inner(full.x, full.x + full.width)
  const ys = inner(full.y, full.y + full.height)
  let x0 = box.x
  let x1 = box.x + box.width
  let y0 = box.y
  let y1 = box.y + box.height
  if (handle.includes("w")) x0 = clamp(Math.round(x0 + dx), xs.lo, x1 - min)
  if (handle.includes("e")) x1 = clamp(Math.round(x1 + dx), x0 + min, xs.hi)
  if (handle.includes("n")) y0 = clamp(Math.round(y0 + dy), ys.lo, y1 - min)
  if (handle.includes("s")) y1 = clamp(Math.round(y1 + dy), y0 + min, ys.hi)
  return { box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, full }
}

const panCrop = (start: CropDraft, dx: number, dy: number): CropDraft => {
  const { box, full } = start
  return {
    box,
    full: {
      ...full,
      x: clamp(full.x + dx, box.x + box.width - full.width, box.x),
      y: clamp(full.y + dy, box.y + box.height - full.height, box.y)
    }
  }
}

export const grabAt = (box: Rect, view: View, x: number, y: number): CropGrab | null => {
  const left = (box.x - view.x) * view.zoom
  const top = (box.y - view.y) * view.zoom
  const right = left + box.width * view.zoom
  const bottom = top + box.height * view.zoom
  if (x < left - grabReach || x > right + grabReach || y < top - grabReach || y > bottom + grabReach) return null
  const w = Math.abs(x - left) <= grabReach
  const e = !w && Math.abs(x - right) <= grabReach
  const n = Math.abs(y - top) <= grabReach
  const s = !n && Math.abs(y - bottom) <= grabReach
  const side = `${n ? "n" : s ? "s" : ""}${w ? "w" : e ? "e" : ""}`
  if (side !== "") return side as Handle
  return x > left && x < right && y > top && y < bottom ? "pan" : null
}

export interface CropFrame {
  readonly angle: number
  readonly centre: Point
}

const cropLocal = (frame: CropFrame, at: Point): Point =>
  frame.angle === 0 ? at : turnPoint(-frame.angle, frame.centre.x, frame.centre.y, at.x, at.y)

const cropPlaced = (frame: CropFrame, box: Rect): Rect => {
  if (frame.angle === 0) return box
  const middle = centreOf(box)
  const world = turnPoint(frame.angle, frame.centre.x, frame.centre.y, middle.x, middle.y)
  return { x: world.x - box.width / 2, y: world.y - box.height / 2, width: box.width, height: box.height }
}

const grabCursor = (grab: CropGrab, angle: number): string => grab === "pan" ? canvasCursor.allScroll : resizeCursor(turnHandle(grab, angle))

const corners: ReadonlyArray<Handle> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]

const cropHandleBase = "crop-handle absolute left-0 top-0 max-w-none origin-top-left box-border border-solid border-white [filter:drop-shadow(1px_0_0_rgba(0,0,0,0.6))_drop-shadow(-1px_0_0_rgba(0,0,0,0.6))_drop-shadow(0_1px_0_rgba(0,0,0,0.6))_drop-shadow(0_-1px_0_rgba(0,0,0,0.6))]"

const cropHandleShape: Record<Handle, string> = {
  nw: "w-3.5 h-3.5 [margin:-1.5px_0_0_-1.5px] [border-width:3px_0_0_3px]",
  ne: "w-3.5 h-3.5 [margin:-1.5px_0_0_-12.5px] [border-width:3px_3px_0_0]",
  se: "w-3.5 h-3.5 [margin:-12.5px_0_0_-12.5px] [border-width:0_3px_3px_0]",
  sw: "w-3.5 h-3.5 [margin:-12.5px_0_0_-1.5px] [border-width:0_0_3px_3px]",
  n: "w-[18px] h-[3px] [margin:-1.5px_0_0_-9px] [border-width:0] bg-white",
  s: "w-[18px] h-[3px] [margin:-1.5px_0_0_-9px] [border-width:0] bg-white",
  e: "w-[3px] h-[18px] [margin:-9px_0_0_-1.5px] [border-width:0] bg-white",
  w: "w-[3px] h-[18px] [margin:-9px_0_0_-1.5px] [border-width:0] bg-white",
}

const same = (a: Rect, b: Rect): boolean =>
  Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 && Math.abs(a.width - b.width) < 1e-9 &&
  Math.abs(a.height - b.height) < 1e-9

export interface CropResult {
  readonly id: Id
  readonly box: Rect
  readonly crop: Rect
}

export class Cropper {
  target: ImageElement | null = null
  draft: CropDraft | null = null
  revision = 0
  private grab: { readonly kind: CropGrab; readonly at: Point; readonly start: CropDraft } | null = null
  private readonly root: HTMLDivElement
  private readonly ghost: HTMLImageElement
  private readonly scrim: HTMLDivElement
  private readonly window: HTMLDivElement
  private readonly shown: HTMLImageElement
  private readonly handles: Array<HTMLDivElement>
  private readonly source: AssetSource | null
  private url: string | null = null
  private placed = ""
  private frame: CropFrame = { angle: 0, centre: { x: 0, y: 0 } }
  private readonly turn: HTMLDivElement
  private readonly bar: HTMLDivElement
  private readonly actions: CropActions

  constructor(host: HTMLElement, source: AssetSource | null, actions: CropActions) {
    this.source = source
    this.actions = actions
    this.root = document.createElement("div")
    this.root.className = "stage-crop absolute inset-0 overflow-hidden pointer-events-none"
    this.root.hidden = true
    this.ghost = document.createElement("img")
    this.ghost.className = "crop-ghost absolute left-0 top-0 max-w-none origin-top-left"
    this.ghost.alt = ""
    this.scrim = document.createElement("div")
    this.scrim.className = "crop-scrim absolute left-0 top-0 max-w-none origin-top-left bg-[rgba(0,0,0,0.55)]"
    this.window = document.createElement("div")
    this.window.className = "crop-window absolute left-0 top-0 max-w-none origin-top-left overflow-hidden outline-1 outline-accent"
    this.shown = document.createElement("img")
    this.shown.className = "absolute left-0 top-0 max-w-none origin-top-left"
    this.shown.alt = ""
    this.window.append(this.shown)
    this.handles = corners.map((handle) => {
      const node = document.createElement("div")
      node.className = `${cropHandleBase} crop-handle-${handle} ${cropHandleShape[handle]}`
      return node
    })
    this.turn = document.createElement("div")
    this.turn.className = "crop-turn absolute left-0 top-0 origin-top-left"
    this.turn.append(this.ghost, this.scrim, this.window, ...this.handles)
    this.bar = document.createElement("div")
    this.bar.className = `${pointsBar} bottom-3.5 stage-crop-bar`
    this.bar.setAttribute("role", "toolbar")
    this.bar.setAttribute("aria-label", "Crop")
    this.bar.hidden = true
    const label = document.createElement("span")
    label.className = pointsBarLabel
    label.textContent = "Crop"
    const button = (text: string, icon: IconName | null, solid: boolean, run: () => void) => {
      const node = document.createElement("button")
      node.type = "button"
      node.className = solid ? btn({ size: "small", look: "solid" }) : btn({ size: "small" })
      if (icon !== null) node.append(iconNode(icon))
      node.append(text)
      node.addEventListener("pointerdown", (event) => event.stopPropagation())
      node.addEventListener("click", () => {
        run()
        host.focus({ preventScroll: true })
      })
      return node
    }
    this.bar.append(
      label,
      button("Reset", "rotateBack", false, () => this.reset()),
      button("Cancel", null, false, actions.cancel),
      button("Apply", "check", true, actions.apply)
    )
    this.root.append(this.turn)
    host.append(this.root, this.bar)
  }

  owns(target: EventTarget | null): boolean {
    return target instanceof Node && this.bar.contains(target)
  }

  reset(): void {
    const draft = this.draft
    if (draft === null) return
    this.draft = { box: draft.full, full: draft.full }
    this.revision++
    this.actions.changed()
  }

  get open(): boolean {
    return this.target !== null
  }

  get dragging(): boolean {
    return this.grab !== null
  }

  start(element: ImageElement): void {
    this.close()
    this.target = element
    const box = { x: element.x, y: element.y, width: element.width, height: element.height }
    this.frame = { angle: element.rotation ?? 0, centre: centreOf(box) }
    this.draft = { box, full: fullRect(box, element.crop) }
    this.root.hidden = false
    this.bar.hidden = false
    this.revision++
    const asset = element.assetId
    const source = this.source
    if (asset === null || source === null) return
    source.fork(source.load(asset).pipe(
      Effect.tap((loaded) =>
        Effect.sync(() => {
          if (loaded === null || this.target !== element) return
          this.url = URL.createObjectURL(new Blob([loaded.bytes], { type: loaded.type }))
          this.ghost.src = this.url
          this.shown.src = this.url
        })
      ),
      Effect.ignore
    ))
  }

  grabAt(view: View, x: number, y: number): CropGrab | null {
    if (this.draft === null) return null
    const local = cropLocal(this.frame, { x: x / view.zoom + view.x, y: y / view.zoom + view.y })
    return grabAt(this.draft.box, view, (local.x - view.x) * view.zoom, (local.y - view.y) * view.zoom)
  }

  cursorAt(view: View, x: number, y: number): string {
    const grab = this.grabAt(view, x, y)
    return grab === null ? "" : grabCursor(grab, this.frame.angle)
  }

  begin(kind: CropGrab, at: Point): void {
    if (this.draft === null) return
    this.grab = { kind, at: cropLocal(this.frame, at), start: this.draft }
  }

  drag(world: Point): void {
    const grab = this.grab
    if (grab === null) return
    const at = cropLocal(this.frame, world)
    const dx = at.x - grab.at.x
    const dy = at.y - grab.at.y
    this.draft = grab.kind === "pan" ? panCrop(grab.start, dx, dy) : resizeCrop(grab.start, grab.kind, dx, dy)
    this.revision++
  }

  release(): void {
    this.grab = null
  }

  abortDrag(): void {
    const grab = this.grab
    if (grab === null) return
    this.draft = grab.start
    this.grab = null
    this.revision++
  }

  finish(): CropResult | null {
    const target = this.target
    const draft = this.draft
    this.close()
    if (target === null || draft === null) return null
    const crop = cropOf(draft)
    const box = { x: target.x, y: target.y, width: target.width, height: target.height }
    const placed = cropPlaced(this.frame, draft.box)
    if (same(box, placed) && same(crop, target.crop)) return null
    return { id: target.id, box: placed, crop }
  }

  close(): void {
    if (this.target === null) return
    this.target = null
    this.draft = null
    this.grab = null
    this.root.hidden = true
    this.bar.hidden = true
    this.ghost.removeAttribute("src")
    this.shown.removeAttribute("src")
    if (this.url !== null) URL.revokeObjectURL(this.url)
    this.url = null
    this.placed = ""
    this.revision++
  }

  render(view: View): void {
    const draft = this.draft
    if (draft === null) return
    const key = `${this.revision}|${view.x}|${view.y}|${view.zoom}`
    if (key === this.placed) return
    this.placed = key
    const z = view.zoom
    const { box, full } = draft
    const { angle, centre } = this.frame
    const cx = (centre.x - view.x) * z
    const cy = (centre.y - view.y) * z
    this.turn.style.transform = angle === 0 ? "" : `translate(${cx}px, ${cy}px) rotate(${angle}deg) translate(${-cx}px, ${-cy}px)`
    const bx = (box.x - view.x) * z
    const by = (box.y - view.y) * z
    const bw = box.width * z
    const bh = box.height * z
    const fx = (full.x - view.x) * z
    const fy = (full.y - view.y) * z
    place(this.ghost, fx, fy, full.width * z, full.height * z)
    place(this.scrim, fx, fy, full.width * z, full.height * z)
    place(this.window, bx, by, bw, bh)
    place(this.shown, fx - bx, fy - by, full.width * z, full.height * z)
    for (let i = 0; i < corners.length; i++) {
      const h = corners[i]!
      const x = h.includes("w") ? bx : h.includes("e") ? bx + bw : bx + bw / 2
      const y = h.includes("n") ? by : h.includes("s") ? by + bh : by + bh / 2
      this.handles[i]!.style.transform = `translate(${x}px, ${y}px)`
    }
  }

  remove(): void {
    this.close()
    this.root.remove()
    this.bar.remove()
  }
}

const place = (node: HTMLElement, x: number, y: number, width: number, height: number): void => {
  node.style.transform = `translate(${x}px, ${y}px)`
  node.style.width = `${width}px`
  node.style.height = `${height}px`
}
