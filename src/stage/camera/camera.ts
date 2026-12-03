import type { Rect, View } from "../../domain/model.ts"

export const zoomMin = 0.02
export const zoomMax = 64

export const zoomLadder: ReadonlyArray<number> = [
  0.02,
  0.05,
  0.1,
  0.25,
  0.5,
  0.75,
  1,
  1.5,
  2,
  3,
  4,
  8,
  16,
  32,
  64
]

export const clampZoom = (zoom: number): number => Math.min(zoomMax, Math.max(zoomMin, zoom))

export const nextZoom = (current: number, direction: 1 | -1): number => {
  if (direction > 0) {
    for (const step of zoomLadder) if (step > current * 1.001) return step
    return zoomMax
  }
  for (let i = zoomLadder.length - 1; i >= 0; i--) {
    const step = zoomLadder[i]!
    if (step < current / 1.001) return step
  }
  return zoomMin
}

export const lineHeightPx = 20

export const wheelPixels = (delta: number, mode: number, page: number): number =>
  mode === 1 ? delta * lineHeightPx : mode === 2 ? delta * page : delta

export const wheelStepLimit = 1.2

export const wheelZoomFactor = (deltaPx: number): number => {
  const factor = Math.exp(-deltaPx * 0.01)
  return Math.min(wheelStepLimit, Math.max(1 / wheelStepLimit, factor))
}

export const zoomAt = (view: View, next: number, sx: number, sy: number): View => {
  const zoom = clampZoom(next)
  const ax = view.x + sx / view.zoom
  const ay = view.y + sy / view.zoom
  return { x: ax - sx / zoom, y: ay - sy / zoom, zoom }
}

export const keepVisible = 96

export const clampView = (view: View, width: number, height: number, world: Rect): View => {
  const zoom = view.zoom
  const keepX = Math.min(keepVisible, width / 2, world.width * zoom) / zoom
  const keepY = Math.min(keepVisible, height / 2, world.height * zoom) / zoom
  const minX = world.x + keepX - width / zoom
  const maxX = world.x + world.width - keepX
  const minY = world.y + keepY - height / zoom
  const maxY = world.y + world.height - keepY
  const x = Math.min(Math.max(view.x, minX), maxX)
  const y = Math.min(Math.max(view.y, minY), maxY)
  return x === view.x && y === view.y ? view : { x, y, zoom }
}

export const sameView = (a: View, b: View): boolean =>
  Math.abs(a.zoom - b.zoom) <= b.zoom * 1e-6 && Math.abs(a.x - b.x) * b.zoom < 0.5 && Math.abs(a.y - b.y) * b.zoom < 0.5

export const fitRect = (rect: Rect, width: number, height: number, pad: number, maxZoom: number): View => {
  const w = Math.max(rect.width, 1)
  const h = Math.max(rect.height, 1)
  const zoom = clampZoom(Math.min(maxZoom, width / (w * pad), height / (h * pad)))
  return {
    x: rect.x + rect.width / 2 - width / 2 / zoom,
    y: rect.y + rect.height / 2 - height / 2 / zoom,
    zoom
  }
}

export const unionRect = (a: Rect, b: Rect | null): Rect => {
  if (b === null) return a
  const x0 = Math.min(a.x, b.x)
  const y0 = Math.min(a.y, b.y)
  const x1 = Math.max(a.x + a.width, b.x + b.width)
  const y1 = Math.max(a.y + a.height, b.y + b.height)
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

export const edgePanZone = 24
export const edgePanSpeed = 18

export const edgePan = (x: number, y: number, width: number, height: number): { readonly dx: number; readonly dy: number } => {
  const push = (at: number, size: number): number => {
    if (at < edgePanZone) return -Math.ceil(((edgePanZone - Math.max(at, -edgePanZone)) / edgePanZone) * edgePanSpeed)
    if (at > size - edgePanZone) {
      return Math.ceil(((Math.min(at, size + edgePanZone) - (size - edgePanZone)) / edgePanZone) * edgePanSpeed)
    }
    return 0
  }
  return { dx: push(x, width), dy: push(y, height) }
}

export const doubleClickMs = 400
export const doubleClickPx = 5

export interface PressMark {
  readonly time: number
  readonly x: number
  readonly y: number
  readonly context: string
}

export const doublePress = (last: PressMark | null, next: PressMark): boolean =>
  last !== null && last.context === next.context && next.time - last.time < doubleClickMs &&
  Math.hypot(next.x - last.x, next.y - last.y) < doubleClickPx

export const zoomLabel = (zoom: number): string => {
  const percent = zoom * 100
  return percent < 10 ? `${Math.round(percent * 10) / 10}%` : `${Math.round(percent)}%`
}
