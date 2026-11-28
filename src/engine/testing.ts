import type { Element } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder } from "../domain/path.ts"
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
      const builder = new PathBuilder().moveTo(0, 0)
      const segments = 2 + Math.floor(rand() * 6)
      for (let s = 0; s < segments; s++) builder.lineTo(rand() * 80, rand() * 80)
      out.push({
        ...base,
        type: "path",
        x,
        y,
        path: builder.build(),
        closed: false,
        fill: "none",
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
