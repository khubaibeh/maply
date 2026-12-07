import { shapeRect } from "../../domain/geometry.ts"
import type { Element, Id } from "../../domain/model.ts"
import { buildIndex } from "../../engine/indexes/indexes.ts"
import { type Assets, fromPlain } from "./draw.ts"
import type { FromWorker, TileResult, ToWorker } from "./protocol.ts"
import { RasterScene, renderRegion, renderTile, tilePx } from "./scene.ts"

export type Post = (message: FromWorker, transfer: Array<Transferable>) => void

interface LoadedAsset {
  readonly bitmap: ImageBitmap
  readonly width: number
  readonly height: number
}

const maxLayerPx = 4096

export class RasterCore {
  readonly scene = new RasterScene()
  private readonly assets = new Map<string, LoadedAsset>()
  private assetEpoch = 0
  private lift: { readonly variant: number; readonly ids: ReadonlySet<Id> } = { variant: 0, ids: new Set() }
  private split: { readonly variant: number; readonly key: string; readonly id: Id } | null = null
  private snapBuilt: { readonly build: number; readonly excluded: ReadonlySet<Id>; clean: boolean } | null = null
  private snapStamp = 0
  readonly counts = { snapBuilds: 0, snapReuses: 0 }
  private canvas: OffscreenCanvas | null = null
  private ctx: OffscreenCanvasRenderingContext2D | null = null
  private readonly scratch: Array<number> = []
  private broken = false
  private readonly post: Post
  readonly assetView: Assets = {
    image: (id) => this.assets.get(id)?.bitmap ?? null,
    size: (id) => this.assets.get(id) ?? null
  }

  constructor(post: Post) {
    this.post = post
  }

  private surface(width: number, height: number): OffscreenCanvasRenderingContext2D {
    if (this.canvas === null) {
      this.canvas = new OffscreenCanvas(width, height)
      this.ctx = this.canvas.getContext("2d", { alpha: true })
      if (this.ctx === null) throw new Error("no 2d context")
    }
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    return this.ctx!
  }

  private filterFor(variant: number, inside: boolean): ((element: Element) => boolean) | null {
    if (variant <= 0) return null
    const split = this.split
    if (split !== null && split.variant === variant) {
      const above = (element: Element) =>
        element.orderKey > split.key || (element.orderKey === split.key && element.id > split.id)
      return inside
        ? (element) => element.id !== split.id && above(element)
        : (element) => element.id !== split.id && !above(element)
    }
    const ids = this.lift.variant === variant ? this.lift.ids : null
    if (ids === null || ids.size === 0) return inside ? () => false : null
    return inside ? (element) => ids.has(element.id) : (element) => !ids.has(element.id)
  }

  private touchSnap(message: Extract<ToWorker, { kind: "apply" }>): void {
    const built = this.snapBuilt
    if (built === null || !built.clean) return
    const excluded = built.excluded
    for (const id of message.removed) {
      if (!excluded.has(id)) {
        built.clean = false
        return
      }
    }
    for (const plain of message.put) {
      if (!excluded.has(plain.id)) {
        built.clean = false
        return
      }
    }
    if (message.transform === null) return
    for (const id of message.transform.ids) {
      if (!excluded.has(id)) {
        built.clean = false
        return
      }
    }
  }

  handle(message: ToWorker): void {
    if (this.broken) return
    try {
      this.run(message)
    } catch (error) {
      this.broken = true
      this.post({ kind: "failed", reason: String(error) }, [])
    }
  }

  private run(message: ToWorker): void {
    const scene = this.scene
    switch (message.kind) {
      case "reset":
        scene.reset(message.generation, message.revision)
        this.snapBuilt = null
        this.assetEpoch++
        for (const asset of this.assets.values()) asset.bitmap.close()
        this.assets.clear()
        return
      case "apply": {
        if (message.generation !== scene.generation) {
          this.post({ kind: "resync", generation: scene.generation }, [])
          return
        }
        this.touchSnap(message)
        for (const id of message.removed) scene.remove(id)
        for (const plain of message.put) scene.put(fromPlain(plain))
        if (message.transform !== null) scene.transform(message.transform.ids, message.transform.matrix)
        if (message.final) scene.revision = message.target
        return
      }
      case "lift":
        this.lift = { variant: message.variant, ids: new Set(message.ids ?? []) }
        return
      case "split":
        this.split = { variant: message.variant, key: message.key, id: message.id }
        return
      case "tiles": {
        const filter = this.filterFor(message.variant, false)
        const tiles: Array<TileResult> = []
        const transfer: Array<Transferable> = []
        for (const spec of message.tiles) {
          const ctx = this.surface(tilePx, tilePx)
          renderTile(ctx, scene, spec, this.assetView, filter, this.scratch)
          const bitmap = this.canvas!.transferToImageBitmap()
          tiles.push({ spec, bitmap })
          transfer.push(bitmap)
        }
        this.post({
          kind: "tiles",
          job: message.job,
          generation: scene.generation,
          revision: scene.revision,
          variant: message.variant,
          tiles
        }, transfer)
        return
      }
      case "layer": {
        const width = Math.max(1, Math.min(maxLayerPx, Math.ceil(message.width)))
        const height = Math.max(1, Math.min(maxLayerPx, Math.ceil(message.height)))
        const ctx = this.surface(width, height)
        renderRegion(
          ctx,
          scene,
          message.x,
          message.y,
          message.scale,
          width,
          height,
          this.assetView,
          this.filterFor(message.variant, true),
          this.scratch
        )
        const bitmap = this.canvas!.transferToImageBitmap()
        this.post({
          kind: "layer",
          job: message.job,
          generation: scene.generation,
          revision: scene.revision,
          variant: message.variant,
          x: message.x,
          y: message.y,
          scale: message.scale,
          bitmap
        }, [bitmap])
        return
      }
      case "overview": {
        const bounds = scene.sceneBounds()
        const w = bounds[2]! - bounds[0]!
        const h = bounds[3]! - bounds[1]!
        if (!(w > 0) || !(h > 0)) {
          this.post({
            kind: "overview",
            job: message.job,
            generation: scene.generation,
            revision: scene.revision,
            x: 0,
            y: 0,
            scale: 1,
            bitmap: null
          }, [])
          return
        }
        const scale = message.px / Math.max(w, h)
        const width = Math.max(1, Math.ceil(w * scale))
        const height = Math.max(1, Math.ceil(h * scale))
        const ctx = this.surface(width, height)
        renderRegion(ctx, scene, bounds[0]!, bounds[1]!, scale, width, height, this.assetView, null, this.scratch)
        const bitmap = this.canvas!.transferToImageBitmap()
        this.post({
          kind: "overview",
          job: message.job,
          generation: scene.generation,
          revision: scene.revision,
          x: bounds[0]!,
          y: bounds[1]!,
          scale,
          bitmap
        }, [bitmap])
        return
      }
      case "index": {
        const built = buildIndex(message.input)
        const transfer: Array<Transferable> = [built.tree.boxes.buffer, built.tree.entries.buffer, built.entryOf.buffer]
        this.post({ kind: "index", job: message.job, built: { ...built, generation: message.input.generation } }, transfer)
        return
      }
      case "snap": {
        const ids = this.lift.variant === message.selectionRevision ? this.lift.ids : new Set<Id>()
        const built = this.snapBuilt
        if (built !== null && built.clean && built.excluded === ids && built.build === message.have) {
          this.counts.snapReuses++
          this.post({
            kind: "snap",
            job: message.job,
            build: built.build,
            revision: scene.revision,
            selectionRevision: message.selectionRevision,
            snap: null
          }, [])
          return
        }
        this.counts.snapBuilds++
        const room = scene.size * 3
        const xs = new Float64Array(room)
        const ys = new Float64Array(room)
        let n = 0
        for (const element of scene.byId.values()) {
          if (!element.visible || ids.has(element.id)) continue
          const r = shapeRect(element)
          xs[n] = r.x
          xs[n + 1] = r.x + r.width / 2
          xs[n + 2] = r.x + r.width
          ys[n] = r.y
          ys[n + 1] = r.y + r.height / 2
          ys[n + 2] = r.y + r.height
          n += 3
        }
        const sx = xs.subarray(0, n).sort()
        const sy = ys.subarray(0, n).sort()
        const build = ++this.snapStamp
        this.snapBuilt = { build, excluded: ids, clean: true }
        this.post({
          kind: "snap",
          job: message.job,
          build,
          revision: scene.revision,
          selectionRevision: message.selectionRevision,
          snap: {
            revision: scene.revision,
            selectionRevision: message.selectionRevision,
            xs: sx,
            ys: sy,
            owners: new Int32Array(n)
          }
        }, [xs.buffer, ys.buffer])
        return
      }
      case "asset": {
        const id = message.id
        const epoch = this.assetEpoch
        createImageBitmap(new Blob([message.bytes], { type: message.type })).then(
          (bitmap) => {
            if (epoch !== this.assetEpoch) {
              bitmap.close()
              return
            }
            this.assets.get(id)?.bitmap.close()
            this.assets.set(id, { bitmap, width: bitmap.width, height: bitmap.height })
            this.post({ kind: "asset", id }, [])
          },
          () => {}
        )
        return
      }
    }
  }
}
