import { Effect } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CameraSaver, cameraKey, cameraSaveMs, type KeyStore, readCamera, writeCamera } from "./cameraStore.ts"

const memory = (): KeyStore & { data: Map<string, string>; writes: number } => {
  const data = new Map<string, string>()
  const store = {
    data,
    writes: 0,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.writes++
      data.set(key, value)
    }
  }
  return store
}

afterEach(() => {
  vi.useRealTimers()
})

describe("camera store", () => {
  it("writes and reads a camera per project", () => {
    const store = memory()
    writeCamera("p1", { x: 10, y: -20, zoom: 2 }, store)
    expect(readCamera("p1", store)).toEqual({ x: 10, y: -20, zoom: 2 })
    expect(readCamera("p2", store)).toBe(null)
  })

  it("drops broken values and clamps the zoom", () => {
    const store = memory()
    store.data.set(cameraKey("bad"), "{nope")
    store.data.set(cameraKey("nan"), JSON.stringify({ x: "1", y: 0, zoom: 1 }))
    store.data.set(cameraKey("far"), JSON.stringify({ x: 0, y: 0, zoom: 900 }))
    expect(readCamera("bad", store)).toBe(null)
    expect(readCamera("nan", store)).toBe(null)
    expect(readCamera("far", store)?.zoom).toBe(64)
  })

  it("saves at most once per window and flushes on demand", () => {
    vi.useFakeTimers()
    const store = memory()
    const saver = new CameraSaver((effect) => {
      Effect.runFork(effect)
    }, () => store)
    for (let i = 0; i < 20; i++) saver.note("p1", { x: i, y: 0, zoom: 1 })
    expect(store.writes).toBe(0)
    vi.advanceTimersByTime(cameraSaveMs)
    expect(store.writes).toBe(1)
    expect(readCamera("p1", store)?.x).toBe(19)
    saver.note("p1", { x: 50, y: 0, zoom: 1 })
    saver.flush()
    expect(readCamera("p1", store)?.x).toBe(50)
  })

  it("saves the old project before it notes a new one", () => {
    const store = memory()
    const saver = new CameraSaver((effect) => {
      Effect.runFork(effect)
    }, () => store)
    saver.note("p1", { x: 1, y: 1, zoom: 1 })
    saver.note("p2", { x: 2, y: 2, zoom: 1 })
    expect(readCamera("p1", store)?.x).toBe(1)
    saver.flush()
    expect(readCamera("p2", store)?.x).toBe(2)
  })
})
