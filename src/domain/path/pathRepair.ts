import {
  type Vec
} from "./bezier.ts"
import {
  aliasBit,
  endSlot,
  isSpan,
  modeBits,
  PathData,
  type PathRecords
} from "./path.ts"

import {
  modeFor,
  Patch,
  smooth,
  Topology
} from "./pathEdit.ts"

const linkedModes = (path: PathData): boolean => {
  for (const chunk of path.chunks) {
    const meta = chunk.meta
    if (meta === null) continue
    for (let i = 0; i < meta.length; i++) if ((meta[i]! & modeBits) >= smooth) return true
  }
  return false
}

const scanVec = { x: 0, y: 0 }
const scanIn = { x: 0, y: 0 }
const scanOut = { x: 0, y: 0 }

const handleInto = (records: PathRecords, segment: number, side: 0 | 1, end: number, out: Vec & { x: number; y: number }): boolean => {
  const tag = records.tags[segment]!
  const c = records.coords
  if (tag === 2) {
    out.x = c[segment * 6 + side * 2]!
    out.y = c[segment * 6 + side * 2 + 1]!
    return true
  }
  if (tag !== 3) return false
  const ex = c[end * 6 + endSlot(records.tags[end]!) * 2]!
  const ey = c[end * 6 + endSlot(records.tags[end]!) * 2 + 1]!
  out.x = ex + (c[segment * 6]! - ex) * 2 / 3
  out.y = ey + (c[segment * 6 + 1]! - ey) * 2 / 3
  return true
}

const modesNeedRepair = (path: PathData): boolean => {
  if (!path.hasMeta || !linkedModes(path)) return false
  const only = path.chunks.length === 1 ? path.chunks[0]! : null
  const records: PathRecords = only !== null && only.meta !== null
    ? { tags: only.tags, coords: only.coords, meta: only.meta }
    : path.records()
  const { tags, coords, meta } = records
  const n = tags.length
  let i = 0
  while (i < n) {
    if (tags[i] !== 0) {
      i++
      continue
    }
    const start = i
    let j = i + 1
    while (j < n && isSpan(tags[j]!)) j++
    const last = j - 1
    const close = j < n && tags[j] === 4 ? j : -1
    const alias = close >= 0 && last > start && (meta[last]! & aliasBit) !== 0
    const final = alias ? last - 1 : last
    for (let node = start; node <= final; node++) {
      const mode = meta[node]! & modeBits
      if (mode < smooth) continue
      const incoming = node !== start ? node : close < 0 || last === start ? -1 : alias ? last : close
      const outgoing = node === start ? (last > start ? start + 1 : -1) : node < last ? node + 1 : close >= 0 && !alias ? close : -1
      if (incoming < 0 || outgoing < 0) continue
      const from = tags[outgoing] === 4 ? last : outgoing - 1
      if (!handleInto(records, incoming, 1, node, scanIn) || !handleInto(records, outgoing, 0, from, scanOut)) continue
      const slot = endSlot(tags[node]!) * 2
      scanVec.x = coords[node * 6 + slot]!
      scanVec.y = coords[node * 6 + slot + 1]!
      if (modeFor(mode, scanVec, scanIn, scanOut) !== mode) return true
    }
    i = close >= 0 ? close + 1 : j
  }
  return false
}

export const repairModes = (path: PathData): { readonly path: PathData; readonly repaired: number } => {
  if (!modesNeedRepair(path)) return { path, repaired: 0 }
  const topo = new Topology(path)
  const patch = new Patch(topo)
  let repaired = 0
  for (const node of topo.allNodes()) {
    const mode = topo.fittedMode(node)
    if (mode === topo.mode(node)) continue
    patch.setMode(node, mode)
    repaired++
  }
  return repaired === 0 ? { path, repaired } : { path: patch.build(), repaired }
}
