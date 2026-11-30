import { Effect } from "effect"
import { makeElements } from "../domain/demo.ts"
import { compareOrder, defaultCanvas, emptyGrid } from "../engine/document.ts"
import type { EngineCore } from "../engine/engine.ts"
import type { StorageError } from "./reads.ts"
import type { PersistenceClient } from "./service.ts"

const projectKey = "mappd:project"
const untitled = "Untitled"

export const untitledName = (names: ReadonlyArray<string>): string => {
  const taken = new Set(names.map((name) => name.trim()))
  if (!taken.has(untitled)) return untitled
  let n = 2
  while (taken.has(`${untitled} ${n}`)) n++
  return `${untitled} ${n}`
}

export type Fresh = "blank" | "demo" | "copy" | null

export interface Opened {
  readonly name: string
  readonly total: number
  readonly repaired: number
}

const rememberProject = (id: string) =>
  Effect.sync(() => {
    try {
      localStorage.setItem(projectKey, id)
    } catch {
      return
    }
  })

const lastProject = Effect.sync(() => {
  try {
    return localStorage.getItem(projectKey)
  } catch {
    return null
  }
})

export const makeWorkspace = (persistence: PersistenceClient, core: EngineCore) => {
  const copy = Effect.gen(function*() {
    const document = core.document
    const id = yield* persistence.create({
      name: `${document.name} copy`,
      canvas: document.canvas,
      grid: document.grid,
      elements: Array.from(document.byId.values()).sort(compareOrder)
    })
    yield* rememberProject(id)
  })
  const create = (count: number) =>
    Effect.gen(function*() {
      const names = count === 0 ? (yield* persistence.list).map((entry) => entry.name) : []
      const id = yield* persistence.create({
        name: count === 0 ? untitledName(names) : `Demo ${count.toLocaleString("en")}`,
        canvas: count === 0 ? defaultCanvas : { ...defaultCanvas, width: 10_000, height: 10_000 },
        grid: emptyGrid,
        elements: count === 0 ? [] : makeElements(count, Date.now() % 1000)
      })
      yield* rememberProject(id)
    })
  const tryOpen = (project: string) =>
    Effect.gen(function*() {
      const opened = yield* persistence.open(project)
      if (opened.kind !== "opened") return null
      yield* rememberProject(project)
      return opened.repaired
    })
  const reopen = Effect.gen(function*() {
    const list = yield* persistence.list
    const newest = list.slice().sort((a, b) => b.savedAt - a.savedAt)[0]
    const repaired = newest === undefined ? null : yield* tryOpen(newest.project)
    if (repaired !== null) return repaired
    yield* create(0)
    return 0
  })
  const pick = (fresh: Fresh, project: string | null) =>
    Effect.gen(function*() {
      if (fresh === "blank") return yield* Effect.as(create(0), 0)
      if (fresh === "demo") return yield* Effect.as(create(50_000), 0)
      if (fresh === "copy") return yield* Effect.as(copy, 0)
      const target = project ?? (yield* lastProject)
      const repaired = target === null ? null : yield* tryOpen(target)
      return repaired ?? (yield* reopen)
    })
  return (fresh: Fresh, project: string | null): Effect.Effect<Opened, StorageError> =>
    Effect.map(pick(fresh, project), (repaired) => ({
      name: core.document.name,
      total: core.document.byId.size,
      repaired
    }))
}
