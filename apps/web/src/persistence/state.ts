import type { View } from "../domain/model.ts"
import { Effect, type Semaphore } from "effect"
import type { EngineCore } from "../engine/engine.ts"
import type { Locator } from "./format/locator.ts"
import type { HeadRecord, ProjectId } from "./format/records.ts"
import { baseFrom, type FollowBase } from "./follow.ts"
import { endLease, type Lease } from "./ownership.ts"
import type { StorageProblem } from "./reads.ts"
import { Dirty, type HeadRow, type SaveResult } from "./saves.ts"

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

export type Role = "owner" | "follower" | "taking-over" | "handing-off" | "removed"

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

export class OpenProject {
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

export type TakeoverStop = "cancelled" | "handoff-failed"

export interface TakeoverTicket {
  readonly project: OpenProject
  readonly requestId: string
  readonly abort: AbortController
  stop: TakeoverStop
}

export type FollowRun =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; again: boolean }

export const idle: FollowRun = { kind: "idle" }

export class TabState {
  current: OpenProject | null = null
  closed = false
  saving = false
  run: FollowRun = idle
  synced: "patch" | "reload" | null = null
  polledAt: number
  waiting: TakeoverTicket | null = null
  shown: PersistenceStatus | null = null

  constructor(polledAt: number) {
    this.polledAt = polledAt
  }
}

const sameTab = (a: TabStatus, b: TabStatus): boolean =>
  a.kind === b.kind && (a.kind !== "follower" || b.kind !== "follower" || (a.moved === b.moved && a.behind === b.behind))

export const sameStatus = (a: PersistenceStatus, b: PersistenceStatus): boolean =>
  a.project === b.project && sameTab(a.tab, b.tab) && a.updating === b.updating && a.synced === b.synced &&
  a.dirty === b.dirty && a.saving === b.saving && a.seq === b.seq && a.epoch === b.epoch && a.last === b.last

const tabOf = (project: OpenProject | null, closed: boolean): TabStatus => {
  if (closed) return { kind: "closed" }
  if (project === null) return { kind: "none" }
  return project.role === "follower"
    ? { kind: "follower", moved: project.moved, behind: project.behind }
    : { kind: project.role }
}

export const statusOf = (state: TabState): PersistenceStatus => ({
  project: state.current?.head.project ?? null,
  tab: tabOf(state.current, state.closed),
  updating: state.run.kind === "running",
  synced: state.synced,
  dirty: state.current?.dirty.any ?? false,
  saving: state.saving,
  seq: state.current?.head.seq ?? 0,
  epoch: state.current?.head.epoch ?? 0,
  last: state.current?.last ?? null
})

export interface Shared {
  readonly db: IDBDatabase
  readonly core: ProjectSink
  readonly state: TabState
  readonly lock: Semaphore.Semaphore
  readonly now: () => number
  readonly wall: () => number
  readonly sliceMs: number
  readonly post: (hint: Hint) => void
  readonly touch: () => void
}

export const headHint = (at: HeadRecord) => ({ project: at.project, incarnation: at.incarnation, epoch: at.epoch, seq: at.seq })

export const stopWaiting = (state: TabState, why: TakeoverStop) => {
  if (state.waiting === null) return
  state.waiting.stop = why
  state.waiting.abort.abort()
}

export const dropLease = (project: OpenProject) =>
  Effect.suspend(() => {
    const lease = project.lease
    project.lease = null
    return endLease(lease)
  })

export const becomeFollower = (shared: Shared, project: OpenProject, base: FollowBase | null) =>
  Effect.andThen(
    dropLease(project),
    Effect.sync(() => {
      project.role = "follower"
      project.moved = true
      project.base = base
      shared.core.endSession()
      shared.core.setMode("read-only")
    })
  )

export const savedBase = (shared: Shared, project: OpenProject) =>
  baseFrom(project.head, project.locator, shared.core.document.byId.values())

export const markRemoved = (shared: Shared, project: OpenProject) => {
  project.role = "removed"
  project.base = null
  shared.core.setMode("read-only")
}
