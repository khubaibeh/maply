import type { ChangeSet, Id, Point, Rect } from "../domain/model.ts"
import { Access, type EngineMode, Errors, type Need } from "./access.ts"
import {
  type Applied,
  CANCELLED,
  type Cancelled,
  type Command,
  type CommandContext,
  type EditError,
  type EditPlan,
  type Installed,
  INSTALLED,
  invalid,
  isEmpty,
  type Moved,
  MOVED,
  type PlanOutcome,
  reject,
  type Rejected,
  type Selected,
  SELECTED,
  type Started,
  type Unchanged,
  UNCHANGED
} from "./commands.ts"
import { type Direction, Document, type PrepareSource, type RemotePatch } from "./document.ts"
import { History, historyLimits, measure } from "./history.ts"
import { type BuiltIndex, type IndexInput, Indexes, type SnapIndex } from "./indexes.ts"
import { type Prepared, PreparedLoad } from "./prepare.ts"
import {
  type CellsRequest,
  type CellWindow,
  Projections,
  type Resources,
  type RowsRequest,
  type RowWindow,
  type SceneRead,
  type SliceRequest,
  type Slices,
  type SliceTopic
} from "./projections.ts"
import { animationFrames, type Commit, type FrameScheduler, Publisher, type SceneChange } from "./publisher.ts"
import {
  Camera,
  type GestureId,
  type Guide,
  type GestureIntent,
  type GestureSample,
  type Handle,
  type SelectIntent,
  type SelectionRef,
  Session,
  type View
} from "./session.ts"
import {
  gestureBounds,
  gestureCheck,
  circlesOnly,
  extendGuides,
  gestureOrigin,
  handleAt,
  needOf,
  planGesture,
  selectionFor,
  snapsFor
} from "./steps.ts"
import { Topic, type TopicMask } from "./topics.ts"

export interface EngineOptions {
  readonly schedule?: FrameScheduler
  readonly now?: () => number
  readonly report?: (error: unknown) => void
}

export type RunOutcome = Applied | Unchanged | Rejected
export type StartOutcome = Started | Rejected
export type MoveOutcome = Moved | Rejected
export type CancelOutcome = Cancelled | Rejected
export type SelectOutcome = Selected | Rejected
export type RemoteOutcome = Installed | Rejected

const clock = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now())

export class EngineCore {
  readonly access = new Access()
  readonly document = new Document()
  readonly indexes: Indexes
  readonly history = new History()
  readonly session = new Session()
  readonly camera = new Camera()
  readonly resources: Resources = { fontsReady: true, pendingImages: 0 }
  readonly projections: Projections
  readonly publisher: Publisher
  readonly sceneRead: SceneRead
  snapping = true
  private readonly report: (error: unknown) => void

  constructor(options: EngineOptions = {}) {
    const now = options.now ?? clock
    this.report = options.report ?? ((error) => console.error(error))
    this.indexes = new Indexes(this.document, now)
    this.projections = new Projections(
      this.document,
      this.indexes,
      this.session,
      this.camera,
      this.access,
      this.resources
    )
    this.publisher = new Publisher(
      options.schedule ?? animationFrames,
      (topics) => this.projections.invalidate(topics),
      this.report
    )
    const engine = this
    this.sceneRead = {
      document: this.document,
      get indexes() {
        return engine.indexes
      },
      session: this.session,
      camera: this.camera
    }
  }

  private context(): CommandContext {
    return { document: this.document, indexes: this.indexes, selection: this.session.selection }
  }

  private gate(need: Need): EditError | null {
    const denied = this.access.check(need)
    if (denied !== null) return denied
    if (this.access.phase !== "idle" || this.session.gesture !== null) return Errors.busy
    return null
  }

  private tokenBlock(id: GestureId): EditError | null {
    const gesture = this.session.gesture
    if (gesture === null || gesture.id !== id) return Errors.stale
    return this.access.check(needOf(gesture.intent))
  }

  private plan(need: Need, build: (context: CommandContext) => PlanOutcome): PlanOutcome {
    const revision = this.document.revision
    this.access.enter("planning")
    try {
      const outcome = build(this.context())
      if (outcome.kind !== "planned") return outcome
      const denied = this.access.check(need)
      if (denied !== null) return reject(denied)
      return this.document.revision === revision ? outcome : reject(Errors.stale)
    } catch (error) {
      this.report(error)
      return invalid(error instanceof Error ? error.message : String(error))
    } finally {
      this.access.leave()
    }
  }

  private verify(changeSet: ChangeSet): EditError | null {
    const transform = changeSet.transform
    if (transform !== undefined && transform.certified) {
      return transform.members.length === changeSet.elements.length ? null : { kind: "invalid", reason: "members" }
    }
    const byId = this.document.byId
    for (const change of changeSet.elements) {
      if (change.kind === "add") {
        if (byId.has(change.after.id)) return { kind: "invalid", reason: `duplicate ${change.after.id}` }
      } else if (byId.get(change.before.id) !== change.before) return Errors.stale
    }
    return null
  }

  private commitPlan(plan: EditPlan, selectionBefore: SelectionRef): RunOutcome {
    if (isEmpty(plan.changeSet)) {
      if (plan.selectionAfter !== undefined) this.changeSelection(plan.selectionAfter)
      return UNCHANGED
    }
    const failed = this.verify(plan.changeSet)
    if (failed !== null) return reject(failed)
    const measured = measure(plan.changeSet)
    if (measured.largestPayload > historyLimits.payload) {
      return invalid(`payload of ${measured.largestPayload} bytes is over the ${historyLimits.payload} byte limit`)
    }
    let invalidated = this.apply(plan.changeSet, "forward")
    if (plan.selectionAfter !== undefined) invalidated |= this.session.replace(this.resolve(plan.selectionAfter))
    this.history.record({
      label: plan.changeSet.label,
      changeSet: plan.changeSet,
      selectionBefore,
      selectionAfter: this.session.selection,
      coalesce: plan.coalesce ?? null
    }, measured)
    const commit = this.publish(plan.changeSet, "forward", invalidated)
    return { kind: "applied", commit }
  }

  private apply(changeSet: ChangeSet, direction: Direction): TopicMask {
    this.document.apply(changeSet, direction)
    return this.indexes.apply(changeSet, direction) |
      this.session.reconcile(changeSet, direction, this.indexes.slotOf)
  }

  private publish(changeSet: ChangeSet, direction: Direction, invalidated: TopicMask): Commit {
    const commit: Commit = {
      generation: this.document.generation,
      revision: this.document.revision,
      changeSet,
      direction,
      selection: this.session.selection,
      invalidated
    }
    this.access.enter("dispatching")
    try {
      this.publisher.commit(commit)
    } finally {
      this.access.leave()
    }
    return commit
  }

  private resolve(intent: SelectIntent): SelectionRef {
    return selectionFor(intent, {
      document: this.document,
      indexes: this.indexes,
      selection: this.session.selection,
      anchor: this.session.anchor,
      rows: this.projections
    })
  }

  private changeSelection(intent: SelectIntent): void {
    const anchor = this.session.anchor
    this.publisher.mark(this.session.replace(this.resolve(intent)))
    if (intent.kind === "range" && anchor !== null) this.session.anchor = anchor
  }

  run(command: Command): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const planned = this.plan("edit", command)
    if (planned.kind !== "planned") return planned
    return this.commitPlan(planned.plan, this.session.selection)
  }

  undo(): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const entry = this.history.takeUndo()
    if (entry === undefined) return UNCHANGED
    const invalidated = this.apply(entry.changeSet, "backward") | this.session.replace(entry.selectionBefore)
    this.history.putRedo(entry)
    const commit = this.publish(entry.changeSet, "backward", invalidated)
    return { kind: "applied", commit }
  }

  redo(): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const entry = this.history.takeRedo()
    if (entry === undefined) return UNCHANGED
    const invalidated = this.apply(entry.changeSet, "forward") | this.session.replace(entry.selectionAfter)
    this.history.putUndo(entry)
    const commit = this.publish(entry.changeSet, "forward", invalidated)
    return { kind: "applied", commit }
  }

  startGesture(intent: GestureIntent): StartOutcome {
    const denied = this.gate(needOf(intent))
    if (denied !== null) return reject(denied)
    const context = this.context()
    const failed = gestureCheck(intent, context)
    if (failed !== null) return reject(failed)
    const snap = this.snapping && snapsFor(intent) ? this.indexes.snapTargets(this.session.selection) : null
    const box = intent.kind === "move" || intent.kind === "resize" ? this.projections.get("selection").box : null
    const gesture = this.session.start(intent, this.document.revision, {
      document: this.document,
      bounds: gestureBounds(intent, context, box),
      origin: gestureOrigin(intent, context),
      snap,
      zoom: this.camera.zoom,
      uniform: intent.kind === "resize" && circlesOnly(this.session.selection, this.document.byId),
      snapping: this.snapping
    })
    this.publisher.mark(Topic.gesture)
    return { kind: "started", id: gesture.id }
  }

  moveGesture(id: GestureId, sample: GestureSample): MoveOutcome {
    const denied = this.tokenBlock(id)
    if (denied !== null) return reject(denied)
    this.session.preview(sample)
    const gesture = this.session.gesture
    if (gesture !== null && gesture.guides.length > 0) {
      ;(gesture as { guides: ReadonlyArray<Guide> }).guides = extendGuides(
        gesture.guides,
        this.document.canvas,
        this.camera.zoom,
        gesture.selection.membership,
        (rect, into) => this.indexes.search(rect, into),
        this.document.byId
      )
    }
    this.publisher.mark(Topic.gesture)
    return MOVED
  }

  commitGesture(id: GestureId, sample?: GestureSample): RunOutcome {
    const denied = this.tokenBlock(id)
    if (denied !== null) return reject(denied)
    if (sample !== undefined) this.session.preview(sample)
    const gesture = this.session.end()
    this.publisher.mark(Topic.gesture)
    if (gesture === null) return UNCHANGED
    const planned = this.plan(needOf(gesture.intent), (context) => planGesture(gesture, context))
    if (planned.kind !== "planned") return planned
    return this.commitPlan(planned.plan, gesture.selection)
  }

  cancelGesture(id: GestureId): CancelOutcome {
    const denied = this.tokenBlock(id)
    if (denied !== null) return reject(denied)
    this.session.end()
    this.publisher.mark(Topic.gesture)
    return CANCELLED
  }

  select(intent: SelectIntent): SelectOutcome {
    const denied = this.gate("select")
    if (denied !== null) return reject(denied)
    this.changeSelection(intent)
    return SELECTED
  }

  setCropTarget(id: Id | null): void {
    if (this.access.check("select") !== null) return
    this.publisher.mark(this.session.setCropTarget(id))
  }

  hover(id: Id | null): void {
    if (this.access.check("point") !== null) return
    this.publisher.mark(this.session.hover(id))
  }

  moveCamera(view: View): void {
    if (this.access.check("read") !== null) return
    this.publisher.mark(this.camera.set(view))
  }

  pickAt(point: Point, tolerance: number): Id | null {
    if (this.access.check("point") !== null) return null
    return this.indexes.pick(point, tolerance)
  }

  pickHandle(point: Point): Handle | null {
    if (this.access.check("point") !== null) return null
    return handleAt(this.projections.get("selection"), this.camera.zoom, point)
  }

  queryRect(rect: Rect, into: Array<Id>, limit?: number): number {
    return this.indexes.search(rect, into, limit)
  }

  slice<T extends SliceTopic>(request: SliceRequest<T>): Slices[T] | null {
    if (this.access.mode === "closed" || request.generation !== this.document.generation) return null
    return this.projections.get(request.topic)
  }

  rows(request: RowsRequest): RowWindow | null {
    if (this.access.mode === "closed" || request.generation !== this.document.generation) return null
    return this.projections.rows(request)
  }

  cells(request: CellsRequest): CellWindow | null {
    if (this.access.mode === "closed" || request.generation !== this.document.generation) return null
    return this.projections.cells(request)
  }

  view(): Slices {
    return this.projections.view()
  }

  scene(): SceneRead {
    return this.sceneRead
  }

  attachStage(wake?: () => void): () => void {
    return this.publisher.attachDriver(wake)
  }

  flush(): void {
    this.publisher.flush()
  }

  onCommit(listener: (commit: Commit) => void): () => void {
    return this.publisher.onCommit(listener)
  }

  onFrame(topics: TopicMask, listener: (changed: TopicMask) => void): () => void {
    return this.publisher.onFrame(topics, listener)
  }

  onScene(listener: (change: SceneChange) => void): () => void {
    return this.publisher.onScene(listener)
  }

  installIndex(built: BuiltIndex): "installed" | "over-cap" | "stale" {
    return this.indexes.install(built)
  }

  indexDue(): boolean {
    return this.indexes.indexDue()
  }

  indexInput(): IndexInput {
    return this.indexes.input()
  }

  replayIndex(budgetMs: number): boolean {
    return this.indexes.replay(budgetMs)
  }

  installSnap(snap: SnapIndex): boolean {
    return this.indexes.installSnap(snap)
  }

  setSnap(on: boolean): void {
    if (this.snapping === on) return
    this.snapping = on
    this.publisher.mark(Topic.access)
  }

  setResources(resources: Partial<Resources>): void {
    Object.assign(this.resources, resources)
    this.publisher.mark(Topic.resources)
  }

  prepare(source: PrepareSource, keep: "session" | "fresh"): Prepared {
    return new PreparedLoad(source, this.document, keep === "session" ? this.session.keep() : null)
  }

  install(prepared: Prepared): number | Rejected | null {
    if (this.access.mode === "closed") return null
    if (!prepared.done || this.access.phase !== "idle" || this.session.gesture !== null) return reject(Errors.busy)
    if (prepared.kept !== null && prepared.kept.selection.revision !== this.session.selection.revision) {
      return reject(Errors.stale)
    }
    if (
      prepared.source === "patch" &&
      (prepared.baseRevision !== this.document.revision || prepared.baseGeneration !== this.document.generation)
    ) return reject(Errors.stale)
    if (!(prepared instanceof PreparedLoad)) return reject({ kind: "invalid", reason: "foreign prepare" })
    const result = prepared.result()
    this.document.swap(result.content)
    this.indexes.swap(result.core, { ...result.index, generation: this.document.generation })
    this.history.clear()
    this.session.reset()
    if (prepared.kept !== null) this.session.restore(prepared.kept, this.document, this.indexes.slotOf)
    this.publisher.reset(this.document.generation)
    return this.document.generation
  }

  applyRemote(expectedGeneration: number, patch: RemotePatch): RemoteOutcome {
    if (this.access.mode !== "read-only" && this.access.mode !== "loading") return reject(Errors.owner)
    if (this.access.phase !== "idle" || this.session.gesture !== null) return reject(Errors.busy)
    if (this.document.generation !== expectedGeneration) return reject(Errors.stale)
    const changeSet = this.document.changesFrom(patch)
    this.publisher.mark(this.apply(changeSet, "forward"))
    this.publisher.remote(this.document.revision, changeSet)
    return INSTALLED
  }

  endSession(): void {
    this.history.clear()
  }

  setMode(mode: EngineMode): void {
    this.access.set(mode)
    const gesture = this.session.gesture
    if (gesture !== null && this.access.check(needOf(gesture.intent)) !== null) {
      this.session.end()
      this.publisher.mark(Topic.gesture)
    }
    this.publisher.mark(Topic.access)
  }

  close(): void {
    this.access.close()
    this.session.end()
    this.history.clear()
    this.publisher.close()
  }
}

const bind = <K extends keyof EngineCore>(core: EngineCore, keys: ReadonlyArray<K>): Pick<EngineCore, K> => {
  const out = {} as Record<K, unknown>
  for (const key of keys) {
    const value = core[key]
    out[key] = typeof value === "function" ? (value as (...args: Array<unknown>) => unknown).bind(core) : value
  }
  return out as Pick<EngineCore, K>
}

export const engineKeys = [
  "run",
  "undo",
  "redo",
  "startGesture",
  "moveGesture",
  "commitGesture",
  "cancelGesture",
  "select",
  "setCropTarget",
  "hover",
  "moveCamera",
  "pickAt",
  "pickHandle",
  "queryRect",
  "slice",
  "rows",
  "cells",
  "view",
  "scene",
  "attachStage",
  "flush",
  "onCommit",
  "onFrame",
  "onScene",
  "installIndex",
  "indexDue",
  "indexInput",
  "replayIndex",
  "installSnap",
  "setSnap",
  "setResources"
] as const

export const controllerKeys = [
  "prepare",
  "install",
  "applyRemote",
  "endSession",
  "setMode",
  "close"
] as const

export type EngineClient = Pick<EngineCore, (typeof engineKeys)[number]>

export type EngineControllerClient = Pick<EngineCore, (typeof controllerKeys)[number]>

export const engineClient = (core: EngineCore): EngineClient => bind(core, engineKeys)

export const controllerClient = (core: EngineCore): EngineControllerClient => bind(core, controllerKeys)
