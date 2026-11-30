import "fake-indexeddb/auto"
import { Effect, Layer, ManagedRuntime } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, describe, expect, it } from "vitest"
import type { Element, PathElement } from "../domain/model.ts"
import { modeName, PathBuilder } from "../domain/path.ts"
import { closedOf } from "../domain/pathEdit.ts"
import { moveBy, removeElements, rename, setProjectName } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import { project } from "../engine/testing.ts"
import { makeElements } from "../domain/demo.ts"
import { readProject } from "../queries/views.ts"
import type { LockOptions, Locks } from "./ownership.ts"
import { repairElement } from "./reads.ts"
import { type HeadRecord, type PageRecord, stores } from "./records.ts"
import { type Channel, Database, Persistence, type PersistenceClient } from "./service.ts"

class FakeLocks implements Locks {
  private readonly held = new Set<string>()
  private readonly queues = new Map<string, Array<() => void>>()

  request(name: string, options: LockOptions, callback: (lock: unknown) => Promise<void> | undefined) {
    return new Promise<unknown>((resolve, reject) => {
      const grant = () => {
        this.held.add(name)
        Promise.resolve(callback({ name })).then(resolve, reject).finally(() => {
          this.held.delete(name)
          this.queues.get(name)?.shift()?.()
        })
      }
      if (!this.held.has(name)) return grant()
      if (options.ifAvailable === true) {
        Promise.resolve(callback(null)).then(resolve, reject)
        return
      }
      const queue = this.queues.get(name) ?? []
      this.queues.set(name, queue)
      const signal = options.signal
      const entry = () => {
        signal?.removeEventListener("abort", onAbort)
        grant()
      }
      const onAbort = () => {
        const index = queue.indexOf(entry)
        if (index >= 0) queue.splice(index, 1)
        reject(signal?.reason)
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      queue.push(entry)
    })
  }
}

class Hub {
  readonly members = new Set<Channel>()

  make = (): Channel => {
    const channel: Channel = {
      onmessage: null,
      postMessage: (message) => {
        for (const other of this.members) {
          if (other === channel) continue
          setTimeout(() => other.onmessage?.({ data: structuredClone(message) } as MessageEvent), 0)
        }
      },
      close: () => {
        this.members.delete(channel)
      }
    }
    this.members.add(channel)
    return channel
  }
}

class DeniedLocks implements Locks {
  request() {
    return Promise.reject(new Error("denied"))
  }
}

type Fault = (store: string, value: unknown) => boolean

const forward = <T extends object>(target: T, swap: (key: PropertyKey) => unknown): T =>
  new Proxy(target, {
    get: (inner, key) => {
      const swapped = swap(key)
      if (swapped !== undefined) return swapped
      const value: unknown = Reflect.get(inner, key, inner)
      return typeof value === "function" ? value.bind(inner) : value
    },
    set: (inner, key, value) => Reflect.set(inner, key, value, inner)
  })

const faulty = (factory: IDBFactory, fault: { on: Fault | null }): IDBFactory => {
  const store = (inner: IDBObjectStore) =>
    forward(inner, (key) =>
      key === "put"
        ? (value: unknown) => {
          if (fault.on?.(inner.name, value) !== true) return inner.put(value)
          inner.add(value)
          return inner.add(value)
        }
        : undefined)
  const transaction = (inner: IDBTransaction) =>
    forward(inner, (key) => key === "objectStore" ? (name: string) => store(inner.objectStore(name)) : undefined)
  const database = (inner: IDBDatabase) =>
    forward(inner, (key) =>
      key === "transaction"
        ? (names: string | Array<string>, mode?: IDBTransactionMode) => transaction(inner.transaction(names, mode))
        : undefined)
  return forward(factory, (key) =>
    key === "open"
      ? (name: string, version?: number) => {
        const request = factory.open(name, version)
        return forward(request, (field) => field === "result" ? database(request.result) : undefined)
      }
      : undefined)
}

interface World {
  readonly factory: IDBFactory
  readonly locks: Locks
  readonly hub: Hub
}

interface Tab {
  readonly core: EngineCore
  readonly persistence: PersistenceClient
  readonly db: IDBDatabase
  readonly run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>
  readonly show: (on: boolean) => void
  readonly dispose: () => Promise<void>
}

const open: Array<Tab> = []

afterEach(async () => {
  for (const tab of open.splice(0)) await tab.dispose()
})

const world = (fault: { on: Fault | null } | null = null, locks: Locks = new FakeLocks()): World => ({
  factory: fault === null ? new IDBFactory() : faulty(new IDBFactory(), fault),
  locks,
  hub: new Hub()
})

const storedHead = (db: IDBDatabase, project: string) =>
  new Promise<HeadRecord | undefined>((resolve) => {
    const request = db.transaction(stores.heads, "readonly").objectStore(stores.heads).get(project)
    request.onsuccess = () => resolve(request.result as HeadRecord | undefined)
  })

const scramblePages = (db: IDBDatabase) =>
  new Promise<void>((resolve) => {
    const tx = db.transaction(stores.pages, "readwrite")
    const store = tx.objectStore(stores.pages)
    const request = store.getAll()
    request.onsuccess = () => {
      for (const record of request.result as Array<PageRecord>) {
        store.put({ ...record, data: new Uint8Array(record.data.byteLength).fill(7).buffer })
      }
    }
    tx.oncomplete = () => resolve()
  })

const tab = async (w: World, options: { readonly deaf?: boolean; readonly locks?: Locks } = {}): Promise<Tab> => {
  let shown = true
  const layer = Persistence.layerWith({
    tickMs: 3_600_000,
    locks: options.locks ?? w.locks,
    channel: options.deaf === true ? null : w.hub.make,
    visible: () => shown
  }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Database.layerWith({ factory: w.factory, name: "mappd-tabs" }),
        EngineInstance.layerWith({ schedule: () => () => {} })
      )
    )
  )
  const runtime = ManagedRuntime.make(layer)
  const [core, persistence, db] = await runtime.runPromise(Effect.all([EngineInstance, Persistence, Database]))
  const out: Tab = {
    core,
    persistence,
    db,
    run: (effect) => runtime.runPromise(effect),
    show: (on) => {
      shown = on
    },
    dispose: () => runtime.dispose()
  }
  open.push(out)
  return out
}

const until = async (check: () => boolean, timeout = 5000) => {
  const start = performance.now()
  while (!check()) {
    if (performance.now() - start > timeout) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const positions = (core: EngineCore) =>
  core.document.order.map((id) => {
    const element = core.document.byId.get(id)!
    return element.type === "circle" ? [id, element.cx, element.cy] : "x" in element ? [id, element.x, element.y] : [id]
  })

const pair = async (elements: ReadonlyArray<Element> = makeElements(400, 3)) => {
  const w = world()
  const owner = await tab(w)
  const id = await owner.run(owner.persistence.create(project(elements)))
  const reader = await tab(w)
  const opened = await reader.run(reader.persistence.open(id))
  return { w, owner, reader, id, opened }
}

describe("project tabs", () => {
  it("opens a second tab read-only and follows the owner's saves", async () => {
    const { owner, reader, opened } = await pair()
    expect(opened).toEqual({ kind: "opened", state: "follower", repaired: 0 })
    expect(reader.core.mode()).toBe("read-only")
    expect(reader.persistence.status().tab.kind).toBe("follower")

    reader.core.select({ kind: "set", ids: ["e5", "e7"] })
    owner.core.select({ kind: "set", ids: ["e6"] })
    owner.core.run(moveBy(40, -20))
    owner.core.run(removeElements(["e5"]))
    owner.core.run(rename("e9", "renamed"))
    owner.core.run(setProjectName("Shared"))
    await owner.run(owner.persistence.save)

    await until(() => !reader.core.document.byId.has("e5"))
    expect([...reader.core.session.selection.ids].includes("e5")).toBe(false)
    expect([...reader.core.session.selection.ids].includes("e7")).toBe(true)
    expect(reader.core.document.byId.get("e9")?.name).toBe("renamed")
    expect(reader.core.document.name).toBe("Shared")
    expect(positions(reader.core)).toEqual(positions(owner.core))
    expect(reader.core.history.undo.length).toBe(0)
    expect(reader.persistence.status().synced).toBe("patch")
    expect(reader.persistence.status().seq).toBe(owner.persistence.status().seq)
  })

  it("keeps edits out of a reader", async () => {
    const { reader } = await pair()
    reader.core.select({ kind: "set", ids: ["e1"] })
    expect(reader.core.run(removeElements()).kind).toBe("rejected")
    expect(await reader.run(reader.persistence.save)).toBeNull()
    expect(await reader.run(reader.persistence.flush)).toEqual({ kind: "failed", reason: "not-owner" })
  })

  it("waits while hidden and checks storage when it comes back", async () => {
    const { owner, reader } = await pair()
    reader.show(false)
    owner.core.run(removeElements(["e3"]))
    await owner.run(owner.persistence.save)
    await pause(40)
    expect(reader.core.document.byId.has("e3")).toBe(true)
    reader.show(true)
    const back = reader.run(reader.persistence.page("visible"))
    expect(reader.core.mode()).toBe("loading")
    await back
    expect(reader.core.document.byId.has("e3")).toBe(false)
    expect(reader.core.mode()).toBe("read-only")
  })

  it("hands the lock over on take over, and the old owner follows", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e2"] })
    owner.core.run(moveBy(5, 5))
    const epoch = owner.persistence.status().epoch

    const result = await reader.run(reader.persistence.takeOver)
    expect(result).toEqual({ kind: "granted" })
    expect(reader.core.mode()).toBe("ready")
    expect(reader.persistence.status().tab.kind).toBe("owner")
    expect(reader.persistence.status().epoch).toBe(epoch + 1)
    expect(positions(reader.core)).toEqual(positions(owner.core))

    expect(owner.core.mode()).toBe("read-only")
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "follower", moved: true }, dirty: false })
    expect(owner.core.history.undo.length).toBe(0)

    reader.core.run(removeElements(["e11"]))
    await reader.run(reader.persistence.save)
    await until(() => !owner.core.document.byId.has("e11"))
    expect(positions(owner.core)).toEqual(positions(reader.core))
    expect(owner.persistence.status().synced).toBe("patch")

    const back = await owner.run(owner.persistence.takeOver)
    expect(back).toEqual({ kind: "granted" })
    expect(reader.persistence.status().tab.kind).toBe("follower")
    expect(owner.core.document.byId.has("e11")).toBe(false)
  })

  it("waits on an owner that never answers, and can cancel", async () => {
    const w = world()
    const owner = await tab(w, { deaf: true })
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    const reader = await tab(w)
    await reader.run(reader.persistence.open(id))
    const pending = reader.run(reader.persistence.takeOver)
    await until(() => reader.persistence.status().tab.kind === "taking-over")
    await pause(30)
    await reader.run(reader.persistence.cancelTakeover)
    expect(await pending).toEqual({ kind: "cancelled" })
    expect(reader.persistence.status().tab.kind).toBe("follower")
    expect(reader.core.mode()).toBe("read-only")
    expect(owner.persistence.status().tab.kind).toBe("owner")
  })

  it("keeps the lock, history and unsaved work when the handoff flush fails", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e4"] })
    owner.core.run(moveBy(9, 9))
    owner.db.close()
    const result = await reader.run(reader.persistence.takeOver)
    expect(result).toEqual({ kind: "failed", reason: "handoff-failed" })
    expect(reader.persistence.status().tab.kind).toBe("follower")
    expect(reader.core.mode()).toBe("read-only")
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "owner" }, dirty: true })
    expect(owner.core.mode()).toBe("ready")
    expect(owner.core.history.undo.length).toBe(1)
  })

  it("saves and lets go of the lock when the owner freezes", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e8"] })
    owner.core.run(moveBy(-3, 4))
    await owner.run(owner.persistence.page("freeze"))
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "follower", moved: true }, dirty: false })
    expect(owner.core.mode()).toBe("read-only")
    expect(await reader.run(reader.persistence.takeOver)).toEqual({ kind: "granted" })
    expect(positions(reader.core)).toEqual(positions(owner.core))
    await owner.run(owner.persistence.page("resume"))
    expect(owner.core.mode()).toBe("read-only")
  })

  it("flushes and stops on a schema upgrade elsewhere", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e1"] })
    owner.core.run(moveBy(1, 1))
    await owner.run(owner.persistence.page("versionchange"))
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "closed" }, project: null })
    expect(await reader.run(reader.persistence.takeOver)).toEqual({ kind: "granted" })
    expect(positions(reader.core)).toEqual(positions(owner.core))
  })

  it("repairs a contradictory mode once and saves it with the next real save", async () => {
    const bent: PathElement = {
      id: "bent",
      name: "bent",
      orderKey: "Zz",
      locked: false,
      visible: true,
      type: "path",
      x: 10,
      y: 10,
      path: new PathBuilder().moveTo(0, 0).cubicTo(0, 0, 10, 0, 20, 0, "symmetric").cubicTo(25, 0, 30, 10, 40, 0).build(),
      closed: false,
      fill: "none",
      stroke: "#000000",
      strokeWidth: 1,
      bindable: true
    }
    const w = world()
    const first = await tab(w)
    const id = await first.run(first.persistence.create(project([...makeElements(20, 4), bent])))
    await first.run(first.persistence.close)
    await first.dispose()
    open.splice(open.indexOf(first), 1)

    const second = await tab(w)
    const seq = await second.run(Effect.gen(function*() {
      const opened = yield* second.persistence.open(id)
      expect(opened).toMatchObject({ kind: "opened", state: "owner", repaired: 1 })
      return second.persistence.status().seq
    }))
    const loaded = second.core.document.byId.get("bent")
    if (loaded?.type !== "path") throw new Error("not a path")
    expect(modeName(loaded.path.metaAt(1))).toBe("smooth")
    expect(loaded.path.chunks[0]!.version).not.toBe(bent.path.chunks[0]!.version)
    expect(second.persistence.status().dirty).toBe(false)
    await second.run(second.persistence.save)
    expect(second.persistence.status().seq).toBe(seq)

    second.core.select({ kind: "set", ids: ["e2"] })
    second.core.run(moveBy(5, 5))
    await second.run(second.persistence.save)
    expect(second.persistence.status().seq).toBeGreaterThan(seq)
    await second.run(second.persistence.close)
    await second.dispose()
    open.splice(open.indexOf(second), 1)

    const third = await tab(w)
    expect(await third.run(third.persistence.open(id))).toMatchObject({ kind: "opened", repaired: 0 })
    const saved = third.core.document.byId.get("bent")
    if (saved?.type !== "path") throw new Error("not a path")
    expect(modeName(saved.path.metaAt(1))).toBe("smooth")
  })

  it("marks a reader removed when the project goes away", async () => {
    const { owner, reader, id } = await pair()
    await owner.run(owner.persistence.remove(id))
    await until(() => reader.persistence.status().tab.kind === "removed")
    expect(reader.core.mode()).toBe("read-only")
  })

  it("ignores repeated and stale hints", async () => {
    const { w, owner, reader, id } = await pair()
    const spare = w.hub.make()
    spare.postMessage({ kind: "saved", project: id, incarnation: "x", epoch: 0, seq: 999 })
    spare.postMessage({ kind: "takeover", project: id, requestId: "r", targetEpoch: 0 })
    await pause(30)
    expect(owner.persistence.status().tab.kind).toBe("owner")
    expect(reader.core.document.order.length).toBe(owner.core.document.order.length)
    spare.close()
  })

  it("follows a 50k move from the owner", async () => {
    const { owner, reader } = await pair(makeElements(50_000, 7))
    owner.core.select({ kind: "all" })
    owner.core.run(moveBy(12, -7))
    const saveStart = performance.now()
    await owner.run(owner.persistence.save)
    const saved = performance.now() - saveStart
    const start = performance.now()
    await until(() => reader.persistence.status().seq === owner.persistence.status().seq, 60_000)
    const caught = performance.now() - start
    console.log(`50k move: owner save ${saved.toFixed(0)} ms, reader catch-up ${caught.toFixed(0)} ms (fake-indexeddb)`)
    expect(positions(reader.core)).toEqual(positions(owner.core))
  }, 120_000)

  it("keeps owner saves fast while three readers follow a 50k project", async () => {
    const w = world()
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50_000, 7, 9_000))))
    const readers: Array<Tab> = []
    for (let i = 0; i < 3; i++) {
      const reader = await tab(w)
      await reader.run(reader.persistence.open(id))
      readers.push(reader)
    }
    owner.core.select({ kind: "all" })
    const rounds = async (visible: boolean) => {
      for (const reader of readers) reader.show(visible)
      const times: Array<number> = []
      for (let round = 0; round < 4; round++) {
        owner.core.run(moveBy(3, 1))
        const start = performance.now()
        await owner.run(owner.persistence.save)
        times.push(performance.now() - start)
        await pause(round % 2 === 0 ? 30 : 0)
      }
      return Math.max(...times)
    }
    const alone = await rounds(false)
    const followed = await rounds(true)
    const seq = owner.persistence.status().seq
    await until(() => readers.every((reader) => reader.persistence.status().seq === seq), 60_000)
    console.log(`owner 50k save, worst of 4: ${alone.toFixed(0)} ms alone, ${followed.toFixed(0)} ms with 3 readers`)
    for (const reader of readers) expect(positions(reader.core)).toEqual(positions(owner.core))
    expect(followed).toBeLessThan(alone + 50 + alone * 0.5)
  }, 180_000)
})

describe("storage failures", () => {
  it("fails a save when one put fails and keeps the old head", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(400, 3))))
    const before = positions(owner.core)
    const seq = owner.persistence.status().seq
    owner.core.select({ kind: "set", ids: ["e1", "e300"] })
    owner.core.run(moveBy(7, 7))
    let puts = 0
    fault.on = (store) => store === stores.pages && puts++ === 0
    const result = await owner.run(owner.persistence.save)
    fault.on = null
    expect(result?.kind).toBe("failed")
    expect(owner.persistence.status()).toMatchObject({ seq, dirty: true })
    expect((await storedHead(owner.db, id))?.seq).toBe(seq)
    const reader = await tab(w)
    await reader.run(reader.persistence.open(id))
    expect(positions(reader.core)).toEqual(before)
  })

  it("fails create when the first save fails and leaves no project behind", async () => {
    const w = world({ on: (store) => store === stores.pages })
    const owner = await tab(w)
    const created = await owner.run(Effect.result(owner.persistence.create(project(makeElements(50, 2)))))
    expect(created._tag).toBe("Failure")
    expect(owner.persistence.status().project).toBeNull()
    expect(owner.core.mode()).toBe("read-only")
    expect(await owner.run(owner.persistence.list)).toEqual([])
  })

  it("lets go of the lock when open fails after taking it", async () => {
    const w = world()
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    await owner.run(owner.persistence.close)
    const broken = await tab(w)
    broken.core.close()
    const failed = await broken.run(Effect.result(broken.persistence.open(id)))
    expect(failed._tag).toBe("Failure")
    const next = await tab(w)
    expect(await next.run(next.persistence.open(id))).toMatchObject({ kind: "opened", state: "owner" })
  })

  it("opens read-only when the lock request fails", async () => {
    const w = world()
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    await owner.run(owner.persistence.close)
    const denied = await tab(w, { locks: new DeniedLocks() })
    expect(await denied.run(denied.persistence.open(id))).toMatchObject({ kind: "opened", state: "follower" })
    expect(denied.core.mode()).toBe("read-only")
  })

  it("keeps the epoch when a take over cannot load", async () => {
    const { owner, reader, id } = await pair()
    const epoch = owner.persistence.status().epoch
    reader.core.close()
    const result = await reader.run(reader.persistence.takeOver)
    expect(result).toEqual({ kind: "failed", reason: "closed" })
    expect((await storedHead(owner.db, id))?.epoch).toBe(epoch)
  })

  it("keeps the project and its unsaved work when the save on close fails", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    owner.core.select({ kind: "set", ids: ["e1"] })
    owner.core.run(moveBy(3, 3))
    fault.on = (store) => store === stores.pages
    const closed = await owner.run(Effect.result(owner.persistence.close))
    expect(closed._tag === "Failure" && closed.failure.reason).toBe("unsaved")
    expect(owner.persistence.status()).toMatchObject({ project: id, dirty: true, tab: { kind: "owner" } })
    fault.on = null
    await owner.run(owner.persistence.close)
    expect(owner.persistence.status().project).toBeNull()
  })

  it("deletes the open project even when its pages cannot save", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    owner.core.select({ kind: "set", ids: ["e1"] })
    owner.core.run(moveBy(3, 3))
    fault.on = (store) => store === stores.pages
    const removed = await owner.run(Effect.result(owner.persistence.remove(id)))
    expect(removed._tag).toBe("Success")
    expect(owner.persistence.status().project).toBeNull()
    expect(await owner.run(owner.persistence.list)).toEqual([])
    expect(await storedHead(owner.db, id)).toBeUndefined()
  })

  it("tells a reader it fell behind when the owner's pages do not decode", async () => {
    const { owner, reader } = await pair()
    reader.show(false)
    owner.core.select({ kind: "set", ids: ["e2"] })
    owner.core.run(moveBy(5, 5))
    await owner.run(owner.persistence.save)
    await scramblePages(owner.db)
    reader.show(true)
    await reader.run(reader.persistence.follow("manual"))
    expect(reader.persistence.status().tab).toMatchObject({ kind: "follower", behind: "corrupt" })
    expect(readProject(reader.persistence.status()).lock).toBe("behind")
  })
})

describe("demo fixtures", () => {
  it("mixes straight, curved and closed paths that need no repair", () => {
    const elements = makeElements(3000, 11)
    const paths = elements.filter((element): element is PathElement => element.type === "path")
    const tags = new Set(paths.flatMap((element) => Array.from(element.path.records().tags)))
    expect(tags).toEqual(new Set([0, 1, 2, 3, 4]))
    expect(paths.some((element) => element.closed && element.fill !== "none")).toBe(true)
    expect(paths.every((element) => element.closed === closedOf(element.path))).toBe(true)
    expect(paths.reduce((sum, element) => sum + repairElement(element).repaired, 0)).toBe(0)
  })
})
