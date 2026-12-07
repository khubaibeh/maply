import { isTranslation, paintBounds, resizeMember, shapeRect, transformElement, turnElement } from "../domain/geometry.ts"
import { type Affine, type CanvasFrame, changeAfter, changeBefore, changeId, type Element, type Id, type PathElement, type Point, type Rect, type View } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import type { Preview } from "../engine/session.ts"
import { clampView, fitRect, nextZoom, sameView, unionRect, zoomAt } from "./camera/camera.ts"
import { type Pointer, type StageEvent, StageInput, viewKeyOf } from "./input/stageInput.ts"
import { beginDraw, drawElement, noAssets } from "./raster/draw.ts"
import { Overlay } from "./overlays/overlay.ts"
import { hintText, pointHints } from "../ui/keys.ts"
import { PenBar } from "./tools/penBar.ts"
import { PointChip } from "./points/pointChip.ts"
import { hoverPoints } from "./points/pointInput.ts"
import { newTextSize, TextEditor } from "./tools/textEditor.ts"
import { contentStyle, Tools } from "./tools/tools.ts"
import { Cropper } from "./tools/cropper.ts"
import { installCursors, resizeCursor, turnCursor } from "./cursors/cursors.ts"
import { turnHandle } from "../engine/steps.ts"
import type { AssetSource } from "./assets.ts"
import { EmptyHint } from "./overlays/emptyHint.ts"
import { FrameLabel } from "./overlays/frameLabel.ts"
import type { PortMode } from "./raster/port.ts"
import { type LayerMessage, WorkerSync } from "./raster/workerSync.ts"
import { chooseComposition, type Cover, type Hold, type Layer, layerCovers, layerWindow, type Plan, planLayers } from "./compose/layers.ts"
import { type PaintPlan, type Placement, planSet, runPlan } from "./compose/painter.ts"
import { imagesFit, MainImages } from "./raster/mainImages.ts"
import { bucketFor, shiftBoxes, TileCache, type VisibleRange, visibleRange } from "./compose/tiles.ts"

export interface StageTheme {
  readonly background: string
  readonly dot: string
  readonly marks: string
  readonly edge: string
  readonly shadow: string
}

export interface StageOptions {
  readonly now: () => number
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

export const defaultTheme: StageTheme = { background: "#f7f7f7", dot: "#e3e3e3", marks: "#8a8a8a", edge: "rgba(0, 0, 0, 0.08)", shadow: "rgba(0, 0, 0, 0.06)" }

const idleFrameLimit = 1

const currentDpr = (): number => Math.min(3, Math.max(1, window.devicePixelRatio || 1))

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

type Shown = "tiles" | "split" | "moved" | "live" | "layer" | "lifted"

const liveCap = { elements: 400, records: 40_000 } as const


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

export class Stage {
  readonly canvas: HTMLCanvasElement
  readonly stats: StageStats
  probe: ((stats: StageStats, time: number) => void) | null = null
  private readonly host: HTMLElement
  private readonly now: () => number
  private readonly engine: EngineCore
  private readonly ctx: CanvasRenderingContext2D
  private readonly overlay: Overlay
  private readonly sync: WorkerSync
  readonly input: StageInput
  private readonly tiles = new TileCache()
  private readonly cleanups: Array<() => void> = []
  private theme: StageTheme
  private checker: { readonly cell: number; readonly pattern: CanvasPattern } | null = null
  private dots: { readonly cell: number; readonly pattern: CanvasPattern } | null = null
  private readonly tools: Tools
  private toolKey = ""
  private readonly onPointer: ((at: Point | null) => void) | null
  private readonly onCamera: ((view: View) => void) | null
  private cameraKey = ""
  private readonly assets: AssetSource | null
  private width = 1
  private height = 1
  private sized = false
  private windowSize = { width: 0, height: 0 }
  private dpr = 1
  private raf = 0
  private pumpTimer: ReturnType<typeof setTimeout> | null = null
  private plan: Plan = "none"
  private liftVariant = 0
  private liftIds: ReadonlySet<Id> | null = null
  private layer: Layer | null = null
  private layerJob = 0
  private layerAskedFor = ""
  private hold: Hold | null = null
  private readonly fronts = new Map<number, number>()
  private liveCache: { readonly selection: number; readonly revision: number; readonly elements: ReadonlyArray<Element> | null } | null = null
  private coverFrom: Cover | null = null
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
  private readonly textEditor: TextEditor
  private readonly cropper: Cropper
  private readonly frameLabel: FrameLabel
  private readonly emptyHint: EmptyHint
  private hintShown = false
  private readonly chip: PointChip
  private readonly penBar: PenBar
  private boundsCache: { generation: number; revision: number; rect: Rect | null } | null = null
  private overlayKey = ""
  private closed = false
  private idleFrames = 0
  private idleKey = ""
  private dprDue = true
  private composeParts: ReadonlyArray<unknown> = []
  private composedStill = false

  constructor(host: HTMLElement, engine: EngineCore, options: StageOptions) {
    this.now = options.now
    this.host = host
    this.engine = engine
    this.theme = options.theme ?? defaultTheme
    this.onPointer = options.onPointer ?? null
    this.onCamera = options.onCamera ?? null
    this.assets = options.assets ?? null
    this.images = new MainImages(this.assets, () => this.wake())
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
    installCursors(host)
    this.textEditor = new TextEditor(host, (result) => this.input.textDone(result), () => engine.document.canvas)
    this.cropper = new Cropper(host, this.assets, {
      apply: () => {
        this.input.finishCrop()
        this.wake()
      },
      cancel: () => {
        this.input.cancelCrop()
        this.wake()
      },
      changed: () => this.wake()
    })
    this.chip = new PointChip(host, engine, () => this.wake())
    this.frameLabel = new FrameLabel(host, () => {
      if (this.cropper.open) this.input.finishCrop()
      engine.select({ kind: "none" })
    })
    this.emptyHint = new EmptyHint(host)
    this.tools = new Tools(host, this.overlay.svg, engine, {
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
    this.sync = new WorkerSync({
      engine,
      tiles: this.tiles,
      now: this.now,
      wake: () => this.wake(),
      size: () => ({ width: this.width, height: this.height, dpr: this.dpr }),
      layers: () => {
        if (this.plan === "lift" && this.hold === null) {
          const live = this.liveSet()
          if (live === null || !this.liveReady(live)) this.requestLayer()
        }
        this.requestAbove()
      },
      variants: () => this.tileVariants(),
      accepts: (variant) => variant <= 0 || variant === this.liftVariant || variant === this.split?.variant,
      creating: () => this.tools.creating,
      layer: (message) => this.layerArrived(message),
      resynced: () => this.resynced(),
      notice: (text) => onEvent({ kind: "notice", text })
    }, this.assets, options.worker ?? true)
    this.stats = {
      frames: 0,
      composeMs: 0,
      maxComposeMs: 0,
      exact: false,
      holding: false,
      plan: "none",
      shown: "tiles",
      mode: this.sync.port.mode,
      tiles: 0,
      lastInputAt: 0,
      lastInputFrameAt: 0,
      releaseAt: 0,
      releaseShownAt: 0,
      exactAt: 0
    }
    this.input = new StageInput({
      engine,
      host,
      canvas: this.canvas,
      tools: this.tools,
      textEditor: this.textEditor,
      cropper: this.cropper,
      chip: this.chip,
      frameLabel: this.frameLabel,
      penBar: this.penBar,
      overlay: this.overlay,
      stats: this.stats,
      onEvent,
      onPointer: this.onPointer
    }, {
      wake: () => this.wake(),
      closed: () => this.closed,
      width: () => this.width,
      height: () => this.height,
      planLayers: () => this.planLayers(),
      finishRelease: (pointer) => this.finishRelease(pointer),
      dirtyOverlay: () => {
        this.overlayKey = ""
      },
      moveView: (view) => this.moveView(view),
      zoomAround: (next, sx, sy) => this.zoomAround(next, sx, sy)
    })
    this.mount()
  }

  private mount(): void {
    const engine = this.engine
    this.cleanups.push(engine.attachStage(() => this.wake(), () => this.input.settle()))
    this.cleanups.push(engine.onScene((change) => {
      this.sync.mirror.enqueue(change)
      this.tiles.invalidate(change, shiftBoxes(change, (slots) => engine.indexes.core.measure(slots)))
      if (change.kind === "load") this.resetLift()
      else this.holdLive(change)
      this.splitChanged(change)
      this.wake()
    }))
    this.sync.mirror.snapshot()
    this.tiles.reset(engine.document.generation, engine.document.revision)
    const resize = new ResizeObserver(() => {
      this.input.forgetRect()
      if (this.measure()) this.paintNow()
    })
    resize.observe(this.host)
    this.cleanups.push(() => resize.disconnect())
    this.measure()
    this.cleanups.push(this.sync.listen())
    this.listen(this.host, "pointerdown", (event) => this.input.pointerDown(event as PointerEvent))
    this.listen(this.host, "pointermove", (event) => this.input.pointerMove(event as PointerEvent))
    this.listen(this.host, "pointerup", (event) => this.input.pointerUp(event as PointerEvent))
    this.listen(this.host, "pointercancel", () => this.input.pointerCancel())
    this.listen(this.host, "pointerenter", () => this.input.pointerEnter())
    this.listen(this.host, "pointerleave", () => this.input.pointerLeave())
    this.listen(this.host, "lostpointercapture", (event) => this.input.lostCapture(event as PointerEvent))
    this.listen(this.host, "contextmenu", (event) => this.input.contextMenu(event as MouseEvent))
    this.listen(this.host, "wheel", (event) => this.input.wheel(event as WheelEvent), { passive: false })
    this.listen(this.host, "keydown", (event) => this.input.keyDown(event as KeyboardEvent))
    this.listen(window, "keydown", (event) => this.input.spaceKey(event as KeyboardEvent, true), { capture: true })
    this.listen(window, "keydown", (event) => this.input.routeKey(event as KeyboardEvent), { capture: true })
    this.listen(window, "keyup", (event) => this.input.spaceKey(event as KeyboardEvent, false), { capture: true })
    this.listen(window, "blur", () => this.input.releaseSpace())
    const forgetRect = () => this.input.forgetRect()
    for (const type of ["resize", "scroll", "keydown"]) {
      window.addEventListener(type, forgetRect, { capture: true, passive: true })
      this.cleanups.push(() => window.removeEventListener(type, forgetRect, { capture: true }))
    }
    this.listen(document, "visibilitychange", () => {
      if (document.visibilityState !== "visible") this.input.releaseSpace()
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
    const active = this.input.pointer !== null || this.input.deferred !== null || this.hold !== null ||
      engine.session.gesture !== null || engine.framesPending() || !this.tiles.settled || this.input.hoverPoint !== null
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

  private measure(): boolean {
    const rect = this.host.getBoundingClientRect()
    if (this.sized && (rect.width === 0 || rect.height === 0)) return false
    const width = Math.max(1, rect.width)
    const height = Math.max(1, rect.height)
    const dpr = currentDpr()
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(height * dpr)
    if (this.sized && width === this.width && height === this.height && pixelWidth === this.canvas.width && pixelHeight === this.canvas.height) {
      return false
    }
    const windowSize = { width: window.innerWidth, height: window.innerHeight }
    const windowChanged = windowSize.width !== this.windowSize.width || windowSize.height !== this.windowSize.height
    this.windowSize = windowSize
    const resized = this.sized && windowChanged && (width !== this.width || height !== this.height)
    const camera = this.engine.camera
    const fitted = resized && sameView(camera, fitRect(this.worldBox(), this.width, this.height, 1.1, 64))
    const shift = { x: (this.width - width) / 2 / camera.zoom, y: (this.height - height) / 2 / camera.zoom }
    this.width = width
    this.height = height
    this.dpr = dpr
    this.sized = true
    this.canvas.width = pixelWidth
    this.canvas.height = pixelHeight
    this.overlayKey = ""
    this.composeParts = []
    if (fitted) this.fit()
    else if (resized) this.moveView({ x: camera.x + shift.x, y: camera.y + shift.y, zoom: camera.zoom })
    this.wake()
    return true
  }

  private paintNow(): void {
    if (this.closed) return
    if (this.raf !== 0) {
      cancelAnimationFrame(this.raf)
      this.raf = 0
    }
    this.frame(this.now())
    if (this.busy()) this.schedule()
  }

  private schedule(): void {
    if (this.raf !== 0 || this.closed) return
    this.raf = requestAnimationFrame((time) => {
      this.raf = 0
      this.frame(time)
      if (this.busy()) this.schedule()
    })
  }

  private finishRelease(pointer: Pointer): void {
    const engine = this.engine
    if (pointer.gesture === null) {
      this.input.pointer = null
      return
    }
    if (pointer.sample !== null) engine.moveGesture(pointer.gesture, pointer.sample)
    pointer.sample = null
    const gesture = engine.session.gesture
    const preview = gesture?.preview
    const dragged = gesture?.moved === true
    const moved = preview?.kind === "transform" && !preview.copy && this.plan !== "none" && isTranslation(preview.matrix)
    const dx = moved ? preview.matrix.e : 0
    const dy = moved ? preview.matrix.f : 0
    const outcome = engine.commitGesture(pointer.gesture)
    this.input.pointer = null
    if (moved && outcome.kind === "applied" && (this.plan === "all" || this.hold === null)) {
      this.hold = { dx, dy, plan: this.plan, variant: this.liftVariant, revision: engine.document.revision, live: false }
    }
    if (!dragged && pointer.after !== null) pointer.after()
    else if (!dragged && pointer.toggle !== null) engine.select({ kind: "toggle", id: pointer.toggle })
    else if (!dragged && pointer.narrow !== null) engine.select({ kind: "set", ids: [pointer.narrow] })
    else if (!dragged && pointer.clearOnClick) engine.select({ kind: "none" })
  }

  private frameNow(): CanvasFrame {
    return this.input.framePreview ?? this.engine.document.canvas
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

  setTheme(theme: StageTheme): void {
    this.theme = theme
    this.checker = null
    this.dots = null
    this.wake()
  }

  private backdrop(): string | CanvasPattern {
    const cell = Math.max(2, Math.round(16 * this.dpr))
    if (this.dots !== null && this.dots.cell === cell) return this.dots.pattern
    const tile = document.createElement("canvas")
    tile.width = cell
    tile.height = cell
    const ctx = tile.getContext("2d")
    if (ctx === null) return this.theme.background
    ctx.fillStyle = this.theme.background
    ctx.fillRect(0, 0, cell, cell)
    ctx.fillStyle = this.theme.dot
    ctx.beginPath()
    ctx.arc(cell / 2, cell / 2, this.dpr, 0, Math.PI * 2)
    ctx.fill()
    const pattern = this.ctx.createPattern(tile, "repeat")
    if (pattern === null) return this.theme.background
    this.dots = { cell, pattern }
    return pattern
  }

  private paper(color: string): string | CanvasPattern {
    if (color !== "none") return color
    const cell = Math.max(1, Math.round(6 * this.dpr))
    if (this.checker !== null && this.checker.cell === cell) return this.checker.pattern
    const tile = document.createElement("canvas")
    tile.width = cell * 2
    tile.height = cell * 2
    const ctx = tile.getContext("2d")
    if (ctx === null) return this.theme.background
    ctx.fillStyle = this.theme.background
    ctx.fillRect(0, 0, cell * 2, cell * 2)
    ctx.fillStyle = this.theme.edge
    ctx.fillRect(0, 0, cell, cell)
    ctx.fillRect(cell, cell, cell, cell)
    const pattern = this.ctx.createPattern(tile, "repeat")
    if (pattern === null) return this.theme.background
    this.checker = { cell, pattern }
    return pattern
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
    const moves = change.commit.changeSet.moves
    let inside = (elements.length > 0 || moves !== undefined) && change.commit.changeSet.canvas === undefined
    for (const element of elements) {
      const before = changeBefore(element)
      const after = changeAfter(element)
      if (before === null || after === null || !selection.membership.has(changeId(element))) inside = false
    }
    if (moves !== undefined) {
      for (const move of moves) {
        if (move.ids === selection.ids) continue
        for (const id of move.ids) {
          if (!selection.membership.has(id)) {
            inside = false
            break
          }
        }
      }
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
    if (
      changeSet.canvas !== undefined || changeSet.elements.some((element) => changeId(element) !== split.target) ||
      changeSet.moves?.some((move) => move.ids.some((id) => id !== split.target)) === true
    ) {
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
    this.sync.port.send({ kind: "split", variant, key: element.orderKey, id: element.id })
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
    this.sync.port.send({
      kind: "layer",
      job: this.sync.nextJob(),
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
    const next = planLayers(selection, engine.document.byId.size, engine.session.points.active)
    this.plan = next.kind
    this.liftVariant = next.kind === "none" ? 0 : next.variant
    this.liftIds = next.kind === "lift" ? next.ids : null
    if (next.kind === "lift") this.sync.port.send({ kind: "lift", variant: next.variant, ids: selection.ids })
    if (previous !== 0 && previous !== this.liftVariant) this.tiles.dropVariant(previous)
    if (this.layer !== null && this.layer.variant !== this.liftVariant) {
      this.layer.bitmap.close()
      this.layer = null
    }
  }

  private requestLayer(): void {
    if (this.plan !== "lift") return
    const engine = this.engine
    const box = engine.projections.get("selection").box
    if (box === null) return
    const view = engine.camera
    const preview = engine.session.gesture?.preview
    const drag = preview?.kind === "transform" && !preview.copy && isTranslation(preview.matrix) ? preview.matrix : null
    const area = layerWindow(box, view, this.width, this.height, bucketFor(view.zoom, this.dpr), drag)
    if (area === null) return
    const layer = this.layer
    if (
      layer !== null && layer.variant === this.liftVariant && layer.revision === engine.document.revision &&
      layerCovers(layer, area, view, this.width, this.height, drag)
    ) return
    const key = `${this.liftVariant}|${engine.document.revision}|${area.key}`
    if (key === this.layerAskedFor) return
    this.layerAskedFor = key
    this.layerJob = this.sync.nextJob()
    this.sync.port.send({
      kind: "layer",
      job: this.layerJob,
      variant: this.liftVariant,
      x: area.x0,
      y: area.y0,
      scale: area.scale,
      width: (area.x1 - area.x0) * area.scale,
      height: (area.y1 - area.y0) * area.scale
    })
  }

  private frame(_time: number): void {
    const engine = this.engine
    const start = this.now()
    this.input.claimPoints()
    if (this.input.pointer === null && this.host.classList.contains("grabbing")) this.host.classList.remove("grabbing")
    if (this.dprDue) {
      this.dprDue = false
      if (currentDpr() !== this.dpr) this.measure()
    }
    const pointer = this.input.pointer
    let released = false
    if (pointer !== null && !pointer.released && pointer.kind !== "pan") this.input.autoPan(pointer)
    if (pointer !== null && pointer.kind === "gesture" && pointer.gesture !== null) {
      if (!pointer.released && pointer.sample === null && pointer.viewKey !== viewKeyOf(engine.camera)) {
        pointer.sample = this.input.sampleAt(pointer)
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
        const turn = engine.session.gesture?.turn ?? null
        if (turn !== null) this.host.style.cursor = turnCursor(sample.x - turn.pivot.x, sample.y - turn.pivot.y)
        pointer.sample = null
        this.stats.lastInputFrameAt = this.now()
      }
    } else if (this.input.hoverPoint !== null && pointer === null) {
      const point = this.input.hoverPoint
      this.input.hoverPoint = null
      if (this.cropper.open) {
        const view = engine.camera
        this.host.style.cursor = this.input.spaceHeld
          ? ""
          : this.cropper.cursorAt(view, (point.x - view.x) * view.zoom, (point.y - view.y) * view.zoom)
        engine.hover(null)
      } else {
        if (engine.session.points.active && this.tools.tool === "select") {
          this.host.style.cursor = this.input.spaceHeld ? "" : hoverPoints(engine, { at: point, touch: this.input.touchy, density: this.overlay.pointsDensity })
          const hit = this.input.spaceHeld ? null : engine.pickAt(point, 3 / engine.camera.zoom)
          engine.hover(hit === engine.session.points.target ? null : hit)
        } else {
          const selecting = this.tools.tool === "select" && !this.input.spaceHeld
          const handle = selecting ? engine.pickHandle(point) : null
          const turn = selecting && handle === null ? engine.pickTurn(point) : null
          const edge = handle === null && turn === null ? this.input.canvasEdgeAt(point) : null
          const selection = engine.projections.get("selection")
          const box = selection.frame?.box ?? selection.box
          this.host.style.cursor = handle !== null
            ? resizeCursor(turnHandle(handle, selection.frame?.angle ?? 0))
            : turn !== null && box !== null
            ? turnCursor(point.x - box.x - box.width / 2, point.y - box.y - box.height / 2)
            : edge !== null ? resizeCursor(edge) : ""
          engine.hover(handle === null && turn === null && edge === null && !this.input.spaceHeld ? engine.pickAt(point, 3 / engine.camera.zoom) : null)
        }
      }
      this.stats.lastInputFrameAt = this.now()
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
      this.input.followCamera(view)
    }
    const toolKey = `${this.tools.revision}|${view.x}|${view.y}|${view.zoom}|${engine.session.selection.revision}|${engine.document.revision}|${engine.document.generation}|${engine.mode()}`
    if (toolKey !== this.toolKey) {
      this.toolKey = toolKey
      this.tools.render()
      this.textEditor.place(view)
    }
    const cropped = this.cropper.target
    if (cropped !== null && engine.document.byId.get(cropped.id) !== cropped) {
      if (this.input.pointer?.kind === "crop") this.input.pointer = null
      this.cropper.close()
      this.overlayKey = ""
    }
    this.cropper.render(view)
    this.chip.render(engine, this.pointHint() || (this.overlay.pointsCrowded ? crowdedHint : ""))
    this.penBar.render(this.tools)
    this.frameLabel.render(this.frameNow(), view)
    this.emptyHint.render(this.hintShown, this.frameNow(), view)
    const elapsed = this.now() - start
    this.stats.frames++
    this.stats.composeMs = elapsed
    if (elapsed > this.stats.maxComposeMs) this.stats.maxComposeMs = elapsed
    if (released) this.stats.releaseShownAt = this.now()
    this.probe?.(this.stats, this.now())
    if (this.pumpTimer === null) this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null
      this.sync.pump(4)
    }, 0)
  }

  private updateOverlay(): void {
    const engine = this.engine
    const view = engine.camera
    const editing = this.textEditor.target?.id ?? null
    const cropping = this.cropper.target?.id ?? null
    const gesture = engine.projections.get("gesture")
    const key = `${engine.document.revision}|${engine.session.selection.revision}|${engine.session.hovered}|${
      engine.session.gesture === null ? "-" : `${engine.session.gesture.id}:${gesture.revision}:${previewKey(engine.session.gesture.preview)}`
    }|${view.x}|${view.y}|${view.zoom}|${gesture.box?.x}|${gesture.box?.y}|${editing}|${engine.session.points.revision}|${
      this.textEditor.open
    }|${engine.mode()}|${engine.keyRevision}|${this.tools.revision}|${this.tools.tool}|${cropping}|${this.stats.shown}|${
      this.input.framePreview === null ? "" : `${this.input.framePreview.x},${this.input.framePreview.y},${this.input.framePreview.width},${this.input.framePreview.height}`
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
      frame: this.input.canvasDrag === null ? null : this.frameNow(),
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
      this.sync.overview,
      this.plan,
      this.liftVariant,
      this.candidate()?.path,
      this.editedId(),
      this.textEditor.open,
      this.cropper.open
    ]
    const still = engine.session.gesture === null && this.input.pointer === null && this.hold === null && this.tiles.settled
    if (still && this.composedStill && this.composeParts.length === parts.length && parts.every((value, i) => value === this.composeParts[i])) return
    this.composedStill = still
    this.composeParts = parts
    this.compose()
  }

  private ownNow(): Rect | null {
    const gesture = this.engine.session.gesture
    if (gesture === null || gesture.own === null || gesture.own.quarter || gesture.preview.kind !== "transform") return null
    return gesture.preview.own?.box ?? null
  }

  private turnNow(): { readonly by: number; readonly pivot: Point } | null {
    const gesture = this.engine.session.gesture
    if (gesture === null || gesture.turn === null || gesture.preview.kind !== "transform" || gesture.preview.turn === undefined) return null
    return { by: gesture.preview.turn.by, pivot: gesture.turn.pivot }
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
    const turn = matrix === null ? null : this.turnNow()
    const own = matrix === null ? null : this.ownNow()
    ctx.save()
    ctx.setTransform(k, 0, 0, k, -Math.round(view.x * k), -Math.round(view.y * k))
    beginDraw(ctx)
    for (const element of elements) {
      if (element.id === skip) continue
      const shown = matrix === null
        ? element
        : turn !== null
        ? turnElement(element, turn.by, turn.pivot.x, turn.pivot.y)
        : own !== null
        ? { ...element, ...own } as Element
        : isTranslation(matrix)
        ? transformElement(element, matrix)
        : resizeMember(element, matrix, group)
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
    const now = planSet(this.tiles, this.sync.overview, range, variant, revision, place)
    const front = this.fronts.get(variant)
    if (now.gaps > 0 && front !== undefined && front !== revision) {
      const old = planSet(this.tiles, this.sync.overview, range, variant, front, place)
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
    runPlan(this.ctx, plan, this.sync.overview, this.placement(ox, oy))
    return plan
  }

  private setReady(range: VisibleRange, variant: number): boolean {
    return planSet(this.tiles, this.sync.overview, range, variant, this.engine.document.revision, this.placement(0, 0)).gaps === 0
  }

  private compose(): void {
    const ctx = this.ctx
    const engine = this.engine
    const view = engine.camera
    const dpr = this.dpr
    const k = view.zoom * dpr
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = true
    ctx.fillStyle = this.backdrop()
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    const frame = this.frameNow()
    const fx = Math.round((frame.x - view.x) * k)
    const fy = Math.round((frame.y - view.y) * k)
    const fw = Math.round((frame.x + frame.width - view.x) * k) - fx
    const fh = Math.round((frame.y + frame.height - view.y) * k) - fy
    ctx.fillStyle = this.paper(frame.color)
    ctx.fillRect(fx, fy, fw, fh)
    const range = visibleRange(view, this.width, this.height, dpr)
    const revision = engine.document.revision
    const transform = this.transformPreview()
    const hold = this.hold
    const edited = this.editedId()
    const live = this.liveSet()
    let exact = false
    let shown: Shown = "tiles"
    if (transform === null && hold === null && this.split !== null && this.composeSplit(range)) {
      shown = "split"
    } else {
      const liftVariant = this.liftVariant
      const chosen = chooseComposition({
        plan: this.plan,
        liftVariant,
        liftIds: this.liftIds,
        transform,
        hold,
        live: live !== null && this.liveReady(live) ? live : null,
        edited,
        layer: this.layer,
        cover: this.coverFrom,
        editsAlone: () => this.editsAlone(edited),
        liftReady: () => this.setReady(range, liftVariant)
      })
      if (transform !== null && chosen.kind.startsWith("lift-")) this.coverFrom = null
      const drawLayer = (layer: Layer, offset: Affine) => {
        const s = k / layer.scale
        ctx.drawImage(
          layer.bitmap,
          Math.round((layer.x - view.x) * k) + Math.round(offset.e * k),
          Math.round((layer.y - view.y) * k) + Math.round(offset.f * k),
          layer.bitmap.width * s,
          layer.bitmap.height * s
        )
      }
      switch (chosen.kind) {
        case "alone":
          shown = "lifted"
          break
        case "live":
          this.drawLive(chosen.live, chosen.matrix, null)
          shown = "live"
          break
        case "moved":
          this.drawSet(range, 0, Math.round(chosen.dx * k), Math.round(chosen.dy * k))
          shown = "moved"
          break
        case "lift-live":
          this.drawSet(range, liftVariant, 0, 0)
          this.drawLive(chosen.live, chosen.matrix, chosen.edited)
          shown = "live"
          break
        case "lift-layer":
          this.drawSet(range, liftVariant, 0, 0)
          drawLayer(chosen.layer, chosen.offset)
          shown = "layer"
          break
        case "lift-edited":
          this.drawSet(range, liftVariant, 0, 0)
          shown = "lifted"
          break
        case "cover": {
          const plan = this.drawSet(range, 0, 0, 0)
          if (chosen.keep || plan.revision !== revision) this.coverUnder(chosen.from, fx, fy, fw, fh, frame.color)
          this.drawLive(chosen.live, chosen.matrix, null)
          if (chosen.keep) this.coverFrom = { variant: liftVariant, elements: chosen.live }
          shown = "live"
          break
        }
        case "tiles-live":
          exact = this.drawSet(range, 0, 0, 0).full
          this.drawLive(chosen.live, chosen.matrix, null)
          shown = "live"
          break
        case "layer":
          this.drawSet(range, 0, 0, 0)
          drawLayer(chosen.layer, chosen.offset)
          shown = "layer"
          break
        case "lift-tiles":
        case "tiles":
          exact = this.drawSet(range, 0, 0, 0).full
          break
      }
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
        this.stats.exactAt = this.now()
        this.compose()
        return
      }
    }
    this.textEditor.veil(edited !== null && shown !== "lifted" && shown !== "live")
    this.dimOutside(fx, fy, fw, fh)
    this.drawMarks(fx, fy, fw, fh)
    this.stats.exact = exact && this.tiles.settled && this.tiles.revision === revision
    if (this.stats.exact && this.stats.exactAt === 0) this.stats.exactAt = this.now()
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
    ctx.fillStyle = this.backdrop()
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.fillStyle = this.paper(color)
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
    ctx.beginPath()
    ctx.rect(0, 0, this.canvas.width, this.canvas.height)
    ctx.rect(x, y, width, height)
    ctx.clip("evenodd")
    ctx.shadowColor = this.theme.shadow
    ctx.shadowBlur = 3 * dpr
    ctx.shadowOffsetY = dpr
    ctx.fillStyle = this.theme.background
    ctx.fillRect(x, y, width, height)
    ctx.restore()
    ctx.save()
    ctx.lineWidth = line
    ctx.strokeStyle = this.theme.edge
    ctx.strokeRect(x - half, y - half, width + line, height + line)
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

  private layerArrived(message: LayerMessage): void {
    const engine = this.engine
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

  private tileVariants(): ReadonlyArray<number> {
    const engine = this.engine
    const lift = this.plan === "lift" && this.liftVariant !== 0 ? [this.liftVariant] : []
    const split = this.split
    return split !== null
      ? split.leaving ? [0] : [split.variant, 0]
      : this.hold !== null
      ? this.hold.plan === "all" && !this.hold.live ? [-1] : [0, ...lift]
      : engine.session.gesture !== null
      ? [...lift, 0]
      : [0, ...lift]
  }

  private resynced(): void {
    const engine = this.engine
    this.layerAskedFor = ""
    this.aboveAsked = ""
    if (this.split !== null) {
      const target = engine.document.byId.get(this.split.target)
      if (target !== undefined) this.sync.port.send({ kind: "split", variant: this.split.variant, key: target.orderKey, id: target.id })
    }
    this.stats.mode = this.sync.port.mode
    if (this.plan === "lift") {
      const selection = engine.session.selection
      this.sync.port.send({ kind: "lift", variant: this.liftVariant, ids: selection.ids })
    }
  }

  view(): View {
    return this.engine.camera
  }

  restoreView(view: View): void {
    this.moveView(view)
  }

  showHint(shown: boolean): void {
    if (shown === this.hintShown) return
    this.hintShown = shown
    this.wake()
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
    this.input.close()
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup()
    this.sync.close()
    this.tiles.free()
    this.layer?.bitmap.close()
    this.above?.bitmap.close()
    this.images.close()
    this.textEditor.remove()
    this.cropper.remove()
    this.frameLabel.remove()
    this.emptyHint.remove()
    this.chip.remove()
    this.penBar.remove()
    this.overlay.remove()
    this.canvas.remove()
  }
}
