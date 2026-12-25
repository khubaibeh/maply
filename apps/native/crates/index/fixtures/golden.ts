const root = new URL("../../../../web/src/engine/indexes/", import.meta.url).href
const { buildTree, entryPositions } = await import(root + "flatTree.ts")
const { Spatial } = await import(root + "spatial.ts")

const random = (seed: number) => {
  let state = seed >>> 0 || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

const rand = random(11)
let n = 6000
const boxes: Array<Array<number> | null> = []
for (let i = 0; i < n; i++) {
  const x = rand() * 10000
  const y = rand() * 10000
  const w = 5 + rand() * 60
  const h = 5 + rand() * 60
  boxes.push([x, y, x + w, y + h])
}
const flat = new Float64Array(n * 4)
boxes.forEach((b, i) => flat.set(b!, i * 4))
const slots = Int32Array.from({ length: n }, (_, i) => i)
const tree = buildTree(0, slots, flat, n)
const spatial = new Spatial(tree, entryPositions(tree, n))
const queries: Array<Array<number>> = []
for (let q = 0; q < 8; q++) {
  const x = rand() * 10000 - 500
  const y = rand() * 10000 - 500
  queries.push([x, y, x + rand() * 2500, y + rand() * 2500])
}
const boxOf = (slot: number, out: Float64Array, offset: number): boolean => {
  const b = boxes[slot]
  if (b === null || b === undefined) return false
  out.set(b, offset)
  return true
}
const fingerprint = (): number => {
  let h = 2166136261
  let count = 0
  for (const [x0, y0, x1, y1] of queries) {
    spatial.each(x0!, y0!, x1!, y1!, (slot: number) => {
      const b = boxes[slot]
      if (b === null || b === undefined) return
      if (b[0]! > x1! || b[2]! < x0! || b[1]! > y1! || b[3]! < y0!) return
      h ^= slot
      h = Math.imul(h, 16777619) >>> 0
      count++
    })
  }
  return (h ^ count) >>> 0
}
const pick = (k: number, extra: Set<number> = new Set()): Array<number> => {
  const out: Array<number> = []
  const seen = new Set<number>()
  for (let i = 0; i < k; i++) {
    const slot = Math.floor(rand() * n)
    if (boxes[slot] === null || seen.has(slot) || extra.has(slot)) continue
    seen.add(slot)
    out.push(slot)
  }
  return out
}
type Step =
  | { kind: "move"; key: object; members: Array<number>; dx: number; dy: number }
  | { kind: "reshape"; members: Array<number>; before: Array<Array<number>> }
  | { kind: "remove"; key: object; members: Array<number>; before: Array<Array<number>> }
  | { kind: "add"; slot: number }
const history: Array<Step> = []
const out: Array<number> = [fingerprint()]
for (let step = 0; step < 60; step++) {
  const roll = rand()
  if (roll < 0.35) {
    const members = pick(1 + Math.floor(rand() * 400))
    const dx = rand() * 400 - 200
    const dy = rand() * 400 - 200
    for (const s of members) {
      const b = boxes[s]!
      boxes[s] = [b[0]! + dx, b[1]! + dy, b[2]! + dx, b[3]! + dy]
    }
    const key = {}
    const batch: Array<number> = []
    spatial.transform(key, Int32Array.from(members), { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy }, 0, batch)
    spatial.putForest(batch, batch.length, boxOf)
    history.push({ kind: "move", key, members, dx, dy })
  } else if (roll < 0.55) {
    const members = pick(1 + Math.floor(rand() * 30))
    const before = members.map((s) => boxes[s]!)
    const grow = rand() * 50
    for (const s of members) {
      const b = boxes[s]!
      boxes[s] = [b[0]!, b[1]!, b[2]! + grow, b[3]!]
    }
    spatial.putForest(members, members.length, boxOf)
    history.push({ kind: "reshape", members, before })
  } else if (roll < 0.65 || (roll < 0.72 && n < 2600)) {
    const members = pick(1 + Math.floor(rand() * 20))
    const before = members.map((s) => boxes[s]!)
    for (const s of members) {
      spatial.kill(s)
      boxes[s] = null
    }
    history.push({ kind: "remove", key: {}, members, before })
  } else if (roll < 0.72) {
    const members = pick(4000)
    const before = members.map((s) => boxes[s]!)
    const key = {}
    for (const s of members) boxes[s] = null
    if (members.length >= 2048) spatial.retire(key, members)
    else for (const s of members) spatial.kill(s)
    history.push({ kind: "remove", key, members, before })
  } else if (roll < 0.78) {
    const slot = n++
    const x = rand() * 10000
    const y = rand() * 10000
    boxes[slot] = [x, y, x + 40, y + 40]
    spatial.ensure(n)
    spatial.putForest([slot], 1, boxOf)
    history.push({ kind: "add", slot })
  } else if (history.length > 0) {
    const last = history.pop()!
    switch (last.kind) {
      case "move": {
        for (const s of last.members) {
          const b = boxes[s]!
          boxes[s] = [b[0]! - last.dx, b[1]! - last.dy, b[2]! - last.dx, b[3]! - last.dy]
        }
        const batch: Array<number> = []
        if (!spatial.restore(last.key, Int32Array.from(last.members), batch)) batch.push(...last.members)
        spatial.putForest(batch, batch.length, boxOf)
        break
      }
      case "reshape":
        last.members.forEach((s, i) => (boxes[s] = last.before[i]!))
        spatial.putForest(last.members.slice().reverse(), last.members.length, boxOf)
        break
      case "remove": {
        last.members.forEach((s, i) => (boxes[s] = last.before[i]!))
        const back = last.members.slice().reverse()
        const batch: Array<number> = []
        if (back.length >= 2048) spatial.revive(last.key, back, batch)
        else batch.push(...back)
        spatial.putForest(batch, batch.length, boxOf)
        break
      }
      case "add":
        spatial.kill(last.slot)
        boxes[last.slot] = null
        break
    }
  }
  out.push(fingerprint())
}
console.log(JSON.stringify(out))
