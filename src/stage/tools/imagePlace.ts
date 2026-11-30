import { clampShift } from "../../domain/bounds.ts"
import type { Point, Rect } from "../../domain/model.ts"

export const imageGap = 16
export const viewMargin = 32

export interface Size {
  readonly width: number
  readonly height: number
}

export const roomOf = (canvas: Rect, view: Rect, margin: number): Rect => {
  const x0 = Math.max(canvas.x, view.x)
  const y0 = Math.max(canvas.y, view.y)
  const x1 = Math.min(canvas.x + canvas.width, view.x + view.width)
  const y1 = Math.min(canvas.y + canvas.height, view.y + view.height)
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return canvas
  const mx = Math.min(margin, (x1 - x0) / 4)
  const my = Math.min(margin, (y1 - y0) / 4)
  return { x: x0 + mx, y: y0 + my, width: x1 - x0 - 2 * mx, height: y1 - y0 - 2 * my }
}

export const containIn = (size: Size, box: Rect): Rect => {
  const s = Math.min(box.width / size.width, box.height / size.height)
  const width = Math.max(1, Math.round(size.width * s))
  const height = Math.max(1, Math.round(size.height * s))
  return {
    x: Math.round(box.x + (box.width - width) / 2),
    y: Math.round(box.y + (box.height - height) / 2),
    width,
    height
  }
}

export const placeImages = (
  sizes: ReadonlyArray<Size>,
  rect: Rect | null,
  at: Point | null,
  canvas: Rect,
  room: Rect
): Array<Rect> => {
  if (sizes.length === 1 && rect !== null && rect.width > 1 && rect.height > 1) return [containIn(sizes[0]!, rect)]
  const gaps = imageGap * (sizes.length - 1)
  const natural = sizes.reduce((sum, size) => sum + size.width, 0)
  const tallest = sizes.reduce((most, size) => Math.max(most, size.height), 0)
  const s = Math.min(1, (room.width - gaps) / natural, room.height / tallest, (canvas.width - gaps) / natural, canvas.height / tallest)
  const scaled = sizes.map((size) => ({
    width: Math.max(1, Math.round(size.width * s)),
    height: Math.max(1, Math.round(size.height * s))
  }))
  const total = scaled.reduce((sum, size) => sum + size.width, 0) + gaps
  const high = scaled.reduce((most, size) => Math.max(most, size.height), 0)
  const centre = at ?? { x: room.x + room.width / 2, y: room.y + room.height / 2 }
  const left = Math.round(centre.x - total / 2)
  const top = Math.round(centre.y - high / 2)
  const shift = clampShift({ x: left, y: top, width: total, height: high }, canvas, 0, 0)
  let x = left + Math.round(shift.dx)
  return scaled.map((size) => {
    const box = { x, y: Math.round(centre.y - size.height / 2 + shift.dy), width: size.width, height: size.height }
    x += size.width + imageGap
    return box
  })
}
