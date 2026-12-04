import { Effect, Layer, ManagedRuntime } from "effect"
import type { CanvasFrame, Element, Id, PathElement } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder } from "../domain/path/path.ts"
import { defaultCanvas, emptyGrid } from "../engine/document.ts"
import { moveBy } from "../engine/edits.ts"
import { EngineInstance } from "../engine/service.ts"
import { makeTurnedElements as makeElements, random } from "../domain/demo.ts"
import { Database, Persistence } from "../persistence/service.ts"
import { Stage, type StageStats } from "../stage/stage.ts"
import { beginDraw, drawElement, noAssets } from "../stage/raster/draw.ts"
import { browserMeasure } from "../transfer/measure.ts"
import { parseProjectFile, writeProjectFile } from "../transfer/projectFile.ts"
import { writeSvg } from "../transfer/svgExport.ts"
import { parseSvg } from "../transfer/svgImport.ts"

const services = Persistence.layerWith({ tickMs: 3_600_000 }).pipe(
  Layer.provideMerge(
    Layer.mergeAll(Database.layerWith({ factory: indexedDB, name: "mappd-harness" }), EngineInstance.layer)
  )
)

const runtime = ManagedRuntime.make(services)
const host = document.getElementById("host")!
let stage: Stage | null = null
const lags: Array<number> = []
const frameGaps: Array<number> = []
let lastFrame = 0
let lastInput = 0
let firstPaint = 0
let opened = 0
let longTasks: Array<number> = []
const composes: Array<number> = []

try {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push(entry.duration)
  }).observe({ type: "longtask", buffered: false })
} catch {
  longTasks = []
}

const services_ = await runtime.runPromise(Effect.gen(function*() {
  return { core: yield* EngineInstance, persistence: yield* Persistence }
}))
const core = () => services_.core
const persistence = () => services_.persistence

const mount = () => {
  stage?.close()
  stage = new Stage(host, core(), { now: () => performance.now() })
  stage.probe = (stats: StageStats, now: number) => {
    composes.push(stats.composeMs)
    if (lastFrame > 0) frameGaps.push(now - lastFrame)
    lastFrame = now
    if (stats.lastInputFrameAt > 0 && stats.lastInputAt !== lastInput && stats.lastInputFrameAt >= stats.lastInputAt) {
      lastInput = stats.lastInputAt
      lags.push(stats.lastInputFrameAt - stats.lastInputAt)
    }
    if (firstPaint === 0 && opened > 0 && stats.exact && core().document.byId.size > 0) firstPaint = now - opened
  }
  return stage
}

const frames = (n: number) =>
  new Promise<void>((resolve) => {
    let left = n
    const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
    requestAnimationFrame(step)
  })

const until = async (test: () => boolean, timeoutMs: number): Promise<number> => {
  const start = performance.now()
  while (!test()) {
    if (performance.now() - start > timeoutMs) return -1
    await frames(1)
  }
  return performance.now() - start
}

const fitScene = () => {
  const engine = core()
  const rect = host.getBoundingClientRect()
  const zoom = Math.min(rect.width / 10_000, rect.height / 10_000)
  engine.moveCamera({ x: 0, y: 0, zoom })
}

const inView = (x: number, y: number) => {
  const view = core().camera
  const rect = host.getBoundingClientRect()
  const sx = (x - view.x) * view.zoom
  const sy = (y - view.y) * view.zoom
  return sx > 40 && sy > 40 && sx < rect.width - 300 && sy < rect.height - 200
}

const sampleShapes = (): Array<Element> => {
  const base = { orderKey: "a0", locked: false, visible: true }
  return [
    ...makeElements(160, 5, 760),
    { ...base, id: "s1", name: "note", type: "text", x: 40, y: 40, width: 220, height: 80, text: "Plan & notes for the west wing", fontSize: 18, fill: "#1a1a1a", bindable: false },
    { ...base, id: "s2", name: "line", type: "rect", x: 300, y: 40, width: 0, height: 120, fill: "none", stroke: "#aa0000", strokeWidth: 3, bindable: true },
    { ...base, id: "s3", name: "photo", type: "image", x: 500, y: 300, width: 120, height: 90, assetId: null, crop: { x: 0, y: 0, width: 1, height: 1 }, bindable: false }
  ]
}

const pixels = (source: CanvasImageSource, width: number, height: number, paint: string) => {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = paint
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(source, 0, 0)
  return ctx.getImageData(0, 0, width, height).data
}

const harness = {
  async transfer(count: number, seed: number) {
    const shapes = makeElements(count, seed)
    const canvas = { ...defaultCanvas, width: 11_000, height: 11_000 }
    const t0 = performance.now()
    const written = await Effect.runPromise(writeProjectFile({ name: "harness", canvas, grid: emptyGrid, camera: null, shapes }, () => Effect.succeed(null)))
    const t1 = performance.now()
    const project = await Effect.runPromise(parseProjectFile(new Uint8Array(await written.blob.arrayBuffer()), () => Effect.succeed(false)))
    const t2 = performance.now()
    const svg = await Effect.runPromise(writeSvg({ name: "harness", canvas, shapes, area: canvas, background: "canvas" }, [], browserMeasure()))
    const t3 = performance.now()
    const back = await Effect.runPromise(parseSvg(new Uint8Array(await svg.arrayBuffer()), () => Effect.succeed(false)))
    const t4 = performance.now()
    return {
      projectBytes: written.blob.size,
      projectWrite: t1 - t0,
      projectRead: t2 - t1,
      svgBytes: svg.size,
      svgWrite: t3 - t2,
      svgRead: t4 - t3,
      same: project.project.elements.length === count && back.shapes.length === count
    }
  },
  async svgMatch() {
    const shapes = sampleShapes()
    const canvas = { x: 0, y: 0, width: 800, height: 520, color: "#fdfdf8" }
    const drawn = new OffscreenCanvas(canvas.width, canvas.height)
    const ctx = drawn.getContext("2d")!
    ctx.fillStyle = canvas.color
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    beginDraw(ctx)
    for (const shape of shapes) drawElement(ctx, shape, noAssets, 1)
    const svg = await Effect.runPromise(writeSvg({ name: "match", canvas, shapes, area: canvas, background: "canvas" }, [], browserMeasure()))
    const url = URL.createObjectURL(svg)
    const image = new Image()
    image.src = url
    await image.decode()
    URL.revokeObjectURL(url)
    const a = pixels(drawn, canvas.width, canvas.height, "#ffffff")
    const b = pixels(image, canvas.width, canvas.height, "#ffffff")
    let off = 0
    let ink = 0
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i]! - b[i]!) > 64 || Math.abs(a[i + 1]! - b[i + 1]!) > 64 || Math.abs(a[i + 2]! - b[i + 2]!) > 64) off++
      if (a[i] !== 0xfd || a[i + 1] !== 0xfd || a[i + 2] !== 0xf8) ink++
    }
    return { off: off / (canvas.width * canvas.height), ink: ink / (canvas.width * canvas.height) }
  },
  async create(count: number, seed: number) {
    const elements = makeElements(count, seed)
    longTasks.length = 0
    const start = performance.now()
    const id = await runtime.runPromise(persistence().create({
      name: "harness",
      canvas: { ...defaultCanvas, width: 11_000, height: 11_000 },
      grid: emptyGrid,
      elements
    }))
    const total = performance.now() - start
    const status = persistence().status()
    return { id, total, last: status.last?.kind, longTasks: longTasks.slice() }
  },

  async install(count: number, seed: number) {
    const engine = core()
    const start = performance.now()
    const prepared = engine.prepare({
      kind: "load",
      project: { name: "x", canvas: defaultCanvas, grid: emptyGrid, elements: makeElements(count, seed) }
    }, "fresh")
    while (!prepared.step(8)) await new Promise((r) => setTimeout(r, 0))
    engine.install(prepared)
    engine.setMode("ready")
    return performance.now() - start
  },

  async load(elements: ReadonlyArray<Element>, canvas: CanvasFrame) {
    const engine = core()
    const prepared = engine.prepare({
      kind: "load",
      project: { name: "x", canvas, grid: emptyGrid, elements: elements.slice() }
    }, "fresh")
    while (!prepared.step(8)) await new Promise((r) => setTimeout(r, 0))
    engine.install(prepared)
    engine.setMode("ready")
    const s = stage ?? mount()
    return until(() => s.stats.exact, 20_000)
  },

  core() {
    return core()
  },

  stage() {
    return stage
  },

  async moveSave() {
    const engine = core()
    engine.select({ kind: "all" })
    engine.run(moveBy(3, 3))
    engine.select({ kind: "none" })
    longTasks.length = 0
    const start = performance.now()
    const result = await runtime.runPromise(persistence().save)
    return {
      ms: performance.now() - start,
      kind: result?.kind ?? null,
      records: result?.kind === "saved" ? result.records : 0,
      longTasks: longTasks.slice()
    }
  },

  async open(id: string) {
    const s = mount()
    firstPaint = 0
    opened = performance.now()
    const outcome = await runtime.runPromise(persistence().open(id))
    const openMs = performance.now() - opened
    fitScene()
    const marks: Record<string, number> = {}
    const inner = s as unknown as { sync: { mirror: { idle: boolean } } }
    const wait = await until(() => {
      const t = performance.now() - opened
      if (marks.mirror === undefined && inner.sync.mirror.idle) marks.mirror = t
      if (marks.tile === undefined && s.stats.tiles > 0) marks.tile = t
      return firstPaint > 0
    }, 15_000)
    return { kind: outcome.kind, openMs, firstPaint, wait, mode: s.stats.mode, marks }
  },

  async show() {
    const s = mount()
    fitScene()
    const wait = await until(() => s.stats.exact, 20_000)
    return { wait, mode: s.stats.mode, tiles: s.stats.tiles }
  },

  async zoomTo(zoom: number, x: number, y: number) {
    core().moveCamera({ x, y, zoom })
    return until(() => stage!.stats.exact, 20_000)
  },

  selectScattered(n: number, seed: number) {
    const engine = core()
    const view = engine.camera
    const rect = host.getBoundingClientRect()
    const into: Array<Id> = []
    engine.queryRect({ x: view.x, y: view.y, width: rect.width / view.zoom, height: rect.height / view.zoom }, into)
    const visible = into.filter((id) => {
      const element = engine.document.byId.get(id)!
      return element.type === "rect" && !element.locked
    })
    const rand = random(seed)
    const ids = new Set<Id>()
    while (ids.size < Math.min(n, visible.length)) ids.add(visible[Math.floor(rand() * visible.length)]!)
    const list = Array.from(ids)
    engine.select({ kind: "set", ids: list })
    const grab = list.map((id) => engine.document.byId.get(id)!).find((element) => {
      if (element.type !== "rect") return false
      const cx = element.x + element.width / 2
      const cy = element.y + element.height / 2
      return inView(cx, cy) && engine.pickAt({ x: cx, y: cy }, 0) === element.id
    })
    if (grab === undefined || grab.type !== "rect") return null
    return {
      count: list.length,
      x: (grab.x + grab.width / 2 - view.x) * view.zoom + rect.left,
      y: (grab.y + grab.height / 2 - view.y) * view.zoom + rect.top
    }
  },

  selectAll() {
    core().select({ kind: "all" })
    const rect = host.getBoundingClientRect()
    const engine = core()
    const view = engine.camera
    const into: Array<Id> = []
    engine.queryRect({ x: view.x, y: view.y, width: rect.width / view.zoom, height: rect.height / view.zoom }, into)
    for (const id of into) {
      const element = engine.document.byId.get(id)!
      if (element.type !== "rect") continue
      const cx = element.x + element.width / 2
      const cy = element.y + element.height / 2
      if (inView(cx, cy) && engine.pickAt({ x: cx, y: cy }, 0) === id) {
        return { x: (cx - view.x) * view.zoom + rect.left, y: (cy - view.y) * view.zoom + rect.top }
      }
    }
    return null
  },

  async layersReady(timeoutMs: number) {
    await frames(2)
    return until(() => {
      const s = stage as unknown as { layer: unknown; plan: string }
      return s.plan !== "lift" || s.layer !== null
    }, timeoutMs)
  },

  revision() {
    return core().document.revision
  },

  async bigPath(knots: number, tall = 2_000) {
    const builder = new PathBuilder().moveTo(0, 0, "smooth")
    for (let i = 1; i < knots; i++) {
      const x = i * 4
      const y = i % 2 === 0 ? 0 : 60
      builder.cubicTo(x - 3, y === 0 ? 30 : 30, x - 1, y, x, y, "smooth")
    }
    const element: PathElement = {
      id: "big",
      name: "big",
      orderKey: sequentialKeys(1)[0]!,
      locked: false,
      visible: true,
      type: "path",
      x: 100,
      y: 400,
      path: builder.build(),
      closed: false,
      fill: "none",
      stroke: "#111111",
      strokeWidth: 2,
      bindable: true
    }
    const engine = core()
    const prepared = engine.prepare({
      kind: "load",
      project: { name: "big", canvas: { ...defaultCanvas, width: 10_000, height: tall }, grid: emptyGrid, elements: [element] }
    }, "fresh")
    while (!prepared.step(8)) await new Promise((r) => setTimeout(r, 0))
    engine.install(prepared)
    engine.setMode("ready")
    const s = mount()
    const rect = host.getBoundingClientRect()
    const width = knots * 4 + 200
    engine.moveCamera({ x: 0, y: 400 - (rect.height / 2) / (rect.width / width) + 30, zoom: rect.width / width })
    await until(() => s.stats.exact, 20_000)
    engine.enterPoints("big")
    await frames(10)
    return { zoom: engine.camera.zoom, active: engine.session.points.active }
  },

  pointNote() {
    return host.querySelector(".stage-points-label")?.textContent ?? ""
  },

  composes() {
    return composes.splice(0)
  },

  frames() {
    return stage!.stats.frames
  },

  selected() {
    return core().session.selection.size
  },

  clearSelection() {
    core().select({ kind: "none" })
  },

  screenOf(x: number, y: number) {
    const view = core().camera
    const rect = host.getBoundingClientRect()
    return { x: (x - view.x) * view.zoom + rect.left, y: (y - view.y) * view.zoom + rect.top }
  },

  async turnZone() {
    const engine = core()
    const selection = engine.projections.get("selection")
    const box = selection.frame?.box ?? selection.box
    if (box === null) return null
    const angle = selection.frame?.angle ?? 0
    const rect = host.getBoundingClientRect()
    const zoom = Math.min(2, Math.min(rect.width / box.width, rect.height / box.height) / 2)
    engine.moveCamera({ x: box.x + box.width / 2 - rect.width / 2 / zoom, y: box.y + box.height / 2 - rect.height / 2 / zoom, zoom })
    await until(() => stage!.stats.exact, 20_000)
    await frames(2)
    const view = engine.camera
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    const out = 12 / view.zoom / Math.SQRT2
    const t = (angle * Math.PI) / 180
    const spots = [[1, -1], [-1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const dx = sx! * (box.width / 2 + out)
      const dy = sy! * (box.height / 2 + out)
      return { x: cx + dx * Math.cos(t) - dy * Math.sin(t), y: cy + dx * Math.sin(t) + dy * Math.cos(t) }
    })
    const at = spots.find((spot) => inView(spot.x, spot.y) && engine.pickHandle(spot) === null && engine.pickTurn(spot) !== null)
    if (at === undefined) return null
    return {
      x: (at.x - view.x) * view.zoom + rect.left,
      y: (at.y - view.y) * view.zoom + rect.top,
      cx: (cx - view.x) * view.zoom + rect.left,
      cy: (cy - view.y) * view.zoom + rect.top
    }
  },

  watchPuts(id: string) {
    const sync = (stage as unknown as { sync: { port: { send: (message: unknown, transfer?: Array<Transferable>) => void } } }).sync
    const port = sync.port
    const send = port.send.bind(port)
    const seen: Array<{ chunks: number; last: string }> = []
    port.send = (message, transfer) => {
      const apply = message as { kind: string; put?: Array<{ id: string; path?: Array<{ coords: ArrayLike<number> }> }> }
      if (apply.kind === "apply") {
        for (const plain of apply.put ?? []) {
          if (plain.id !== id || plain.path === undefined) continue
          const coords = plain.path[plain.path.length - 1]?.coords
          seen.push({ chunks: plain.path.length, last: coords === undefined ? "" : Array.from(coords).slice(-2).join(",") })
        }
      }
      send(message, transfer)
    }
    return () => {
      port.send = send
      const element = core().document.byId.get(id)
      const chunks = element?.type === "path" ? element.path.chunks : []
      const coords = chunks[chunks.length - 1]?.coords
      return { seen, chunks: chunks.length, last: coords === undefined ? "" : Array.from(coords).slice(-2).join(",") }
    }
  },

  resetProbes() {
    lags.length = 0
    frameGaps.length = 0
    lastFrame = 0
    longTasks.length = 0
    stage!.stats.maxComposeMs = 0
  },

  async afterRelease(timeoutMs: number) {
    const s = stage!.stats
    const exact = await until(() => core().session.gesture === null && !s.holding && s.exact, timeoutMs)
    return {
      releaseToShown: s.releaseShownAt - s.releaseAt,
      exactAfter: exact,
      plan: s.plan,
      lags: lags.slice(),
      frameGaps: frameGaps.slice(),
      maxCompose: s.maxComposeMs,
      longTasks: longTasks.slice(),
      revision: core().document.revision
    }
  },

  async clear() {
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase("mappd-harness")
      request.onsuccess = () => resolve()
      request.onerror = () => resolve()
      request.onblocked = () => resolve()
    })
  }
}

Object.assign(window, { harness, harnessReady: true })
