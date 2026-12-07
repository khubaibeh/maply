import type { EngineCore } from "../../engine/engine.ts"
import type { SnapIndex } from "../../engine/indexes/indexes.ts"
import { emptySelection } from "../../engine/session.ts"
import type { AssetSource } from "../assets.ts"
import { type TileCache, tileKey, tileLimits, visibleRange } from "../compose/tiles.ts"
import { AssetFeed, type AssetProblem } from "./assetFeed.ts"
import { Mirror } from "./mirror.ts"
import { RasterPort } from "./port.ts"
import type { FromWorker } from "./protocol.ts"
import type { TileSpec } from "./scene.ts"

export interface Overview {
  readonly revision: number
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly bitmap: ImageBitmap
}

export type LayerMessage = Extract<FromWorker, { kind: "layer" }>

export interface SyncHost {
  readonly engine: EngineCore
  readonly tiles: TileCache
  readonly now: () => number
  readonly wake: () => void
  readonly size: () => { readonly width: number; readonly height: number; readonly dpr: number }
  readonly layers: () => void
  readonly variants: () => ReadonlyArray<number>
  readonly accepts: (variant: number) => boolean
  readonly creating: () => boolean
  readonly layer: (message: LayerMessage) => void
  readonly resynced: () => void
  readonly notice: (text: string) => void
}

const overviewPx = 1024

const assetNotice: Record<AssetProblem, string> = {
  missing: "An image is missing from storage.",
  unreadable: "Could not read an image from storage."
}

export class WorkerSync {
  readonly mirror: Mirror
  readonly port: RasterPort
  overview: Overview | null = null
  private readonly host: SyncHost
  private readonly assetFeed: AssetFeed | null
  private readonly requested = new Map<string, number>()
  private readonly pumpChannel = new MessageChannel()
  private pumpQueued = false
  private job = 1
  private indexJob = 0
  private snapJob = 0
  private snapFor = ""
  private snapHeld: { readonly build: number; readonly snap: SnapIndex } | null = null
  private overviewJob = 0
  private overviewAskedAt = 0
  private overviewEmpty = -1
  private closed = false

  constructor(host: SyncHost, assets: AssetSource | null, worker: boolean) {
    this.host = host
    this.assetFeed = assets === null ? null : new AssetFeed({
      source: assets,
      deliver: (id, asset) => this.port.send({ kind: "asset", id, bytes: asset.bytes, type: asset.type }, [asset.bytes]),
      report: (_id, problem) => host.notice(assetNotice[problem]),
      now: host.now
    })
    this.mirror = new Mirror(() => host.engine.document, host.now)
    this.port = new RasterPort((message) => this.received(message), worker)
  }

  nextJob(): number {
    return this.job++
  }

  listen(): () => void {
    this.pumpChannel.port1.onmessage = () => {
      this.pumpQueued = false
      this.pump(4)
      this.host.wake()
    }
    return () => {
      this.pumpChannel.port1.close()
      this.pumpChannel.port2.close()
    }
  }

  pump(budgetMs: number): void {
    if (this.closed) return
    const engine = this.host.engine
    const start = this.host.now()
    this.mirror.encode(budgetMs, (message) => {
      if (message.kind === "reset") this.assetFeed?.forget()
      this.port.send(message)
    })
    if (this.indexJob === 0 && engine.indexDue()) {
      const input = engine.indexInput()
      this.indexJob = this.job++
      this.port.send({ kind: "index", job: this.indexJob, input }, [input.slots.buffer, input.boxes.buffer])
    }
    if (engine.replayIndex(Math.max(0.5, budgetMs - (this.host.now() - start)))) this.host.wake()
    this.assetFeed?.sync(engine.indexes.docAssetRefs.keys())
    if (!this.mirror.idle) {
      if (!this.pumpQueued) {
        this.pumpQueued = true
        this.pumpChannel.port2.postMessage(0)
      }
      return
    }
    const selection = engine.session.selection
    this.host.layers()
    const drawing = this.host.creating()
    const snapRevision = drawing ? emptySelection.revision : selection.revision
    const snapKey = `${snapRevision}|${engine.document.revision}`
    if (
      (drawing || selection.size > 0) && this.snapJob === 0 && snapKey !== this.snapFor && engine.session.gesture === null
    ) {
      this.snapFor = snapKey
      this.snapJob = this.job++
      this.port.send({ kind: "snap", job: this.snapJob, selectionRevision: snapRevision, have: this.snapHeld?.build ?? 0 })
    }
    this.requestTiles()
  }

  private requestTiles(): void {
    if (this.port.inFlight >= tileLimits.inFlight) return
    const engine = this.host.engine
    const revision = engine.document.revision
    const view = engine.camera
    const size = this.host.size()
    const range = visibleRange(view, size.width, size.height, size.dpr)
    const variants = this.host.variants()
    const keep = new Set<string>()
    const cx = (range.c0 + range.c1) / 2
    const cy = (range.r0 + range.r1) / 2
    for (const variant of variants) {
      const wanted: Array<TileSpec> = []
      for (let r = range.r0; r <= range.r1; r++) {
        for (let c = range.c0; c <= range.c1; c++) {
          const key = tileKey(variant, range.scale, c, r)
          keep.add(key)
          const entry = this.host.tiles.entries.get(key)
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
        this.host.tiles.trim(keep)
        return
      }
    }
    this.host.tiles.trim(keep)
    const at = this.host.now()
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
    this.host.wake()
    const engine = this.host.engine
    switch (message.kind) {
      case "tiles": {
        for (const tile of message.tiles) {
          const key = tileKey(message.variant, tile.spec.scale, tile.spec.col, tile.spec.row)
          if (this.requested.get(key) !== undefined && this.requested.get(key)! <= message.revision) this.requested.delete(key)
          if (!this.host.accepts(message.variant) || !this.host.tiles.put(message.variant, message.generation, message.revision, tile.spec, tile.bitmap)) {
            tile.bitmap.close()
          }
        }
        return
      }
      case "layer":
        this.host.layer(message)
        return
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
      case "snap": {
        if (message.job === this.snapJob) this.snapJob = 0
        const held = this.snapHeld
        const snap = message.snap ??
          (held !== null && held.build === message.build
            ? { ...held.snap, revision: message.revision, selectionRevision: message.selectionRevision }
            : null)
        if (snap === null) {
          this.snapHeld = null
          this.snapFor = ""
          return
        }
        this.snapHeld = { build: message.build, snap }
        if (!engine.installSnap(snap)) this.snapFor = ""
        return
      }
      case "resync":
        this.mirror.snapshot()
        this.requested.clear()
        this.indexJob = 0
        this.snapJob = 0
        this.snapHeld = null
        this.overviewJob = 0
        this.host.resynced()
        return
      case "asset":
        this.host.tiles.staleAll()
        this.requested.clear()
        return
      case "failed":
        this.host.notice("Drawing stopped. Reload the page to draw again.")
        return
    }
  }

  close(): void {
    this.closed = true
    this.assetFeed?.close()
    this.port.close()
    this.overview?.bitmap.close()
  }
}
