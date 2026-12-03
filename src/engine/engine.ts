import { confine, limitsFor } from "../domain/bounds.ts"
import { shapeRect } from "../domain/geometry.ts"
import { centreOf, quarterTurn, turnable } from "../domain/rotation.ts"
import { type ChangeSet, type Element, type Id, type PathElement, type Point, type Rect, touchCount, type View } from "../domain/model.ts"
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
  type PointsPlan,
  reject,
  type Rejected,
  type Selected,
  SELECTED,
  type Started,
  type Unchanged,
  UNCHANGED
} from "./commands.ts"
import { type Direction, Document, type DocumentRead, type PrepareSource, type RemotePatch } from "./document.ts"
import { History, historyLimits, type HistoryRead, measure } from "./history.ts"
import { type BuiltIndex, type IndexInput, Indexes, type IndexesRead, type SnapIndex } from "./indexes/indexes.ts"
import { type Binding, type GridQuery, gridProblem, plainGrid } from "./gridView.ts"
import { emptyPlan, FreeKeys, freeKeysIn, type KeyPlan, planKeys, rankKeys } from "./keyAssign.ts"
import { assignNames, suggestName } from "./nameEdits.ts"
import { type Prepared, PreparedLoad } from "./prepare.ts"
import {
  type GridRowsAt,
  type GridState,
  type GridWindow,
  Projections,
  type ProjectionsRead,
  type Resources,
  type RowsRequest,
  type RowWindow,
  type SceneRead,
  type SliceRequest,
  type Slices,
  type SliceTopic
} from "./projections.ts"
import {
  fieldEdit,
  fitCandidate,
  marksAfter,
  nudgePoints,
  pointAction,
  pointBaseline,
  type PointCommandOut,
  type PointEditName,
  type PointField,
  type PointEditor,
  type PointFlags,
  type PointKeep,
  type PointPart,
  type PointSelect,
  selectMarks
} from "./points.ts"
import { animationFrames, type Commit, type FrameScheduler, Publisher, type SceneChange } from "./publisher.ts"
import {
  Camera,
  type GestureId,
  type GestureIntent,
  type GestureSample,
  type Handle,
  resizeBox,
  type SelectIntent,
  type SelectionRef,
  Session,
  type OwnStart,
  type SessionRead,
  type TurnStart
} from "./session.ts"
import {
  gestureCheck,
  keepsRatio,
  extendGuides,
  handleAt,
  needOf,
  planGesture,
  planPoints,
  pointIntent,
  selectionFor,
  snapsFor,
  turnAt,
  turnHandle
} from "./steps.ts"
import { Topic, type TopicMask } from "./topics.ts"

export const assignLabel = "Assign keys"

const anchorOf = (element: Element): Point => element.type === "circle" ? { x: element.cx, y: element.cy } : { x: element.x, y: element.y }

export interface EngineOptions {
  readonly schedule?: FrameScheduler
  readonly now: () => number
  readonly ids: () => Id
  readonly report?: (error: unknown) => void
}

export type RunOutcome = Applied | Unchanged | Rejected
export type StartOutcome = Started | Rejected
export type MoveOutcome = Moved | Rejected
export type CancelOutcome = Cancelled | Rejected
export type SelectOutcome = Selected | Rejected
export type RemoteOutcome = Installed | Rejected
export type EnterOutcome = { readonly kind: "entered" } | Rejected

export interface KeySource {
  readonly order: "view" | "grid"
  readonly start: number
}

export type PointCommand = (editor: PointEditor) => PointCommandOut


export class EngineCore {
  readonly #access = new Access()
  readonly #document = new Document()
  readonly #indexes: Indexes
  readonly #history = new History((move) => this.#indexes.heldBytes(move))
  readonly #session = new Session()
  readonly #camera = new Camera()
  readonly #resources: Resources = { fontsReady: true, pendingImages: 0 }
  readonly #grid: GridState = { problem: null }
  readonly #projections: Projections
  readonly #publisher: Publisher
  readonly #sceneRead: SceneRead
  #snapping = true
  #turned: { readonly selection: number; readonly revision: number; readonly pivot: Point; readonly sum: number } | null = null
  readonly #freeKeys = new FreeKeys()
  #namesQuery: GridQuery = plainGrid
  #keySource: KeySource | null = null
  #keyRevision = 0
  #keyPlan: { readonly key: string; readonly plan: KeyPlan } | null = null
  private readonly report: (error: unknown) => void
  private readonly now: () => number
  private readonly ids: () => Id

  constructor(options: EngineOptions) {
    const now = options.now
    this.now = now
    this.ids = options.ids
    this.report = options.report ?? ((error) => console.error(error))
    this.#indexes = new Indexes(this.#document, now)
    this.#projections = new Projections(
      this.#document,
      this.#indexes,
      this.#session,
      this.#camera,
      this.#access,
      this.#resources,
      this.#grid
    )
    this.#publisher = new Publisher(
      options.schedule ?? animationFrames,
      (topics) => this.#projections.invalidate(topics),
      this.report
    )
    this.#sceneRead = {
      document: this.#document,
      indexes: this.#indexes,
      session: this.#session,
      camera: this.#camera
    }
  }

  get document(): DocumentRead {
    return this.#document
  }

  get session(): SessionRead {
    return this.#session
  }

  get camera(): View {
    return this.#camera
  }

  get indexes(): IndexesRead {
    return this.#indexes
  }

  get projections(): ProjectionsRead {
    return this.#projections
  }

  mode(): EngineMode {
    return this.#access.mode
  }

  snapOn(): boolean {
    return this.#snapping
  }

  get history(): HistoryRead {
    return this.#history
  }

  documentAssets(): Array<string> {
    return Array.from(this.#indexes.docAssetRefs.keys())
  }

  liveAssets(): Set<string> {
    const live = new Set<string>(this.#indexes.docAssetRefs.keys())
    for (const asset of this.#history.pins.keys()) live.add(asset)
    return live
  }

  gestureActive(): boolean {
    return this.#session.gesture !== null
  }

  framesPending(): boolean {
    return this.#publisher.pending !== 0
  }

  private context(): CommandContext {
    return { document: this.#document, indexes: this.#indexes, selection: this.#session.selection, newId: this.ids }
  }

  private gate(need: Need): EditError | null {
    const denied = this.#access.check(need)
    if (denied !== null) return denied
    this.settle()
    if (this.#access.phase !== "idle" || this.#session.gesture !== null) return Errors.busy
    return null
  }

  private tokenBlock(id: GestureId): EditError | null {
    const gesture = this.#session.gesture
    if (gesture === null || gesture.id !== id) return Errors.stale
    return this.#access.check(needOf(gesture.intent))
  }

  private plan(need: Need, build: (context: CommandContext) => PlanOutcome): PlanOutcome {
    const revision = this.#document.revision
    this.#access.enter("planning")
    try {
      const outcome = build(this.context())
      if (outcome.kind !== "planned") return outcome
      const denied = this.#access.check(need)
      if (denied !== null) return reject(denied)
      return this.#document.revision === revision ? outcome : reject(Errors.stale)
    } catch (error) {
      this.report(error)
      return invalid({ kind: "defect" })
    } finally {
      this.#access.leave()
    }
  }

  private verify(changeSet: ChangeSet): EditError | null {
    const transform = changeSet.transform
    if (transform !== undefined && transform.certified) {
      return transform.members.length === touchCount(changeSet) ? null : { kind: "invalid", reason: { kind: "members" } }
    }
    const byId = this.#document.byId
    for (const change of changeSet.elements) {
      if (change.kind === "add") {
        if (byId.has(change.after.id)) return { kind: "invalid", reason: { kind: "duplicate", id: change.after.id } }
      } else if (byId.get(change.before.id) !== change.before) return Errors.stale
    }
    return null
  }

  private commitPlan(input: EditPlan, selectionBefore: SelectionRef): RunOutcome {
    const changeSet = confine(input.changeSet, this.#document.canvas)
    const plan = changeSet === input.changeSet ? input : { ...input, changeSet }
    if (isEmpty(plan.changeSet)) {
      if (plan.selectionAfter !== undefined) this.changeSelection(plan.selectionAfter)
      if (plan.points !== undefined) this.applyPoints(plan.points)
      return UNCHANGED
    }
    const failed = this.verify(plan.changeSet)
    if (failed !== null) return reject(failed)
    const measured = measure(plan.changeSet)
    if (measured.largestPayload > historyLimits.payload) {
      return invalid({ kind: "payload", bytes: measured.largestPayload })
    }
    const pointsBefore = this.#session.points.keep()
    let invalidated = this.apply(plan.changeSet, "forward")
    if (plan.selectionAfter !== undefined) invalidated |= this.#session.replace(this.resolve(plan.selectionAfter))
    if (plan.points !== undefined) this.applyPoints(plan.points)
    else this.syncPoints()
    this.#history.record({
      label: plan.changeSet.label,
      changeSet: plan.changeSet,
      selectionBefore,
      selectionAfter: this.#session.selection,
      coalesce: plan.coalesce ?? null,
      pointsBefore,
      pointsAfter: this.#session.points.keep()
    }, measured)
    const commit = this.publish(plan.changeSet, "forward", invalidated)
    return { kind: "applied", commit }
  }

  private apply(changeSet: ChangeSet, direction: Direction): TopicMask {
    this.#document.apply(changeSet, direction)
    return this.#indexes.apply(changeSet, direction) |
      this.#session.reconcile(changeSet, direction, this.#indexes.slotOf)
  }

  private publish(changeSet: ChangeSet, direction: Direction, invalidated: TopicMask): Commit {
    const commit: Commit = {
      generation: this.#document.generation,
      revision: this.#document.revision,
      changeSet,
      direction,
      selection: this.#session.selection,
      invalidated
    }
    this.#access.enter("dispatching")
    try {
      this.#publisher.commit(commit)
    } finally {
      this.#access.leave()
    }
    return commit
  }

  private resolve(intent: SelectIntent): SelectionRef {
    return selectionFor(intent, {
      document: this.#document,
      indexes: this.#indexes,
      selection: this.#session.selection,
      newId: this.ids,
      anchor: this.#session.anchor,
      rows: this.#projections
    })
  }

  private changeSelection(intent: SelectIntent): void {
    const anchor = this.#session.anchor
    this.#publisher.mark(this.#session.replace(this.resolve(intent)))
    if (intent.kind === "range" && anchor !== null) this.#session.keepAnchor(anchor)
    this.syncPoints()
  }

  private pointTarget(): PathElement | null {
    const editor = this.#session.points
    if (editor.target === null) return null
    const element = this.#document.byId.get(editor.target)
    if (element === undefined || element.type !== "path" || !element.visible || element.locked) return null
    if (this.#access.mode !== "ready") return null
    const selection = this.#session.selection
    if (selection.size !== 1 || selection.primary !== editor.target) return null
    return element
  }

  private leavePoints(): void {
    const gesture = this.#session.gesture
    if (gesture !== null && pointIntent(gesture.intent)) {
      this.#session.end()
      this.#publisher.mark(Topic.gesture)
    }
    if (this.#session.points.end()) this.#publisher.mark(Topic.points | Topic.gesture)
  }

  private syncPoints(): void {
    const editor = this.#session.points
    if (editor.target === null) return
    const element = this.pointTarget()
    if (element === null) {
      this.leavePoints()
      return
    }
    if (element !== editor.element) {
      editor.bind(element)
      this.#publisher.mark(Topic.points)
    }
  }

  private applyPoints(plan: PointsPlan): void {
    if (plan.exit === true) {
      this.leavePoints()
      return
    }
    const editor = this.#session.points
    const element = this.pointTarget()
    if (element === null) {
      this.leavePoints()
      return
    }
    if (plan.topology === true) editor.bumpLineage()
    editor.bind(element, plan.marks ?? null)
    if (plan.select !== undefined) editor.setMarks(selectMarks(editor, plan.select))
    this.#publisher.mark(Topic.points)
  }

  private restorePoints(keep: PointKeep | null | undefined): void {
    const editor = this.#session.points
    const element = this.pointTarget()
    if (element === null) {
      this.leavePoints()
      return
    }
    if (keep !== undefined && keep !== null && editor.matches(keep, element)) editor.bind(element, keep.marks)
    else if (element !== editor.element) editor.bind(element)
    this.#publisher.mark(Topic.points)
  }

  run(command: Command): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const planned = this.plan("edit", command)
    if (planned.kind !== "planned") return planned
    return this.commitPlan(planned.plan, this.#session.selection)
  }

  undo(): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const entry = this.#history.takeUndo()
    if (entry === undefined) return UNCHANGED
    const invalidated = this.apply(entry.changeSet, "backward") | this.#session.replace(entry.selectionBefore)
    if (this.#session.points.target !== null) this.restorePoints(entry.pointsBefore)
    this.#history.putRedo(entry)
    const commit = this.publish(entry.changeSet, "backward", invalidated)
    return { kind: "applied", commit }
  }

  redo(): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const entry = this.#history.takeRedo()
    if (entry === undefined) return UNCHANGED
    const invalidated = this.apply(entry.changeSet, "forward") | this.#session.replace(entry.selectionAfter)
    if (this.#session.points.target !== null) this.restorePoints(entry.pointsAfter)
    this.#history.putUndo(entry)
    const commit = this.publish(entry.changeSet, "forward", invalidated)
    return { kind: "applied", commit }
  }

  startGesture(intent: GestureIntent): StartOutcome {
    const denied = this.gate(needOf(intent))
    if (denied !== null) return reject(denied)
    const context = this.context()
    const failed = gestureCheck(intent, context)
    if (failed !== null) return reject(failed)
    const snap = this.#snapping && snapsFor(intent) ? this.#indexes.snapTargets(this.#session.selection) : null
    if (pointIntent(intent)) {
      this.syncPoints()
      const editor = this.#session.points
      if (!editor.active) return invalid({ kind: "edit", problem: "not-editing" })
      let baseline = null
      if (intent.kind !== "point-marquee") {
        const built = pointBaseline(editor, intent, {
          index: snap,
          canvas: this.#document.canvas,
          zoom: this.#camera.zoom,
          snapping: this.#snapping
        }, (box, handle, at, sample, snapper) =>
          resizeBox(box, handle, at, sample, false, snapper, false))
        if (typeof built === "string") return invalid({ kind: "edit", problem: built })
        baseline = built
      }
      const gesture = this.#session.start(intent, this.#document.revision, {
        document: this.#document,
        bounds: null,
        snap,
        zoom: this.#camera.zoom,
        snapping: this.#snapping,
        points: baseline
      })
      this.#publisher.mark(Topic.gesture | Topic.points)
      return { kind: "started", id: gesture.id }
    }
    const box = intent.kind === "move" || intent.kind === "resize" || intent.kind === "rotate" ? this.#projections.get("selection").box : null
    const turn = intent.kind === "rotate" ? this.turnStart() : null
    if (intent.kind === "rotate" && turn === null) return invalid({ kind: "no-turn" })
    const own = intent.kind === "resize" ? this.ownStart(box) : null
    const sized = own !== null && own.quarter && intent.kind === "resize" ? { ...intent, handle: turnHandle(intent.handle, own.angle) } : intent
    const only = own === null ? undefined : this.#document.byId.get(this.#session.selection.ids[0]!)
    const gesture = this.#session.start(sized, this.#document.revision, {
      document: this.#document,
      bounds: box,
      snap: own !== null && !own.quarter ? null : snap,
      zoom: this.#camera.zoom,
      uniform: intent.kind === "resize" &&
        (own !== null && !own.quarter ? only?.type === "image" : keepsRatio(this.#session.selection, this.#document.byId)),
      snapping: this.#snapping,
      turn,
      own
    })
    this.#publisher.mark(Topic.gesture)
    return { kind: "started", id: gesture.id }
  }

  moveGesture(id: GestureId, sample: GestureSample): MoveOutcome {
    const denied = this.tokenBlock(id)
    if (denied !== null) return reject(denied)
    this.#session.preview(sample)
    const gesture = this.#session.gesture
    if (gesture !== null && gesture.points === null && gesture.intent.kind !== "point-marquee" && gesture.guides.length > 0) {
      this.#session.setGuides(extendGuides(
        gesture.guides,
        this.#document.canvas,
        this.#camera.zoom,
        gesture.selection.membership,
        (rect, into) => this.#indexes.search(rect, into),
        this.#document.byId
      ))
    }
    this.#publisher.mark(Topic.gesture)
    return MOVED
  }

  commitGesture(id: GestureId, sample?: GestureSample): RunOutcome {
    const denied = this.tokenBlock(id)
    if (denied !== null) return reject(denied)
    if (sample !== undefined) this.#session.preview(sample)
    const gesture = this.#session.end()
    this.#publisher.mark(Topic.gesture | (gesture !== null && pointIntent(gesture.intent) ? Topic.points : 0))
    if (gesture === null) return UNCHANGED
    const planned = this.plan(needOf(gesture.intent), (context) => planGesture(gesture, context))
    if (planned.kind !== "planned") return planned
    const outcome = this.commitPlan(planned.plan, gesture.selection)
    const turn = gesture.preview.kind === "transform" ? gesture.preview.turn : undefined
    if (outcome.kind === "applied" && turn !== undefined && gesture.turn !== null) this.keepTurn(planned.plan.changeSet, gesture.turn, turn.to)
    return outcome
  }

  private ownStart(box: Rect | null): OwnStart | null {
    const frame = this.#projections.get("selection").frame
    if (frame === null || box === null) return null
    return { box: frame.box, angle: frame.angle, quarter: quarterTurn(frame.angle), limits: limitsFor(this.#document.canvas, box) }
  }

  private turnStart(): TurnStart | null {
    const slice = this.#projections.get("selection")
    const box = slice.box
    if (box === null) return null
    if (slice.frame !== null) return { pivot: centreOf(slice.frame.box), base: slice.frame.angle, frame: slice.frame }
    const selection = this.#session.selection
    const only = selection.size === 1 && selection.primary !== null ? this.#document.byId.get(selection.primary) : undefined
    const frame = { box, angle: 0 }
    if (only !== undefined && turnable(only)) return { pivot: centreOf(box), base: 0, frame }
    const kept = this.#turned
    if (kept !== null && kept.selection === selection.revision && kept.revision === this.#document.revision) {
      return { pivot: kept.pivot, base: kept.sum, frame }
    }
    return { pivot: centreOf(box), base: 0, frame }
  }

  private keepTurn(changeSet: ChangeSet, start: TurnStart, sum: number): void {
    const first = changeSet.elements[0]
    const now = first === undefined || first.kind !== "update" ? undefined : this.#document.byId.get(first.after.id)
    let dx = 0
    let dy = 0
    if (first !== undefined && first.kind === "update" && now !== undefined) {
      const want = anchorOf(first.after)
      const got = anchorOf(now)
      dx = got.x - want.x
      dy = got.y - want.y
    }
    this.#turned = {
      selection: this.#session.selection.revision,
      revision: this.#document.revision,
      pivot: { x: start.pivot.x + dx, y: start.pivot.y + dy },
      sum
    }
  }

  cancelGesture(id: GestureId): CancelOutcome {
    const denied = this.tokenBlock(id)
    if (denied !== null) return reject(denied)
    const ended = this.#session.end()
    this.#publisher.mark(Topic.gesture | (ended !== null && pointIntent(ended.intent) ? Topic.points : 0))
    return CANCELLED
  }

  enterPoints(id: Id): EnterOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    const element = this.#document.byId.get(id)
    if (element === undefined || element.type !== "path") return invalid({ kind: "edit", problem: "not-path" })
    if (element.locked) return reject({ kind: "locked", ids: [id] })
    if (!element.visible) return invalid({ kind: "edit", problem: "hidden" })
    const editor = this.#session.points
    if (editor.target !== null && editor.target !== id) this.leavePoints()
    const selection = this.#session.selection
    if (selection.size !== 1 || selection.primary !== id) this.changeSelection({ kind: "set", ids: [id] })
    if (editor.target !== id) editor.begin(element)
    this.#publisher.mark(Topic.points | Topic.gesture)
    return { kind: "entered" }
  }

  exitPoints(): void {
    this.leavePoints()
  }

  selectPoints(intent: PointSelect): SelectOutcome {
    const denied = this.gate("select")
    if (denied !== null) return reject(denied)
    this.syncPoints()
    const editor = this.#session.points
    if (!editor.active) return invalid({ kind: "edit", problem: "not-editing" })
    if (editor.setMarks(selectMarks(editor, intent))) this.#publisher.mark(Topic.points)
    return SELECTED
  }

  hoverPart(part: PointPart | null): void {
    const editor = this.#session.points
    if (!editor.active) return
    if (editor.setHover(part)) this.#publisher.mark(Topic.points)
  }

  setPointFlags(flags: PointFlags): void {
    const editor = this.#session.points
    if (!editor.active) return
    editor.setFlags(flags)
    this.#publisher.mark(Topic.points)
  }

  runPoints(command: PointCommand): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    this.syncPoints()
    const editor = this.#session.points
    const element = editor.element
    if (!editor.active || element === null) return invalid({ kind: "edit", problem: "not-editing" })
    const out = command(editor)
    if (out.result.kind === "rejected") return invalid({ kind: "edit", problem: out.result.problem })
    if (out.result.kind === "unchanged") return UNCHANGED
    const changed = out.result
    const after = out.marks ?? marksAfter(editor.marks, changed)
    editor.clearFit()
    return this.run((context) => planPoints(context, element, changed, out.label, after, out.coalesce))
  }

  pointAction(name: PointEditName): RunOutcome {
    return this.runPoints((editor) => pointAction(editor, name))
  }

  nudgePoints(dx: number, dy: number): RunOutcome {
    return this.runPoints((editor) => nudgePoints(editor, dx, dy, this.pointLimits(editor.element)))
  }

  setPointField(field: PointField): RunOutcome {
    return this.runPoints((editor) => fieldEdit(editor, field, this.pointLimits(editor.element)))
  }

  private pointLimits(element: PathElement | null): Rect | null {
    return element === null ? null : limitsFor(this.#document.canvas, shapeRect(element))
  }

  openFit(): RunOutcome {
    const denied = this.gate("edit")
    if (denied !== null) return reject(denied)
    this.syncPoints()
    const editor = this.#session.points
    if (!editor.active || editor.element === null) return invalid({ kind: "edit", problem: "not-editing" })
    const { result, marks } = fitCandidate(editor)
    if (result.kind === "rejected") return invalid({ kind: "edit", problem: result.problem })
    if (result.kind === "unchanged") return UNCHANGED
    editor.openFit({ element: editor.element, result, marks })
    this.#publisher.mark(Topic.points)
    return UNCHANGED
  }

  applyFit(): RunOutcome {
    const editor = this.#session.points
    const fit = editor.fit
    if (fit === null) return UNCHANGED
    editor.clearFit()
    this.#publisher.mark(Topic.points)
    if (editor.element !== fit.element) return reject(Errors.stale)
    return this.runPoints(() => ({ result: fit.result, label: "Delete and fit", marks: fit.marks }))
  }

  cancelFit(): boolean {
    if (!this.#session.points.clearFit()) return false
    this.#publisher.mark(Topic.points)
    return true
  }

  select(intent: SelectIntent): SelectOutcome {
    const denied = this.gate("select")
    if (denied !== null) return reject(denied)
    this.changeSelection(intent)
    return SELECTED
  }

  hover(id: Id | null): void {
    if (this.#access.check("point") !== null) return
    this.#publisher.mark(this.#session.hover(id))
  }

  moveCamera(view: View): void {
    if (this.#access.check("read") !== null) return
    this.#publisher.mark(this.#camera.set(view))
  }

  suggest(id: Id, draft: string | null): string | null {
    if (this.#access.mode === "closed") return null
    return suggestName(this.context(), id, draft)
  }

  keySuggestions(id: Id, draft: string, limit: number): Array<string> {
    if (this.#access.mode === "closed" || this.#document.byId.get(id)?.bindable !== true) return []
    const names = this.#indexes.names
    return rankKeys(this.#freeKeys.list(this.#document.grid, this.#indexes.core), draft, (key) => names.has(key), limit)
  }

  get namesQuery(): GridQuery {
    return this.#namesQuery
  }

  get keyRevision(): number {
    return this.#keyRevision
  }

  previewKeys(source: KeySource | null): void {
    if (source !== null && this.#access.check("edit") !== null) return
    if (source === null && this.#keySource === null) return
    this.#keySource = source
    this.#keyRevision++
    this.#keyPlan = null
    this.#publisher.mark(Topic.keys)
  }

  keyPlan(): KeyPlan | null {
    const source = this.#keySource
    if (source === null || this.#access.mode === "closed") return null
    const query = this.#namesQuery
    const sort = query.sort === null ? "" : `${query.sort.col}${query.sort.dir}`
    const key = `${this.#document.generation}|${this.#document.revision}|${this.#session.selection.revision}|${this.#keyRevision}|${this.#indexes.core.bindRevision}|${
      source.order === "view" ? `${query.filter}|${sort}|${query.search}` : ""
    }`
    if (this.#keyPlan !== null && this.#keyPlan.key === key) return this.#keyPlan.plan
    const ids = this.#session.selection.ids
    const plan = ids.length === 0 ? emptyPlan : planKeys(
      this.context(),
      ids,
      freeKeysIn(
        this.#document.grid,
        this.#indexes.core,
        source.order === "view" ? this.#projections.gridOrder(query) : null,
        source.start - 1
      )
    )
    this.#keyPlan = { key, plan }
    return plan
  }

  applyKeys(): RunOutcome {
    const plan = this.keyPlan()
    this.previewKeys(null)
    if (plan === null || plan.pairs.length === 0) return { kind: "unchanged" }
    return this.run(assignNames(plan.pairs, assignLabel))
  }

  pickAt(point: Point, tolerance: number): Id | null {
    if (this.#access.check("point") !== null) return null
    return this.#indexes.pick(point, tolerance)
  }

  pickHandle(point: Point): Handle | null {
    if (this.#access.check("point") !== null) return null
    return handleAt(this.#projections.get("selection"), this.#camera.zoom, point)
  }

  pickTurn(point: Point): Handle | null {
    if (this.#access.check("point") !== null || this.#session.points.active) return null
    return turnAt(this.#projections.get("selection"), this.#camera.zoom, point)
  }

  queryRect(rect: Rect, into: Array<Id>, limit?: number): number {
    return this.#indexes.search(rect, into, limit)
  }

  slice<T extends SliceTopic>(request: SliceRequest<T>): Slices[T] | null {
    if (this.#access.mode === "closed" || request.generation !== this.#document.generation) return null
    return this.#projections.get(request.topic)
  }

  rows(request: RowsRequest): RowWindow | null {
    if (this.#access.mode === "closed" || request.generation !== this.#document.generation) return null
    return this.#projections.rows(request)
  }

  gridRows(request: GridRowsAt): GridWindow | null {
    if (this.#access.mode === "closed" || request.generation !== this.#document.generation) return null
    this.#namesQuery = { search: request.search, filter: request.filter, sort: request.sort }
    return this.#projections.gridRows(request)
  }

  binding(id: Id): Binding | null {
    if (this.#access.mode === "closed") return null
    return this.#projections.binding(id)
  }

  runGrid(command: Command): RunOutcome {
    const outcome = this.run(command)
    const problem = outcome.kind === "rejected" ? gridProblem(outcome.error) : null
    if (outcome.kind === "rejected" && problem === null) return outcome
    if (this.#grid.problem !== problem) {
      this.#grid.problem = problem
      this.#publisher.mark(Topic.grid)
    }
    return outcome
  }

  clearGridProblem(): void {
    if (this.#grid.problem === null) return
    this.#grid.problem = null
    this.#publisher.mark(Topic.grid)
  }

  view(): Slices {
    return this.#projections.view()
  }

  scene(): SceneRead {
    return this.#sceneRead
  }

  settle(): void {
    if (this.#access.phase === "idle" && this.#session.gesture !== null) this.#publisher.settle()
  }

  attachStage(wake?: () => void, settle?: () => void): () => void {
    return this.#publisher.attachDriver(wake, settle)
  }

  flush(): void {
    this.#publisher.flush()
  }

  onCommit(listener: (commit: Commit) => void): () => void {
    return this.#publisher.onCommit(listener)
  }

  onFrame(topics: TopicMask, listener: (changed: TopicMask) => void): () => void {
    return this.#publisher.onFrame(topics, listener)
  }

  onScene(listener: (change: SceneChange) => void): () => void {
    return this.#publisher.onScene(listener)
  }

  installIndex(built: BuiltIndex): "installed" | "over-cap" | "stale" {
    return this.#indexes.install(built)
  }

  indexDue(): boolean {
    return this.#indexes.indexDue()
  }

  indexInput(): IndexInput {
    return this.#indexes.input()
  }

  replayIndex(budgetMs: number): boolean {
    return this.#indexes.replay(budgetMs)
  }

  installSnap(snap: SnapIndex): boolean {
    return this.#indexes.installSnap(snap)
  }

  setSnap(on: boolean): void {
    if (this.#snapping === on) return
    this.#snapping = on
    this.#publisher.mark(Topic.access)
  }

  setResources(resources: Partial<Resources>): void {
    Object.assign(this.#resources, resources)
    this.#publisher.mark(Topic.resources)
  }

  prepare(source: PrepareSource, keep: "session" | "fresh"): Prepared {
    return new PreparedLoad(source, this.#document, keep === "session" ? this.#session.keep() : null, this.now)
  }

  install(prepared: Prepared): number | Rejected | null {
    if (this.#access.mode === "closed") return null
    if (!prepared.done || this.#access.phase !== "idle" || this.#session.gesture !== null) return reject(Errors.busy)
    if (prepared.kept !== null && prepared.kept.selection.revision !== this.#session.selection.revision) {
      return reject(Errors.stale)
    }
    if (
      prepared.source === "patch" &&
      (prepared.baseRevision !== this.#document.revision || prepared.baseGeneration !== this.#document.generation)
    ) return reject(Errors.stale)
    if (!(prepared instanceof PreparedLoad)) return invalid({ kind: "foreign-prepare" })
    const result = prepared.result()
    this.#document.swap(result.content)
    this.#indexes.swap(result.core, { ...result.index, generation: this.#document.generation })
    this.#history.clear()
    this.#session.reset()
    if (prepared.kept !== null) this.#session.restore(prepared.kept, this.#document, this.#indexes.slotOf)
    this.#publisher.reset(this.#document.generation)
    return this.#document.generation
  }

  applyRemote(expectedGeneration: number, patch: RemotePatch): RemoteOutcome {
    if (this.#access.mode !== "read-only" && this.#access.mode !== "loading") return reject(Errors.owner)
    if (this.#access.phase !== "idle" || this.#session.gesture !== null) return reject(Errors.busy)
    if (this.#document.generation !== expectedGeneration) return reject(Errors.stale)
    const changeSet = this.#document.changesFrom(patch)
    this.#publisher.mark(this.apply(changeSet, "forward"))
    this.syncPoints()
    this.#publisher.remote(this.#document.revision, changeSet)
    return INSTALLED
  }

  endSession(): void {
    this.#history.clear()
  }

  setMode(mode: EngineMode): void {
    this.#access.set(mode)
    const gesture = this.#session.gesture
    if (gesture !== null && this.#access.check(needOf(gesture.intent)) !== null) {
      this.#session.end()
      this.#publisher.mark(Topic.gesture)
    }
    this.syncPoints()
    this.#publisher.mark(Topic.access)
  }

  close(): void {
    this.#access.close()
    this.#session.end()
    this.#session.points.end()
    this.#history.clear()
    this.#publisher.close()
  }
}

