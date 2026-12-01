import type { Element } from "../domain/model.ts"
import { defaultCanvas, emptyGrid, type LoadedProject } from "./document.ts"
import { EngineCore, type EngineOptions } from "./engine.ts"
import { makeIds } from "./steps.ts"

export const project = (elements: ReadonlyArray<Element>): LoadedProject => ({
  name: "Test",
  canvas: { ...defaultCanvas, width: 10_000, height: 10_000 },
  grid: emptyGrid,
  elements
})

export const testEngine = (options: Partial<EngineOptions> = {}): EngineCore =>
  new EngineCore({ schedule: () => () => {}, now: () => performance.now(), ids: makeIds("t"), ...options })

export const loadedEngine = (
  elements: ReadonlyArray<Element>,
  options: Partial<EngineOptions> = {}
): EngineCore => {
  const engine = testEngine(options)
  const prepared = engine.prepare({ kind: "load", project: project(elements) }, "fresh")
  while (!prepared.step(1000)) {
    continue
  }
  const outcome = engine.install(prepared)
  if (typeof outcome !== "number") throw new Error(`install failed: ${JSON.stringify(outcome)}`)
  engine.setMode("ready")
  return engine
}
