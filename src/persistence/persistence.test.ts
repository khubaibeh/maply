import "fake-indexeddb/auto"
import { Effect, Fiber, Layer } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { describe, expect, it } from "vitest"
import { anchorX, anchorY, placeElement } from "../domain/geometry.ts"
import type { Element } from "../domain/model.ts"
import { PathBuilder, PathData, setPoint } from "../domain/path/path.ts"
import { addElements, moveBy, removeElements, rename, setFields } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import { project } from "../engine/testing.ts"
import { makeElements } from "../domain/demo.ts"
import { decodePage, decodePayload, encodePage, encodePayload, type Payload, refKey } from "./format/codec.ts"
import { Database, Persistence } from "./service.ts"
import { type HeadRecord, type PageRecord, stores } from "./format/records.ts"

const plain = (element: Element): unknown => {
  if (element.type !== "path") return element
  const chunks = element.path.chunks.map((chunk) => ({
    id: chunk.id,
    version: chunk.version,
    tags: Array.from(chunk.tags),
    coords: Array.from(chunk.coords)
  }))
  return { ...element, path: chunks }
}

const snapshotOf = (core: EngineCore) => ({
  name: core.document.name,
  canvas: core.document.canvas,
  grid: core.document.grid,
  elements: core.document.order.map((id) => plain(core.document.byId.get(id)!))
})

const layerFor = (factory: IDBFactory) =>
  Persistence.layerWith({ tickMs: 3_600_000 }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Database.layerWith({ factory, name: "mappd-test" }),
        EngineInstance.layerWith({ schedule: () => () => {} })
      )
    )
  )

const run = <A, E>(factory: IDBFactory, program: Effect.Effect<A, E, Persistence | EngineInstance | Database>) =>
  Effect.runPromise(program.pipe(Effect.provide(layerFor(factory))))

const reopen = (factory: IDBFactory, id: string) =>
  run(factory, Effect.gen(function*() {
    const persistence = yield* Persistence
    const core = yield* EngineInstance
    const opened = yield* persistence.open(id)
    expect(opened.kind).toBe("opened")
    return snapshotOf(core)
  }))

const textElement = (name: string, text: string) => ({
  type: "text" as const,
  name,
  locked: false,
  visible: true,
  x: 1,
  y: 2,
  width: 50,
  height: 20,
  text,
  fontSize: 12,
  fill: "#101010",
  bindable: false as const
})

describe("page codec", () => {
  it("round trips every element type, lone surrogates and long text", () => {
    const elements: Array<Element> = makeElements(60, 3).map((element, i) =>
      i === 4 ? { ...element, name: "bad\ud800name\udfff" } : element
    )
    const long = { ...textElement("long", "z".repeat(5000)), id: "t1", orderKey: "a0" } as Element
    elements.push(long)
    const payloads = new Map<string, Payload>()
    const entries: Array<readonly [{ element: string; chunk: number; version: number }, Payload]> = []
    for (const element of elements) {
      if (element.type === "path") {
        for (const chunk of element.path.chunks) {
          entries.push([{ element: element.id, chunk: chunk.id, version: chunk.version }, chunk])
        }
      }
    }
    entries.push([{ element: "t1", chunk: 0, version: 77 }, "z".repeat(5000)])
    const packed = encodePayload(entries)
    expect(decodePayload(1, packed.data, packed.entries, payloads)).toBeNull()
    const data = encodePage(elements, { versionOf: () => 77 })
    const decoded = decodePage(1, data, { payload: (ref) => payloads.get(refKey(ref)) ?? null })
    if (decoded.kind !== "page") throw new Error(decoded.reason)
    expect(decoded.elements.map(plain)).toEqual(elements.map(plain))
    expect(decoded.elements[4]!.name).toBe("bad\ud800name\udfff")
  })

  it("writes each anchor from the given places", () => {
    const elements = makeElements(40, 9).filter((element) => element.type !== "path")
    const at = new Float64Array(elements.length * 2)
    elements.forEach((element, i) => {
      at[i * 2] = anchorX(element) + 3.5 + i
      at[i * 2 + 1] = anchorY(element) - 2.25
    })
    const decoded = decodePage(1, encodePage(elements, { versionOf: () => 1 }, at), { payload: () => null })
    if (decoded.kind !== "page") throw new Error(decoded.reason)
    expect(decoded.elements).toEqual(elements.map((element, i) => placeElement(element, at[i * 2]!, at[i * 2 + 1]!)))
  })

  it("rejects truncated and tampered pages", () => {
    const elements = makeElements(20, 4).filter((element) => element.type !== "path")
    const data = encodePage(elements, { versionOf: () => 1 })
    const lookup = { payload: () => null }
    expect(decodePage(1, data.slice(0, data.byteLength - 9), lookup).kind).toBe("corrupt")
    const tampered = data.slice(0)
    new DataView(tampered).setUint32(0, 1234, true)
    expect(decodePage(1, tampered, lookup).kind).toBe("corrupt")
    const nan = data.slice(0)
    let hit = false
    for (let at = 40; at < nan.byteLength - 8 && !hit; at++) {
      const copy = nan.slice(0)
      new DataView(copy).setFloat64(at, Number.NaN, true)
      if (decodePage(1, copy, lookup).kind === "corrupt") hit = true
    }
    expect(hit).toBe(true)
    const paths = makeElements(40, 6).filter((element) => element.type === "path")
    expect(decodePage(1, encodePage(paths, { versionOf: () => 1 }), lookup)).toMatchObject({ reason: "ref" })
  })
})

describe("persistence", () => {
  it("saves 50k elements and loads them back", async () => {
    const factory = new IDBFactory()
    const elements = makeElements(50_000, 31)
    const { id, before, timing } = await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const start = performance.now()
      const id = yield* persistence.create(project(elements))
      const timing = performance.now() - start
      return { id, before: snapshotOf(core), timing }
    }))
    console.log(`50k create and full save (fake-indexeddb): ${timing.toFixed(0)} ms`)
    const start = performance.now()
    const after = await reopen(factory, id)
    console.log(`50k load and install (fake-indexeddb): ${(performance.now() - start).toFixed(0)} ms`)
    expect(after).toEqual(before)
  }, 120_000)

  it("writes 3 records for a header edit and 4 for a path edit", async () => {
    const factory = new IDBFactory()
    await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      yield* persistence.create(project(makeElements(500, 32)))
      core.run(rename("e3", "renamed"))
      const header = yield* persistence.save
      expect(header?.kind === "saved" && header.records).toBe(3)
      const path = Array.from(core.document.byId.values()).find((element) => element.type === "path")!
      if (path.type !== "path") throw new Error("no path")
      core.run(() => ({
        kind: "planned",
        plan: {
          changeSet: {
            label: "Point",
            elements: [{ kind: "update", before: path, after: { ...path, path: setPoint(path.path, 1, 0, 9, 9) } }]
          }
        }
      }))
      const edit = yield* persistence.save
      expect(edit?.kind === "saved" && edit.records).toBe(4)
    }))
  })

  it("saves a 50k move as header pages only", async () => {
    const factory = new IDBFactory()
    const { id, before } = await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const id = yield* persistence.create(project(makeElements(50_000, 33, 9_000)))
      core.select({ kind: "all" })
      core.run(moveBy(10, 20))
      const start = performance.now()
      const result = yield* persistence.save
      console.log(`50k move save (fake-indexeddb): ${(performance.now() - start).toFixed(0)} ms`)
      if (result?.kind !== "saved") throw new Error("not saved")
      expect(result.payloadPages.length).toBe(0)
      return { id, before: snapshotOf(core) }
    }))
    expect(await reopen(factory, id)).toEqual(before)
  }, 120_000)

  it("keeps edits made during a save, including undo and delete after the freeze", async () => {
    const factory = new IDBFactory()
    const { id, before } = await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const id = yield* persistence.create(project(makeElements(3000, 34)))
      core.select({ kind: "set", ids: ["e1", "e2", "e3"] })
      core.run(moveBy(5, 5))
      const fiber = yield* Effect.forkChild(persistence.save)
      yield* Effect.yieldNow
      core.undo()
      core.select({ kind: "set", ids: ["e7"] })
      core.run(removeElements())
      core.run(setFields(["e9"], { name: "late" }))
      const first = yield* Fiber.join(fiber)
      expect(first?.kind).toBe("saved")
      expect(persistence.status().dirty).toBe(true)
      const second = yield* persistence.save
      expect(second?.kind).toBe("saved")
      expect(persistence.status().dirty).toBe(false)
      return { id, before: snapshotOf(core) }
    }))
    const after = await reopen(factory, id)
    expect(after).toEqual(before)
  }, 60_000)

  it("reports each status change to watchers without a poll", async () => {
    const seen = await run(new IDBFactory(), Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      yield* persistence.create(project(makeElements(50, 3)))
      const seen: Array<string> = []
      const off = persistence.onStatus((status) => seen.push(status.saving ? "saving" : status.dirty ? "dirty" : "clean"))
      core.select({ kind: "set", ids: ["e1"] })
      core.run(moveBy(5, 5))
      yield* persistence.save
      off()
      core.run(moveBy(5, 5))
      return seen
    }))
    expect(seen).toEqual(["dirty", "saving", "clean"])
  })

  it("splits a page over 64 KiB and keeps every page under the cap", async () => {
    const factory = new IDBFactory()
    const { id, before } = await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const id = yield* persistence.create(project(makeElements(10, 35)))
      core.run(addElements(Array.from({ length: 40 }, (_, i) => textElement(`n${i}`.padEnd(300, "x"), "y".repeat(500)))))
      yield* persistence.save
      core.run(setFields("selection", { text: "w".repeat(511) }))
      yield* persistence.save
      return { id, before: snapshotOf(core) }
    }))
    const sizes = await new Promise<Array<number>>((resolve) => {
      const request = factory.open("mappd-test")
      request.onsuccess = () => {
        const pages = request.result.transaction(stores.pages).objectStore(stores.pages).getAll()
        pages.onsuccess = () => {
          resolve((pages.result as Array<PageRecord>).map((record) => record.data.byteLength))
          request.result.close()
        }
      }
    })
    expect(sizes.length).toBeGreaterThan(1)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(65_536)
    expect(await reopen(factory, id)).toEqual(before)
  })

  it("rewrites a chunk again after compaction drops it and undo brings it back", async () => {
    const factory = new IDBFactory()
    const { id, before } = await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const builder = new PathBuilder().moveTo(0, 0)
      for (let i = 0; i < 300; i++) builder.lineTo(i, i * 2)
      const id = yield* persistence.create(project([]))
      core.run(addElements([{
        type: "path",
        name: "p",
        locked: false,
        visible: true,
        x: 0,
        y: 0,
        path: builder.build(),
        closed: false,
        fill: "none",
        stroke: "#000000",
        strokeWidth: 1,
        bindable: true
      }]))
      yield* persistence.save
      const pathId = core.session.selection.ids[0]!
      for (let step = 0; step < 6; step++) {
        const element = core.document.byId.get(pathId)!
        if (element.type !== "path") throw new Error("not a path")
        core.run(() => ({
          kind: "planned",
          plan: {
            changeSet: {
              label: "Point",
              elements: [{
                kind: "update",
                before: element,
                after: { ...element, path: setPoint(element.path, step + 1, 0, step, step) }
              }]
            }
          }
        }))
        yield* persistence.save
      }
      const compacted = yield* persistence.maintain
      expect(compacted?.kind).toBe("saved")
      core.undo()
      core.undo()
      yield* persistence.save
      const element = core.document.byId.get(pathId)!
      expect(element.type === "path" && element.path instanceof PathData).toBe(true)
      return { id, before: snapshotOf(core) }
    }))
    expect(await reopen(factory, id)).toEqual(before)
  })

  it("keeps the old head when a save is cut off, and fences a stale epoch", async () => {
    const factory = new IDBFactory()
    const { id, before } = await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const id = yield* persistence.create(project(makeElements(5000, 36)))
      const before = snapshotOf(core)
      core.select({ kind: "all" })
      core.run(moveBy(50, 50))
      const fiber = yield* Effect.forkChild(persistence.save)
      yield* Effect.yieldNow
      yield* Fiber.interrupt(fiber)
      return { id, before }
    }))
    expect(await reopen(factory, id)).toEqual(before)
    await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      yield* persistence.open(id)
      yield* Effect.callback<void>((resume) => {
        const request = factory.open("mappd-test")
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction(stores.heads, "readwrite")
          const heads = tx.objectStore(stores.heads)
          const get = heads.get(id)
          get.onsuccess = () => heads.put({ ...(get.result as HeadRecord), epoch: 999 })
          tx.oncomplete = () => {
            db.close()
            resume(Effect.void)
          }
        }
      })
      core.run(rename("e1", "fenced"))
      const result = yield* persistence.save
      expect(result?.kind).toBe("fenced")
      expect(core.mode()).toBe("read-only")
    }))
  })

  it("stores blobs by hash and collects the unused ones after the grace period", async () => {
    const factory = new IDBFactory()
    await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const a = yield* persistence.putBlob(new TextEncoder().encode("one").buffer as ArrayBuffer, "image/png")
      const again = yield* persistence.putBlob(new TextEncoder().encode("one").buffer as ArrayBuffer, "image/png")
      expect(again).toBe(a)
      expect((yield* persistence.getBlob(a))?.type).toBe("image/png")
      expect(yield* persistence.collect).toBe(0)
    }))
  })

  it("lists and removes projects", async () => {
    const factory = new IDBFactory()
    await run(factory, Effect.gen(function*() {
      const persistence = yield* Persistence
      const id = yield* persistence.create({ ...project(makeElements(10, 37)), name: "first" })
      expect((yield* persistence.list).map((summary) => [summary.name, summary.count])).toEqual([["first", 10]])
      expect(yield* persistence.rename(id, "second")).toBe(true)
      expect((yield* persistence.list).map((summary) => summary.name)).toEqual(["second"])
      expect(yield* persistence.rename("missing", "x")).toBe(false)
      yield* persistence.remove(id)
      expect(yield* persistence.list).toEqual([])
      expect((yield* persistence.open(id)).kind).toBe("removed")
    }))
  })
})
