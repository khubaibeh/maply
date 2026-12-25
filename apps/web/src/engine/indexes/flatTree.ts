export const nodeSize = 16

export interface FlatTree {
  readonly revision: number
  readonly count: number
  readonly nodeSize: 16
  readonly boxes: Float64Array
  readonly entries: Int32Array
  readonly levels: Int32Array
}

export const emptyTree = (revision: number): FlatTree => ({
  revision,
  count: 0,
  nodeSize,
  boxes: new Float64Array(0),
  entries: new Int32Array(0),
  levels: new Int32Array(0)
})

const sortBy = (order: Uint32Array, keys: Float64Array, from: number, to: number): void => {
  const n = to - from
  if (n < 2) return
  let min = Infinity
  let max = -Infinity
  for (let i = from; i < to; i++) {
    const key = keys[order[i]!]!
    if (key < min) min = key
    if (key > max) max = key
  }
  const radix = Math.pow(2, Math.ceil(Math.log2(order.length + 1)))
  const top = Math.floor(Math.pow(2, 52) / radix) - 1
  const scale = max > min ? top / (max - min) : 0
  const part = new Float64Array(n)
  for (let j = 0; j < n; j++) {
    const index = order[from + j]!
    part[j] = Math.floor((keys[index]! - min) * scale) * radix + index
  }
  part.sort()
  for (let j = 0; j < n; j++) order[from + j] = part[j]! % radix
}

export const buildTree = (
  revision: number,
  slots: Int32Array,
  boxes: Float64Array,
  count: number
): FlatTree => {
  if (count === 0) return emptyTree(revision)
  const levelList: Array<number> = [count]
  let total = count
  let m = count
  do {
    m = Math.ceil(m / nodeSize)
    total += m
    levelList.push(total)
  } while (m !== 1)
  const out = new Float64Array(total * 4)
  const entries = new Int32Array(total)
  const order = new Uint32Array(count)
  const keys = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    order[i] = i
    keys[i] = boxes[i * 4]! + boxes[i * 4 + 2]!
  }
  sortBy(order, keys, 0, count)
  const leaves = Math.ceil(count / nodeSize)
  const sliceCount = Math.ceil(Math.sqrt(leaves))
  const sliceSize = sliceCount * nodeSize
  for (let i = 0; i < count; i++) keys[i] = boxes[i * 4 + 1]! + boxes[i * 4 + 3]!
  for (let s = 0; s < count; s += sliceSize) sortBy(order, keys, s, Math.min(count, s + sliceSize))
  for (let i = 0; i < count; i++) {
    const source = order[i]!
    out[i * 4] = boxes[source * 4]!
    out[i * 4 + 1] = boxes[source * 4 + 1]!
    out[i * 4 + 2] = boxes[source * 4 + 2]!
    out[i * 4 + 3] = boxes[source * 4 + 3]!
    entries[i] = slots[source]!
  }
  let start = 0
  let pos = count
  for (let level = 0; level < levelList.length - 1; level++) {
    const end = levelList[level]!
    for (let child = start; child < end; child += nodeSize) {
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      const last = Math.min(child + nodeSize, end)
      for (let c = child; c < last; c++) {
        if (out[c * 4]! < minX) minX = out[c * 4]!
        if (out[c * 4 + 1]! < minY) minY = out[c * 4 + 1]!
        if (out[c * 4 + 2]! > maxX) maxX = out[c * 4 + 2]!
        if (out[c * 4 + 3]! > maxY) maxY = out[c * 4 + 3]!
      }
      out[pos * 4] = minX
      out[pos * 4 + 1] = minY
      out[pos * 4 + 2] = maxX
      out[pos * 4 + 3] = maxY
      entries[pos] = child
      pos++
    }
    start = end
  }
  return { revision, count, nodeSize, boxes: out, entries, levels: Int32Array.from(levelList) }
}

export const entryPositions = (tree: FlatTree, capacity: number): Int32Array => {
  const entryOf = new Int32Array(capacity).fill(-1)
  for (let i = 0; i < tree.count; i++) entryOf[tree.entries[i]!] = i
  return entryOf
}

export class TreeWalker {
  private stack = new Int32Array(256)
  visits = 0
  stop = false

  each(
    tree: FlatTree,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visit: (position: number, slot: number) => void
  ): void {
    this.stop = false
    if (tree.count === 0) return
    const boxes = tree.boxes
    const entries = tree.entries
    const levels = tree.levels
    const count = tree.count
    let stack = this.stack
    let top = 0
    let node = boxes.length / 4 - 1
    let level = levels.length - 1
    for (;;) {
      const end = Math.min(node + nodeSize, levels[level]!)
      for (let pos = node; pos < end; pos++) {
        this.visits++
        const b = pos * 4
        if (maxX < boxes[b]! || maxY < boxes[b + 1]! || minX > boxes[b + 2]! || minY > boxes[b + 3]!) continue
        if (node < count) {
          visit(pos, entries[pos]!)
          if (this.stop) return
        } else {
          if (top + 2 > stack.length) {
            const grown = new Int32Array(stack.length * 2)
            grown.set(stack)
            stack = this.stack = grown
          }
          stack[top++] = entries[pos]!
          stack[top++] = level - 1
        }
      }
      if (top === 0) return
      level = stack[--top]!
      node = stack[--top]!
    }
  }
}
