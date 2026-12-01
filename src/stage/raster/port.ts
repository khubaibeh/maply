import type { FromWorker, ToWorker } from "./protocol.ts"
import { RasterCore } from "./raster.ts"

export type PortMode = "worker" | "main"

const jobKinds = new Set<ToWorker["kind"]>(["tiles", "layer", "overview"])

export class RasterPort {
  mode: PortMode
  inFlight = 0
  private worker: Worker | null = null
  private core: RasterCore | null = null
  private readonly queue: Array<ToWorker> = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly receive: (message: FromWorker) => void
  private closed = false
  private broken = false

  constructor(receive: (message: FromWorker) => void, preferWorker = true) {
    this.receive = receive
    this.mode = "main"
    if (preferWorker && typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined") {
      try {
        const worker = new Worker(new URL("./raster.worker.ts", import.meta.url), { type: "module" })
        worker.onmessage = (event: MessageEvent<FromWorker>) => this.accept(event.data)
        worker.onerror = () => this.fallback()
        this.worker = worker
        this.mode = "worker"
      } catch {
        this.worker = null
      }
    }
    if (this.worker === null) this.startMain()
  }

  private startMain(): void {
    this.mode = "main"
    this.core = new RasterCore((message) => this.accept(message))
  }

  private accept(message: FromWorker): void {
    if (this.closed) {
      if (message.kind === "tiles") for (const tile of message.tiles) tile.bitmap.close()
      else if (message.kind === "layer") message.bitmap.close()
      else if (message.kind === "overview") message.bitmap?.close()
      return
    }
    if (message.kind === "tiles" || message.kind === "layer" || message.kind === "overview") {
      this.inFlight = Math.max(0, this.inFlight - 1)
    }
    if (message.kind === "failed") {
      if (this.mode === "worker") {
        this.fallback()
        return
      }
      this.broken = true
      this.inFlight = 0
      this.queue.length = 0
    }
    this.receive(message)
  }

  send(message: ToWorker, transfer: Array<Transferable> = []): void {
    if (this.closed || this.broken) return
    if (jobKinds.has(message.kind)) this.inFlight++
    if (this.worker !== null) {
      this.worker.postMessage(message, transfer)
      return
    }
    if (!jobKinds.has(message.kind) && message.kind !== "index" && message.kind !== "snap") {
      this.core!.handle(message)
      return
    }
    this.queue.push(message)
    this.drain()
  }

  private drain(): void {
    if (this.timer !== null || this.closed) return
    this.timer = setTimeout(() => {
      this.timer = null
      const next = this.queue.shift()
      if (next === undefined) return
      if (next.kind === "tiles" && next.tiles.length > 1) {
        const [first, ...rest] = next.tiles
        this.queue.unshift({ ...next, tiles: rest })
        this.inFlight++
        this.core!.handle({ ...next, tiles: [first!] })
      } else this.core!.handle(next)
      if (this.queue.length > 0) this.drain()
    }, 0)
  }

  fallback(): void {
    if (this.mode === "main") return
    this.worker?.terminate()
    this.worker = null
    this.inFlight = 0
    this.startMain()
    this.receive({ kind: "resync", generation: -1 })
  }

  close(): void {
    this.closed = true
    this.worker?.terminate()
    this.worker = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.queue.length = 0
  }
}
