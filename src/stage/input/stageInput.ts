import { addElements, removeElements, setCanvas, setFields } from "../../engine/edits.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { pointBlock } from "../../engine/points.ts"
import type { GestureId, GestureSample } from "../../engine/session.ts"
import { frameAround } from "../../domain/bounds.ts"
import { bindableByDefault, type CanvasFrame, type Id, type Point, type Rect, type Tool, type View } from "../../domain/model.ts"
import { focusQuietly } from "../../ui/focus.ts"
import { editProblemText } from "../../ui/text.ts"
import { doublePress, edgePan, type PressMark, wheelPixels, wheelZoomFactor } from "../camera/camera.ts"
import { canvasCursor, resizeCursor, type Side, turnCursor } from "../cursors/cursors.ts"
import type { FrameLabel } from "../overlays/frameLabel.ts"
import type { Overlay } from "../overlays/overlay.ts"
import type { PointChip } from "../points/pointChip.ts"
import { pickPart, type PointKey, pointKey, type PointPress, pressPoints, routedKey, touchRadius } from "../points/pointInput.ts"
import type { Cropper } from "../tools/cropper.ts"
import type { PenBar } from "../tools/penBar.ts"
import { measureText, newTextSize, pinnedSpot, type TextEditor, type TextResult } from "../tools/textEditor.ts"
import { toWorld } from "../../domain/rotation.ts"
import { contentStyle, type Tools, uniqueName } from "../tools/tools.ts"
import { textSpot } from "./clipboard.ts"

export type StageEvent =
  | { readonly kind: "notice"; readonly text: string }
  | { readonly kind: "place-image"; readonly rect: Rect | null; readonly at: Point }
  | { readonly kind: "context-menu"; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly target: Id | null }

export interface Pointer {
  readonly id: number
  readonly kind: "gesture" | "pan" | "tool" | "crop" | "pending" | "canvas"
  gesture: GestureId | null
  after: (() => void) | null
  pending: { readonly press: Extract<PointPress, { kind: "start" }>; readonly x: number; readonly y: number } | null
  sample: GestureSample | null
  released: boolean
  shown: boolean
  lastX: number
  lastY: number
  shift: boolean
  alt: boolean
  mod: boolean
  narrow: Id | null
  toggle: Id | null
  clearOnClick: boolean
  viewKey: string
}

const pointerOf = (event: PointerEvent, kind: Pointer["kind"], gesture: GestureId | null): Pointer => ({
  id: event.pointerId,
  kind,
  gesture,
  after: null,
  pending: null,
  sample: null,
  released: false,
  shown: false,
  lastX: event.clientX,
  lastY: event.clientY,
  shift: event.shiftKey,
  alt: event.altKey,
  mod: event.metaKey || event.ctrlKey,
  narrow: null,
  toggle: null,
  clearOnClick: false,
  viewKey: ""
})

export const viewKeyOf = (view: View): string => `${view.x}|${view.y}|${view.zoom}`

const canvasBand = 8
const canvasCorner = 20

const pastedTextWidth = 640

const editable = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"].includes(target.type)
  }
  return false
}

const keyOf = (event: KeyboardEvent): PointKey => ({
  key: event.key,
  shift: event.shiftKey,
  mod: event.metaKey || event.ctrlKey,
  alt: event.altKey
})

const plainInputs = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"])

const typing = (element: HTMLElement): boolean =>
  element.localName === "textarea" || element.localName === "select" || element.isContentEditable ||
  (element instanceof HTMLInputElement && !plainInputs.has(element.type))

const routable = (target: EventTarget | null): boolean => {
  const element = target instanceof HTMLElement ? target : null
  if (element !== null && typing(element)) return false
  if (element?.closest('[role="menu"], dialog, [aria-modal="true"]')) return false
  if (document.querySelector("dialog[open]") !== null) return false
  for (const menu of document.querySelectorAll<HTMLElement>('[role="menu"]')) {
    if (!menu.hidden && !menu.hasAttribute("data-closed") && menu.getClientRects().length > 0) return false
  }
  return true
}

export interface InputParts {
  readonly engine: EngineCore
  readonly host: HTMLElement
  readonly canvas: HTMLCanvasElement
  readonly tools: Tools
  readonly textEditor: TextEditor
  readonly cropper: Cropper
  readonly chip: PointChip
  readonly frameLabel: FrameLabel
  readonly penBar: PenBar
  readonly overlay: Overlay
  readonly stats: { lastInputAt: number; releaseAt: number }
  readonly onEvent: (event: StageEvent) => void
  readonly onPointer: ((at: Point | null) => void) | null
}

export interface InputStage {
  readonly wake: () => void
  readonly closed: () => boolean
  readonly width: () => number
  readonly height: () => number
  readonly planLayers: () => void
  readonly finishRelease: (pointer: Pointer) => void
  readonly dirtyOverlay: () => void
  readonly moveView: (view: View) => void
  readonly zoomAround: (next: number, sx: number, sy: number) => void
}

export class StageInput {
  pointer: Pointer | null = null
  hoverPoint: { x: number; y: number } | null = null
  deferred: { down: PointerEvent; up: PointerEvent | null } | null = null
  spaceHeld = false
  touchy = false
  canvasDrag: { readonly side: Side; readonly start: CanvasFrame; readonly at: Point; readonly held: Rect | null; readonly key: string } | null = null
  framePreview: CanvasFrame | null = null
  private client: { x: number; y: number } | null = null
  private rect: DOMRect | null = null
  private overStage = false
  private lastDown: PressMark | null = null
  private deferTimer: ReturnType<typeof setTimeout> | null = null
  private canvasDrags = 0
  private pointSession = 0
  private readonly stage: InputStage
  private readonly engine: EngineCore
  private readonly host: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly tools: Tools
  private readonly textEditor: TextEditor
  private readonly cropper: Cropper
  private readonly chip: PointChip
  private readonly frameLabel: FrameLabel
  private readonly penBar: PenBar
  private readonly overlay: Overlay
  private readonly stats: { lastInputAt: number; releaseAt: number }
  private readonly onEvent: (event: StageEvent) => void
  private readonly onPointer: ((at: Point | null) => void) | null

  constructor(parts: InputParts, stage: InputStage) {
    this.stage = stage
    this.engine = parts.engine
    this.host = parts.host
    this.canvas = parts.canvas
    this.tools = parts.tools
    this.textEditor = parts.textEditor
    this.cropper = parts.cropper
    this.chip = parts.chip
    this.frameLabel = parts.frameLabel
    this.penBar = parts.penBar
    this.overlay = parts.overlay
    this.stats = parts.stats
    this.onEvent = parts.onEvent
    this.onPointer = parts.onPointer
  }

  pointerEnter(): void {
    this.rect = null
    this.overStage = true
  }

  forgetRect(): void {
    this.rect = null
  }

  private stageRect(): DOMRect {
    this.rect ??= this.canvas.getBoundingClientRect()
    return this.rect
  }

  pointerLeave(): void {
    this.overStage = false
    this.hoverPoint = null
    this.client = null
    this.onPointer?.(null)
    if (this.pointer === null) this.engine.hover(null)
  }

  lostCapture(event: PointerEvent): void {
    const pointer = this.pointer
    if (pointer !== null && pointer.id === event.pointerId && !pointer.released) this.pointerCancel()
  }

  followCamera(view: View): void {
    const client = this.client
    if (client === null) return
    const at = { x: view.x + client.x / view.zoom, y: view.y + client.y / view.zoom }
    this.onPointer?.(at)
    if (this.pointer === null && this.deferred === null) {
      if (this.tools.creating) this.tools.follow(at)
      else this.hoverPoint = at
      this.stage.wake()
    }
  }

  private worldAt(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.stageRect()
    const view = this.engine.camera
    return { x: view.x + (event.clientX - rect.left) / view.zoom, y: view.y + (event.clientY - rect.top) / view.zoom }
  }

  private sampleOf(event: PointerEvent): GestureSample {
    const point = this.worldAt(event)
    return { x: point.x, y: point.y, shift: event.shiftKey, alt: event.altKey, mod: event.metaKey || event.ctrlKey }
  }

  private flushDeferred(): void {
    this.stage.wake()
    const deferred = this.deferred
    this.deferred = null
    if (deferred === null || this.stage.closed()) return
    this.pointerDown(deferred.down)
    if (deferred.up !== null) this.pointerUp(deferred.up)
  }

  spaceKey(event: KeyboardEvent, down: boolean): void {
    if (this.deferred !== null) this.flushDeferred()
    if (event.key === "Shift" || event.key === "Alt" || event.key === "Control" || event.key === "Meta") {
      this.liveModifiers(event)
      return
    }
    if (event.code !== "Space") return
    if (down && this.host.inert) return
    if (!down) {
      if (this.spaceHeld) {
        event.preventDefault()
        this.releaseSpace()
      }
      return
    }
    if (editable(event.target) || this.textEditor.open) return
    if (!this.overStage && document.activeElement !== this.host) return
    if (document.querySelector("dialog[open]") !== null) return
    event.preventDefault()
    if (this.spaceHeld) return
    this.spaceHeld = true
    this.host.classList.add("space")
  }

  private liveModifiers(event: KeyboardEvent): void {
    const mods = { shift: event.shiftKey, alt: event.altKey, mod: event.metaKey || event.ctrlKey }
    const pointer = this.pointer
    if (this.tools.tool === "path") this.tools.modifiers(mods)
    if (pointer === null || pointer.kind === "pan" || pointer.kind === "pending" || pointer.kind === "crop" || pointer.kind === "canvas") {
      this.stage.wake()
      return
    }
    if (pointer.shift === mods.shift && pointer.alt === mods.alt && pointer.mod === mods.mod) return
    pointer.shift = mods.shift
    pointer.alt = mods.alt
    pointer.mod = mods.mod
    if (pointer.kind === "tool") {
      if (this.tools.tool !== "path") this.tools.move(this.worldAt({ clientX: pointer.lastX, clientY: pointer.lastY }), mods.shift, mods.alt, mods.mod)
    } else if (!pointer.released) pointer.sample = this.sampleAt(pointer)
    this.stage.wake()
  }

  releaseSpace(): void {
    if (!this.spaceHeld) return
    this.spaceHeld = false
    this.host.classList.remove("space")
  }

  private pressContext(): string {
    const points = this.engine.session.points
    return `${this.tools.tool}|${points.active ? points.session : 0}|${this.tools.drafts}`
  }

  private doubleOf(event: PointerEvent): boolean {
    const next = { time: event.timeStamp, x: event.clientX, y: event.clientY, context: this.pressContext() }
    const double = doublePress(this.lastDown, next)
    this.lastDown = double ? null : next
    return double
  }

  private capture(pointerId: number): void {
    try {
      this.host.setPointerCapture(pointerId)
    } catch {
      return
    }
  }

  pointerDown(event: PointerEvent): void {
    this.rect = null
    this.settle()
    if (this.pointer !== null || this.deferred !== null) return
    if (
      event.target === this.textEditor.node || event.target === this.frameLabel.node || this.chip.owns(event.target) ||
      this.penBar.owns(event.target) || this.cropper.owns(event.target)
    ) return
    const selected = document.getSelection()
    if (selected !== null && selected.rangeCount > 0 && !selected.isCollapsed) selected.removeAllRanges()
    const active = document.activeElement
    if (active !== null && active !== this.host && !this.host.contains(active) && editable(active)) {
      ;(active as HTMLElement).blur()
      focusQuietly(this.host)
      this.deferred = { down: event, up: null }
      if (this.deferTimer !== null) clearTimeout(this.deferTimer)
      this.deferTimer = setTimeout(() => {
        this.deferTimer = null
        this.flushDeferred()
      }, 16)
      return
    }
    focusQuietly(this.host)
    const engine = this.engine
    const at = this.worldAt(event)
    const tools = this.tools
    this.touchy = event.pointerType !== "mouse"
    const double = event.button === 0 && this.doubleOf(event)
    if (event.button === 1 || (event.button === 0 && (this.spaceHeld || tools.tool === "hand"))) {
      this.host.classList.add("panning")
      this.capture(event.pointerId)
      this.pointer = pointerOf(event, "pan", null)
      return
    }
    if (event.button !== 0) return
    if (this.cropper.open) {
      const rect = this.host.getBoundingClientRect()
      const grab = this.cropper.grabAt(engine.camera, event.clientX - rect.left, event.clientY - rect.top)
      if (grab === null) {
        this.finishCrop()
        return
      }
      this.cropper.begin(grab, at)
      this.capture(event.pointerId)
      this.pointer = pointerOf(event, "crop", null)
      return
    }
    if (tools.creating) {
      if (engine.mode() !== "ready") return
      tools.touch = this.touchy
      if (tools.down(at, event.shiftKey, event.altKey, double, event.metaKey || event.ctrlKey)) {
        this.capture(event.pointerId)
        this.pointer = pointerOf(event, "tool", null)
      } else if (tools.tool === "path") event.preventDefault()
      return
    }
    if (engine.session.points.active) {
      engine.cancelFit()
      this.chip.clearHint()
      const press = pressPoints(engine, { at, touch: this.touchy, density: this.overlay.pointsDensity, shift: event.shiftKey, alt: event.altKey, double })
      if (press.kind === "done") {
        event.preventDefault()
        return
      }
      if (press.kind === "pass" && this.lastDown !== null && !engine.session.points.active) {
        this.lastDown = { ...this.lastDown, context: this.pressContext() }
      }
      if (press.kind === "click") {
        press.before()
        return
      }
      if (press.kind === "start") {
        event.preventDefault()
        if (this.touchy && press.candidate !== null) {
          engine.hoverPart(press.intent.kind === "anchors" ? { kind: "anchor", node: press.intent.node } : null)
          this.capture(event.pointerId)
          const pointer = pointerOf(event, "pending", null)
          pointer.pending = { press, x: event.clientX, y: event.clientY }
          this.pointer = pointer
          return
        }
        this.startPoints(event, press)
        return
      }
    }
    const handle = engine.pickHandle(at)
    const turn = handle === null ? engine.pickTurn(at) : null
    const edge = handle === null && turn === null ? this.canvasEdgeAt(at) : null
    if (edge !== null) {
      this.startCanvasDrag(event, edge, at)
      return
    }
    const pointer = pointerOf(event, "gesture", null)
    let started: ReturnType<EngineCore["startGesture"]> | null = null
    const hit = engine.pickAt(at, 4 / engine.camera.zoom)
    if (double && hit !== null && !event.shiftKey && this.editShape(hit)) {
      event.preventDefault()
      return
    }
    if (handle !== null) started = engine.startGesture({ kind: "resize", at, handle })
    else if (turn !== null) started = engine.startGesture({ kind: "rotate", at })
    else {
      const selection = engine.session.selection
      if (hit !== null) {
        const selected = selection.membership.has(hit)
        if (event.shiftKey) {
          if (selected) pointer.toggle = hit
          else engine.select({ kind: "toggle", id: hit })
        } else if (!selected) engine.select({ kind: "set", ids: [hit] })
        else if (selection.size > 1) pointer.narrow = hit
        this.stage.planLayers()
        started = engine.startGesture({ kind: "move", at })
      } else {
        const box = engine.view().selection.box
        const inside = box !== null && at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height
        if (!event.shiftKey && inside && selection.size > 0 && engine.mode() === "ready" && !engine.view().selection.locked) {
          pointer.clearOnClick = true
          this.stage.planLayers()
          started = engine.startGesture({ kind: "move", at })
        } else {
          if (!event.shiftKey) engine.select({ kind: "none" })
          started = engine.startGesture({ kind: "marquee", at })
        }
      }
    }
    if (started === null || started.kind !== "started") {
      if (pointer.toggle !== null) engine.select({ kind: "toggle", id: pointer.toggle })
      return
    }
    this.capture(event.pointerId)
    pointer.gesture = started.id
    pointer.viewKey = viewKeyOf(engine.camera)
    if (engine.session.gesture?.intent.kind === "move") this.host.style.cursor = canvasCursor.allScroll
    const turning = engine.session.gesture?.turn ?? null
    if (turning !== null) this.host.style.cursor = turnCursor(at.x - turning.pivot.x, at.y - turning.pivot.y)
    this.pointer = pointer
  }

  private startPoints(event: { readonly pointerId: number; readonly clientX: number; readonly clientY: number; readonly shiftKey: boolean; readonly altKey: boolean; readonly metaKey: boolean; readonly ctrlKey: boolean }, press: Extract<PointPress, { kind: "start" }>): void {
    const engine = this.engine
    press.before()
    const started = engine.startGesture(press.intent)
    if (started.kind !== "started") {
      press.after?.()
      return
    }
    this.capture(event.pointerId)
    const pointer = pointerOf(event as PointerEvent, "gesture", started.id)
    pointer.after = press.after
    pointer.viewKey = viewKeyOf(engine.camera)
    this.pointer = pointer
    const kind = press.intent.kind
    if (kind === "anchors" || kind === "handle" || kind === "bend") this.host.classList.add("grabbing")
  }

  private movePending(pointer: Pointer, event: PointerEvent): void {
    const pending = pointer.pending
    if (pending === null) return
    if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 3) return
    const candidate = pending.press.candidate
    const view = this.engine.camera
    const at = this.worldAt(event)
    this.pointer = null
    if (candidate === null || Math.hypot(candidate.x - at.x, candidate.y - at.y) * view.zoom > touchRadius) {
      this.engine.hoverPart(null)
      return
    }
    this.startPoints(event, pending.press)
    const next = this.pointer as Pointer | null
    if (next !== null) next.sample = this.sampleOf(event)
  }

  settle(): void {
    const pointer = this.pointer
    if (pointer !== null && pointer.kind === "gesture" && pointer.released) this.stage.finishRelease(pointer)
  }

  pasteText(text: string, at: Point | null): boolean {
    const engine = this.engine
    const clean = text.replace(/\r\n?/g, "\n")
    if (engine.mode() !== "ready" || clean.trim() === "") return false
    const loose = measureText(clean, newTextSize, null)
    const size = loose.width > pastedTextWidth ? measureText(clean, newTextSize, pastedTextWidth) : loose
    const spot = textSpot(size, at, engine.camera, this.stage.width(), this.stage.height())
    engine.run(addElements([{
      type: "text",
      name: uniqueName(engine, "text"),
      locked: false,
      visible: true,
      x: spot.x,
      y: spot.y,
      width: size.width,
      height: size.height,
      text: clean,
      fontSize: newTextSize,
      fill: contentStyle.text,
      bindable: bindableByDefault.text
    }], "Paste text"))
    this.stage.wake()
    return true
  }

  editShape(id: Id): boolean {
    this.stage.wake()
    const engine = this.engine
    if (engine.mode() !== "ready") return false
    const element = engine.document.byId.get(id)
    if (element === undefined || (element.locked && element.type !== "path")) return false
    if (element.type === "text") {
      engine.select({ kind: "set", ids: [id] })
      this.stage.planLayers()
      this.textEditor.start({
        id,
        x: element.x,
        y: element.y,
        width: element.width,
        fontSize: element.fontSize,
        text: element.text,
        fill: element.fill,
        ...(element.rotation === undefined ? {} : { turn: { angle: element.rotation, pin: toWorld(element, element.x, element.y) } })
      }, engine.camera, true)
      return true
    }
    if (element.type === "path") {
      const blocked = pointBlock(element)
      if (blocked !== null) {
        this.onEvent({ kind: "notice", text: editProblemText[blocked] })
        return true
      }
      const entered = engine.enterPoints(id).kind === "entered"
      this.stage.dirtyOverlay()
      return entered
    }
    if (element.type === "image") {
      if (this.pointer !== null) return false
      engine.select({ kind: "set", ids: [id] })
      this.stage.planLayers()
      engine.exitPoints()
      this.cropper.start(element)
      focusQuietly(this.host)
      this.host.style.cursor = ""
      this.stage.dirtyOverlay()
      return true
    }
    return false
  }

  private cropKey(event: KeyboardEvent): boolean {
    if (event.key === "Escape") {
      this.cancelCrop()
      return true
    }
    if (event.key === "Enter") {
      if (this.pointer?.kind === "crop") this.pointer = null
      this.finishCrop()
      return true
    }
    return event.key.startsWith("Arrow") || event.key === "Delete" || event.key === "Backspace"
  }

  cancelCrop(): void {
    if (this.pointer?.kind === "crop") this.pointer = null
    this.cropper.close()
    this.stage.dirtyOverlay()
  }

  finishCrop(): void {
    const result = this.cropper.finish()
    this.stage.dirtyOverlay()
    if (result === null || !this.engine.document.byId.has(result.id)) return
    this.engine.run(setFields([result.id], { ...result.box, crop: result.crop }, { label: "Crop" }))
  }

  textDone(result: TextResult | null): void {
    this.stage.dirtyOverlay()
    if (result === null) return
    const engine = this.engine
    const target = result.target
    if (target.id === null) {
      if (result.text === "") return
      engine.run(addElements([{
        type: "text",
        name: uniqueName(engine, "text"),
        locked: false,
        visible: true,
        x: target.x,
        y: result.y,
        width: result.width,
        height: result.height,
        text: result.text,
        fontSize: target.fontSize,
        fill: target.fill,
        bindable: bindableByDefault.text
      }], "Add text"))
      return
    }
    if (!engine.document.byId.has(target.id)) return
    if (result.text === "") {
      engine.run(removeElements([target.id]))
      return
    }
    const element = engine.document.byId.get(target.id)!
    const height = element.type === "text" ? Math.max(result.height, element.fontSize) : result.height
    const spot = target.turn === undefined ? { x: target.x, y: result.y } : pinnedSpot(target.turn, result.width, height)
    engine.run(setFields([target.id], { text: result.text, height, width: result.width, x: spot.x, y: spot.y }, { label: "Edit text" }))
  }

  private markAt(at: Point, touch: boolean): void {
    const engine = this.engine
    const found = pickPart(engine, { at, touch, density: this.overlay.pointsDensity })
    if (found.kind !== "part") return
    const part = found.part
    const marks = engine.session.points.marks
    if (part.kind === "anchor") {
      if (!marks.anchors.includes(part.node)) engine.selectPoints({ kind: "anchor", node: part.node, toggle: false })
    } else if (part.kind === "segment") {
      if (!marks.segments.includes(part.segment)) engine.selectPoints({ kind: "segment", segment: part.segment, toggle: false })
    } else engine.selectPoints({ kind: "focus", focus: { kind: "handle", node: part.node, side: part.side } })
  }

  contextMenu(event: MouseEvent): void {
    event.preventDefault()
    if (this.pointer !== null || this.tools.drafting) return
    const engine = this.engine
    const at = this.worldAt(event)
    const hit = engine.pickAt(at, 4 / engine.camera.zoom)
    const editor = engine.session.points
    if (editor.active) {
      engine.cancelFit()
      this.markAt(at, event instanceof PointerEvent && event.pointerType !== "mouse")
      const rect = this.host.getBoundingClientRect()
      this.onEvent({
        kind: "context-menu",
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        target: editor.target
      })
      return
    }
    if (hit !== null && !engine.session.selection.membership.has(hit)) engine.select({ kind: "set", ids: [hit] })
    if (hit === null) {
      const box = engine.view().selection.box
      const inside = box !== null && at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height
      if (!inside) engine.select({ kind: "none" })
    }
    const rect = this.host.getBoundingClientRect()
    this.onEvent({
      kind: "context-menu",
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      target: hit
    })
  }

  pointerMove(event: PointerEvent): void {
    const pointer = this.pointer
    this.stats.lastInputAt = event.timeStamp
    const at = this.worldAt(event)
    const rect = this.stageRect()
    this.client = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    this.onPointer?.(at)
    if (pointer === null) {
      if (this.deferred !== null) return
      if (this.tools.creating) this.tools.move(at, event.shiftKey, event.altKey, event.metaKey || event.ctrlKey)
      else this.hoverPoint = at
      return
    }
    if (pointer.id !== event.pointerId) return
    if (pointer.kind === "pending") {
      this.movePending(pointer, event)
      return
    }
    if (pointer.kind === "gesture" && (pointer.released || (event.pointerType === "mouse" && event.buttons === 0))) {
      pointer.released = true
      this.hoverPoint = at
      return
    }
    if (pointer.kind === "pan") {
      const view = this.engine.camera
      const dx = event.clientX - pointer.lastX
      const dy = event.clientY - pointer.lastY
      pointer.lastX = event.clientX
      pointer.lastY = event.clientY
      this.stage.moveView({ x: view.x - dx / view.zoom, y: view.y - dy / view.zoom, zoom: view.zoom })
      return
    }
    pointer.lastX = event.clientX
    pointer.lastY = event.clientY
    pointer.shift = event.shiftKey
    pointer.alt = event.altKey
    pointer.mod = event.metaKey || event.ctrlKey
    if (pointer.kind === "tool") {
      this.tools.move(at, event.shiftKey, event.altKey, pointer.mod)
      return
    }
    if (pointer.kind === "crop") {
      this.cropper.drag(at)
      return
    }
    if (pointer.kind === "canvas") {
      this.dragCanvas(at)
      return
    }
    pointer.sample = this.sampleOf(event)
    pointer.viewKey = viewKeyOf(this.engine.camera)
  }

  pointerUp(event: PointerEvent): void {
    if (this.deferred !== null) {
      this.deferred.up = event
      return
    }
    const pointer = this.pointer
    if (pointer === null || pointer.id !== event.pointerId) return
    this.stats.releaseAt = event.timeStamp
    if (this.host.classList.contains("grabbing")) {
      this.host.classList.remove("grabbing")
      this.hoverPoint = this.worldAt(event)
    }
    if (pointer.kind === "pan") {
      this.host.classList.remove("panning")
      this.pointer = null
      return
    }
    if (pointer.kind === "pending") {
      this.pointer = null
      pointer.pending?.press.before()
      pointer.pending?.press.after?.()
      return
    }
    if (pointer.kind === "crop") {
      this.pointer = null
      this.cropper.drag(this.worldAt(event))
      this.cropper.release()
      return
    }
    if (pointer.kind === "canvas") {
      this.pointer = null
      this.finishCanvasDrag(this.worldAt(event))
      this.hoverPoint = this.worldAt(event)
      return
    }
    if (pointer.kind === "tool") {
      this.pointer = null
      this.tools.move(this.worldAt(event), event.shiftKey, event.altKey, event.metaKey || event.ctrlKey)
      this.tools.up()
      return
    }
    pointer.sample = this.sampleOf(event)
    pointer.released = true
  }

  pointerCancel(): void {
    const pointer = this.pointer
    if (pointer === null) return
    if (pointer.gesture !== null) this.engine.cancelGesture(pointer.gesture)
    if (pointer.kind === "tool") this.tools.cancel()
    if (pointer.kind === "crop") this.cropper.abortDrag()
    if (pointer.kind === "canvas") this.abortCanvasDrag()
    this.host.classList.remove("panning", "grabbing")
    this.pointer = null
  }

  canvasEdgeAt(at: Point): Side | null {
    const engine = this.engine
    if (
      this.tools.tool !== "select" || this.spaceHeld || engine.mode() !== "ready" || engine.session.points.active ||
      this.cropper.open || this.textEditor.open
    ) return null
    const frame = engine.document.canvas
    const zoom = engine.camera.zoom
    const band = canvasBand / zoom
    const x0 = frame.x
    const y0 = frame.y
    const x1 = frame.x + frame.width
    const y1 = frame.y + frame.height
    if (at.x < x0 - band || at.x > x1 + band || at.y < y0 - band || at.y > y1 + band) return null
    if (at.x > x0 && at.x < x1 && at.y > y0 && at.y < y1) return null
    const reachX = Math.min(canvasCorner / zoom, frame.width / 3)
    const reachY = Math.min(canvasCorner / zoom, frame.height / 3)
    const across = at.y <= y0 || at.y >= y1
    const along = at.x <= x0 || at.x >= x1
    const west = at.x <= x0 || (across && at.x < x0 + reachX)
    const east = at.x >= x1 || (across && at.x > x1 - reachX)
    const north = at.y <= y0 || (along && at.y < y0 + reachY)
    const south = at.y >= y1 || (along && at.y > y1 - reachY)
    const v = north ? "n" : south ? "s" : ""
    const h = west ? "w" : east ? "e" : ""
    const side = `${v}${h}`
    return side === "" ? null : side as Side
  }

  private startCanvasDrag(event: PointerEvent, side: Side, at: Point): void {
    const engine = this.engine
    const start = engine.document.canvas
    engine.hover(null)
    this.canvasDrag = { side, start, at, held: engine.indexes.heldBox(start), key: `canvas-drag-${++this.canvasDrags}` }
    this.capture(event.pointerId)
    this.pointer = pointerOf(event, "canvas", null)
    this.host.style.cursor = resizeCursor(side)
    this.stage.dirtyOverlay()
    this.stage.wake()
  }

  private dragCanvas(at: Point): void {
    const drag = this.canvasDrag
    if (drag === null) return
    const start = drag.start
    const dx = Math.round(at.x - drag.at.x)
    const dy = Math.round(at.y - drag.at.y)
    let x0 = start.x
    let y0 = start.y
    let x1 = start.x + start.width
    let y1 = start.y + start.height
    if (drag.side.includes("w")) x0 = Math.min(x0 + dx, x1 - 1)
    if (drag.side.includes("e")) x1 = Math.max(x1 + dx, x0 + 1)
    if (drag.side.includes("n")) y0 = Math.min(y0 + dy, y1 - 1)
    if (drag.side.includes("s")) y1 = Math.max(y1 + dy, y0 + 1)
    this.framePreview = { ...frameAround({ ...start, x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, drag.held), color: start.color }
    this.stage.wake()
  }

  private finishCanvasDrag(at: Point): void {
    const drag = this.canvasDrag
    if (drag === null) return
    this.dragCanvas(at)
    const frame = this.framePreview
    this.canvasDrag = null
    this.framePreview = null
    if (frame !== null) this.engine.run(setCanvas(frame, { coalesce: drag.key, held: drag.held }))
    this.stage.dirtyOverlay()
    this.stage.wake()
  }

  private abortCanvasDrag(): void {
    if (this.canvasDrag === null) return
    this.canvasDrag = null
    this.framePreview = null
    this.stage.dirtyOverlay()
    this.stage.wake()
  }

  wheel(event: WheelEvent): void {
    this.rect = null
    event.preventDefault()
    const view = this.engine.camera
    const dx = wheelPixels(event.deltaX, event.deltaMode, this.stage.width())
    const dy = wheelPixels(event.deltaY, event.deltaMode, this.stage.height())
    if (event.ctrlKey || event.metaKey) {
      const rect = this.stageRect()
      this.stage.zoomAround(view.zoom * wheelZoomFactor(dy), event.clientX - rect.left, event.clientY - rect.top)
      return
    }
    const sx = event.shiftKey && dx === 0 ? dy : dx
    const sy = event.shiftKey && dx === 0 ? 0 : dy
    this.stage.moveView({ x: view.x + sx / view.zoom, y: view.y + sy / view.zoom, zoom: view.zoom })
  }

  keyDown(event: KeyboardEvent): void {
    const engine = this.engine
    if (event.target !== this.host) return
    this.settle()
    if (this.tools.key(event.key, event.shiftKey, event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      if (this.pointer?.kind === "tool" && !this.tools.pressing && this.tools.tool === "path") this.pointer = null
      return
    }
    if (this.cropper.open && this.cropKey(event)) {
      event.preventDefault()
      return
    }
    if (event.key === "Escape" && this.pointer !== null) {
      if (this.pointer.gesture !== null) engine.cancelGesture(this.pointer.gesture)
      if (this.pointer.kind === "tool") this.tools.cancel()
      if (this.pointer.kind === "canvas") this.abortCanvasDrag()
      this.host.classList.remove("panning")
      this.pointer = null
      event.preventDefault()
      return
    }
    if (engine.session.points.active) {
      const key = keyOf(event)
      if (this.pointer !== null) {
        if (routedKey(key)) event.preventDefault()
        return
      }
      if (this.pointKeys(key)) {
        event.preventDefault()
        return
      }
      if (event.key === "Tab") return
    }
    if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && this.pointer === null && !this.tools.creating) {
      const selection = engine.session.selection
      if (selection.size === 1 && selection.primary !== null && this.editShape(selection.primary)) event.preventDefault()
    }
  }

  private pointKeys(key: PointKey): boolean {
    const outcome = pointKey(this.engine, key)
    if (outcome.kind === "hint") this.chip.showHint(outcome.text, () => this.stage.wake())
    if (outcome.kind === "ignored") return false
    if (outcome.kind === "handled") this.chip.clearHint()
    this.stage.dirtyOverlay()
    this.stage.wake()
    return true
  }

  showPointHint(text: string): void {
    if (!this.engine.session.points.active) return
    this.chip.showHint(text, () => this.stage.wake())
    this.stage.wake()
  }

  claimPoints(): void {
    const points = this.engine.session.points
    const session = points.active ? points.session : 0
    if (session === this.pointSession) return
    this.pointSession = session
    if (session === 0) return
    const active = document.activeElement
    if (active === null || active === document.body || (active instanceof HTMLButtonElement && routable(active))) focusQuietly(this.host)
  }

  routeKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.target === this.host || this.host.inert) return
    if (!this.engine.session.points.active) return
    const key = keyOf(event)
    if (!routedKey(key) || !routable(event.target)) return
    this.settle()
    if (this.pointer !== null || this.pointKeys(key)) event.preventDefault()
  }

  setTool(tool: Tool): void {
    this.stage.wake()
    if (tool !== "select" && this.cropper.open) {
      if (this.pointer?.kind === "crop") this.pointer = null
      this.finishCrop()
    }
    if (this.pointer?.kind === "tool") this.pointer = null
    if (tool !== this.tools.tool) this.engine.exitPoints()
    this.tools.set(tool)
    if (tool !== "select") this.engine.hover(null)
  }

  dropDraft(): void {
    this.stage.wake()
    if (this.pointer?.kind === "tool") this.pointer = null
    this.tools.discard()
  }

  continueEnd(): { readonly id: Id; readonly node: number } | null {
    const editor = this.engine.session.points
    const topo = editor.topo
    const anchors = editor.marks.anchors
    if (!editor.active || topo === null || editor.target === null || anchors.length !== 1) return null
    const node = anchors[0]!
    return topo.isEnd(node) ? { id: editor.target, node } : null
  }

  continuePath(end: { readonly id: Id; readonly node: number }): boolean {
    this.stage.wake()
    if (!this.tools.continueFrom(end.id, end.node)) return false
    focusQuietly(this.host)
    return true
  }

  sampleAt(pointer: Pointer): GestureSample {
    const point = this.worldAt({ clientX: pointer.lastX, clientY: pointer.lastY })
    return { x: point.x, y: point.y, shift: pointer.shift, alt: pointer.alt, mod: pointer.mod }
  }

  autoPan(pointer: Pointer): void {
    if (pointer.kind === "gesture") {
      const gesture = this.engine.session.gesture
      if (gesture === null || !gesture.moved || gesture.intent.kind === "style") return
    } else if (!this.tools.busy) return
    const rect = this.stageRect()
    const push = edgePan(pointer.lastX - rect.left, pointer.lastY - rect.top, rect.width, rect.height)
    if (push.dx === 0 && push.dy === 0) return
    const view = this.engine.camera
    this.stage.moveView({ x: view.x + push.dx / view.zoom, y: view.y + push.dy / view.zoom, zoom: view.zoom })
    if (pointer.kind === "tool") {
      this.tools.move(this.worldAt({ clientX: pointer.lastX, clientY: pointer.lastY }), pointer.shift, pointer.alt, pointer.mod)
    }
  }

  close(): void {
    if (this.deferTimer !== null) clearTimeout(this.deferTimer)
  }
}
