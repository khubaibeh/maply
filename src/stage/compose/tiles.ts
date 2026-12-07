import { isTranslation, paintBounds } from "../../domain/geometry.ts"
import { changeAfter, changeBefore, changeId, type Id, type Rect, touchCount, type View } from "../../domain/model.ts"
import type { SceneChange } from "../../engine/publisher.ts"
import type { TileSpec } from "../raster/scene.ts"
import { tilePx, tileWorld } from "../raster/scene.ts"

export interface TileEntry {
  readonly key: string
  readonly spec: TileSpec
  readonly variant: number
  readonly generation: number
  readonly from: number
  revision: number
  readonly bitmap: ImageBitmap
  used: number
  dirty: boolean
}

export const validAt = (entry: TileEntry, revision: number): boolean =>
  entry.from <= revision && revision <= entry.revision

export const tileLimits = {
  tilePx,
  budgetBytes: 134_217_728,
  inFlight: 2,
  perJob: 4,
  zoomWaitMs: 150,
  exactWithinMs: 1000,
  boxLimit: 1500
} as const

const tileBytes = tilePx * tilePx * 4

export const bucketFor = (zoom: number, dpr: number): number => {
  const s = zoom * dpr
  return Math.pow(2, Math.ceil(Math.log2(s) * 2 - 1e-9) / 2)
}

export const tileKey = (variant: number, scale: number, col: number, row: number): string =>
  `${variant}|${scale}|${col}|${row}`

export interface VisibleRange {
  readonly scale: number
  readonly world: number
  readonly c0: number
  readonly c1: number
  readonly r0: number
  readonly r1: number
  readonly view: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
}

export const visibleRange = (view: View, width: number, height: number, dpr: number, scale = bucketFor(view.zoom, dpr)): VisibleRange => {
  const world = tileWorld(scale)
  const x1 = view.x + width / view.zoom
  const y1 = view.y + height / view.zoom
  return {
    scale,
    world,
    c0: Math.floor(view.x / world),
    c1: Math.floor(x1 / world),
    r0: Math.floor(view.y / world),
    r1: Math.floor(y1 / world),
    view: { x0: view.x, y0: view.y, x1, y1 }
  }
}

interface Pending {
  readonly change: SceneChange
  readonly shift: Float64Array | null
}

export type MeasureSlots = (slots: Int32Array) => { readonly box: Rect | null; readonly pad: number }

export const shiftBoxes = (change: SceneChange, measure: MeasureSlots): Float64Array | null => {
  if (change.kind === "load") return null
  const changeSet = change.kind === "commit" ? change.commit.changeSet : change.changeSet
  const transform = changeSet.transform
  if (transform === undefined || !transform.certified || !isTranslation(transform.matrix)) return null
  if (changeSet.canvas !== undefined) return null
  if (changeSet.moves === undefined && touchCount(changeSet) <= tileLimits.boxLimit) return null
  if (changeSet.elements.length !== 0 && changeSet.elements.length !== transform.members.length) return null
  const { box, pad } = measure(transform.members)
  if (box === null) return null
  const sign = change.kind === "commit" && change.commit.direction === "backward" ? -1 : 1
  const dx = transform.matrix.e * sign
  const dy = transform.matrix.f * sign
  const reach = Math.abs(box.x) + Math.abs(box.y) + box.width + box.height + Math.abs(dx) + Math.abs(dy)
  const p = pad + transform.margin + reach * 1e-12 + 1e-9
  const x0 = box.x - p
  const y0 = box.y - p
  const x1 = box.x + box.width + p
  const y1 = box.y + box.height + p
  return Float64Array.of(x0 - dx, y0 - dy, x1 - dx, y1 - dy, x0, y0, x1, y1)
}

export class TileCache {
  readonly entries = new Map<string, TileEntry>()
  readonly previous = new Map<string, TileEntry>()
  private readonly changes: Array<Pending> = []
  private readonly box = new Float64Array(4)
  generation = 0
  revision = 0
  frame = 0
  edits = 0

  get bytes(): number {
    return (this.entries.size + this.previous.size) * tileBytes
  }

  get settled(): boolean {
    return this.changes.length === 0
  }

  reset(generation: number, revision: number): void {
    for (const entry of this.entries.values()) entry.bitmap.close()
    this.entries.clear()
    this.dropPrevious(null)
    this.edits++
    this.changes.length = 0
    this.generation = generation
    this.revision = revision
  }

  invalidate(change: SceneChange, shift: Float64Array | null = null): void {
    this.changes.push({ change, shift })
  }

  staleAll(): void {
    this.edits++
    for (const entry of this.entries.values()) entry.dirty = true
  }

  get(variant: number, scale: number, col: number, row: number): TileEntry | undefined {
    const entry = this.entries.get(tileKey(variant, scale, col, row))
    if (entry !== undefined) entry.used = this.frame
    return entry
  }

  at(key: string, revision: number): TileEntry | undefined {
    const entry = this.entries.get(key)
    if (entry !== undefined && validAt(entry, revision)) {
      entry.used = this.frame
      return entry
    }
    const old = this.previous.get(key)
    if (old !== undefined && validAt(old, revision)) return old
    return undefined
  }

  scales(variant: number): ReadonlyArray<number> {
    const seen = new Set<number>()
    for (const entry of this.entries.values()) if (entry.variant === variant) seen.add(entry.spec.scale)
    for (const entry of this.previous.values()) if (entry.variant === variant) seen.add(entry.spec.scale)
    return Array.from(seen)
  }

  put(variant: number, generation: number, revision: number, spec: TileSpec, bitmap: ImageBitmap): boolean {
    if (generation !== this.generation) return false
    const key = tileKey(variant, spec.scale, spec.col, spec.row)
    const old = this.entries.get(key)
    if (old !== undefined && old.revision > revision) return false
    if (old !== undefined) {
      if (old.from < revision && !old.dirty) {
        this.previous.get(key)?.bitmap.close()
        this.previous.set(key, old)
      } else old.bitmap.close()
    }
    this.edits++
    this.entries.set(key, { key, spec, variant, generation, from: revision, revision, bitmap, used: this.frame, dirty: false })
    return true
  }

  dropPrevious(variant: number | null): void {
    if (this.previous.size === 0) return
    for (const [key, entry] of this.previous) {
      if (variant !== null && entry.variant !== variant) continue
      entry.bitmap.close()
      this.previous.delete(key)
    }
  }

  dropVariant(variant: number): void {
    this.edits++
    this.dropPrevious(variant)
    for (const [key, entry] of this.entries) {
      if (entry.variant === variant) {
        entry.bitmap.close()
        this.entries.delete(key)
      }
    }
  }

  promote(from: number, to: number): void {
    this.edits++
    this.dropPrevious(from)
    this.dropPrevious(to)
    for (const [key, entry] of this.entries) {
      if (entry.variant !== from) continue
      this.entries.delete(key)
      const target = tileKey(to, entry.spec.scale, entry.spec.col, entry.spec.row)
      this.entries.get(target)?.bitmap.close()
      this.entries.set(target, { ...entry, key: target, variant: to })
    }
  }

  process(lifted: ReadonlySet<Id> | null, liftVariant: number): void {
    while (this.changes.length > 0) {
      const { change, shift } = this.changes.shift()!
      this.edits++
      if (change.kind === "load") {
        this.reset(change.generation, 0)
        continue
      }
      const changeSet = change.kind === "commit" ? change.commit.changeSet : change.changeSet
      const target = change.kind === "commit" ? change.commit.revision : change.revision
      const base = this.revision
      this.revision = target
      const elements = changeSet.elements
      const moves = changeSet.moves
      const all = shift === null &&
        (touchCount(changeSet) > tileLimits.boxLimit || changeSet.canvas !== undefined || moves !== undefined)
      const boxes = shift ?? (all ? null : new Float64Array(elements.length * 8))
      let liftOnly = lifted !== null
      if (boxes !== null && shift === null) {
        let n = 0
        for (const element of elements) {
          const before = changeBefore(element)
          const after = changeAfter(element)
          if (before !== null) {
            paintBounds(before, this.box, 0)
            boxes.set(this.box, n)
          } else boxes.fill(NaN, n, n + 4)
          n += 4
          if (after !== null) {
            paintBounds(after, this.box, 0)
            boxes.set(this.box, n)
          } else boxes.fill(NaN, n, n + 4)
          n += 4
        }
      }
      if (liftOnly) for (const element of elements) if (!lifted!.has(changeId(element))) liftOnly = false
      if (liftOnly && moves !== undefined) {
        for (const move of moves) {
          for (const id of move.ids) {
            if (!lifted!.has(id)) {
              liftOnly = false
              break
            }
          }
          if (!liftOnly) break
        }
      }
      for (const entry of this.entries.values()) {
        if (entry.revision !== base) continue
        if (entry.variant !== 0 && entry.variant === liftVariant && liftOnly) {
          entry.revision = target
          continue
        }
        if (boxes === null) continue
        const world = tileWorld(entry.spec.scale)
        const x0 = entry.spec.col * world
        const y0 = entry.spec.row * world
        const x1 = x0 + world
        const y1 = y0 + world
        let hit = false
        for (let i = 0; i < boxes.length && !hit; i += 4) {
          if (boxes[i]! <= x1 && boxes[i + 2]! >= x0 && boxes[i + 1]! <= y1 && boxes[i + 3]! >= y0) hit = true
        }
        if (!hit) entry.revision = target
      }
    }
  }

  trim(keep: ReadonlySet<string>): void {
    const limit = Math.floor(tileLimits.budgetBytes / tileBytes) - 16
    if (this.entries.size + this.previous.size <= limit) return
    this.dropPrevious(null)
    if (this.entries.size <= limit) return
    const sorted = Array.from(this.entries.values()).sort((a, b) => a.used - b.used)
    for (const entry of sorted) {
      if (this.entries.size <= limit) break
      if (keep.has(entry.key)) continue
      entry.bitmap.close()
      this.entries.delete(entry.key)
      this.edits++
    }
  }

  free(): void {
    this.edits++
    for (const entry of this.entries.values()) entry.bitmap.close()
    this.entries.clear()
    this.dropPrevious(null)
  }
}
