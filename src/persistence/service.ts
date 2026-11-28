import { Context, Effect, Layer, Schedule, Semaphore } from "effect"
import type { LoadedProject } from "../engine/document.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import type { View } from "../engine/session.ts"
import { collectBlobs, getBlob, putBlob } from "./blobs.ts"
import type { Corrupt } from "./codec.ts"
import { Locator } from "./locator.ts"
import { acquireOwner, type Held, type OwnerState } from "./ownership.ts"
import { readSnapshot, StorageError, transact, transactWrite } from "./reads.ts"
import {
  type BlobRecord,
  type HeadRecord,
  type MetaRecord,
  openDatabase,
  projectRange,
  type ProjectId,
  storeLimits,
  stores
} from "./records.ts"
import {
  Dirty,
  type MetaSource,
  planCompaction,
  type SaveResult,
  saveTiming,
  settleCompaction,
  settleSave,
  writeCompaction,
  writeTarget
} from "./saves.ts"

export interface StorageOptions {
  readonly factory: IDBFactory
  readonly name: string
}

export interface PersistenceOptions {
  readonly now?: () => number
  readonly tickMs?: number
  readonly quietMs?: number
  readonly prepareSliceMs?: number
}

export type OpenOutcome =
  | { readonly kind: "opened"; readonly state: OwnerState }
  | { readonly kind: "removed" }
  | Corrupt

export type Flushed =
  | { readonly kind: "saved"; readonly seq: number }
  | { readonly kind: "failed"; readonly reason: string }

export interface ProjectSummary {
  readonly project: ProjectId
  readonly name: string
  readonly savedAt: number
}

export interface PersistenceStatus {
  readonly project: ProjectId | null
  readonly state: OwnerState | null
  readonly dirty: boolean
  readonly saving: boolean
  readonly seq: number
  readonly last: SaveResult | null
}

export interface PersistenceClient {
  readonly status: () => PersistenceStatus
  readonly create: (project: LoadedProject) => Effect.Effect<ProjectId, StorageError>
  readonly open: (project: ProjectId) => Effect.Effect<OpenOutcome, StorageError>
  readonly close: Effect.Effect<void>
  readonly save: Effect.Effect<SaveResult | null>
  readonly flush: Effect.Effect<Flushed>
  readonly maintain: Effect.Effect<SaveResult | null>
  readonly list: Effect.Effect<ReadonlyArray<ProjectSummary>, StorageError>
  readonly remove: (project: ProjectId) => Effect.Effect<void, StorageError>
  readonly putBlob: (bytes: ArrayBuffer, type: string) => Effect.Effect<string, StorageError>
  readonly getBlob: (hash: string) => Effect.Effect<BlobRecord | null, StorageError>
  readonly collect: Effect.Effect<number, StorageError>
}

export class Database extends Context.Service<Database, IDBDatabase>()("mappd/Database") {
  static readonly layerWith = (options: StorageOptions) =>
    Layer.effect(
      Database,
      Effect.acquireRelease(
        Effect.callback<IDBDatabase, StorageError>((resume) =>
          openDatabase(options.factory, options.name, (result) =>
            resume(
              result instanceof Error ? Effect.fail(new StorageError({ reason: result.message })) : Effect.succeed(result)
            ))
        ),
        (db) => Effect.sync(() => db.close())
      )
    )

  static readonly layer = Layer.suspend(() => Database.layerWith({ factory: indexedDB, name: "mappd" }))
}

const randomId = (): string => {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  let out = ""
  for (const byte of bytes) out += byte.toString(36).padStart(2, "0")
  return out
}

class OpenProject {
  head: HeadRecord
  readonly held: Held
  locator: Locator
  readonly dirty = new Dirty()
  savedView: View | null

  constructor(head: HeadRecord, held: Held, locator: Locator, view: View | null) {
    this.head = head
    this.held = held
    this.locator = locator
    this.savedView = view
  }
}

interface TaskScheduler {
  readonly yield: () => Promise<void>
}

const nextTask: Effect.Effect<void> = Effect.callback<void>((resume) => {
  const scheduler = (globalThis as { scheduler?: TaskScheduler }).scheduler
  if (scheduler !== undefined && typeof scheduler.yield === "function") {
    scheduler.yield().then(() => resume(Effect.void), () => resume(Effect.void))
    return
  }
  if (typeof MessageChannel === "undefined") {
    const timer = setTimeout(() => resume(Effect.void), 0)
    return Effect.sync(() => clearTimeout(timer))
  }
  const channel = new MessageChannel()
  channel.port1.onmessage = () => {
    channel.port1.close()
    resume(Effect.void)
  }
  channel.port2.postMessage(null)
  return Effect.sync(() => channel.port1.close())
})

const sameView = (a: View | null, b: View): boolean => a !== null && a.x === b.x && a.y === b.y && a.zoom === b.zoom

const metaOf = (core: EngineCore, project: ProjectId): MetaSource => ({
  meta: (document) => ({
    project,
    name: document.name,
    canvas: document.canvas,
    headers: document.grid.headers,
    blocks: Math.ceil(document.grid.rows.length / storeLimits.gridRows),
    view: { x: core.camera.x, y: core.camera.y, zoom: core.camera.zoom },
    assets: Array.from(core.indexes.docAssetRefs.keys()),
    savedAt: Date.now()
  })
})

export const makePersistence = (options: PersistenceOptions = {}) =>
  Effect.gen(function*() {
    const db = yield* Database
    const core = yield* EngineInstance
    const now = options.now ?? (() => performance.now())
    const tickMs = options.tickMs ?? 100
    const quietMs = options.quietMs ?? 5000
    const sliceMs = options.prepareSliceMs ?? 4
    const lock = yield* Semaphore.make(1)
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("mappd")
    let current: OpenProject | null = null
    let saving = false
    let last: SaveResult | null = null

    const unsubscribe = core.onCommit((commit) => current?.dirty.mark(commit, now()))
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribe()
        current?.held.release()
        channel?.close()
      })
    )

    const writeOnce = (project: OpenProject) =>
      Effect.gen(function*() {
        const target = project.dirty.freeze(core.document, project.locator, metaOf(core, project.head.project))
        saving = true
        const result = yield* Effect.callback<SaveResult>((resume) => {
          const abort = writeTarget(
            { db, head: project.head, locator: project.locator, now, sliceMs: saveTiming.sliceMs },
            target,
            (outcome) => resume(Effect.succeed(outcome))
          )
          return Effect.sync(abort)
        }).pipe(Effect.ensuring(Effect.sync(() => (saving = false))))
        last = result
        if (result.kind === "saved") {
          project.dirty.ack(target)
          settleSave(project.locator, target, result)
          project.head = result.at
          if (target.meta !== null) project.savedView = target.meta.view
          channel?.postMessage({ kind: "saved", ...result.at })
        } else if (result.kind === "fenced") {
          project.held.release()
          core.setMode("read-only")
        }
        return result
      })

    const saveNow = Effect.suspend(() => {
      const project = current
      if (project === null || project.held.state !== "owner" || !project.dirty.any) return Effect.succeed(null)
      return writeOnce(project)
    })

    const save = lock.withPermits(1)(saveNow)

    const flush: Effect.Effect<Flushed> = lock.withPermits(1)(Effect.gen(function*() {
      const project = current
      if (project === null) return { kind: "failed", reason: "closed" } as const
      if (project.held.state !== "owner") return { kind: "failed", reason: "not-owner" } as const
      if (!sameView(project.savedView, core.camera)) project.dirty.markMeta(now())
      if (!project.dirty.any) return { kind: "saved", seq: project.head.seq } as const
      const result = yield* writeOnce(project)
      if (result.kind === "saved") return { kind: "saved", seq: result.at.seq } as const
      return { kind: "failed", reason: result.kind === "fenced" ? "fenced" : result.reason } as const
    }))

    const maintainNow = Effect.suspend(() => {
      const project = current
      if (project === null || project.held.state !== "owner" || project.dirty.any) return Effect.succeed(null)
      const plan = planCompaction(project.locator)
      if (plan === null) return Effect.succeed(null)
      return Effect.callback<SaveResult>((resume) => {
        const abort = writeCompaction(
          { db, head: project.head, locator: project.locator, now, sliceMs: saveTiming.sliceMs },
          plan,
          (outcome) => resume(Effect.succeed(outcome))
        )
        return Effect.sync(abort)
      }).pipe(Effect.tap((result) =>
        Effect.sync(() => {
          if (result.kind !== "saved") return
          settleCompaction(project.locator, plan, result)
          project.head = result.at
          channel?.postMessage({ kind: "saved", ...result.at })
        })
      ))
    })

    const maintain = lock.withPermits(1)(maintainNow)

    const install = (project: LoadedProject, view: View | null) =>
      Effect.gen(function*() {
        const prepared = core.prepare({ kind: "load", project }, "fresh")
        while (!prepared.step(sliceMs)) yield* nextTask
        const installed = core.install(prepared)
        if (typeof installed !== "number") {
          return yield* Effect.fail(new StorageError({ reason: "install rejected" }))
        }
        if (view !== null) core.moveCamera(view)
      })

    const claim = (head: HeadRecord) =>
      transactWrite(db, [stores.heads], (tx) => {
        const store = tx.objectStore(stores.heads)
        const out = { head }
        const request = store.get(head.project)
        request.onsuccess = () => {
          const stored = request.result as HeadRecord | undefined
          if (stored === undefined || stored.incarnation !== head.incarnation) {
            tx.abort()
            return
          }
          out.head = { ...stored, epoch: stored.epoch + 1 }
          store.put(out.head)
        }
        return out
      }).pipe(Effect.map((out) => out.head))

    const closeNow = Effect.gen(function*() {
      const project = current
      if (project === null) return
      if (project.held.state === "owner") {
        if (!sameView(project.savedView, core.camera)) project.dirty.markMeta(now())
        yield* Effect.ignore(saveNow)
      }
      project.held.release()
      current = null
    })

    const close = lock.withPermits(1)(closeNow)

    const open = (projectId: ProjectId) =>
      lock.withPermits(1)(Effect.gen(function*() {
        yield* closeNow
        const held = yield* acquireOwner(projectId)
        const snapshot = yield* readSnapshot(db, projectId, Effect.sleep(300)).pipe(
          Effect.tapError(() => Effect.sync(() => held.release()))
        )
        if (snapshot.kind !== "snapshot") {
          held.release()
          return snapshot
        }
        const head = held.state === "owner" ? yield* claim(snapshot.at) : snapshot.at
        yield* install(snapshot.project, snapshot.view)
        current = new OpenProject(head, held, snapshot.locator, snapshot.view)
        core.setMode(held.state === "owner" ? "ready" : "read-only")
        return { kind: "opened", state: held.state } as const
      }))

    const create = (project: LoadedProject) =>
      lock.withPermits(1)(Effect.gen(function*() {
        yield* closeNow
        const id = `p_${randomId()}`
        const head: HeadRecord = { project: id, incarnation: randomId(), epoch: 1, seq: 0, nextPage: 1, nextPayloadPage: 1 }
        const held = yield* acquireOwner(id)
        yield* transactWrite(db, [stores.heads], (tx) => {
          tx.objectStore(stores.heads).put(head)
        })
        yield* install(project, null)
        const opened = new OpenProject(head, held, new Locator(), null)
        current = opened
        core.setMode("ready")
        opened.dirty.markAll(core.document, now())
        yield* writeOnce(opened)
        return id
      }))

    const list = transact<ReadonlyArray<ProjectSummary>>(db, [stores.meta], (tx, set) => {
      const request = tx.objectStore(stores.meta).getAll()
      request.onsuccess = () =>
        set((request.result as Array<MetaRecord>).map((meta) => ({
          project: meta.project,
          name: meta.name,
          savedAt: meta.savedAt
        })))
    })

    const remove = (projectId: ProjectId) =>
      lock.withPermits(1)(Effect.gen(function*() {
        if (current?.head.project === projectId) yield* closeNow
        yield* transactWrite(
          db,
          [stores.heads, stores.meta, stores.pages, stores.payloads, stores.slots, stores.grid],
          (tx) => {
            const request = tx.objectStore(stores.heads).get(projectId)
            request.onsuccess = () => {
              const head = request.result as HeadRecord | undefined
              tx.objectStore(stores.heads).delete(projectId)
              tx.objectStore(stores.meta).delete(projectId)
              if (head === undefined) return
              const range = projectRange(projectId, head.incarnation)
              for (const store of [stores.pages, stores.payloads, stores.slots, stores.grid]) {
                tx.objectStore(store).delete(range)
              }
            }
          }
        )
        channel?.postMessage({ kind: "deleted", project: projectId })
      }))

    const liveAssets = (): Set<string> => {
      const live = new Set<string>(core.indexes.docAssetRefs.keys())
      for (const asset of core.history.pins.keys()) live.add(asset)
      return live
    }

    const tick = Effect.suspend(() => {
      const project = current
      if (project === null || project.held.state !== "owner" || saving) return Effect.void
      const at = now()
      if (project.dirty.due(at) && core.session.gesture === null) return Effect.asVoid(save)
      if (!project.dirty.any && at - project.dirty.lastAt >= quietMs) return Effect.asVoid(maintain)
      return Effect.void
    })

    yield* tick.pipe(Effect.ignore, Effect.repeat(Schedule.spaced(tickMs)), Effect.forkScoped)

    if (typeof document !== "undefined" && typeof window !== "undefined") {
      const hidden = () => {
        if (document.visibilityState === "hidden") Effect.runFork(flush)
      }
      const pagehide = () => Effect.runFork(flush)
      document.addEventListener("visibilitychange", hidden)
      window.addEventListener("pagehide", pagehide)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          document.removeEventListener("visibilitychange", hidden)
          window.removeEventListener("pagehide", pagehide)
        })
      )
    }

    const client: PersistenceClient = {
      status: () => ({
        project: current?.head.project ?? null,
        state: current?.held.state ?? null,
        dirty: current?.dirty.any ?? false,
        saving,
        seq: current?.head.seq ?? 0,
        last
      }),
      create,
      open,
      close,
      save,
      flush,
      maintain,
      list,
      remove,
      putBlob: (bytes, type) => putBlob(db, bytes, type, Date.now()),
      getBlob: (hash) => getBlob(db, hash),
      collect: Effect.suspend(() => collectBlobs(db, liveAssets(), Date.now()))
    }
    return client
  })

export class Persistence extends Context.Service<Persistence, PersistenceClient>()("mappd/Persistence") {
  static readonly layerWith = (options: PersistenceOptions = {}) => Layer.effect(Persistence, makePersistence(options))
  static readonly layer = Persistence.layerWith()
}
