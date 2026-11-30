import { isTranslation, paintBounds, resizeMember, shapeRect, transformElement, translation } from "../domain/geometry.ts"
import { type Affine, type CanvasFrame, changeAfter, changeBefore, changeId, type Element, type Id, type PathElement, type Point, type Rect, type Tool, type View } from "../domain/model.ts"
import { addElements, removeElements, setCanvas, setFields } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { pointBlock } from "../engine/points.ts"
import { emptySelection, type GestureId, type GestureSample, type Preview } from "../engine/session.ts"
import {
  clampView,
  doublePress,
  edgePan,
  fitRect,
  nextZoom,
  type PressMark,
  unionRect,
  wheelPixels,
  wheelZoomFactor,
  zoomAt
} from "./camera.ts"
import { textSpot } from "./clipboard.ts"
import { focusQuietly } from "../ui/focus.ts"
import { beginDraw, drawElement, noAssets } from "./draw.ts"
import { Overlay } from "./overlay.ts"
import { hintText, pointHints } from "../ui/keys.ts"
import { PenBar } from "./penBar.ts"
import { PointChip } from "./pointChip.ts"
import {
  hoverPoints,
  pickPart,
  type PointKey,
  pointKey,
  type PointPress,
  pressPoints,
  routedKey,
  touchRadius
} from "./pointInput.ts"
import { measureText, newTextSize, TextEditor, type TextResult } from "./textEditor.ts"
import { contentStyle, Tools, uniqueName } from "./tools.ts"
import { Cropper } from "./cropper.ts"
import { canvasCursor, installCursors, resizeCursor, type Side } from "./cursors.ts"
import { frameAround, heldBox } from "../domain/bounds.ts"
import { AssetFeed, type AssetProblem, type AssetSource } from "./assetFeed.ts"
import { FrameLabel } from "./frameLabel.ts"
import { type PortMode, RasterPort } from "./port.ts"
import type { FromWorker } from "./protocol.ts"
import { Mirror } from "./mirror.ts"
import { type PaintPlan, type Placement, planSet, runPlan } from "./painter.ts"
import { imagesFit, MainImages } from "./mainImages.ts"
import type { TileSpec } from "./scene.ts"
import { bucketFor, TileCache, tileKey, tileLimits, type VisibleRange, visibleRange } from "./tiles.ts"
import { editProblemText } from "../ui/text.ts"

export interface StageTheme {
  readonly background: string
  readonly marks: string
  readonly edge: string
}

export type StageEvent =
  | { readonly kind: "tool-done" }
  | { readonly kind: "notice"; readonly text: string }
  | { readonly kind: "place-image"; readonly rect: Rect | null; readonly at: Point }
  | { readonly kind: "context-menu"; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly target: Id | null }

export interface StageOptions {
  readonly worker?: boolean
  readonly assets?: AssetSource
  readonly theme?: StageTheme
  readonly onEvent?: (event: StageEvent) => void
  readonly onPointer?: (at: Point | null) => void
  readonly onCamera?: (view: View) => void
}

const previewKey = (preview: Preview): string => {
  switch (preview.kind) {
    case "marquee":
      return `m${preview.rect.x},${preview.rect.y},${preview.rect.width},${preview.rect.height},${preview.inside},${preview.add}`
    case "points":
      return `p${preview.seq}`
    case "point-marquee":
      return `q${preview.rect.x},${preview.rect.y},${preview.rect.width},${preview.rect.height},${preview.add}`
    case "transform": {
      const m = preview.matrix
      return `t${m.a},${m.d},${m.e},${m.f},${preview.copy}`
    }
    default:
      return preview.kind
  }
}

const outsideDim = 0.55
const canvasBand = 8
const canvasCorner = 20

export const defaultTheme: StageTheme = { background: "#ececec", marks: "#8a8a8a", edge: "#d9d9d9" }

const idleFrameLimit = 2

const pastedTextWidth = 640

const currentDpr = (): number => Math.min(3, Math.max(1, window.devicePixelRatio || 1))

const editable = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"].includes(target.type)
  }
  return false
}

export interface StageStats {
  frames: number
  composeMs: number
  maxComposeMs: number
  exact: boolean
  holding: boolean
  plan: Plan
  shown: Shown
  mode: PortMode
  tiles: number
  lastInputAt: number
  lastInputFrameAt: number
  releaseAt: number
  releaseShownAt: number
  exactAt: number
}

type Plan = "none" | "all" | "lift"

type Shown = "tiles" | "split" | "moved" | "live" | "layer" | "lifted"

const liveCap = { elements: 400, records: 40_000 } as const

interface Layer {
  readonly variant: number
  readonly revision: number
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly bitmap: ImageBitmap
}

interface Overview {
  readonly revision: number
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly bitmap: ImageBitmap
}

interface Hold {
  readonly dx: number
  readonly dy: number
  readonly plan: Plan
  readonly variant: number
  readonly revision: number
  readonly live: boolean
}

interface Pointer {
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

const viewKeyOf = (view: View): string => `${view.x}|${view.y}|${view.zoom}`

const now = (): number => performance.now()

const assetNotice: Record<AssetProblem, string> = {
  missing: "An image is missing from storage.",
  unreadable: "Could not read an image from storage."
}
const overviewPx = 1024
const layerReach = 1
const aboveReach = 0.5
const candidateCap = 40_000
const splitBase = 1 << 30

interface Split {
  readonly variant: number
  readonly key: string
  readonly target: Id
  readonly ids: ReadonlySet<Id>
  others: number
  leaving: boolean
}

const crowdedHint = "Zoom in to see points"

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

export class Stage {
  readonly canvas: HTMLCanvasElement
  readonly stats: StageStats
  probe: ((stats: StageStats, time: number) => void) | null = null
  private readonly host: HTMLElement
  private readonly engine: EngineCore
  private readonly ctx: CanvasRenderingContext2D
  private readonly overlay: Overlay
  private readonly mirror: Mirror
  private readonly port: RasterPort
  private readonly tiles = new TileCache()
  private readonly cleanups: Array<() => void> = []
  private theme: StageTheme
  private readonly tools: Tools
  private toolKey = ""
  private readonly onPointer: ((at: Point | null) => void) | null
  private readonly onCamera: ((view: View) => void) | null
  private cameraKey = ""
  private readonly assets: AssetSource | null
  private readonly assetFeed: AssetFeed | null
  private readonly requested = new Map<string, number>()
  private width = 1
  private height = 1
  private dpr = 1
  private raf = 0
  private pumpTimer: ReturnType<typeof setTimeout> | null = null
  private deferTimer: ReturnType<typeof setTimeout> | null = null
  private readonly pumpChannel = new MessageChannel()
  private pumpQueued = false
  private job = 1
  private indexJob = 0
  private snapJob = 0
  private snapFor = ""
  private overview: Overview | null = null
  private overviewJob = 0
  private overviewAskedAt = 0
  private overviewEmpty = -1
  private plan: Plan = "none"
  private liftVariant = 0
  private liftIds: Set<Id> | null = null
  private layer: Layer | null = null
  private layerJob = 0
  private layerAskedFor = ""
  private hold: Hold | null = null
  private readonly fronts = new Map<number, number>()
  private liveCache: { readonly selection: number; readonly revision: number; readonly elements: ReadonlyArray<Element> | null } | null = null
  private coverFrom: { readonly variant: number; readonly elements: ReadonlyArray<Element> } | null = null
  private coverCache: {
    readonly from: ReadonlyArray<Element>
    readonly revision: number
    readonly zoom: number
    readonly boxes: Float64Array
    readonly pad: number
    readonly under: ReadonlyArray<Element> | null
  } | null = null
  private readonly images: MainImages
  private split: Split | null = null
  private splits = 0
  private above: Layer | null = null
  private aboveAsked = ""
  private pointer: Pointer | null = null
  private hoverPoint: { x: number; y: number } | null = null
  private client: { x: number; y: number } | null = null
  private spaceHeld = false
  private overStage = false
  private lastDown: PressMark | null = null
  private deferred: { down: PointerEvent; up: PointerEvent | null } | null = null
  private canvasDrag: { readonly side: Side; readonly start: CanvasFrame; readonly at: Point; readonly held: Rect | null; readonly key: string } | null = null
  private canvasDrags = 0
  private framePreview: CanvasFrame | null = null
  private readonly textEditor: TextEditor
  private readonly cropper: Cropper
  private readonly frameLabel: FrameLabel
  private readonly chip: PointChip
  private readonly penBar: PenBar
  private touchy = false
  private boundsCache: { generation: number; revision: number; rect: Rect | null } | null = null
  private readonly onEvent: (event: StageEvent) => void
  private overlayKey = ""
  private closed = false
  private idleFrames = 0
  private idleKey = ""
  private dprDue = true
  private composeParts: ReadonlyArray<unknown> = []
  private pointSession = 0

  constructor(host: HTMLElement, engine: EngineCore, options: StageOptions = {}) {
    this.host = host
    this.engine = engine
    this.theme = options.theme ?? defaultTheme
    this.onPointer = options.onPointer ?? null
    this.onCamera = options.onCamera ?? null
    this.assets = options.assets ?? null
    this.images = new MainImages((id) => this.assets?.load(id) ?? Promise.resolve(null), () => this.wake())
    if (getComputedStyle(host).position === "static") host.style.position = "relative"
    host.style.overflow = "hidden"
    host.style.touchAction = "none"
    if (host.tabIndex < 0) host.tabIndex = 0
    this.canvas = document.createElement("canvas")
    Object.assign(this.canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block" })
    host.append(this.canvas)
    const ctx = this.canvas.getContext("2d", { alpha: false })
    if (ctx === null) throw new Error("no 2d context")
    this.ctx = ctx
    this.overlay = new Overlay(host)
    const onEvent = options.onEvent ?? (() => {})
    this.onEvent = onEvent
    const source = this.assets
    this.assetFeed = source === null ? null : new AssetFeed({
      source,
      deliver: (id, asset) => this.port.send({ kind: "asset", id, bytes: asset.bytes, type: asset.type }, [asset.bytes]),
      report: (_id, problem) => onEvent({ kind: "notice", text: assetNotice[problem] }),
      now
    })
    installCursors(host)
    this.textEditor = new TextEditor(host, (result) => this.textDone(result), () => engine.document.canvas)
    this.cropper = new Cropper(host, (id) => this.assets?.load(id) ?? Promise.resolve(null))
    this.chip = new PointChip(host, engine, () => this.wake())
    this.frameLabel = new FrameLabel(host, () => {
      if (this.cropper.open) this.finishCrop()
      engine.select({ kind: "none" })
    })
    this.tools = new Tools(host, this.overlay.svg, engine, {
      finished: () => onEvent({ kind: "tool-done" }),
      notice: (text) => onEvent({ kind: "notice", text }),
      placeImage: (rect, at) => onEvent({ kind: "place-image", rect, at }),
      startText: (at, width) =>
        this.textEditor.start({
          id: null,
          x: at.x,
          y: width === null ? Math.round(at.y - newTextSize * 0.625) : Math.round(at.y),
          width,
          fontSize: newTextSize,
          text: "",
          fill: contentStyle.text
        }, engine.camera, false)
    })
    this.penBar = new PenBar(host, this.tools, () => this.wake())
    this.mirror = new Mirror(() => engine.document)
    this.port = new RasterPort((message) => this.received(message), options.worker ?? true)
    this.stats = {
      frames: 0,
      composeMs: 0,
      maxComposeMs: 0,
      exact: false,
      holding: false,
      plan: "none",
      shown: "tiles",
      mode: this.port.mode,
      tiles: 0,
      lastInputAt: 0,
      lastInputFrameAt: 0,
      releaseAt: 0,
      releaseShownAt: 0,
      exactAt: 0
    }
    this.mount()
  }

  private mount(): void {
    const engine = this.engine
    this.cleanups.push(engine.attachStage(() => this.wake(), () => this.settle()))
    this.cleanups.push(engine.onScene((change) => {
      this.mirror.enqueue(change)
      this.tiles.invalidate(change)
      if (change.kind === "load") this.resetLift()
      else this.holdLive(change)
      this.splitChanged(change)
      this.wake()
    }))
    this.mirror.snapshot()
    this.tiles.reset(engine.document.generation, engine.document.revision)
    const resize = new ResizeObserver(() => this.measure())
    resize.observe(this.host)
    this.cleanups.push(() => resize.disconnect())
    this.measure()
    this.pumpChannel.port1.onmessage = () => {
      this.pumpQueued = false
      this.pump(4)
      this.wake()
    }
    this.cleanups.push(() => {
      this.pumpChannel.port1.close()
      this.pumpChannel.port2.close()
    })
    this.listen(this.host, "pointerdown", (event) => this.pointerDown(event as PointerEvent))
    this.listen(this.host, "pointermove", (event) => this.pointerMove(event as PointerEvent))
    this.listen(this.host, "pointerup", (event) => this.pointerUp(event as PointerEvent))
    this.listen(this.host, "pointercancel", () => this.pointerCancel())
    this.listen(this.host, "pointerenter", () => {
      this.overStage = true
    })
    this.listen(this.host, "pointerleave", () => {
      this.overStage = false
      this.hoverPoint = null
      this.client = null
      this.onPointer?.(null)
      if (this.pointer === null) engine.hover(null)
    })
    this.listen(this.host, "lostpointercapture", (event) => {
      const pointer = this.pointer
      if (pointer !== null && pointer.id === (event as PointerEvent).pointerId && !pointer.released) this.pointerCancel()
    })
    this.listen(this.host, "contextmenu", (event) => this.contextMenu(event as MouseEvent))
    this.listen(this.host, "wheel", (event) => this.wheel(event as WheelEvent), { passive: false })
    this.listen(this.host, "keydown", (event) => this.keyDown(event as KeyboardEvent))
    this.listen(window, "keydown", (event) => this.spaceKey(event as KeyboardEvent, true), { capture: true })
    this.listen(window, "keydown", (event) => this.routeKey(event as KeyboardEvent), { capture: true })
    this.listen(window, "keyup", (event) => this.spaceKey(event as KeyboardEvent, false), { capture: true })
    this.listen(window, "blur", () => this.releaseSpace())
    this.listen(document, "visibilitychange", () => {
      if (document.visibilityState !== "visible") this.releaseSpace()
    })
    this.wake()
  }

  private listen(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions) {
    const woken = (event: Event) => {
      handler(event)
      this.wake()
    }
    target.addEventListener(type, woken, options)
    this.cleanups.push(() => target.removeEventListener(type, woken, options))
  }

  wake(): void {
    this.idleFrames = 0
    this.dprDue = true
    this.schedule()
  }

  private busy(): boolean {
    const engine = this.engine
    const active = this.pointer !== null || this.deferred !== null || this.hold !== null ||
      engine.session.gesture !== null || engine.framesPending() || this.port.inFlight > 0 ||
      !this.tiles.settled || this.hoverPoint !== null
    const view = engine.camera
    const key = `${engine.document.revision}|${engine.session.selection.revision}|${view.x}|${view.y}|${view.zoom}|${
      this.overlayKey
    }|${this.toolKey}|${this.cropper.revision}|${this.stats.exact}|${this.plan}|${this.liftVariant}|${this.tiles.entries.size}`
    if (active || key !== this.idleKey) {
      this.idleKey = key
      this.idleFrames = 0
      return true
    }
    return ++this.idleFrames < idleFrameLimit
  }

  private measure(): void {
    const rect = this.host.getBoundingClientRect()
    this.width = Math.max(1, rect.width)
    this.height = Math.max(1, rect.height)
    this.dpr = currentDpr()
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
    this.overlayKey = ""
    this.composeParts = []
    this.wake()
  }

  private schedule(): void {
    if (this.raf !== 0 || this.closed) return
    this.raf = requestAnimationFrame((time) => {
      this.raf = 0
      this.frame(time)
      if (this.busy()) this.schedule()
    })
  }

  private followCamera(view: View): void {
    const client = this.client
    if (client === null) return
    const at = { x: view.x + client.x / view.zoom, y: view.y + client.y / view.zoom }
    this.onPointer?.(at)
    if (this.pointer === null && this.deferred === null) {
      if (this.tools.creating) this.tools.follow(at)
      else this.hoverPoint = at
      this.wake()
    }
  }

  private worldAt(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect()
    const view = this.engine.camera
    return { x: view.x + (event.clientX - rect.left) / view.zoom, y: view.y + (event.clientY - rect.top) / view.zoom }
  }

  private sampleOf(event: PointerEvent): GestureSample {
    const point = this.worldAt(event)
    return { x: point.x, y: point.y, shift: event.shiftKey, alt: event.altKey, mod: event.metaKey || event.ctrlKey }
  }

  private flushDeferred(): void {
    this.wake()
    const deferred = this.deferred
    this.deferred = null
    if (deferred === null || this.closed) return
    this.pointerDown(deferred.down)
    if (deferred.up !== null) this.pointerUp(deferred.up)
  }

  private spaceKey(event: KeyboardEvent, down: boolean): void {
    if (this.deferred !== null) this.flushDeferred()
    if (event.key === "Shift" || event.key === "Alt" || event.key === "Control" || event.key === "Meta") {
      this.liveModifiers(event)
      return
    }
    if (event.code !== "Space") return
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
      this.wake()
      return
    }
    if (pointer.shift === mods.shift && pointer.alt === mods.alt && pointer.mod === mods.mod) return
    pointer.shift = mods.shift
    pointer.alt = mods.alt
    pointer.mod = mods.mod
    if (pointer.kind === "tool") {
      if (this.tools.tool !== "path") this.tools.move(this.worldAt({ clientX: pointer.lastX, clientY: pointer.lastY }), mods.shift, mods.alt, mods.mod)
    } else if (!pointer.released) pointer.sample = this.sampleAt(pointer)
    this.wake()
  }

  private releaseSpace(): void {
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

  private pointerDown(event: PointerEvent): void {
    this.settle()
    if (this.pointer !== null || this.deferred !== null) return
    if (
      event.target === this.textEditor.node || event.target === this.frameLabel.node || this.chip.owns(event.target) ||
      this.penBar.owns(event.target)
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
    const edge = engine.pickHandle(at) === null ? this.canvasEdgeAt(at) : null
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
    const handle = engine.pickHandle(at)
    if (handle !== null) started = engine.startGesture({ kind: "resize", at, handle })
    else {
      const selection = engine.session.selection
      if (hit !== null) {
        const selected = selection.membership.has(hit)
        if (event.shiftKey) {
          if (selected) pointer.toggle = hit
          else engine.select({ kind: "toggle", id: hit })
        } else if (!selected) engine.select({ kind: "set", ids: [hit] })
        else if (selection.size > 1) pointer.narrow = hit
        this.planLayers()
        started = engine.startGesture({ kind: "move", at })
      } else {
        const box = engine.view().selection.box
        const inside = box !== null && at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height
        if (!event.shiftKey && inside && selection.size > 0 && engine.mode() === "ready" && !engine.view().selection.locked) {
          pointer.clearOnClick = true
          this.planLayers()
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
    this.pointer = pointer
  }

  private finishRelease(pointer: Pointer): void {
    const engine = this.engine
    if (pointer.gesture === null) {
      this.pointer = null
      return
    }
    if (pointer.sample !== null) engine.moveGesture(pointer.gesture, pointer.sample)
    pointer.sample = null
    const gesture = engine.session.gesture
    const preview = gesture?.preview
    const dragged = gesture?.moved === true
    const moved = preview?.kind === "transform" && !preview.copy && this.plan !== "none" &&
      preview.matrix.a === 1 && preview.matrix.d === 1
    const dx = moved ? preview.matrix.e : 0
    const dy = moved ? preview.matrix.f : 0
    const outcome = engine.commitGesture(pointer.gesture)
    this.pointer = null
    if (moved && outcome.kind === "applied" && (this.plan === "all" || this.hold === null)) {
      this.hold = { dx, dy, plan: this.plan, variant: this.liftVariant, revision: engine.document.revision, live: false }
    }
    if (!dragged && pointer.after !== null) pointer.after()
    else if (!dragged && pointer.toggle !== null) engine.select({ kind: "toggle", id: pointer.toggle })
    else if (!dragged && pointer.narrow !== null) engine.select({ kind: "set", ids: [pointer.narrow] })
    else if (!dragged && pointer.clearOnClick) engine.select({ kind: "none" })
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
    if (pointer !== null && pointer.kind === "gesture" && pointer.released) this.finishRelease(pointer)
  }

  pasteText(text: string, at: Point | null): boolean {
    const engine = this.engine
    const clean = text.replace(/\r\n?/g, "\n")
    if (engine.mode() !== "ready" || clean.trim() === "") return false
    const loose = measureText(clean, newTextSize, null)
    const size = loose.width > pastedTextWidth ? measureText(clean, newTextSize, pastedTextWidth) : loose
    const spot = textSpot(size, at, engine.camera, this.width, this.height)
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
      bindable: false
    }], "Paste text"))
    this.wake()
    return true
  }

  editShape(id: Id): boolean {
    this.wake()
    const engine = this.engine
    if (engine.mode() !== "ready") return false
    const element = engine.document.byId.get(id)
    if (element === undefined || (element.locked && element.type !== "path")) return false
    if (element.type === "text") {
      engine.select({ kind: "set", ids: [id] })
      this.planLayers()
      this.textEditor.start({
        id,
        x: element.x,
        y: element.y,
        width: element.width,
        fontSize: element.fontSize,
        text: element.text,
        fill: element.fill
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
      this.overlayKey = ""
      return entered
    }
    if (element.type === "image") {
      if (this.pointer !== null) return false
      engine.select({ kind: "set", ids: [id] })
      this.planLayers()
      engine.exitPoints()
      this.cropper.start(element)
      focusQuietly(this.host)
      this.host.style.cursor = ""
      this.overlayKey = ""
      return true
    }
    return false
  }

  private cropKey(event: KeyboardEvent): boolean {
    if (event.key === "Escape") {
      if (this.pointer?.kind === "crop") this.pointer = null
      this.cropper.close()
      this.overlayKey = ""
      return true
    }
    if (event.key === "Enter") {
      if (this.pointer?.kind === "crop") this.pointer = null
      this.finishCrop()
      return true
    }
    return event.key.startsWith("Arrow") || event.key === "Delete" || event.key === "Backspace"
  }

  private finishCrop(): void {
    const result = this.cropper.finish()
    this.overlayKey = ""
    if (result === null || !this.engine.document.byId.has(result.id)) return
    this.engine.run(setFields([result.id], { ...result.box, crop: result.crop }, { label: "Crop" }))
  }

  private textDone(result: TextResult | null): void {
    this.overlayKey = ""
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
        bindable: false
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
    engine.run(setFields([target.id], { text: result.text, height, width: result.width, y: result.y }, { label: "Edit text" }))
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

  private contextMenu(event: MouseEvent): void {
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

  private pointerMove(event: PointerEvent): void {
    const pointer = this.pointer
    this.stats.lastInputAt = event.timeStamp
    const at = this.worldAt(event)
    const rect = this.canvas.getBoundingClientRect()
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
      this.moveView({ x: view.x - dx / view.zoom, y: view.y - dy / view.zoom, zoom: view.zoom })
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

  private pointerUp(event: PointerEvent): void {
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

  private pointerCancel(): void {
    const pointer = this.pointer
    if (pointer === null) return
    if (pointer.gesture !== null) this.engine.cancelGesture(pointer.gesture)
    if (pointer.kind === "tool") this.tools.cancel()
    if (pointer.kind === "crop") this.cropper.abortDrag()
    if (pointer.kind === "canvas") this.abortCanvasDrag()
    this.host.classList.remove("panning", "grabbing")
    this.pointer = null
  }

  private canvasEdgeAt(at: Point): Side | null {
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
    this.canvasDrag = { side, start, at, held: heldBox(engine.document.byId.values(), start), key: `canvas-drag-${++this.canvasDrags}` }
    this.capture(event.pointerId)
    this.pointer = pointerOf(event, "canvas", null)
    this.host.style.cursor = resizeCursor(side)
    this.overlayKey = ""
    this.wake()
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
    this.wake()
  }

  private finishCanvasDrag(at: Point): void {
    const drag = this.canvasDrag
    if (drag === null) return
    this.dragCanvas(at)
    const frame = this.framePreview
    this.canvasDrag = null
    this.framePreview = null
    if (frame !== null) this.engine.run(setCanvas(frame, { coalesce: drag.key, held: drag.held }))
    this.overlayKey = ""
    this.wake()
  }

  private abortCanvasDrag(): void {
    if (this.canvasDrag === null) return
    this.canvasDrag = null
    this.framePreview = null
    this.overlayKey = ""
    this.wake()
  }

  private frameNow(): CanvasFrame {
    return this.framePreview ?? this.engine.document.canvas
  }

  private contentBounds(): Rect | null {
    const document = this.engine.document
    const cache = this.boundsCache
    if (cache !== null && cache.generation === document.generation && cache.revision === document.revision) return cache.rect
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const element of document.byId.values()) {
      if (!element.visible) continue
      const rect = shapeRect(element)
      if (rect.x < x0) x0 = rect.x
      if (rect.y < y0) y0 = rect.y
      if (rect.x + rect.width > x1) x1 = rect.x + rect.width
      if (rect.y + rect.height > y1) y1 = rect.y + rect.height
    }
    const rect = x0 === Infinity ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    this.boundsCache = { generation: document.generation, revision: document.revision, rect }
    return rect
  }

  private worldBox(): Rect {
    return unionRect(this.frameNow(), this.contentBounds())
  }

  private moveView(view: View): void {
    this.engine.moveCamera(clampView(view, this.width, this.height, this.worldBox()))
  }

  private wheel(event: WheelEvent): void {
    event.preventDefault()
    const view = this.engine.camera
    const dx = wheelPixels(event.deltaX, event.deltaMode, this.width)
    const dy = wheelPixels(event.deltaY, event.deltaMode, this.height)
    if (event.ctrlKey || event.metaKey) {
      const rect = this.canvas.getBoundingClientRect()
      this.zoomAround(view.zoom * wheelZoomFactor(dy), event.clientX - rect.left, event.clientY - rect.top)
      return
    }
    const sx = event.shiftKey && dx === 0 ? dy : dx
    const sy = event.shiftKey && dx === 0 ? 0 : dy
    this.moveView({ x: view.x + sx / view.zoom, y: view.y + sy / view.zoom, zoom: view.zoom })
  }

  private keyDown(event: KeyboardEvent): void {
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
    if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && this.pointer === null) {
      const selection = engine.session.selection
      if (selection.size === 1 && selection.primary !== null && this.editShape(selection.primary)) event.preventDefault()
    }
  }

  private pointKeys(key: PointKey): boolean {
    const outcome = pointKey(this.engine, key)
    if (outcome.kind === "hint") this.chip.showHint(outcome.text, () => this.wake())
    if (outcome.kind === "ignored") return false
    if (outcome.kind === "handled") this.chip.clearHint()
    this.overlayKey = ""
    this.wake()
    return true
  }

  showPointHint(text: string): void {
    if (!this.engine.session.points.active) return
    this.chip.showHint(text, () => this.wake())
    this.wake()
  }

  private claimPoints(): void {
    const points = this.engine.session.points
    const session = points.active ? points.session : 0
    if (session === this.pointSession) return
    this.pointSession = session
    if (session === 0) return
    const active = document.activeElement
    if (active === null || active === document.body || (active instanceof HTMLButtonElement && routable(active))) focusQuietly(this.host)
  }

  private routeKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.target === this.host) return
    if (!this.engine.session.points.active) return
    const key = keyOf(event)
    if (!routedKey(key) || !routable(event.target)) return
    this.settle()
    if (this.pointer !== null || this.pointKeys(key)) event.preventDefault()
  }

  setTool(tool: Tool): void {
    this.wake()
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
    this.wake()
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
    this.wake()
    if (!this.tools.continueFrom(end.id, end.node)) return false
    focusQuietly(this.host)
    return true
  }

  get editing(): boolean {
    return this.textEditor.open || this.engine.session.points.active || this.cropper.open
  }

  get tool(): Tool {
    return this.tools.tool
  }

  setTheme(theme: StageTheme): void {
    this.theme = theme
    this.wake()
  }

  zoomStep(direction: 1 | -1): void {
    this.zoomAround(nextZoom(this.engine.camera.zoom, direction), this.width / 2, this.height / 2)
  }

  zoomTo(zoom: number): void {
    this.zoomAround(zoom, this.width / 2, this.height / 2)
  }

  private zoomAround(next: number, sx: number, sy: number): void {
    this.moveView(zoomAt(this.engine.camera, next, sx, sy))
  }

  private holdLive(change: Exclude<Parameters<Parameters<EngineCore["onScene"]>[0]>[0], { readonly kind: "load" }>): void {
    if (change.kind !== "commit" || this.plan === "none" || this.liftVariant === 0) {
      if (this.hold?.live === true) this.hold = null
      return
    }
    const selection = this.engine.session.selection
    const elements = change.commit.changeSet.elements
    let inside = elements.length > 0 && change.commit.changeSet.canvas === undefined
    for (const element of elements) {
      const before = changeBefore(element)
      const after = changeAfter(element)
      if (before === null || after === null || !selection.membership.has(changeId(element))) inside = false
    }
    const live = inside && selection.revision === this.liftVariant ? this.liveSet() : null
    if (live === null || !this.liveReady(live)) {
      if (this.hold?.live === true) this.hold = null
      return
    }
    this.hold = { dx: 0, dy: 0, plan: this.plan, variant: this.liftVariant, revision: change.commit.revision, live: true }
  }

  private resetLift(): void {
    this.plan = "none"
    this.liftVariant = 0
    this.liftIds = null
    this.layer?.bitmap.close()
    this.layer = null
    this.hold = null
    this.layerAskedFor = ""
    this.coverFrom = null
    this.coverCache = null
  }

  private splitChanged(change: Parameters<Parameters<EngineCore["onScene"]>[0]>[0]): void {
    const split = this.split
    if (split === null) return
    if (change.kind === "load") {
      this.dropSplit()
      return
    }
    const changeSet = change.kind === "commit" ? change.commit.changeSet : change.changeSet
    const revision = change.kind === "commit" ? change.commit.revision : change.revision
    if (changeSet.canvas !== undefined || changeSet.elements.some((element) => changeId(element) !== split.target)) {
      split.others = revision
    }
  }

  private dropSplit(): void {
    const split = this.split
    if (split === null) return
    this.split = null
    this.tiles.dropVariant(split.variant)
    this.above?.bitmap.close()
    this.above = null
    this.aboveAsked = ""
  }

  private splitTarget(): PathElement | null {
    const engine = this.engine
    const editor = engine.session.points
    const id = editor.active ? editor.target : this.split?.target ?? null
    if (id === null) return null
    const element = engine.document.byId.get(id)
    return element !== undefined && element.type === "path" && element.visible ? element : null
  }

  private syncSplit(): void {
    const engine = this.engine
    const editor = engine.session.points
    const element = this.splitTarget()
    const split = this.split
    if (element === null || (!editor.active && split === null)) {
      this.dropSplit()
      return
    }
    if (!editor.active) {
      const range = visibleRange(engine.camera, this.width, this.height, this.dpr)
      if (!this.splitReady(range) || (this.tiles.settled && this.tilesExact(range, 0))) this.dropSplit()
      else if (split !== null) split.leaving = true
      return
    }
    const key = `${engine.document.generation}|${element.id}|${element.orderKey}`
    if (split !== null && split.key === key) {
      split.leaving = false
      return
    }
    this.dropSplit()
    const variant = splitBase + ++this.splits
    this.split = { variant, key, target: element.id, ids: new Set([element.id]), others: engine.document.revision, leaving: false }
    this.port.send({ kind: "split", variant, key: element.orderKey, id: element.id })
  }

  private aboveRect(): { x0: number; y0: number; x1: number; y1: number; scale: number } {
    const view = this.engine.camera
    const w = this.width / view.zoom
    const h = this.height / view.zoom
    let scale = bucketFor(view.zoom, this.dpr)
    const x0 = view.x - w * aboveReach
    const y0 = view.y - h * aboveReach
    const x1 = view.x + w * (1 + aboveReach)
    const y1 = view.y + h * (1 + aboveReach)
    while ((x1 - x0) * scale > 4096 || (y1 - y0) * scale > 4096) scale /= 2
    return { x0, y0, x1, y1, scale }
  }

  private requestAbove(): void {
    const split = this.split
    if (split === null || split.leaving) return
    const r = this.aboveRect()
    const above = this.above
    const view = this.engine.camera
    const covered = above !== null && above.variant === split.variant && above.revision >= split.others &&
      above.scale === r.scale && above.x <= view.x && above.y <= view.y &&
      above.x + above.bitmap.width / above.scale >= view.x + this.width / view.zoom &&
      above.y + above.bitmap.height / above.scale >= view.y + this.height / view.zoom
    if (covered) return
    const key = `${split.variant}|${split.others}|${r.scale}|${Math.round(r.x0 * r.scale)}|${Math.round(r.y0 * r.scale)}`
    if (key === this.aboveAsked) return
    this.aboveAsked = key
    this.port.send({
      kind: "layer",
      job: this.job++,
      variant: split.variant,
      x: r.x0,
      y: r.y0,
      scale: r.scale,
      width: (r.x1 - r.x0) * r.scale,
      height: (r.y1 - r.y0) * r.scale
    })
  }

  private splitReady(range: VisibleRange): boolean {
    const split = this.split
    const above = this.above
    if (split === null || above === null || above.variant !== split.variant || above.revision < split.others) return false
    const view = this.engine.camera
    if (
      above.x > view.x || above.y > view.y ||
      above.x + above.bitmap.width / above.scale < view.x + this.width / view.zoom ||
      above.y + above.bitmap.height / above.scale < view.y + this.height / view.zoom
    ) return false
    return this.tilesExact(range, split.variant)
  }

  private candidate(): PathElement | null {
    const engine = this.engine
    const element = this.splitTarget()
    if (element === null) return null
    const editor = engine.session.points
    const gesture = engine.session.gesture
    if (editor.active && gesture !== null && gesture.preview.kind === "points" && gesture.preview.result.kind === "changed") {
      return { ...element, path: gesture.preview.result.path }
    }
    if (editor.active && editor.fit !== null && editor.fit.element === element) return { ...element, path: editor.fit.result.path }
    return element
  }

  private drawCandidate(element: PathElement, outline: boolean): void {
    const ctx = this.ctx
    const view = this.engine.camera
    const k = view.zoom * this.dpr
    ctx.save()
    ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k)
    beginDraw(ctx)
    if (outline) {
      const painted = element.stroke !== "none" && element.strokeWidth > 0
      drawElement(ctx, {
        ...element,
        fill: "none",
        stroke: painted ? element.stroke : element.fill !== "none" ? element.fill : this.theme.marks,
        strokeWidth: painted ? Math.max(element.strokeWidth, 1 / view.zoom) : 1 / view.zoom
      }, noAssets, k)
    } else drawElement(ctx, element, noAssets, k)
    ctx.restore()
    beginDraw(ctx)
  }

  private composeSplit(range: VisibleRange): boolean {
    const split = this.split
    const element = this.candidate()
    if (split === null || element === null) return false
    const huge = element.path.count > candidateCap
    if (!huge && this.splitReady(range)) {
      this.drawSet(range, split.variant, 0, 0)
      this.drawCandidate(element, false)
      const above = this.above!
      const view = this.engine.camera
      const k = view.zoom * this.dpr
      const s = k / above.scale
      this.ctx.drawImage(
        above.bitmap,
        Math.round((above.x - view.x) * k),
        Math.round((above.y - view.y) * k),
        above.bitmap.width * s,
        above.bitmap.height * s
      )
      return true
    }
    const exact = this.drawSet(range, 0, 0, 0).full
    const committed = this.engine.document.byId.get(split.target)
    if (!exact || element !== committed) this.drawCandidate(element, true)
    return true
  }

  private planLayers(): void {
    const engine = this.engine
    const selection = engine.session.selection
    if (selection.revision === this.liftVariant && this.plan !== "none") return
    if (this.hold !== null) {
      if (!this.hold.live) return
      this.hold = null
    }
    const previous = this.liftVariant
    if (selection.size === 0 || engine.session.points.active) {
      this.plan = "none"
      this.liftVariant = 0
      this.liftIds = null
    } else if (selection.size >= engine.document.byId.size) {
      this.plan = "all"
      this.liftVariant = selection.revision
      this.liftIds = null
    } else {
      this.plan = "lift"
      this.liftVariant = selection.revision
      this.liftIds = selection.membership as Set<Id>
      this.port.send({ kind: "lift", variant: selection.revision, ids: selection.ids })
    }
    if (previous !== 0 && previous !== this.liftVariant) this.tiles.dropVariant(previous)
    if (this.layer !== null && this.layer.variant !== this.liftVariant) {
      this.layer.bitmap.close()
      this.layer = null
    }
  }

  private requestLayer(): void {
    if (this.plan !== "lift") return
    const engine = this.engine
    const box = engine.view().selection.box
    if (box === null) return
    const view = engine.camera
    const scale = bucketFor(view.zoom, this.dpr)
    const reachX = (this.width / view.zoom) * layerReach
    const reachY = (this.height / view.zoom) * layerReach
    const pad = 64 / view.zoom
    const x0 = Math.max(box.x - pad, view.x - reachX)
    const y0 = Math.max(box.y - pad, view.y - reachY)
    const x1 = Math.min(box.x + box.width + pad, view.x + this.width / view.zoom + reachX)
    const y1 = Math.min(box.y + box.height + pad, view.y + this.height / view.zoom + reachY)
    if (x1 <= x0 || y1 <= y0) return
    let s = scale
    while ((x1 - x0) * s > 4096 || (y1 - y0) * s > 4096) s /= 2
    const key = `${this.liftVariant}|${engine.document.revision}|${s}|${Math.round(x0)}|${Math.round(y0)}`
    if (key === this.layerAskedFor) return
    this.layerAskedFor = key
    this.layerJob = this.job++
    this.port.send({
      kind: "layer",
      job: this.layerJob,
      variant: this.liftVariant,
      x: x0,
      y: y0,
      scale: s,
      width: (x1 - x0) * s,
      height: (y1 - y0) * s
    })
  }

  private frame(_time: number): void {
    const engine = this.engine
    const start = now()
    this.claimPoints()
    if (this.pointer === null && this.host.classList.contains("grabbing")) this.host.classList.remove("grabbing")
    if (this.dprDue) {
      this.dprDue = false
      if (currentDpr() !== this.dpr) this.measure()
    }
    const pointer = this.pointer
    let released = false
    if (pointer !== null && !pointer.released && pointer.kind !== "pan") this.autoPan(pointer)
    if (pointer !== null && pointer.kind === "gesture" && pointer.gesture !== null) {
      if (!pointer.released && pointer.sample === null && pointer.viewKey !== viewKeyOf(engine.camera)) {
        pointer.sample = this.sampleAt(pointer)
        pointer.viewKey = viewKeyOf(engine.camera)
      }
      const sample = pointer.sample
      if (pointer.released && !pointer.shown) {
        if (sample !== null) engine.moveGesture(pointer.gesture, sample)
        pointer.sample = null
        pointer.shown = true
        released = true
      } else if (pointer.released) {
        this.finishRelease(pointer)
      } else if (sample !== null) {
        engine.moveGesture(pointer.gesture, sample)
        pointer.sample = null
        this.stats.lastInputFrameAt = now()
      }
    } else if (this.hoverPoint !== null && pointer === null) {
      const point = this.hoverPoint
      this.hoverPoint = null
      if (this.cropper.open) {
        const view = engine.camera
        this.host.style.cursor = this.spaceHeld
          ? ""
          : this.cropper.cursorAt(view, (point.x - view.x) * view.zoom, (point.y - view.y) * view.zoom)
        engine.hover(null)
      } else {
        if (engine.session.points.active && this.tools.tool === "select") {
          this.host.style.cursor = this.spaceHeld ? "" : hoverPoints(engine, { at: point, touch: this.touchy, density: this.overlay.pointsDensity })
          const hit = this.spaceHeld ? null : engine.pickAt(point, 3 / engine.camera.zoom)
          engine.hover(hit === engine.session.points.target ? null : hit)
        } else {
          const handle = this.tools.tool === "select" && !this.spaceHeld ? engine.pickHandle(point) : null
          const edge = handle === null ? this.canvasEdgeAt(point) : null
          this.host.style.cursor = handle !== null ? resizeCursor(handle) : edge !== null ? resizeCursor(edge) : ""
          engine.hover(handle === null && edge === null && !this.spaceHeld ? engine.pickAt(point, 3 / engine.camera.zoom) : null)
        }
      }
      this.stats.lastInputFrameAt = now()
    }
    engine.flush()
    if (engine.session.gesture === null && this.hold === null) this.planLayers()
    this.tiles.frame++
    this.syncSplit()
    const split = this.split
    if (split !== null) this.tiles.process(split.ids, split.variant)
    else this.tiles.process(this.liftIds, this.liftVariant)
    this.composeChanged()
    this.updateOverlay()
    const view = engine.camera
    const cameraKey = viewKeyOf(view)
    if (cameraKey !== this.cameraKey) {
      this.cameraKey = cameraKey
      this.onCamera?.(view)
      this.followCamera(view)
    }
    const toolKey = `${this.tools.revision}|${view.x}|${view.y}|${view.zoom}|${engine.session.selection.revision}|${engine.document.revision}|${engine.document.generation}|${engine.mode()}`
    if (toolKey !== this.toolKey) {
      this.toolKey = toolKey
      this.tools.render()
      this.textEditor.place(view)
    }
    const cropped = this.cropper.target
    if (cropped !== null && engine.document.byId.get(cropped.id) !== cropped) {
      if (this.pointer?.kind === "crop") this.pointer = null
      this.cropper.close()
      this.overlayKey = ""
    }
    this.cropper.render(view)
    this.chip.render(engine, this.pointHint() || (this.overlay.pointsCrowded ? crowdedHint : ""))
    this.penBar.render(this.tools)
    this.frameLabel.render(this.frameNow(), view)
    const elapsed = now() - start
    this.stats.frames++
    this.stats.composeMs = elapsed
    if (elapsed > this.stats.maxComposeMs) this.stats.maxComposeMs = elapsed
    if (released) this.stats.releaseShownAt = now()
    this.probe?.(this.stats, now())
    if (this.pumpTimer === null) this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null
      this.pump(4)
    }, 0)
  }

  private updateOverlay(): void {
    const engine = this.engine
    const view = engine.camera
    const editing = this.textEditor.target?.id ?? null
    const cropping = this.cropper.target?.id ?? null
    const key = `${engine.document.revision}|${engine.session.selection.revision}|${engine.session.hovered}|${
      engine.session.gesture === null ? "-" : `${engine.session.gesture.id}:${engine.view().gesture.revision}:${previewKey(engine.session.gesture.preview)}`
    }|${view.x}|${view.y}|${view.zoom}|${engine.view().gesture.box?.x}|${engine.view().gesture.box?.y}|${editing}|${engine.session.points.revision}|${
      this.textEditor.open
    }|${engine.mode()}|${this.tools.revision}|${this.tools.tool}|${cropping}|${this.stats.shown}|${
      this.framePreview === null ? "" : `${this.framePreview.x},${this.framePreview.y},${this.framePreview.width},${this.framePreview.height}`
    }`
    if (key === this.overlayKey) return
    this.overlayKey = key
    this.overlay.update(engine, {
      editing: this.textEditor.open ? editing ?? "new" : cropping,
      points: engine.session.points.active,
      pen: this.tools.tool === "path",
      draft: this.tools.draft(),
      width: this.width,
      height: this.height,
      frame: this.canvasDrag === null ? null : this.frameNow(),
      live: this.stats.shown === "live" || this.stats.shown === "moved" || (this.stats.shown === "layer" && this.transformPreview()?.moves === true)
    })
  }

  private pointHint(): string {
    const gesture = this.engine.session.gesture
    if (gesture === null) return ""
    if (gesture.intent.kind === "handle") return hintText(pointHints.independent, pointHints.angle)
    if (gesture.intent.kind === "bend") return hintText(pointHints.segment)
    if (gesture.intent.kind === "anchors") {
      return gesture.intent.pull ? hintText(pointHints.angle) : hintText(pointHints.axis, pointHints.noSnap)
    }
    if (gesture.intent.kind === "point-box") return hintText(pointHints.ratio, pointHints.centre)
    return ""
  }

  private sampleAt(pointer: Pointer): GestureSample {
    const point = this.worldAt({ clientX: pointer.lastX, clientY: pointer.lastY })
    return { x: point.x, y: point.y, shift: pointer.shift, alt: pointer.alt, mod: pointer.mod }
  }

  private autoPan(pointer: Pointer): void {
    if (pointer.kind === "gesture") {
      const gesture = this.engine.session.gesture
      if (gesture === null || !gesture.moved || gesture.intent.kind === "style") return
    } else if (!this.tools.busy) return
    const rect = this.host.getBoundingClientRect()
    const push = edgePan(pointer.lastX - rect.left, pointer.lastY - rect.top, rect.width, rect.height)
    if (push.dx === 0 && push.dy === 0) return
    const view = this.engine.camera
    this.moveView({ x: view.x + push.dx / view.zoom, y: view.y + push.dy / view.zoom, zoom: view.zoom })
    if (pointer.kind === "tool") {
      this.tools.move(this.worldAt({ clientX: pointer.lastX, clientY: pointer.lastY }), pointer.shift, pointer.alt, pointer.mod)
    }
  }

  private composeChanged(): void {
    const engine = this.engine
    const view = engine.camera
    const split = this.split
    const parts = [
      view.x,
      view.y,
      view.zoom,
      this.dpr,
      this.canvas.width,
      this.canvas.height,
      this.theme,
      engine.document.revision,
      engine.document.generation,
      this.frameNow(),
      this.tiles.edits,
      this.tiles.revision,
      split,
      split?.leaving,
      split?.variant,
      this.above,
      this.layer,
      this.overview,
      this.plan,
      this.liftVariant,
      this.candidate()?.path,
      this.editedId(),
      this.textEditor.open,
      this.cropper.open
    ]
    const still = engine.session.gesture === null && this.pointer === null && this.hold === null && this.tiles.settled
    if (still && this.composeParts.length === parts.length && parts.every((value, i) => value === this.composeParts[i])) return
    this.composeParts = parts
    this.compose()
  }

  private transformPreview(): { readonly matrix: Affine; readonly copy: boolean; readonly moves: boolean } | null {
    const gesture = this.engine.session.gesture
    if (gesture === null || gesture.preview.kind !== "transform" || gesture.points !== null) return null
    const matrix = gesture.preview.matrix
    return { matrix, copy: gesture.preview.copy, moves: isTranslation(matrix) }
  }

  private liveSet(): ReadonlyArray<Element> | null {
    const engine = this.engine
    const selection = engine.session.selection
    if (selection.size === 0 || selection.size > liveCap.elements) return null
    if (this.liveCache !== null && this.liveCache.selection === selection.revision && this.liveCache.revision === engine.document.revision) {
      return this.liveCache.elements
    }
    const out: Array<Element> = []
    let records = 0
    for (const id of selection.ids) {
      const element = engine.document.byId.get(id)
      if (element === undefined) continue
      if (element.type === "path") {
        records += element.path.count
        if (records > liveCap.records) return null
      }
      out.push(element)
    }
    out.sort((a, b) => a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : a.id < b.id ? -1 : 1)
    const elements = imagesFit(out) ? out : null
    this.liveCache = { selection: selection.revision, revision: engine.document.revision, elements }
    return elements
  }

  private liveReady(elements: ReadonlyArray<Element>): boolean {
    for (const element of elements) {
      if (element.type === "image" && element.assetId !== null && !this.images.ready(element.assetId)) return false
    }
    return true
  }

  private drawLive(elements: ReadonlyArray<Element>, matrix: Affine | null, skip: Id | null): void {
    const ctx = this.ctx
    const view = this.engine.camera
    const k = view.zoom * this.dpr
    const group = elements.length > 1
    ctx.save()
    ctx.setTransform(k, 0, 0, k, -Math.round(view.x * k), -Math.round(view.y * k))
    beginDraw(ctx)
    for (const element of elements) {
      if (element.id === skip) continue
      const shown = matrix === null ? element : isTranslation(matrix) ? transformElement(element, matrix) : resizeMember(element, matrix, group)
      drawElement(ctx, shown, this.images, k)
    }
    ctx.restore()
    beginDraw(ctx)
  }

  private placement(ox: number, oy: number): Placement {
    const view = this.engine.camera
    return { view, k: view.zoom * this.dpr, ox, oy }
  }

  private choose(range: VisibleRange, variant: number, ox: number, oy: number): PaintPlan {
    const revision = this.engine.document.revision
    const place = this.placement(ox, oy)
    const now = planSet(this.tiles, this.overview, range, variant, revision, place)
    const front = this.fronts.get(variant)
    if (now.gaps > 0 && front !== undefined && front !== revision) {
      const old = planSet(this.tiles, this.overview, range, variant, front, place)
      if (old.gaps === 0) return old
    }
    if (now.gaps === 0) {
      if (front !== revision) this.tiles.dropPrevious(variant)
      this.fronts.set(variant, revision)
    }
    return now
  }

  private drawSet(range: VisibleRange, variant: number, ox: number, oy: number): PaintPlan {
    const plan = this.choose(range, variant, ox, oy)
    runPlan(this.ctx, plan, this.overview, this.placement(ox, oy))
    return plan
  }

  private setReady(range: VisibleRange, variant: number): boolean {
    return planSet(this.tiles, this.overview, range, variant, this.engine.document.revision, this.placement(0, 0)).gaps === 0
  }

  private compose(): void {
    const ctx = this.ctx
    const engine = this.engine
    const view = engine.camera
    const dpr = this.dpr
    const k = view.zoom * dpr
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = true
    ctx.fillStyle = this.theme.background
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    const frame = this.frameNow()
    const fx = Math.round((frame.x - view.x) * k)
    const fy = Math.round((frame.y - view.y) * k)
    const fw = Math.round((frame.x + frame.width - view.x) * k) - fx
    const fh = Math.round((frame.y + frame.height - view.y) * k) - fy
    ctx.fillStyle = frame.color
    ctx.fillRect(fx, fy, fw, fh)
    const range = visibleRange(view, this.width, this.height, dpr)
    const revision = engine.document.revision
    const transform = this.transformPreview()
    const hold = this.hold
    const edited = this.editedId()
    const live = this.liveSet()
    const liveOk = live !== null && this.liveReady(live)
    let exact = false
    let shown: Shown = "tiles"
    if (transform === null && hold === null && this.split !== null && this.composeSplit(range)) {
      shown = "split"
    } else if (transform === null && hold === null && this.editsAlone(edited)) {
      shown = "lifted"
    } else if (hold !== null && hold.live && hold.plan === "all" && liveOk) {
      this.drawLive(live!, null, null)
      shown = "live"
    } else if (this.plan === "all" && ((transform !== null && transform.moves && !transform.copy) || (hold?.plan === "all" && !hold.live))) {
      const dx = transform !== null ? transform.matrix.e : hold!.dx
      const dy = transform !== null ? transform.matrix.f : hold!.dy
      this.drawSet(range, 0, Math.round(dx * k), Math.round(dy * k))
      shown = "moved"
    } else if (this.plan === "all" && transform !== null && !transform.copy && liveOk) {
      this.drawLive(live!, transform.matrix, null)
      shown = "live"
    } else if (
      this.plan === "lift" && this.liftVariant !== 0 &&
      ((transform !== null && !transform.copy && (liveOk || transform.moves)) || hold?.plan === "lift" || (edited !== null && this.liftIds?.has(edited) === true)) &&
      this.setReady(range, this.liftVariant)
    ) {
      const layer = this.layer
      const offset = transform !== null && transform.moves ? transform.matrix : hold !== null && !hold.live ? translation(hold.dx, hold.dy) : null
      const layerReady = layer !== null && layer.variant === this.liftVariant
      if (transform !== null) this.coverFrom = null
      if (liveOk && (hold === null || hold.live)) {
        this.drawSet(range, this.liftVariant, 0, 0)
        this.drawLive(live!, transform?.matrix ?? null, edited)
        shown = "live"
      } else if (offset !== null && layerReady && edited === null) {
        this.drawSet(range, this.liftVariant, 0, 0)
        const s = k / layer.scale
        ctx.drawImage(
          layer.bitmap,
          Math.round((layer.x - view.x) * k) + Math.round(offset.e * k),
          Math.round((layer.y - view.y) * k) + Math.round(offset.f * k),
          layer.bitmap.width * s,
          layer.bitmap.height * s
        )
        shown = "layer"
      } else if (edited !== null && transform === null && hold === null) {
        this.drawSet(range, this.liftVariant, 0, 0)
        shown = "lifted"
      } else {
        exact = this.drawSet(range, 0, 0, 0).full
      }
    } else if (
      this.plan === "lift" && this.liftVariant !== 0 && edited === null && liveOk &&
      ((transform !== null && !transform.copy && hold === null) ||
        (transform === null && hold !== null && hold.live && hold.plan === "lift" && this.coverFrom?.variant === this.liftVariant))
    ) {
      const plan = this.drawSet(range, 0, 0, 0)
      const from = hold === null ? live! : this.coverFrom!.elements
      if (hold === null || plan.revision !== revision) this.coverUnder(from, fx, fy, fw, fh, frame.color)
      this.drawLive(live!, transform?.matrix ?? null, null)
      if (hold === null) this.coverFrom = { variant: this.liftVariant, elements: live! }
      shown = "live"
    } else if (transform !== null && transform.copy && liveOk) {
      exact = this.drawSet(range, 0, 0, 0).full
      this.drawLive(live!, transform.matrix, null)
      shown = "live"
    } else if (transform !== null && transform.copy && transform.moves && this.layer !== null && this.layer.variant === this.liftVariant) {
      this.drawSet(range, 0, 0, 0)
      const layer = this.layer
      const s = k / layer.scale
      ctx.drawImage(
        layer.bitmap,
        Math.round((layer.x - view.x) * k) + Math.round(transform.matrix.e * k),
        Math.round((layer.y - view.y) * k) + Math.round(transform.matrix.f * k),
        layer.bitmap.width * s,
        layer.bitmap.height * s
      )
      shown = "layer"
    } else {
      exact = this.drawSet(range, 0, 0, 0).full
    }
    if (hold !== null) {
      const next = hold.plan === "all" && !hold.live ? -1 : 0
      const stale = revision !== hold.revision
      const ready = !stale && this.tiles.settled && this.tilesExact(range, next)
      if (ready || stale || (shown !== "live" && shown !== "layer" && shown !== "moved")) {
        this.hold = null
        if (hold.plan === "all" && !hold.live) {
          if (ready) this.tiles.promote(-1, 0)
          else this.tiles.dropVariant(-1)
          this.fronts.delete(-1)
        }
        this.stats.exactAt = now()
        this.compose()
        return
      }
    }
    this.textEditor.veil(edited !== null && shown !== "lifted" && shown !== "live")
    this.dimOutside(fx, fy, fw, fh)
    this.drawMarks(fx, fy, fw, fh)
    this.stats.exact = exact && this.tiles.settled && this.tiles.revision === revision
    if (this.stats.exact && this.stats.exactAt === 0) this.stats.exactAt = now()
    this.stats.holding = this.hold !== null
    this.stats.plan = this.plan
    this.stats.shown = shown
    this.stats.tiles = this.tiles.entries.size
  }

  private coverUnder(from: ReadonlyArray<Element>, fx: number, fy: number, fw: number, fh: number, color: string): void {
    const engine = this.engine
    const view = engine.camera
    const k = view.zoom * this.dpr
    const revision = engine.document.revision
    let cover = this.coverCache
    if (cover === null || cover.from !== from || cover.revision !== revision || cover.zoom !== view.zoom) {
      const pad = 3 / k
      const boxes = new Float64Array(from.length * 4)
      const skip = new Set<Id>()
      for (const element of from) skip.add(element.id)
      const found = new Map<Id, Element>()
      const ids: Array<Id> = []
      let records = 0
      let over = false
      for (let i = 0; i < from.length && !over; i++) {
        paintBounds(from[i]!, boxes, i * 4)
        const x0 = boxes[i * 4]! - pad
        const y0 = boxes[i * 4 + 1]! - pad
        const x1 = boxes[i * 4 + 2]! + pad
        const y1 = boxes[i * 4 + 3]! + pad
        engine.queryRect({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, ids, liveCap.elements + from.length + 1)
        for (const id of ids) {
          if (skip.has(id) || found.has(id)) continue
          const element = engine.document.byId.get(id)
          if (element === undefined || !element.visible) continue
          if (element.type === "path") records += element.path.count
          found.set(id, element)
        }
        over = found.size > liveCap.elements || records > liveCap.records
      }
      const under = Array.from(found.values())
      under.sort((a, b) => a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : a.id < b.id ? -1 : 1)
      cover = { from, revision, zoom: view.zoom, boxes, pad, under: over || !imagesFit([...from, ...under]) ? null : under }
      this.coverCache = cover
    }
    const ctx = this.ctx
    const world = () => ctx.setTransform(k, 0, 0, k, -Math.round(view.x * k), -Math.round(view.y * k))
    ctx.save()
    world()
    ctx.beginPath()
    const { boxes, pad } = cover
    for (let i = 0; i < boxes.length; i += 4) {
      ctx.rect(boxes[i]! - pad, boxes[i + 1]! - pad, boxes[i + 2]! - boxes[i]! + pad * 2, boxes[i + 3]! - boxes[i + 1]! + pad * 2)
    }
    ctx.clip()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = this.theme.background
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.fillStyle = color
    ctx.fillRect(fx, fy, fw, fh)
    if (cover.under !== null && this.liveReady(cover.under)) {
      world()
      beginDraw(ctx)
      for (const element of cover.under) drawElement(ctx, element, this.images, k)
    }
    ctx.restore()
    beginDraw(ctx)
  }

  private editsAlone(edited: Id | null): boolean {
    if (edited === null || this.plan !== "all") return false
    const selection = this.engine.session.selection
    return selection.size === 1 && selection.primary === edited
  }

  private editedId(): Id | null {
    return this.textEditor.target?.id ?? this.cropper.target?.id ?? null
  }

  private dimOutside(x: number, y: number, width: number, height: number): void {
    const ctx = this.ctx
    const w = this.canvas.width
    const h = this.canvas.height
    if (x <= 0 && y <= 0 && x + width >= w && y + height >= h) return
    ctx.save()
    ctx.globalAlpha = outsideDim
    ctx.fillStyle = this.theme.background
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.rect(x, y, width, height)
    ctx.fill("evenodd")
    ctx.restore()
  }

  private drawMarks(x: number, y: number, width: number, height: number): void {
    const ctx = this.ctx
    const dpr = this.dpr
    const line = Math.max(1, Math.round(dpr))
    const half = line / 2
    ctx.save()
    ctx.lineWidth = line
    ctx.strokeStyle = this.theme.edge
    ctx.strokeRect(x - half, y - half, width + line, height + line)
    const gap = Math.round(6 * dpr)
    const reach = Math.round(16 * dpr)
    ctx.strokeStyle = this.theme.marks
    ctx.beginPath()
    for (const [cx, sx] of [[x, -1], [x + width, 1]] as const) {
      for (const [cy, sy] of [[y, -1], [y + height, 1]] as const) {
        const lx = cx - sx * half
        const ly = cy - sy * half
        ctx.moveTo(cx + sx * gap, ly)
        ctx.lineTo(cx + sx * (gap + reach), ly)
        ctx.moveTo(lx, cy + sy * gap)
        ctx.lineTo(lx, cy + sy * (gap + reach))
      }
    }
    ctx.stroke()
    ctx.restore()
  }

  private tilesExact(range: VisibleRange, variant: number): boolean {
    const revision = this.engine.document.revision
    for (let r = range.r0; r <= range.r1; r++) {
      for (let c = range.c0; c <= range.c1; c++) {
        const entry = this.tiles.get(variant, range.scale, c, r)
        if (entry === undefined || entry.revision !== revision || entry.dirty) return false
      }
    }
    return true
  }

  private pump(budgetMs: number): void {
    if (this.closed) return
    const engine = this.engine
    const start = now()
    this.mirror.encode(budgetMs, (message) => this.port.send(message))
    if (this.indexJob === 0 && engine.indexDue()) {
      const input = engine.indexInput()
      this.indexJob = this.job++
      this.port.send({ kind: "index", job: this.indexJob, input }, [input.slots.buffer, input.boxes.buffer])
    }
    if (engine.replayIndex(Math.max(0.5, budgetMs - (now() - start)))) this.wake()
    this.assetFeed?.sync(this.engine.indexes.docAssetRefs.keys())
    if (!this.mirror.idle) {
      if (!this.pumpQueued) {
        this.pumpQueued = true
        this.pumpChannel.port2.postMessage(0)
      }
      return
    }
    const selection = engine.session.selection
    if (this.plan === "lift" && this.hold === null) {
      const live = this.liveSet()
      if (live === null || !this.liveReady(live)) this.requestLayer()
    }
    this.requestAbove()
    const drawing = this.tools.creating
    const snapRevision = drawing ? emptySelection.revision : selection.revision
    const snapKey = `${snapRevision}|${engine.document.revision}`
    if (
      (drawing || selection.size > 0) && this.snapJob === 0 && snapKey !== this.snapFor && engine.session.gesture === null
    ) {
      this.snapFor = snapKey
      this.snapJob = this.job++
      this.port.send({ kind: "snap", job: this.snapJob, selectionRevision: snapRevision })
    }
    this.requestTiles()
  }

  private requestTiles(): void {
    if (this.port.inFlight >= tileLimits.inFlight) return
    const engine = this.engine
    const revision = engine.document.revision
    const view = engine.camera
    const range = visibleRange(view, this.width, this.height, this.dpr)
    const lift = this.plan === "lift" && this.liftVariant !== 0 ? [this.liftVariant] : []
    const split = this.split
    const variants: Array<number> = split !== null
      ? split.leaving ? [0] : [split.variant, 0]
      : this.hold !== null
      ? this.hold.plan === "all" && !this.hold.live ? [-1] : [0, ...lift]
      : engine.session.gesture !== null
      ? [...lift, 0]
      : [0, ...lift]
    const keep = new Set<string>()
    const cx = (range.c0 + range.c1) / 2
    const cy = (range.r0 + range.r1) / 2
    for (const variant of variants) {
      const wanted: Array<TileSpec> = []
      for (let r = range.r0; r <= range.r1; r++) {
        for (let c = range.c0; c <= range.c1; c++) {
          const key = tileKey(variant, range.scale, c, r)
          keep.add(key)
          const entry = this.tiles.entries.get(key)
          if (entry !== undefined && entry.revision === revision && !entry.dirty) continue
          if (this.requested.get(key) === revision) continue
          wanted.push({ scale: range.scale, col: c, row: r })
        }
      }
      wanted.sort((a, b) => Math.hypot(a.col - cx, a.row - cy) - Math.hypot(b.col - cx, b.row - cy))
      while (wanted.length > 0 && this.port.inFlight < tileLimits.inFlight) {
        const batch = wanted.splice(0, tileLimits.perJob)
        for (const spec of batch) this.requested.set(tileKey(variant, spec.scale, spec.col, spec.row), revision)
        this.port.send({ kind: "tiles", job: this.job++, variant, tiles: batch })
      }
      if (wanted.length > 0) {
        this.tiles.trim(keep)
        return
      }
    }
    this.tiles.trim(keep)
    const at = now()
    if (
      this.port.inFlight < tileLimits.inFlight && this.overviewJob === 0 &&
      (this.overview === null ? this.overviewEmpty !== revision : this.overview.revision !== revision) &&
      at - this.overviewAskedAt > 500
    ) {
      this.overviewAskedAt = at
      this.overviewJob = this.job++
      this.port.send({ kind: "overview", job: this.overviewJob, px: overviewPx })
    }
  }

  private received(message: FromWorker): void {
    this.wake()
    const engine = this.engine
    switch (message.kind) {
      case "tiles": {
        for (const tile of message.tiles) {
          const key = tileKey(message.variant, tile.spec.scale, tile.spec.col, tile.spec.row)
          if (this.requested.get(key) !== undefined && this.requested.get(key)! <= message.revision) this.requested.delete(key)
          const fresh = message.variant <= 0 || message.variant === this.liftVariant || message.variant === this.split?.variant
          if (!fresh || !this.tiles.put(message.variant, message.generation, message.revision, tile.spec, tile.bitmap)) {
            tile.bitmap.close()
          }
        }
        return
      }
      case "layer": {
        if (this.split !== null && message.variant === this.split.variant && message.generation === engine.document.generation) {
          if (this.above !== null && this.above.variant === message.variant && this.above.revision > message.revision) {
            message.bitmap.close()
            return
          }
          this.above?.bitmap.close()
          this.above = {
            variant: message.variant,
            revision: message.revision,
            x: message.x,
            y: message.y,
            scale: message.scale,
            bitmap: message.bitmap
          }
          return
        }
        if (message.variant !== this.liftVariant || message.generation !== engine.document.generation) {
          message.bitmap.close()
          return
        }
        this.layer?.bitmap.close()
        this.layer = {
          variant: message.variant,
          revision: message.revision,
          x: message.x,
          y: message.y,
          scale: message.scale,
          bitmap: message.bitmap
        }
        return
      }
      case "overview": {
        if (message.job === this.overviewJob) this.overviewJob = 0
        if (message.generation !== engine.document.generation) {
          message.bitmap?.close()
          return
        }
        if (message.bitmap === null) {
          this.overview?.bitmap.close()
          this.overview = null
          this.overviewEmpty = message.revision
          return
        }
        this.overview?.bitmap.close()
        this.overview = {
          revision: message.revision,
          x: message.x,
          y: message.y,
          scale: message.scale,
          bitmap: message.bitmap
        }
        return
      }
      case "index":
        if (message.job === this.indexJob) this.indexJob = 0
        engine.installIndex(message.built)
        return
      case "snap":
        if (message.job === this.snapJob) this.snapJob = 0
        if (!engine.installSnap(message.snap)) this.snapFor = ""
        return
      case "resync":
        this.mirror.snapshot()
        this.requested.clear()
        this.indexJob = 0
        this.snapJob = 0
        this.overviewJob = 0
        this.layerAskedFor = ""
        this.aboveAsked = ""
        if (this.split !== null) {
          const target = engine.document.byId.get(this.split.target)
          if (target !== undefined) this.port.send({ kind: "split", variant: this.split.variant, key: target.orderKey, id: target.id })
        }
        this.stats.mode = this.port.mode
        if (this.plan === "lift") {
          const selection = engine.session.selection
          this.port.send({ kind: "lift", variant: this.liftVariant, ids: selection.ids })
        }
        return
      case "asset":
        this.tiles.staleAll()
        this.requested.clear()
        return
      case "failed":
        this.onEvent({ kind: "notice", text: "Drawing stopped. Reload the page to draw again." })
        return
    }
  }

  view(): View {
    return this.engine.camera
  }

  restoreView(view: View): void {
    this.moveView(view)
  }

  fit(): void {
    this.engine.moveCamera(fitRect(this.worldBox(), this.width, this.height, 1.1, 64))
  }

  fitSelection(): void {
    const box = this.engine.view().selection.box
    if (box === null) return
    this.engine.moveCamera(fitRect(box, this.width, this.height, 1.6, 8))
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.raf !== 0) cancelAnimationFrame(this.raf)
    if (this.pumpTimer !== null) clearTimeout(this.pumpTimer)
    if (this.deferTimer !== null) clearTimeout(this.deferTimer)
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup()
    this.assetFeed?.close()
    this.port.close()
    this.tiles.free()
    this.layer?.bitmap.close()
    this.above?.bitmap.close()
    this.overview?.bitmap.close()
    this.images.close()
    this.textEditor.remove()
    this.cropper.remove()
    this.frameLabel.remove()
    this.chip.remove()
    this.penBar.remove()
    this.overlay.remove()
    this.canvas.remove()
  }
}
