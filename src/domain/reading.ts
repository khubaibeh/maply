import type { Id, Rect } from "./model.ts"

export interface Placed {
  readonly id: Id
  readonly box: Rect
}

interface Item {
  readonly id: Id
  readonly x: number
  readonly y: number
  readonly height: number
  readonly at: number
}

const insertSorted = (values: Array<number>, value: number): void => {
  let lo = 0
  let hi = values.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (values[mid]! <= value) lo = mid + 1
    else hi = mid
  }
  values.splice(lo, 0, value)
}

const median = (values: ReadonlyArray<number>): number => {
  const mid = values.length >> 1
  return values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2
}

export const readingOrder = (placed: ReadonlyArray<Placed>): Array<Id> => {
  const items: Array<Item> = placed.map((entry, at) => ({
    id: entry.id,
    x: entry.box.x + entry.box.width / 2,
    y: entry.box.y + entry.box.height / 2,
    height: entry.box.height,
    at
  }))
  items.sort((a, b) => a.y - b.y || a.x - b.x || a.at - b.at)
  const out: Array<Id> = []
  let line: Array<Item> = []
  let heights: Array<number> = []
  let sum = 0
  const flush = () => {
    line.sort((a, b) => a.x - b.x || a.y - b.y || a.at - b.at)
    for (const item of line) out.push(item.id)
    line = []
    heights = []
    sum = 0
  }
  for (const item of items) {
    if (line.length > 0) {
      const reach = median(heights) / 2
      if (Math.abs(item.y - sum / line.length) > reach) flush()
    }
    line.push(item)
    insertSorted(heights, item.height)
    sum += item.y
  }
  flush()
  return out
}
