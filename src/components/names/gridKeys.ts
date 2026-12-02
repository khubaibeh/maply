export interface Spot {
  readonly row: number
  readonly col: number
}

export interface Bounds {
  readonly rows: number
  readonly cols: number
}

export interface Cursor {
  readonly active: Spot
  readonly anchor: Spot
}

export const pageRows = 20

const clamp = (value: number, max: number): number => Math.max(0, Math.min(value, Math.max(0, max - 1)))

export const clampSpot = (spot: Spot, bounds: Bounds): Spot => ({ row: clamp(spot.row, bounds.rows), col: clamp(spot.col, bounds.cols) })

export const stepCursor = (key: string, shift: boolean, mod: boolean, cursor: Cursor, bounds: Bounds): Cursor | null => {
  const { row, col } = cursor.active
  let next: Spot
  switch (key) {
    case "ArrowUp":
      next = { row: mod ? 0 : row - 1, col }
      break
    case "ArrowDown":
      next = { row: mod ? bounds.rows - 1 : row + 1, col }
      break
    case "ArrowLeft":
      next = { row, col: mod ? 0 : col - 1 }
      break
    case "ArrowRight":
      next = { row, col: mod ? bounds.cols - 1 : col + 1 }
      break
    case "Home":
      next = mod ? { row: 0, col: 0 } : { row, col: 0 }
      break
    case "End":
      next = mod ? { row: bounds.rows - 1, col: bounds.cols - 1 } : { row, col: bounds.cols - 1 }
      break
    case "PageUp":
      next = { row: row - pageRows, col }
      break
    case "PageDown":
      next = { row: row + pageRows, col }
      break
    case "Tab": {
      const forward = !shift
      const last = col === bounds.cols - 1
      const first = col === 0
      next = forward
        ? last ? { row: row + 1 < bounds.rows ? row + 1 : row, col: row + 1 < bounds.rows ? 0 : col } : { row, col: col + 1 }
        : first ? { row: row > 0 ? row - 1 : row, col: row > 0 ? bounds.cols - 1 : col } : { row, col: col - 1 }
      const spot = clampSpot(next, bounds)
      return { active: spot, anchor: spot }
    }
    default:
      return null
  }
  const spot = clampSpot(next, bounds)
  return shift ? { active: spot, anchor: cursor.anchor } : { active: spot, anchor: spot }
}

export interface Range {
  readonly rowFrom: number
  readonly rowTo: number
  readonly colFrom: number
  readonly colTo: number
}

export const rangeOf = (cursor: Cursor): Range => ({
  rowFrom: Math.min(cursor.active.row, cursor.anchor.row),
  rowTo: Math.max(cursor.active.row, cursor.anchor.row),
  colFrom: Math.min(cursor.active.col, cursor.anchor.col),
  colTo: Math.max(cursor.active.col, cursor.anchor.col)
})

export const inRange = (range: Range, row: number, col: number): boolean =>
  row >= range.rowFrom && row <= range.rowTo && col >= range.colFrom && col <= range.colTo

export const typedKey = (key: string, mod: boolean, alt: boolean): boolean => !mod && !alt && [...key].length === 1
