import "fake-indexeddb/auto"
import { Effect, Layer, ManagedRuntime } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { afterEach } from "vitest"
import type { Element } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import { project } from "../engine/testing.ts"
import { makeElements } from "../domain/demo.ts"
import type { LockOptions, Locks } from "./ownership.ts"
import { type HeadRecord, type PageRecord, stores } from "./format/records.ts"
import { type Channel, Database, Persistence, type PersistenceClient } from "./service.ts"

export class FakeLocks implements Locks {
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

export class Hub {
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

export class DeniedLocks implements Locks {
  request() {
    return Promise.reject(new Error("denied"))
  }
}

export type Fault = (store: string, value: unknown) => boolean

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

export const faulty = (factory: IDBFactory, fault: { on: Fault | null }): IDBFactory => {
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

export interface World {
  readonly factory: IDBFactory
  readonly locks: Locks
  readonly hub: Hub
}

export interface Tab {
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

export const world = (fault: { on: Fault | null } | null = null, locks: Locks = new FakeLocks()): World => ({
  factory: fault === null ? new IDBFactory() : faulty(new IDBFactory(), fault),
  locks,
  hub: new Hub()
})

export const storedHead = (db: IDBDatabase, project: string) =>
  new Promise<HeadRecord | undefined>((resolve) => {
    const request = db.transaction(stores.heads, "readonly").objectStore(stores.heads).get(project)
    request.onsuccess = () => resolve(request.result as HeadRecord | undefined)
  })

export const scramblePages = (db: IDBDatabase) =>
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

export const tab = async (w: World, options: { readonly deaf?: boolean; readonly locks?: Locks } = {}): Promise<Tab> => {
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
    dispose: () => {
      const at = open.indexOf(out)
      if (at >= 0) open.splice(at, 1)
      return runtime.dispose()
    }
  }
  open.push(out)
  return out
}

export const until = async (check: () => boolean, timeout = 5000) => {
  const start = performance.now()
  while (!check()) {
    if (performance.now() - start > timeout) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export const positions = (core: EngineCore) =>
  core.document.order.map((id) => {
    const element = core.document.byId.get(id)!
    return element.type === "circle" ? [id, element.cx, element.cy] : "x" in element ? [id, element.x, element.y] : [id]
  })

export const pair = async (elements: ReadonlyArray<Element> = makeElements(400, 3)) => {
  const w = world()
  const owner = await tab(w)
  const id = await owner.run(owner.persistence.create(project(elements)))
  const reader = await tab(w)
  const opened = await reader.run(reader.persistence.open(id))
  return { w, owner, reader, id, opened }
}
