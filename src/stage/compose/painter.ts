import type { View } from "../../domain/model.ts"
import { tileWorld } from "../raster/scene.ts"
import type { TileCache, TileEntry } from "./tiles.ts"
import { tileKey, type VisibleRange } from "./tiles.ts"

export interface Backdrop {
  readonly revision: number
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly bitmap: { readonly width: number; readonly height: number }
}

export interface CellBox {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

export type PaintOp =
  | { readonly kind: "tile"; readonly entry: TileEntry; readonly box: CellBox }
  | { readonly kind: "patch"; readonly cell: CellBox; readonly tiles: ReadonlyArray<{ readonly entry: TileEntry; readonly box: CellBox }> }
  | { readonly kind: "backdrop"; readonly cells: ReadonlyArray<CellBox>; readonly holes: ReadonlyArray<CellBox> }

export interface PaintPlan {
  readonly revision: number
  readonly ops: ReadonlyArray<PaintOp>
  readonly full: boolean
  readonly gaps: number
}

export interface Placement {
  readonly view: View
  readonly k: number
  readonly ox: number
  readonly oy: number
}

const boxOf = (place: Placement, x0: number, y0: number, x1: number, y1: number): CellBox => {
  const { view, k, ox, oy } = place
  return {
    x0: Math.round((x0 - view.x) * k) + ox,
    y0: Math.round((y0 - view.y) * k) + oy,
    x1: Math.round((x1 - view.x) * k) + ox,
    y1: Math.round((y1 - view.y) * k) + oy
  }
}

const coverCap = 16

const meet = (a: CellBox, b: CellBox): CellBox | null => {
  const x0 = Math.max(a.x0, b.x0)
  const y0 = Math.max(a.y0, b.y0)
  const x1 = Math.min(a.x1, b.x1)
  const y1 = Math.min(a.y1, b.y1)
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null
}

const covering = (
  cache: TileCache,
  variant: number,
  scale: number,
  revision: number,
  wx0: number,
  wy0: number,
  wx1: number,
  wy1: number,
  place: Placement,
  out: Array<{ readonly entry: TileEntry; readonly box: CellBox }>
): boolean => {
  const world = tileWorld(scale)
  const c0 = Math.floor(wx0 / world)
  const c1 = Math.ceil(wx1 / world) - 1
  const r0 = Math.floor(wy0 / world)
  const r1 = Math.ceil(wy1 / world) - 1
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > coverCap) return false
  let whole = true
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const entry = cache.at(tileKey(variant, scale, c, r), revision)
      if (entry === undefined) {
        whole = false
        continue
      }
      out.push({ entry, box: boxOf(place, c * world, r * world, (c + 1) * world, (r + 1) * world) })
    }
  }
  return whole
}

export const planSet = (
  cache: TileCache,
  backdrop: Backdrop | null,
  range: VisibleRange,
  variant: number,
  revision: number,
  place: Placement
): PaintPlan => {
  const ops: Array<PaintOp> = []
  const world = range.world
  const open: Array<{ readonly c: number; readonly r: number; readonly box: CellBox }> = []
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) {
      const box = boxOf(place, c * world, r * world, (c + 1) * world, (r + 1) * world)
      const entry = cache.at(tileKey(variant, range.scale, c, r), revision)
      if (entry === undefined) open.push({ c, r, box })
      else ops.push({ kind: "tile", entry, box })
    }
  }
  if (open.length === 0) return { revision, ops, full: true, gaps: 0 }
  const others = cache.scales(variant)
    .filter((scale) => scale !== range.scale)
    .sort((a, b) => Math.abs(Math.log2(a / range.scale)) - Math.abs(Math.log2(b / range.scale)))
  const left: Array<CellBox> = []
  const late: Array<{ readonly cell: CellBox; readonly tiles: ReadonlyArray<{ readonly entry: TileEntry; readonly box: CellBox }> }> = []
  const seen = range.view
  for (const cell of open) {
    const wx0 = Math.max(cell.c * world, seen.x0)
    const wy0 = Math.max(cell.r * world, seen.y0)
    const wx1 = Math.min((cell.c + 1) * world, seen.x1)
    const wy1 = Math.min((cell.r + 1) * world, seen.y1)
    let patched = false
    const partial: Array<{ readonly entry: TileEntry; readonly box: CellBox }> = []
    for (const scale of others) {
      const tiles: Array<{ readonly entry: TileEntry; readonly box: CellBox }> = []
      if (covering(cache, variant, scale, revision, wx0, wy0, wx1, wy1, place, tiles)) {
        ops.push({ kind: "patch", cell: cell.box, tiles })
        patched = true
        break
      }
      if (partial.length === 0) partial.push(...tiles)
    }
    if (patched) continue
    if (partial.length > 0) late.push({ cell: cell.box, tiles: partial })
    left.push(cell.box)
  }
  if (left.length === 0) return { revision, ops, full: false, gaps: 0 }
  for (const patch of late) ops.push({ kind: "patch", cell: patch.cell, tiles: patch.tiles })
  if (variant === 0 && backdrop !== null && backdrop.revision === revision) {
    const holes: Array<CellBox> = []
    for (const patch of late) {
      for (const tile of patch.tiles) {
        const hole = meet(patch.cell, tile.box)
        if (hole !== null) holes.push(hole)
      }
    }
    ops.push({ kind: "backdrop", cells: left, holes })
    return { revision, ops, full: false, gaps: 0 }
  }
  return { revision, ops, full: false, gaps: left.length }
}

export interface Canvas2D {
  save(): void
  restore(): void
  beginPath(): void
  rect(x: number, y: number, w: number, h: number): void
  clip(rule?: "nonzero" | "evenodd"): void
  drawImage(image: CanvasImageSource, x: number, y: number, w: number, h: number): void
}

export const runPlan = (
  ctx: Canvas2D,
  plan: PaintPlan,
  backdrop: (Backdrop & { readonly bitmap: CanvasImageSource & { readonly width: number; readonly height: number } }) | null,
  place: Placement
): void => {
  for (const op of plan.ops) {
    if (op.kind === "tile") {
      ctx.drawImage(op.entry.bitmap, op.box.x0, op.box.y0, op.box.x1 - op.box.x0, op.box.y1 - op.box.y0)
      continue
    }
    if (op.kind === "patch") {
      const cell = op.cell
      ctx.save()
      ctx.beginPath()
      ctx.rect(cell.x0, cell.y0, cell.x1 - cell.x0, cell.y1 - cell.y0)
      ctx.clip()
      for (const tile of op.tiles) {
        ctx.drawImage(tile.entry.bitmap, tile.box.x0, tile.box.y0, tile.box.x1 - tile.box.x0, tile.box.y1 - tile.box.y0)
      }
      ctx.restore()
      continue
    }
    if (backdrop === null) continue
    ctx.save()
    ctx.beginPath()
    for (const cell of op.cells) ctx.rect(cell.x0, cell.y0, cell.x1 - cell.x0, cell.y1 - cell.y0)
    for (const hole of op.holes) ctx.rect(hole.x0, hole.y0, hole.x1 - hole.x0, hole.y1 - hole.y0)
    ctx.clip("evenodd")
    const s = place.k / backdrop.scale
    ctx.drawImage(
      backdrop.bitmap,
      Math.round((backdrop.x - place.view.x) * place.k) + place.ox,
      Math.round((backdrop.y - place.view.y) * place.k) + place.oy,
      backdrop.bitmap.width * s,
      backdrop.bitmap.height * s
    )
    ctx.restore()
  }
}
