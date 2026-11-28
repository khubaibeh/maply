import type { Element, Point } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder, type PathData } from "../domain/path.ts"
import { defaultCanvas, emptyGrid, type LoadedProject } from "./document.ts"
import { EngineCore, type EngineOptions } from "./engine.ts"

export const random = (seed: number) => {
  let state = seed >>> 0 || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

const polyline = (at: ReadonlyArray<Point>): PathData => {
  const builder = new PathBuilder().moveTo(at[0]!.x, at[0]!.y)
  for (const p of at.slice(1)) builder.lineTo(p.x, p.y)
  return builder.build()
}

const smoothCurve = (at: ReadonlyArray<Point>, closed: boolean): PathData => {
  const n = at.length
  const tangent = (i: number): Point => {
    const prev = closed ? at[(i + n - 1) % n]! : at[Math.max(0, i - 1)]!
    const next = closed ? at[(i + 1) % n]! : at[Math.min(n - 1, i + 1)]!
    return { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 }
  }
  const t = at.map((_, i) => tangent(i))
  const inner = (i: number) => closed || (i > 0 && i < n - 1) ? "smooth" : "corner"
  const builder = new PathBuilder().moveTo(at[0]!.x, at[0]!.y, inner(0))
  const spans = closed ? n : n - 1
  for (let i = 0; i < spans; i++) {
    const a = at[i]!
    const j = (i + 1) % n
    const b = at[j]!
    if (closed && j === 0) builder.cubicHome(a.x + t[i]!.x, a.y + t[i]!.y, b.x - t[j]!.x, b.y - t[j]!.y, b.x, b.y)
    else if (!closed && j === n - 1 && n > 2) builder.quadTo(a.x + t[i]!.x * 1.5, a.y + t[i]!.y * 1.5, b.x, b.y)
    else builder.cubicTo(a.x + t[i]!.x, a.y + t[i]!.y, b.x - t[j]!.x, b.y - t[j]!.y, b.x, b.y, inner(j))
  }
  if (closed) builder.close()
  return builder.build()
}

export const makeElements = (count: number, seed = 1, span = 10_000): Array<Element> => {
  const rand = random(seed)
  const keys = sequentialKeys(count)
  const out: Array<Element> = []
  for (let i = 0; i < count; i++) {
    const kind = rand()
    const x = rand() * span
    const y = rand() * span
    const base = { id: `e${i}`, name: `el_${i}`, orderKey: keys[i]!, locked: false, visible: true }
    if (kind < 0.55) {
      out.push({
        ...base,
        type: "rect",
        x,
        y,
        width: 5 + rand() * 60,
        height: 5 + rand() * 60,
        fill: "#88aaff",
        stroke: rand() < 0.5 ? "none" : "#223344",
        strokeWidth: 1 + Math.floor(rand() * 4),
        bindable: true
      })
    } else if (kind < 0.8) {
      out.push({
        ...base,
        type: "circle",
        cx: x,
        cy: y,
        r: 3 + rand() * 30,
        fill: "#ffaa88",
        stroke: "#000000",
        strokeWidth: 2,
        bindable: true
      })
    } else if (kind < 0.95) {
      const segments = 2 + Math.floor(rand() * 6)
      const at: Array<Point> = [{ x: 0, y: 0 }]
      for (let s = 0; s < segments; s++) at.push({ x: rand() * 80, y: rand() * 80 })
      const shape = i % 3
      out.push({
        ...base,
        type: "path",
        x,
        y,
        path: shape === 0 ? polyline(at) : smoothCurve(at, shape === 2),
        closed: shape === 2,
        fill: shape === 2 ? "#c8e6c9" : "none",
        stroke: "#111111",
        strokeWidth: 2,
        bindable: true
      })
    } else {
      out.push({
        ...base,
        type: "text",
        x,
        y,
        width: 80,
        height: 20,
        text: "label",
        fontSize: 14,
        fill: "#000000",
        bindable: false
      })
    }
  }
  return out
}

export const project = (elements: ReadonlyArray<Element>): LoadedProject => ({
  name: "Test",
  canvas: { ...defaultCanvas, width: 10_000, height: 10_000 },
  grid: emptyGrid,
  elements
})

export const loadedEngine = (
  elements: ReadonlyArray<Element>,
  options: EngineOptions = {}
): EngineCore => {
  const engine = new EngineCore({ schedule: () => () => {}, ...options })
  const prepared = engine.prepare({ kind: "load", project: project(elements) }, "fresh")
  while (!prepared.step(1000)) {
    continue
  }
  const outcome = engine.install(prepared)
  if (typeof outcome !== "number") throw new Error(`install failed: ${JSON.stringify(outcome)}`)
  engine.setMode("ready")
  return engine
}
