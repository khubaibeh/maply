import type { Element } from "../../domain/model.ts"
import type { Assets } from "./draw.ts"

interface Held {
  bitmap: ImageBitmap | null
  used: number
  failed: boolean
}

export const imageKeep = 12

export const imagesFit = (elements: Iterable<Element>, room = imageKeep): boolean => {
  const seen = new Set<string>()
  for (const element of elements) {
    if (element.type !== "image" || element.assetId === null || seen.has(element.assetId)) continue
    seen.add(element.assetId)
    if (seen.size > room) return false
  }
  return true
}

export class MainImages implements Assets {
  private readonly held = new Map<string, Held>()
  private tick = 0
  private closed = false

  private readonly load: (id: string) => Promise<{ readonly bytes: ArrayBuffer; readonly type: string } | null>
  private readonly landed: () => void

  constructor(
    load: (id: string) => Promise<{ readonly bytes: ArrayBuffer; readonly type: string } | null>,
    landed: () => void
  ) {
    this.load = load
    this.landed = landed
  }

  ready(id: string): boolean {
    const held = this.held.get(id)
    if (held === undefined) {
      this.fetch(id)
      return false
    }
    held.used = ++this.tick
    return held.bitmap !== null || held.failed
  }

  image(id: string): CanvasImageSource | null {
    return this.held.get(id)?.bitmap ?? null
  }

  size(id: string): { readonly width: number; readonly height: number } | null {
    const bitmap = this.held.get(id)?.bitmap
    return bitmap === undefined || bitmap === null ? null : { width: bitmap.width, height: bitmap.height }
  }

  close(): void {
    this.closed = true
    for (const held of this.held.values()) held.bitmap?.close()
    this.held.clear()
  }

  private fetch(id: string): void {
    const held: Held = { bitmap: null, used: ++this.tick, failed: false }
    this.held.set(id, held)
    this.trim()
    this.load(id)
      .then((asset) => asset === null ? null : createImageBitmap(new Blob([asset.bytes], { type: asset.type })))
      .then((bitmap) => {
        if (this.closed || this.held.get(id) !== held) {
          bitmap?.close()
          return
        }
        held.bitmap = bitmap
        held.failed = bitmap === null
        this.landed()
      }, () => {
        held.failed = true
        this.landed()
      })
  }

  private trim(): void {
    if (this.held.size <= imageKeep) return
    const oldest = Array.from(this.held.entries()).sort((a, b) => a[1].used - b[1].used)
    for (const [id, held] of oldest.slice(0, this.held.size - imageKeep)) {
      held.bitmap?.close()
      this.held.delete(id)
    }
  }
}
