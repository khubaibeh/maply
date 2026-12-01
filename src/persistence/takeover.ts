import { Effect, Result, type Scope } from "effect"
import { baseFrom } from "./follow.ts"
import type { HeadRecord, ProjectId } from "./format/records.ts"
import { stores } from "./format/records.ts"
import { prepareLoad } from "./install.ts"
import { endLease, type Locks, waitForOwner } from "./ownership.ts"
import { readSnapshot, transact, transactWrite } from "./reads.ts"
import type { Flushed } from "./scheduler.ts"
import {
  becomeFollower,
  dropLease,
  type Hint,
  markRemoved,
  type OpenProject,
  savedBase,
  type Shared,
  stopWaiting,
  type TakeoverTicket
} from "./state.ts"

export type TakeoverResult =
  | { readonly kind: "granted" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly reason: TakeoverProblem }
  | { readonly kind: "declined" }

export const takeoverProblems = ["removed", "handoff-failed", "corrupt", "busy", "closed", "storage"] as const

export type TakeoverProblem = typeof takeoverProblems[number]

export const randomId = (): string => {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  let out = ""
  for (const byte of bytes) out += byte.toString(36).padStart(2, "0")
  return out
}

export const claim = (db: IDBDatabase, head: HeadRecord) =>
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

const readHead = (db: IDBDatabase, project: ProjectId) =>
  transact<HeadRecord | null>(db, [stores.heads], (tx, set) => {
    const request = tx.objectStore(stores.heads).get(project)
    request.onsuccess = () => set((request.result as HeadRecord | undefined) ?? null)
  })

export const makeTakeover = (
  shared: Shared,
  flushNow: (project: OpenProject | null, holding: boolean) => Effect.Effect<Flushed>,
  locks: Locks,
  scope: Scope.Scope
) => {
  const { db, core, state, lock, post, touch } = shared

  const yieldTo = (request: Extract<Hint, { kind: "takeover" }>) =>
    lock.withPermits(1)(Effect.gen(function*() {
      const project = state.current
      if (project === null || !project.owner || request.targetEpoch !== project.head.epoch) return
      project.role = "handing-off"
      touch()
      core.setMode("read-only")
      const flushed = yield* flushNow(project, true)
      if (state.current !== project) return
      if (flushed.kind === "failed") {
        if (project.role === "handing-off") {
          project.role = "owner"
          core.setMode("ready")
        }
        post({ kind: "handoff", project: request.project, requestId: request.requestId, result: "failed" })
        return
      }
      yield* becomeFollower(shared, project, savedBase(shared, project))
      post({ kind: "handoff", project: request.project, requestId: request.requestId, result: "released" })
    }))

  const takeOver: Effect.Effect<TakeoverResult> = Effect.gen(function*() {
    const project = state.current
    if (project === null || project.role !== "follower" || state.waiting !== null) return { kind: "declined" } as const
    const id = project.head.project
    const read = yield* Effect.result(readHead(db, id))
    if (Result.isFailure(read)) return { kind: "failed", reason: "storage" } as const
    const head = read.success
    if (head === null) {
      if (state.current === project) markRemoved(shared, project)
      return { kind: "failed", reason: "removed" } as const
    }
    if (state.current !== project || project.role !== "follower") return { kind: "declined" } as const
    const ticket: TakeoverTicket = { project, requestId: randomId(), abort: new AbortController(), stop: "cancelled" }
    state.waiting = ticket
    project.role = "taking-over"
    touch()
    post({ kind: "takeover", project: id, requestId: ticket.requestId, targetEpoch: head.epoch })
    const lease = yield* waitForOwner(locks, id, ticket.abort.signal, scope)
    if (state.waiting === ticket) state.waiting = null
    if (lease === null || state.current !== project) {
      yield* endLease(lease)
      if (state.current === project && project.role === "taking-over") project.role = "follower"
      return ticket.stop === "cancelled" ? { kind: "cancelled" } as const : { kind: "failed", reason: ticket.stop } as const
    }
    return yield* lock.withPermits(1)(Effect.gen(function*() {
      core.setMode("loading")
      const result = yield* Effect.result(Effect.gen(function*() {
        const snapshot = yield* readSnapshot(db, id, Effect.sleep(300))
        if (snapshot.kind !== "snapshot") return snapshot.kind
        const outcome = yield* prepareLoad(shared, snapshot.project, "fresh")
        if (outcome !== "installed") return outcome
        project.head = snapshot.at
        project.locator = snapshot.locator
        project.savedView = snapshot.view
        project.base = baseFrom(snapshot.at, snapshot.locator, snapshot.stored)
        project.head = yield* claim(db, snapshot.at)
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
        markRemoved(shared, project)
        return { kind: "failed", reason: "removed" } as const
      }
      project.role = "follower"
      core.setMode("read-only")
      return { kind: "failed", reason: outcome } as const
    }))
  })

  const cancelTakeover = Effect.sync(() => {
    stopWaiting(state, "cancelled")
  })

  return { yieldTo, takeOver, cancelTakeover }
}
