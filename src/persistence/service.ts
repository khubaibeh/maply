import type { View } from "../domain/model.ts"
import { Cause, Clock, Context, Effect, FiberSet, Layer, Result, Schedule, Scope, Semaphore } from "effect"
import type { LoadedProject } from "../engine/document.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import { collectBlobs, getBlob, putBlob } from "./blobs.ts"
import { deleteProject, listProjects, type ProjectSummary, renameProject } from "./catalog.ts"
import type { Corrupt } from "./format/codec.ts"
import { Locator } from "./format/locator.ts"
import { type PageEvent, watchPage } from "./page.ts"
import { baseFrom, type FollowBase, planChanges, type Planned, readChanges, settlePlan } from "./follow.ts"
import { acquireOwner, browserLocks, endLease, type Lease, type Locks, type OwnerState, waitForOwner } from "./ownership.ts"
import { readSnapshot, StorageError, type StorageProblem, transact, transactWrite } from "./reads.ts"
import {
  type BlobRecord,
  type HeadRecord,
  openDatabase,
  type ProjectId,
  storeLimits,
  stores
} from "./format/records.ts"
import {
  Dirty,
  type HeadRow,
  type MetaSource,
  planCompaction,
  type SaveResult,
  saveTiming,
  settleCompaction,
  settleSave,
  writeCompaction,
  writeTarget
} from "./saves.ts"

export type ProjectSink = Pick<
  EngineCore,
  | "document"
  | "camera"
  | "prepare"
  | "install"
  | "applyRemote"
  | "moveCamera"
  | "setMode"
  | "mode"
  | "endSession"
  | "onCommit"
  | "documentAssets"
  | "liveAssets"
  | "gestureActive"
>

export interface StorageOptions {
  readonly factory: IDBFactory
  readonly name: string
  readonly blocked?: (waiting: boolean) => void
}

export interface Channel {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent) => void) | null
  close(): void
}

export interface PersistenceOptions {
  readonly now?: () => number
  readonly tickMs?: number
  readonly quietMs?: number
  readonly pollMs?: number
  readonly prepareSliceMs?: number
  readonly locks?: Locks
  readonly channel?: (() => Channel | null) | null
  readonly visible?: () => boolean
}

export type OpenOutcome =
  | { readonly kind: "opened"; readonly state: OwnerState; readonly repaired: number }
  | { readonly kind: "removed" }
  | Corrupt

export const saveProblems = ["closed", "not-owner", "fenced", "io"] as const

export type SaveProblem = typeof saveProblems[number]

export type Flushed =
  | { readonly kind: "saved"; readonly seq: number }
  | { readonly kind: "failed"; readonly reason: SaveProblem }

export type Role = "owner" | "follower" | "taking-over" | "handing-off" | "removed"

export type TakeoverResult =
  | { readonly kind: "granted" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly reason: TakeoverProblem }
  | { readonly kind: "declined" }

export const takeoverProblems = ["removed", "handoff-failed", "corrupt", "busy", "closed", "storage"] as const

export type TakeoverProblem = typeof takeoverProblems[number]

type TakeoverStop = "cancelled" | "handoff-failed"

interface TakeoverTicket {
  readonly project: OpenProject
  readonly requestId: string
  readonly abort: AbortController
  stop: TakeoverStop
}

export type SyncTrigger = "hint" | "visible" | "focus" | "pageshow" | "resume" | "timer" | "manual"

export type Hint =
  | { readonly kind: "saved"; readonly project: ProjectId; readonly incarnation: string; readonly epoch: number; readonly seq: number }
  | { readonly kind: "deleted"; readonly project: ProjectId }
  | { readonly kind: "takeover"; readonly project: ProjectId; readonly requestId: string; readonly targetEpoch: number }
  | { readonly kind: "handoff"; readonly project: ProjectId; readonly requestId: string; readonly result: "released" | "failed" }


export type TabStatus =
  | { readonly kind: "none" }
  | { readonly kind: "closed" }
  | { readonly kind: "owner" }
  | { readonly kind: "handing-off" }
  | { readonly kind: "taking-over" }
  | { readonly kind: "follower"; readonly moved: boolean; readonly behind: StorageProblem | null }
  | { readonly kind: "removed" }

export interface PersistenceStatus {
  readonly project: ProjectId | null
  readonly tab: TabStatus
  readonly updating: boolean
  readonly synced: "patch" | "reload" | null
  readonly dirty: boolean
  readonly saving: boolean
  readonly seq: number
  readonly epoch: number
  readonly last: SaveResult | null
}

const sameTab = (a: TabStatus, b: TabStatus): boolean =>
  a.kind === b.kind && (a.kind !== "follower" || b.kind !== "follower" || (a.moved === b.moved && a.behind === b.behind))

const sameStatus = (a: PersistenceStatus, b: PersistenceStatus): boolean =>
  a.project === b.project && sameTab(a.tab, b.tab) && a.updating === b.updating && a.synced === b.synced &&
  a.dirty === b.dirty && a.saving === b.saving && a.seq === b.seq && a.epoch === b.epoch && a.last === b.last

const tabOf = (project: OpenProject | null, closed: boolean): TabStatus => {
  if (closed) return { kind: "closed" }
  if (project === null) return { kind: "none" }
  return project.role === "follower"
    ? { kind: "follower", moved: project.moved, behind: project.behind }
    : { kind: project.role }
}

export interface PersistenceClient {
  readonly status: () => PersistenceStatus
  readonly onStatus: (watcher: (status: PersistenceStatus) => void) => () => void
  readonly create: (project: LoadedProject) => Effect.Effect<ProjectId, StorageError>
  readonly open: (project: ProjectId) => Effect.Effect<OpenOutcome, StorageError>
  readonly close: Effect.Effect<void, StorageError>
  readonly save: Effect.Effect<SaveResult | null>
  readonly flush: Effect.Effect<Flushed>
  readonly maintain: Effect.Effect<SaveResult | null>
  readonly follow: (trigger: SyncTrigger) => Effect.Effect<void>
  readonly takeOver: Effect.Effect<TakeoverResult>
  readonly cancelTakeover: Effect.Effect<void>
  readonly page: (event: PageEvent) => Effect.Effect<void>
  readonly list: Effect.Effect<ReadonlyArray<ProjectSummary>, StorageError>
  readonly remove: (project: ProjectId) => Effect.Effect<void, StorageError>
  readonly rename: (project: ProjectId, name: string) => Effect.Effect<boolean, StorageError>
  readonly putBlob: (bytes: ArrayBuffer, type: string) => Effect.Effect<string, StorageError>
  readonly getBlob: (hash: string) => Effect.Effect<BlobRecord | null, StorageError>
  readonly collect: Effect.Effect<number, StorageError>
}

export class Database extends Context.Service<Database, IDBDatabase>()("mappd/Database") {
  static readonly layerWith = (options: StorageOptions) =>
    Layer.effect(
      Database,
      Effect.acquireRelease(
        Effect.callback<IDBDatabase, StorageError>((resume) => {
          const cancel = openDatabase(options.factory, options.name, (result) =>
            resume(
              result instanceof Error ? Effect.fail(new StorageError({ reason: "io", detail: result.message })) : Effect.succeed(result)
            ), options.blocked)
          return Effect.sync(cancel)
        }),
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
  lease: Lease | null
  locator: Locator
  readonly dirty = new Dirty()
  savedView: View | null
  role: Role
  base: FollowBase | null = null
  moved = false
  row: HeadRow
  behind: StorageProblem | null = null
  last: SaveResult | null = null

  constructor(head: HeadRecord, lease: Lease, locator: Locator, view: View | null, row: HeadRow) {
    this.head = head
    this.lease = lease
    this.locator = locator
    this.savedView = view
    this.row = row
    this.role = lease.state === "owner" ? "owner" : "follower"
  }

  get owner(): boolean {
    return this.role === "owner" && this.lease !== null
  }
}

interface TaskScheduler {
  readonly yield: () => Promise<void>
}

const nextTask: Effect.Effect<void> = Effect.suspend(() => {
  const scheduler = (globalThis as { scheduler?: TaskScheduler }).scheduler
  if (scheduler !== undefined && typeof scheduler.yield === "function") return Effect.ignore(Effect.tryPromise(() => scheduler.yield()))
  return Effect.callback<void>((resume) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resume(Effect.void)
    }
    channel.port2.postMessage(null)
    return Effect.sync(() => channel.port1.close())
  })
})

const sameView = (a: View | null, b: View): boolean => a !== null && a.x === b.x && a.y === b.y && a.zoom === b.zoom

const metaOf = (core: ProjectSink, project: ProjectId, wall: () => number): MetaSource => ({
  meta: (document) => ({
    project,
    name: document.name,
    canvas: document.canvas,
    headers: document.grid.headers,
    blocks: Math.ceil(document.grid.rows.length / storeLimits.gridRows),
    view: { x: core.camera.x, y: core.camera.y, zoom: core.camera.zoom },
    assets: core.documentAssets(),
    savedAt: wall(),
    count: document.byId.size
  })
})

const followLimits = { inline: 2000, retryMs: 200 } as const

const headHint = (at: HeadRecord) => ({ project: at.project, incarnation: at.incarnation, epoch: at.epoch, seq: at.seq })

export const makePersistence = (options: PersistenceOptions = {}) =>
  Effect.gen(function*() {
    const db = yield* Database
    const scope = yield* Scope.Scope
    const core: ProjectSink = yield* EngineInstance
    const clock = yield* Clock.Clock
    const now = options.now ?? (() => Number(clock.monotonicTimeNanosUnsafe()) / 1e6)
    const wall = () => clock.currentTimeMillisUnsafe()
    const tickMs = options.tickMs ?? 100
    const quietMs = options.quietMs ?? 5000
    const pollMs = options.pollMs ?? 5000
    const sliceMs = options.prepareSliceMs ?? 4
    const locks = options.locks ?? (yield* browserLocks)
    const visible = options.visible ??
      (() => typeof document === "undefined" || document.visibilityState !== "hidden")
    const lock = yield* Semaphore.make(1)
    const channel: Channel | null = yield* Effect.acquireRelease(
      Effect.sync(() =>
        options.channel === undefined
          ? (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("mappd"))
          : options.channel === null
          ? null
          : options.channel()
      ),
      (channel) =>
        Effect.sync(() => {
          if (channel === null) return
          channel.onmessage = null
          channel.close()
        })
    )
    let current: OpenProject | null = null
    let saving = false
    let closed = false
    let following = false
    let again = false
    let updating = false
    let synced: "patch" | "reload" | null = null
    let polledAt = now()
    let waiting: TakeoverTicket | null = null
    const watchers = new Set<(status: PersistenceStatus) => void>()
    let shown: PersistenceStatus | null = null

    const status = (): PersistenceStatus => ({
      project: current?.head.project ?? null,
      tab: tabOf(current, closed),
      updating,
      synced,
      dirty: current?.dirty.any ?? false,
      saving,
      seq: current?.head.seq ?? 0,
      epoch: current?.head.epoch ?? 0,
      last: current?.last ?? null
    })

    const touch = () => {
      if (watchers.size === 0) return
      const next = status()
      if (shown !== null && sameStatus(shown, next)) return
      shown = next
      for (const watcher of watchers) watcher(next)
    }

    const notifying = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.ensuring(effect, Effect.sync(touch))

    const stopWaiting = (why: TakeoverStop) => {
      if (waiting === null) return
      waiting.stop = why
      waiting.abort.abort()
    }

    const post = (hint: Hint) => channel?.postMessage(hint)

    const unsubscribe = core.onCommit((commit) => {
      current?.dirty.mark(commit.changeSet, now())
      touch()
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribe()
        stopWaiting("cancelled")
      })
    )

    const writeOnce = (project: OpenProject) =>
      Effect.gen(function*() {
        const target = project.dirty.freeze(core.document, project.locator, metaOf(core, project.head.project, wall))
        saving = true
        touch()
        const result = yield* Effect.callback<SaveResult>((resume) => {
          const abort = writeTarget(
            { db, head: project.head, row: project.row, locator: project.locator, now, sliceMs: saveTiming.sliceMs },
            target,
            (outcome) => resume(Effect.succeed(outcome))
          )
          return Effect.sync(abort)
        }).pipe(Effect.ensuring(Effect.sync(() => (saving = false))))
        project.last = result
        if (result.kind === "saved") {
          project.row = "present"
          project.dirty.ack(target)
          settleSave(project.locator, target, result)
          project.head = result.at
          if (target.meta !== null) project.savedView = target.meta.view
          post({ kind: "saved", ...headHint(result.at) })
        } else if (result.kind === "fenced") {
          yield* becomeFollower(project, null)
        }
        return result
      })

    const dropLease = (project: OpenProject) =>
      Effect.suspend(() => {
        const lease = project.lease
        project.lease = null
        return endLease(lease)
      })

    const becomeFollower = (project: OpenProject, base: FollowBase | null) =>
      Effect.andThen(
        dropLease(project),
        Effect.sync(() => {
          project.role = "follower"
          project.moved = true
          project.base = base
          core.endSession()
          core.setMode("read-only")
        })
      )

    const savedBase = (project: OpenProject) => baseFrom(project.head, project.locator, core.document.byId.values())

    const saveNow = Effect.suspend(() => {
      const project = current
      if (project === null || !project.owner || !project.dirty.any) return Effect.succeed(null)
      return writeOnce(project)
    })

    const save = lock.withPermits(1)(saveNow)

    const flushNow = (project: OpenProject | null, holding: boolean): Effect.Effect<Flushed> =>
      Effect.gen(function*() {
        if (project === null) return { kind: "failed", reason: "closed" } as const
        if (project.lease === null || !(project.role === "owner" || (holding && project.role === "handing-off"))) {
          return { kind: "failed", reason: "not-owner" } as const
        }
        if (!sameView(project.savedView, core.camera)) project.dirty.markMeta(now())
        if (!project.dirty.any) return { kind: "saved", seq: project.head.seq } as const
        const result = yield* writeOnce(project)
        if (result.kind === "saved") return { kind: "saved", seq: result.at.seq } as const
        return { kind: "failed", reason: result.kind === "fenced" ? "fenced" : "io" } as const
      })

    const flush: Effect.Effect<Flushed> = lock.withPermits(1)(Effect.suspend(() => flushNow(current, false)))

    const maintainNow = Effect.suspend(() => {
      const project = current
      if (project === null || !project.owner || project.dirty.any) return Effect.succeed(null)
      const plan = planCompaction(project.locator)
      if (plan === null) return Effect.succeed(null)
      return Effect.callback<SaveResult>((resume) => {
        const abort = writeCompaction(
          { db, head: project.head, row: project.row, locator: project.locator, now, sliceMs: saveTiming.sliceMs },
          plan,
          (outcome) => resume(Effect.succeed(outcome))
        )
        return Effect.sync(abort)
      }).pipe(Effect.tap((result) =>
        Effect.sync(() => {
          if (result.kind !== "saved") return
          settleCompaction(project.locator, plan, result)
          project.head = result.at
          post({ kind: "saved", ...headHint(result.at) })
        })
      ))
    })

    const maintain = lock.withPermits(1)(maintainNow)

    const prepareLoad = (loaded: LoadedProject, keep: "session" | "fresh") =>
      Effect.gen(function*() {
        for (let tries = 0; tries < 4; tries++) {
          const prepared = core.prepare({ kind: "load", project: loaded }, keep)
          while (!prepared.step(sliceMs)) yield* nextTask
          const installed = core.install(prepared)
          if (installed === null) return "closed" as const
          if (typeof installed === "number") return "installed" as const
          if (installed.error.kind === "busy") return "busy" as const
        }
        return "busy" as const
      })

    const install = (loaded: LoadedProject, view: View | null) =>
      Effect.gen(function*() {
        const outcome = yield* prepareLoad(loaded, "fresh")
        if (outcome !== "installed") return yield* Effect.fail(new StorageError({ reason: "install-rejected", detail: outcome }))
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

    const readHead = (project: ProjectId) =>
      transact<HeadRecord | null>(db, [stores.heads], (tx, set) => {
        const request = tx.objectStore(stores.heads).get(project)
        request.onsuccess = () => set((request.result as HeadRecord | undefined) ?? null)
      })

    const markRemoved = (project: OpenProject) => {
      project.role = "removed"
      project.base = null
      core.setMode("read-only")
    }

    const reload = (project: OpenProject) =>
      Effect.gen(function*() {
        const snapshot = yield* readSnapshot(db, project.head.project, Effect.sleep(300))
        if (current !== project || project.role !== "follower") return "skipped" as const
        if (snapshot.kind === "removed") {
          markRemoved(project)
          return "skipped" as const
        }
        if (snapshot.kind === "corrupt") return yield* Effect.fail(new StorageError({ reason: "corrupt", detail: snapshot.reason }))
        const outcome = yield* prepareLoad(snapshot.project, "session")
        if (outcome !== "installed") return outcome
        project.head = snapshot.at
        project.locator = snapshot.locator
        project.base = baseFrom(snapshot.at, snapshot.locator, snapshot.stored)
        synced = "reload"
        return "installed" as const
      })

    const applyPlan = (project: OpenProject, base: FollowBase, plan: Extract<Planned, { kind: "patch" }>) =>
      Effect.gen(function*() {
        if (plan.work <= followLimits.inline) {
          const outcome = core.applyRemote(core.document.generation, plan.patch)
          if (outcome.kind === "rejected") return outcome.error.kind === "busy" ? "busy" as const : "stale" as const
        } else {
          const prepared = core.prepare(
            { kind: "patch", expectedGeneration: core.document.generation, patch: plan.patch },
            "session"
          )
          while (!prepared.step(sliceMs)) yield* nextTask
          if (current !== project || project.role !== "follower") return "stale" as const
          const outcome = core.install(prepared)
          if (outcome === null) return "stale" as const
          if (typeof outcome !== "number") return outcome.error.kind === "busy" ? "busy" as const : "stale" as const
        }
        settlePlan(base, plan)
        project.head = plan.at
        synced = "patch"
        return "installed" as const
      })

    const catchUp = (project: OpenProject) =>
      Effect.gen(function*() {
        const base = project.base
        if (base === null) {
          const outcome = yield* reload(project)
          return outcome === "busy" ? "busy" as const : "done" as const
        }
        const changes = yield* readChanges(db, base.head)
        if (current !== project || project.role !== "follower") return "done" as const
        if (changes.kind === "removed") {
          markRemoved(project)
          return "done" as const
        }
        if (changes.kind === "current") {
          base.head = changes.at
          project.head = changes.at
          return "done" as const
        }
        if (changes.kind === "gap") {
          const outcome = yield* reload(project)
          return outcome === "busy" ? "busy" as const : "done" as const
        }
        const plan = planChanges(base, changes)
        if (plan.kind === "gap") {
          const outcome = yield* reload(project)
          return outcome === "busy" ? "busy" as const : "done" as const
        }
        const outcome = yield* applyPlan(project, base, plan)
        if (outcome === "stale") {
          const reloaded = yield* reload(project)
          return reloaded === "busy" ? "busy" as const : "done" as const
        }
        return outcome === "busy" ? "busy" as const : "done" as const
      })

    const follow = (trigger: SyncTrigger): Effect.Effect<void> =>
      Effect.suspend(() => {
        const project = current
        if (project === null || project.role !== "follower") return Effect.void
        if (!visible()) return Effect.void
        if (following) {
          again = true
          return Effect.void
        }
        following = true
        updating = true
        touch()
        const returning = trigger === "visible" || trigger === "pageshow" || trigger === "resume"
        if (returning) core.setMode("loading")
        return Effect.gen(function*() {
          let deferred = false
          do {
            again = false
            const outcome = yield* catchUp(project).pipe(
              Effect.tap(() => Effect.sync(() => (project.behind = null))),
              Effect.catch((error) => Effect.sync(() => {
                project.behind = error.reason
                return "done" as const
              }))
            )
            if (outcome === "busy") deferred = true
          } while (again && !deferred && current === project && project.role === "follower")
          return deferred
        }).pipe(
          lock.withPermits(1),
          Effect.ensuring(Effect.sync(() => {
            following = false
            updating = false
            if (returning && core.mode() === "loading") core.setMode("read-only")
          })),
          Effect.flatMap((deferred) =>
            deferred
              ? Effect.sleep(followLimits.retryMs).pipe(Effect.andThen(follow("manual")))
              : again
              ? follow("manual")
              : Effect.void
          )
        )
      })

    const yieldTo = (request: Extract<Hint, { kind: "takeover" }>) =>
      lock.withPermits(1)(Effect.gen(function*() {
        const project = current
        if (project === null || !project.owner || request.targetEpoch !== project.head.epoch) return
        project.role = "handing-off"
        touch()
        core.setMode("read-only")
        const flushed = yield* flushNow(project, true)
        if (current !== project) return
        if (flushed.kind === "failed") {
          if (project.role === "handing-off") {
            project.role = "owner"
            core.setMode("ready")
          }
          post({ kind: "handoff", project: request.project, requestId: request.requestId, result: "failed" })
          return
        }
        yield* becomeFollower(project, savedBase(project))
        post({ kind: "handoff", project: request.project, requestId: request.requestId, result: "released" })
      }))

    const takeOver: Effect.Effect<TakeoverResult> = Effect.gen(function*() {
      const project = current
      if (project === null || project.role !== "follower" || waiting !== null) return { kind: "declined" } as const
      const id = project.head.project
      const read = yield* Effect.result(readHead(id))
      if (Result.isFailure(read)) return { kind: "failed", reason: "storage" } as const
      const head = read.success
      if (head === null) {
        if (current === project) markRemoved(project)
        return { kind: "failed", reason: "removed" } as const
      }
      if (current !== project || project.role !== "follower") return { kind: "declined" } as const
      const ticket: TakeoverTicket = { project, requestId: randomId(), abort: new AbortController(), stop: "cancelled" }
      waiting = ticket
      project.role = "taking-over"
      touch()
      post({ kind: "takeover", project: id, requestId: ticket.requestId, targetEpoch: head.epoch })
      const lease = yield* waitForOwner(locks, id, ticket.abort.signal, scope)
      if (waiting === ticket) waiting = null
      if (lease === null || current !== project) {
        yield* endLease(lease)
        if (current === project && project.role === "taking-over") project.role = "follower"
        return ticket.stop === "cancelled" ? { kind: "cancelled" } as const : { kind: "failed", reason: ticket.stop } as const
      }
      return yield* lock.withPermits(1)(Effect.gen(function*() {
        core.setMode("loading")
        const result = yield* Effect.result(Effect.gen(function*() {
          const snapshot = yield* readSnapshot(db, id, Effect.sleep(300))
          if (snapshot.kind !== "snapshot") return snapshot.kind
          const outcome = yield* prepareLoad(snapshot.project, "fresh")
          if (outcome !== "installed") return outcome
          project.head = snapshot.at
          project.locator = snapshot.locator
          project.savedView = snapshot.view
          project.base = baseFrom(snapshot.at, snapshot.locator, snapshot.stored)
          project.head = yield* claim(snapshot.at)
          project.dirty.markRepairs(snapshot.repairs)
          return "installed" as const
        }))
        const outcome = Result.isSuccess(result) ? result.success : "storage" as const
        if (outcome === "installed") {
          yield* dropLease(project)
          project.lease = lease
          project.role = "owner"
          project.base = null
          project.moved = false
          core.setMode("ready")
          return { kind: "granted" } as const
        }
        yield* endLease(lease)
        if (outcome === "removed") {
          markRemoved(project)
          return { kind: "failed", reason: "removed" } as const
        }
        project.role = "follower"
        core.setMode("read-only")
        return { kind: "failed", reason: outcome } as const
      }))
    })

    const cancelTakeover = Effect.sync(() => {
      stopWaiting("cancelled")
    })

    const receive = (hint: Hint): Effect.Effect<void> => {
      const project = current
      if (project === null || hint.project !== project.head.project) return Effect.void
      switch (hint.kind) {
        case "takeover":
          return yieldTo(hint)
        case "handoff":
          if (hint.result === "failed" && waiting !== null && waiting.requestId === hint.requestId) {
            stopWaiting("handoff-failed")
          }
          return Effect.void
        case "saved":
          if (project.role === "follower" && hint.seq > (project.base?.head.seq ?? 0)) return follow("hint")
          return Effect.void
        case "deleted":
          return follow("hint")
      }
    }

    const fork = yield* FiberSet.makeRuntime()
    const run = (effect: Effect.Effect<void>) => {
      fork(Effect.catchCause(effect, (cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("persistence task failed", cause)))
    }

    if (channel !== null) {
      channel.onmessage = (event) => {
        const hint = event.data as Hint | null
        if (hint !== null && typeof hint === "object" && "kind" in hint) run(notifying(receive(hint)))
      }
    }

    const release = (project: OpenProject) =>
      Effect.suspend(() => {
        stopWaiting("cancelled")
        return dropLease(project)
      }).pipe(Effect.andThen(Effect.sync(() => {
        if (current === project) current = null
      })))

    const closeNow = Effect.gen(function*() {
      const project = current
      if (project === null) return
      stopWaiting("cancelled")
      if (project.owner) {
        if (!sameView(project.savedView, core.camera)) project.dirty.markMeta(now())
        const result = yield* saveNow
        if (result !== null && result.kind === "failed") return yield* Effect.fail(new StorageError({ reason: "unsaved", detail: result.reason }))
      }
      yield* release(project)
    })

    const close = lock.withPermits(1)(closeNow)

    const open = (projectId: ProjectId) =>
      lock.withPermits(1)(Effect.gen(function*() {
        yield* closeNow
        const lease = yield* acquireOwner(locks, projectId, scope)
        return yield* Effect.gen(function*() {
          const snapshot = yield* readSnapshot(db, projectId, Effect.sleep(300))
          if (snapshot.kind !== "snapshot") {
            yield* endLease(lease)
            return snapshot
          }
          const head = lease.state === "owner" ? yield* claim(snapshot.at) : snapshot.at
          yield* install(snapshot.project, snapshot.view)
          const opened = new OpenProject(head, lease, snapshot.locator, snapshot.view, "present")
          if (lease.state !== "owner") opened.base = baseFrom(head, snapshot.locator, snapshot.stored)
          else opened.dirty.markRepairs(snapshot.repairs)
          current = opened
          core.setMode(lease.state === "owner" ? "ready" : "read-only")
          return { kind: "opened", state: lease.state, repaired: snapshot.repaired } as const
        }).pipe(Effect.onError(() => endLease(lease)))
      }))

    const create = (project: LoadedProject) =>
      lock.withPermits(1)(Effect.gen(function*() {
        yield* closeNow
        const id = `p_${randomId()}`
        const head: HeadRecord = { project: id, incarnation: randomId(), epoch: 1, seq: 0, nextPage: 1, nextPayloadPage: 1 }
        const lease = yield* acquireOwner(locks, id, scope)
        if (lease.state !== "owner") return yield* endLease(lease).pipe(Effect.andThen(Effect.fail(new StorageError({ reason: "not-owner", detail: "another tab holds the lock" }))))
        return yield* Effect.gen(function*() {
          yield* install(project, null)
          const opened = new OpenProject(head, lease, new Locator(), null, "absent")
          current = opened
          core.setMode("ready")
          opened.dirty.markAll(core.document, now())
          const result = yield* writeOnce(opened)
          if (result.kind !== "saved") {
            return yield* Effect.fail(
              result.kind === "fenced"
                ? new StorageError({ reason: "fenced", detail: "another tab moved the head" })
                : new StorageError({ reason: "io", detail: result.reason })
            )
          }
          return id
        }).pipe(Effect.onError(() =>
          endLease(lease).pipe(Effect.andThen(Effect.sync(() => {
            if (current?.head.project !== id) return
            current = null
            core.setMode("read-only")
          })))
        ))
      }))

    const list = listProjects(db)

    const rename = (projectId: ProjectId, name: string) => lock.withPermits(1)(renameProject(db, projectId, name))

    const remove = (projectId: ProjectId) =>
      lock.withPermits(1)(Effect.gen(function*() {
        if (current !== null && current.head.project === projectId) yield* release(current)
        yield* deleteProject(db, projectId)
        post({ kind: "deleted", project: projectId })
      }))

    const freeze = lock.withPermits(1)(Effect.gen(function*() {
      const project = current
      if (project === null || !project.owner) return
      const flushed = yield* flushNow(project, false)
      if (flushed.kind === "saved" && current === project && project.owner) yield* becomeFollower(project, savedBase(project))
    }))

    const page = (event: PageEvent): Effect.Effect<void> => {
      if (closed) return Effect.void
      switch (event) {
        case "hidden":
        case "pagehide":
          return Effect.asVoid(flush)
        case "freeze":
          return freeze
        case "versionchange":
          return lock.withPermits(1)(Effect.gen(function*() {
            const project = current
            if (project !== null && project.owner) yield* flushNow(project, false)
            closed = true
            if (project !== null) yield* dropLease(project)
            current = null
            core.setMode("read-only")
            db.close()
          }))
        case "visible":
        case "focus":
        case "pageshow":
        case "resume":
          return follow(event)
      }
    }

    const tick = Effect.suspend(() => {
      const project = current
      if (project === null) return Effect.void
      const at = now()
      if (project.role === "follower") {
        if (at - polledAt < pollMs) return Effect.void
        polledAt = at
        return follow("timer")
      }
      if (!project.owner || saving) return Effect.void
      if (project.dirty.due(at) && !core.gestureActive()) return Effect.asVoid(save)
      if (!project.dirty.any && at - project.dirty.lastAt >= quietMs) return Effect.asVoid(maintain)
      return Effect.void
    })

    yield* tick.pipe(
      Effect.catchCause((cause) => Effect.logError("persistence tick failed", cause)),
      Effect.ensuring(Effect.sync(touch)),
      Effect.repeat(Schedule.spaced(tickMs)),
      Effect.forkScoped
    )

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        db.onversionchange = () => run(notifying(page("versionchange")))
      }),
      () =>
        Effect.sync(() => {
          db.onversionchange = null
        })
    )

    yield* watchPage((event) => run(notifying(page(event))))

    const client: PersistenceClient = {
      status,
      onStatus: (watcher) => {
        watchers.add(watcher)
        return () => {
          watchers.delete(watcher)
        }
      },
      create: (loaded) => notifying(create(loaded)),
      open: (id) => notifying(open(id)),
      close: notifying(close),
      save: notifying(save),
      flush: notifying(flush),
      maintain: notifying(maintain),
      follow: (trigger) => notifying(follow(trigger)),
      takeOver: notifying(takeOver),
      cancelTakeover: notifying(cancelTakeover),
      page: (event) => notifying(page(event)),
      list,
      remove: (id) => notifying(remove(id)),
      rename: (id, name) => notifying(rename(id, name)),
      putBlob: (bytes, type) => putBlob(db, bytes, type, wall()),
      getBlob: (hash) => getBlob(db, hash),
      collect: Effect.suspend(() => collectBlobs(db, core.liveAssets(), wall()))
    }
    return client
  })

export class Persistence extends Context.Service<Persistence, PersistenceClient>()("mappd/Persistence") {
  static readonly layerWith = (options: PersistenceOptions = {}) => Layer.effect(Persistence, makePersistence(options))
  static readonly layer = Persistence.layerWith()
}
