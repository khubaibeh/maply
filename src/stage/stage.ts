import type { Id, Point, Rect, Tool } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import type { GestureId, GestureSample, View } from "../engine/session.ts"
import { Overlay } from "./overlay.ts"
import { Tools } from "./tools.ts"
import { type PortMode, RasterPort } from "./port.ts"
import type { FromWorker } from "./protocol.ts"
import { Mirror } from "./mirror.ts"
import type { TileSpec } from "./scene.ts"
import { bucketFor, TileCache, tileKey, tileLimits, type VisibleRange, visibleRange } from "./tiles.ts"

export interface AssetSource {
  load(id: string): Promise<{ readonly bytes: ArrayBuffer; readonly type: string } | null>
}

export interface StageTheme {
  readonly background: string
  readonly marks: string
  readonly edge: string
}

export type StageEvent =
  | { readonly kind: "tool-done" }
  | { readonly kind: "place-image"; readonly rect: Rect | null; readonly at: Point }

export interface StageOptions {
  readonly worker?: boolean
  readonly assets?: AssetSource
  readonly theme?: StageTheme
  readonly onEvent?: (event: StageEvent) => void
  readonly onPointer?: (at: Point | null) => void
}

const defaultTheme: StageTheme = { background: "#eceef2", marks: "#8a8a8a", edge: "#d9d9d9" }

export interface StageStats {
  frames: number
  composeMs: number
  maxComposeMs: number
  exact: boolean
  holding: boolean
  plan: Plan
  mode: PortMode
  tiles: number
  lastInputAt: number
  lastInputFrameAt: number
  releaseAt: number
  releaseShownAt: number
  exactAt: number
}

type Plan = "none" | "all" | "lift"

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
}

interface Pointer {
  readonly id: number
  readonly kind: "gesture" | "pan" | "tool"
  gesture: GestureId | null
  sample: GestureSample | null
  released: boolean
  shown: boolean
  lastX: number
  lastY: number
}

const now = (): number => performance.now()
const handleCursors = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize"
} as const
const overviewPx = 1024
const layerReach = 1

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
  private readonly assets: AssetSource | null
  private readonly sentAssets = new Set<string>()
  private readonly requested = new Map<string, number>()
  private width = 1
  private height = 1
  private dpr = 1
  private raf = 0
  private pumpTimer: ReturnType<typeof setTimeout> | null = null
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
  private pointer: Pointer | null = null
  private hoverPoint: { x: number; y: number } | null = null
  private spaceDown = false
  private overlayKey = ""
  private closed = false

  constructor(host: HTMLElement, engine: EngineCore, options: StageOptions = {}) {
    this.host = host
    this.engine = engine
    this.theme = options.theme ?? defaultTheme
    this.onPointer = options.onPointer ?? null
    this.assets = options.assets ?? null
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
    this.tools = new Tools(host, this.overlay.svg, engine, {
      finished: () => onEvent({ kind: "tool-done" }),
      placeImage: (rect, at) => onEvent({ kind: "place-image", rect, at })
    })
    this.mirror = new Mirror(() => engine.document)
    this.port = new RasterPort((message) => this.received(message), options.worker ?? true)
    this.stats = {
      frames: 0,
      composeMs: 0,
      maxComposeMs: 0,
      exact: false,
      holding: false,
      plan: "none",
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
    this.cleanups.push(engine.attachStage())
    this.cleanups.push(engine.onScene((change) => {
      this.mirror.enqueue(change)
      this.tiles.invalidate(change)
      if (change.kind === "load") this.resetLift()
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
    }
    this.cleanups.push(() => {
      this.pumpChannel.port1.close()
      this.pumpChannel.port2.close()
    })
    this.listen(this.host, "pointerdown", (event) => this.pointerDown(event as PointerEvent))
    this.listen(this.host, "pointermove", (event) => this.pointerMove(event as PointerEvent))
    this.listen(this.host, "pointerup", (event) => this.pointerUp(event as PointerEvent))
    this.listen(this.host, "pointercancel", () => this.pointerCancel())
    this.listen(this.host, "pointerleave", () => {
      this.hoverPoint = null
      this.onPointer?.(null)
      if (this.pointer === null) engine.hover(null)
    })
    this.listen(this.host, "wheel", (event) => this.wheel(event as WheelEvent), { passive: false })
    this.listen(this.host, "keydown", (event) => this.keyDown(event as KeyboardEvent))
    this.listen(this.host, "keyup", (event) => {
      if ((event as KeyboardEvent).code === "Space") this.spaceDown = false
    })
    this.listen(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") this.schedule()
    })
    this.schedule()
  }

  private listen(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions) {
    target.addEventListener(type, handler, options)
    this.cleanups.push(() => target.removeEventListener(type, handler, options))
  }

  private measure(): void {
    const rect = this.host.getBoundingClientRect()
    this.width = Math.max(1, rect.width)
    this.height = Math.max(1, rect.height)
    this.dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1))
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
    this.overlayKey = ""
  }

  private schedule(): void {
    if (this.raf !== 0 || this.closed) return
    this.raf = requestAnimationFrame((time) => {
      this.raf = 0
      this.frame(time)
      this.schedule()
    })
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

  private pointerDown(event: PointerEvent): void {
    if (this.pointer !== null) return
    this.host.focus({ preventScroll: true })
    const engine = this.engine
    const at = this.worldAt(event)
    const tools = this.tools
    if (event.button === 1 || (event.button === 0 && (this.spaceDown || tools.tool === "hand"))) {
      this.host.classList.add("panning")
      this.host.setPointerCapture(event.pointerId)
      this.pointer = {
        id: event.pointerId,
        kind: "pan",
        gesture: null,
        sample: null,
        released: false,
        shown: false,
        lastX: event.clientX,
        lastY: event.clientY
      }
      return
    }
    if (event.button !== 0) return
    if (tools.creating) {
      if (engine.access.mode !== "ready") return
      tools.down(at, event.shiftKey, event.altKey, event.detail >= 2)
      if (tools.tool !== "path") {
        this.host.setPointerCapture(event.pointerId)
        this.pointer = {
          id: event.pointerId,
          kind: "tool",
          gesture: null,
          sample: null,
          released: false,
          shown: false,
          lastX: event.clientX,
          lastY: event.clientY
        }
      }
      return
    }
    let started: ReturnType<EngineCore["startGesture"]> | null = null
    const handle = engine.pickHandle(at)
    if (handle !== null) started = engine.startGesture({ kind: "resize", at, handle })
    else {
      const hit = engine.pickAt(at, 4 / engine.camera.zoom)
      if (hit !== null) {
        const selected = engine.session.selection.membership.has(hit)
        if (event.shiftKey) {
          engine.select({ kind: "toggle", id: hit })
          if (selected) return
        } else if (!selected) engine.select({ kind: "set", ids: [hit] })
        this.planLayers()
        started = engine.startGesture({ kind: "move", at })
      } else {
        if (!event.shiftKey) engine.select({ kind: "none" })
        started = engine.startGesture({ kind: "marquee", at })
      }
    }
    if (started === null || started.kind !== "started") return
    this.host.setPointerCapture(event.pointerId)
    this.pointer = {
      id: event.pointerId,
      kind: "gesture",
      gesture: started.id,
      sample: null,
      released: false,
      shown: false,
      lastX: event.clientX,
      lastY: event.clientY
    }
  }

  private pointerMove(event: PointerEvent): void {
    const pointer = this.pointer
    this.stats.lastInputAt = event.timeStamp
    const at = this.worldAt(event)
    this.onPointer?.(at)
    if (pointer === null) {
      if (this.tools.creating) this.tools.move(at, event.shiftKey, event.altKey)
      else this.hoverPoint = at
      return
    }
    if (pointer.id !== event.pointerId) return
    if (pointer.kind === "tool") {
      this.tools.move(at, event.shiftKey, event.altKey)
      return
    }
    if (pointer.kind === "pan") {
      const view = this.engine.camera
      const dx = event.clientX - pointer.lastX
      const dy = event.clientY - pointer.lastY
      pointer.lastX = event.clientX
      pointer.lastY = event.clientY
      this.engine.moveCamera({ x: view.x - dx / view.zoom, y: view.y - dy / view.zoom, zoom: view.zoom })
      return
    }
    pointer.sample = this.sampleOf(event)
  }

  private pointerUp(event: PointerEvent): void {
    const pointer = this.pointer
    if (pointer === null || pointer.id !== event.pointerId) return
    this.stats.releaseAt = event.timeStamp
    if (pointer.kind === "pan") {
      this.host.classList.remove("panning")
      this.pointer = null
      return
    }
    if (pointer.kind === "tool") {
      this.pointer = null
      this.tools.move(this.worldAt(event), event.shiftKey, event.altKey)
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
    this.host.classList.remove("panning")
    this.pointer = null
  }

  private wheel(event: WheelEvent): void {
    event.preventDefault()
    const view = this.engine.camera
    if (event.ctrlKey || event.metaKey) {
      const at = this.worldAt(event)
      const rect = this.canvas.getBoundingClientRect()
      void at
      this.zoomAround(view.zoom * Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top)
      return
    }
    this.engine.moveCamera({ x: view.x + event.deltaX / view.zoom, y: view.y + event.deltaY / view.zoom, zoom: view.zoom })
  }

  private keyDown(event: KeyboardEvent): void {
    const engine = this.engine
    if (event.code === "Space") {
      this.spaceDown = true
      event.preventDefault()
      return
    }
    if (this.tools.key(event.key)) {
      event.preventDefault()
      return
    }
    if (event.key === "Escape" && this.pointer !== null) {
      if (this.pointer.gesture !== null) engine.cancelGesture(this.pointer.gesture)
      if (this.pointer.kind === "tool") this.tools.cancel()
      this.pointer = null
      event.preventDefault()
    }
  }

  setTool(tool: Tool): void {
    if (this.pointer?.kind === "tool") this.pointer = null
    this.tools.set(tool)
    if (tool !== "select") this.engine.hover(null)
  }

  get tool(): Tool {
    return this.tools.tool
  }

  setTheme(theme: StageTheme): void {
    this.theme = theme
  }

  zoomBy(factor: number): void {
    const view = this.engine.camera
    this.zoomAround(view.zoom * factor, this.width / 2, this.height / 2)
  }

  zoomTo(zoom: number): void {
    this.zoomAround(zoom, this.width / 2, this.height / 2)
  }

  private zoomAround(next: number, sx: number, sy: number): void {
    const view = this.engine.camera
    const zoom = Math.min(64, Math.max(0.02, next))
    const ax = view.x + sx / view.zoom
    const ay = view.y + sy / view.zoom
    this.engine.moveCamera({ x: ax - sx / zoom, y: ay - sy / zoom, zoom })
  }

  private resetLift(): void {
    this.plan = "none"
    this.liftVariant = 0
    this.liftIds = null
    this.layer?.bitmap.close()
    this.layer = null
    this.hold = null
    this.layerAskedFor = ""
  }

  private planLayers(): void {
    const engine = this.engine
    const selection = engine.session.selection
    if (selection.revision === this.liftVariant && this.plan !== "none") return
    if (this.hold !== null) return
    const previous = this.liftVariant
    if (selection.size === 0) {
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
    const pointer = this.pointer
    let released = false
    if (pointer !== null && pointer.kind === "gesture" && pointer.gesture !== null) {
      const sample = pointer.sample
      if (pointer.released && !pointer.shown) {
        if (sample !== null) engine.moveGesture(pointer.gesture, sample)
        pointer.sample = null
        pointer.shown = true
        released = true
      } else if (pointer.released) {
        const gesture = engine.session.gesture
        const preview = gesture?.preview
        const moved = preview?.kind === "transform" && !preview.copy && this.plan !== "none"
        const dx = moved ? preview.matrix.e : 0
        const dy = moved ? preview.matrix.f : 0
        const outcome = engine.commitGesture(pointer.gesture)
        this.pointer = null
        if (moved && outcome.kind === "applied") {
          this.hold = { dx, dy, plan: this.plan, variant: this.liftVariant, revision: engine.document.revision }
        }
      } else if (sample !== null) {
        engine.moveGesture(pointer.gesture, sample)
        pointer.sample = null
        this.stats.lastInputFrameAt = now()
      }
    } else if (this.hoverPoint !== null && pointer === null) {
      const point = this.hoverPoint
      this.hoverPoint = null
      const handle = this.tools.tool === "select" ? engine.pickHandle(point) : null
      this.host.style.cursor = handle === null ? "" : handleCursors[handle]
      engine.hover(handle === null ? engine.pickAt(point, 3 / engine.camera.zoom) : null)
      this.stats.lastInputFrameAt = now()
    }
    engine.flush()
    if (engine.session.gesture === null && this.hold === null) this.planLayers()
    this.tiles.frame++
    this.tiles.process(this.liftIds, this.liftVariant)
    this.compose()
    this.updateOverlay()
    const view = engine.camera
    const toolKey = `${this.tools.revision}|${view.x}|${view.y}|${view.zoom}`
    if (toolKey !== this.toolKey) {
      this.toolKey = toolKey
      this.tools.render()
    }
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
    const key = `${engine.document.revision}|${engine.session.selection.revision}|${engine.session.hovered}|${
      engine.session.gesture === null ? "-" : `${engine.session.gesture.id}:${engine.view().gesture.revision}`
    }|${view.x}|${view.y}|${view.zoom}|${engine.view().gesture.box?.x}|${engine.view().gesture.box?.y}`
    if (key === this.overlayKey) return
    this.overlayKey = key
    this.overlay.update(engine)
  }

  private dragOffset(): { dx: number; dy: number; plan: Plan; variant: number; copy: boolean } | null {
    const gesture = this.engine.session.gesture
    if (gesture !== null && gesture.preview.kind === "transform") {
      const m = gesture.preview.matrix
      if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) return null
      return { dx: m.e, dy: m.f, plan: this.plan, variant: this.liftVariant, copy: gesture.preview.copy }
    }
    if (this.hold !== null) return { dx: this.hold.dx, dy: this.hold.dy, plan: this.hold.plan, variant: this.hold.variant, copy: false }
    return null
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
    const frame = engine.document.canvas
    const fx = Math.round((frame.x - view.x) * k)
    const fy = Math.round((frame.y - view.y) * k)
    const fw = Math.round((frame.x + frame.width - view.x) * k) - fx
    const fh = Math.round((frame.y + frame.height - view.y) * k) - fy
    ctx.fillStyle = frame.color
    ctx.fillRect(fx, fy, fw, fh)
    const range = visibleRange(view, this.width, this.height, dpr)
    const drag = this.dragOffset()
    const layerReady = drag !== null && drag.plan === "lift" && this.layer !== null && this.layer.variant === drag.variant
    const ox = drag === null ? 0 : Math.round(drag.dx * k)
    const oy = drag === null ? 0 : Math.round(drag.dy * k)
    let exact: boolean
    if (drag !== null && drag.plan === "all" && !drag.copy) {
      this.drawOverview(ox, oy)
      this.drawTiles(range, 0, ox, oy)
      exact = false
    } else if (layerReady) {
      const variant = drag.copy ? 0 : drag.variant
      if (variant === 0) this.drawOverview(0, 0)
      this.drawTiles(range, variant, 0, 0)
      const layer = this.layer!
      const s = k / layer.scale
      ctx.drawImage(
        layer.bitmap,
        Math.round((layer.x - view.x) * k) + ox,
        Math.round((layer.y - view.y) * k) + oy,
        layer.bitmap.width * s,
        layer.bitmap.height * s
      )
      exact = false
    } else {
      this.drawOverview(0, 0)
      exact = this.drawTiles(range, 0, 0, 0)
    }
    if (this.hold !== null) {
      const hold = this.hold
      const next = hold.plan === "all" ? -1 : 0
      const stale = engine.document.revision !== hold.revision
      const ready = !stale && this.tiles.settled && this.tilesExact(range, next)
      if (ready || stale || (hold.plan === "lift" && !layerReady)) {
        this.hold = null
        if (hold.plan === "all") {
          if (ready) this.tiles.promote(-1, 0)
          else this.tiles.dropVariant(-1)
        }
        this.stats.exactAt = now()
        this.compose()
        return
      }
    }
    this.drawMarks(fx, fy, fw, fh)
    this.stats.exact = exact && this.tiles.settled && this.tiles.revision === engine.document.revision
    if (this.stats.exact && this.stats.exactAt === 0) this.stats.exactAt = now()
    this.stats.holding = this.hold !== null
    this.stats.plan = this.plan
    this.stats.tiles = this.tiles.entries.size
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

  private drawOverview(ox: number, oy: number): void {
    const overview = this.overview
    if (overview === null) return
    const view = this.engine.camera
    const k = view.zoom * this.dpr
    const s = k / overview.scale
    this.ctx.drawImage(
      overview.bitmap,
      Math.round((overview.x - view.x) * k) + ox,
      Math.round((overview.y - view.y) * k) + oy,
      overview.bitmap.width * s,
      overview.bitmap.height * s
    )
  }

  private tilesExact(range: VisibleRange, variant: number): boolean {
    const revision = this.engine.document.revision
    for (let r = range.r0; r <= range.r1; r++) {
      for (let c = range.c0; c <= range.c1; c++) {
        const entry = this.tiles.get(variant, range.scale, c, r)
        if (entry === undefined || entry.revision !== revision) return false
      }
    }
    return true
  }

  private drawTiles(range: VisibleRange, variant: number, ox: number, oy: number): boolean {
    const ctx = this.ctx
    const view = this.engine.camera
    const k = view.zoom * this.dpr
    const revision = this.engine.document.revision
    const world = range.world
    let exact = true
    let missing: Array<number> | null = null
    for (let r = range.r0; r <= range.r1; r++) {
      const y0 = Math.round((r * world - view.y) * k) + oy
      const y1 = Math.round(((r + 1) * world - view.y) * k) + oy
      for (let c = range.c0; c <= range.c1; c++) {
        const x0 = Math.round((c * world - view.x) * k) + ox
        const x1 = Math.round(((c + 1) * world - view.x) * k) + ox
        const entry = this.tiles.get(variant, range.scale, c, r)
        if (entry === undefined) {
          exact = false
          missing ??= []
          missing.push(x0, y0, x1 - x0, y1 - y0)
          continue
        }
        if (entry.revision !== revision) exact = false
        ctx.drawImage(entry.bitmap, x0, y0, x1 - x0, y1 - y0)
      }
    }
    if (missing !== null) {
      ctx.save()
      ctx.beginPath()
      for (let i = 0; i < missing.length; i += 4) ctx.rect(missing[i]!, missing[i + 1]!, missing[i + 2]!, missing[i + 3]!)
      ctx.clip()
      for (const factor of [Math.SQRT1_2, Math.SQRT2, 0.5, 2]) {
        const scale = range.scale * factor
        const alt = visibleRange(view, this.width, this.height, this.dpr, scale)
        for (let r = alt.r0; r <= alt.r1; r++) {
          for (let c = alt.c0; c <= alt.c1; c++) {
            const entry = this.tiles.entries.get(tileKey(variant, scale, c, r))
            if (entry === undefined) continue
            const x0 = Math.round((c * alt.world - view.x) * k) + ox
            const y0 = Math.round((r * alt.world - view.y) * k) + oy
            const size = alt.world * k
            ctx.drawImage(entry.bitmap, x0, y0, size, size)
          }
        }
      }
      ctx.restore()
    }
    return exact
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
    engine.replayIndex(Math.max(0.5, budgetMs - (now() - start)))
    this.loadAssets()
    if (!this.mirror.idle) {
      if (!this.pumpQueued) {
        this.pumpQueued = true
        this.pumpChannel.port2.postMessage(0)
      }
      return
    }
    const selection = engine.session.selection
    if (this.plan === "lift" && this.hold === null) this.requestLayer()
    const snapKey = `${selection.revision}|${engine.document.revision}`
    if (selection.size > 0 && this.snapJob === 0 && snapKey !== this.snapFor && engine.session.gesture === null) {
      this.snapFor = snapKey
      this.snapJob = this.job++
      this.port.send({ kind: "snap", job: this.snapJob, selectionRevision: selection.revision })
    }
    this.requestTiles()
  }

  private loadAssets(): void {
    const assets = this.assets
    if (assets === null) return
    for (const id of this.engine.indexes.docAssetRefs.keys()) {
      if (this.sentAssets.has(id)) continue
      this.sentAssets.add(id)
      assets.load(id).then((asset) => {
        if (asset !== null && !this.closed) {
          this.port.send({ kind: "asset", id, bytes: asset.bytes, type: asset.type }, [asset.bytes])
        }
      }, () => {})
    }
  }

  private requestTiles(): void {
    if (this.port.inFlight >= tileLimits.inFlight) return
    const engine = this.engine
    const revision = engine.document.revision
    const view = engine.camera
    const range = visibleRange(view, this.width, this.height, this.dpr)
    const lift = this.plan === "lift" && this.liftVariant !== 0 ? [this.liftVariant] : []
    const variants: Array<number> = this.hold !== null
      ? this.hold.plan === "all" ? [-1] : [0, ...lift]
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
          if (entry !== undefined && entry.revision === revision) continue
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
    const engine = this.engine
    switch (message.kind) {
      case "tiles": {
        for (const tile of message.tiles) {
          const key = tileKey(message.variant, tile.spec.scale, tile.spec.col, tile.spec.row)
          if (this.requested.get(key) !== undefined && this.requested.get(key)! <= message.revision) this.requested.delete(key)
          const fresh = message.variant <= 0 || message.variant === this.liftVariant
          if (!fresh || !this.tiles.put(message.variant, message.generation, message.revision, tile.spec, tile.bitmap)) {
            tile.bitmap.close()
          }
        }
        return
      }
      case "layer": {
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
        return
    }
  }

  view(): View {
    return this.engine.camera
  }

  fit(): void {
    const engine = this.engine
    const frame = engine.document.canvas
    const zoom = Math.min(this.width / (frame.width * 1.1), this.height / (frame.height * 1.1))
    engine.moveCamera({
      x: frame.x + frame.width / 2 - this.width / 2 / zoom,
      y: frame.y + frame.height / 2 - this.height / 2 / zoom,
      zoom
    })
  }

  fitSelection(): void {
    const engine = this.engine
    const box = engine.view().selection.box
    if (box === null) return
    const width = Math.max(box.width, 1)
    const height = Math.max(box.height, 1)
    const zoom = Math.min(8, Math.max(0.02, Math.min(this.width / (width * 1.6), this.height / (height * 1.6))))
    engine.moveCamera({
      x: box.x + box.width / 2 - this.width / 2 / zoom,
      y: box.y + box.height / 2 - this.height / 2 / zoom,
      zoom
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.raf !== 0) cancelAnimationFrame(this.raf)
    if (this.pumpTimer !== null) clearTimeout(this.pumpTimer)
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup()
    this.port.close()
    this.tiles.free()
    this.layer?.bitmap.close()
    this.overview?.bitmap.close()
    this.overlay.remove()
    this.canvas.remove()
  }
}
