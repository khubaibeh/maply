import type { ChangeSet, Id, PathElement, Point } from "../model.ts";
import type { Need } from "./access.ts";
import type {
  Cancelled,
  CommandContext,
  EditError,
  EditPlan,
  Installed,
  Moved,
  PlanOutcome,
  PointsPlan,
  Rejected,
  Selected,
  Unchanged,
} from "./commands.ts";
import type { Direction } from "./document.ts";
import { Access, Document, History, Indexes, Projections, Publisher, Session } from "./parts.ts";
import type { RowOrder, Slices } from "./projections.ts";
import { type Commit, Topic, type TopicMask } from "./publisher.ts";
import type {
  GestureId,
  GestureIntent,
  GestureState,
  Handle,
  PointEditor,
  PointKeep,
  PointMarks,
  PointSelect,
  SelectIntent,
  SelectionRef,
} from "./session.ts";

export function* gate(need: Need) {
  const access = yield* Access;
  const session = yield* Session;
  const publisher = yield* Publisher;

  const denied = access.check(need);
  if (denied !== null) return denied;
  if (access.phase === "idle" && session.gesture !== null) publisher.settle();
  if (access.phase !== "idle" || session.gesture !== null) return Errors.busy;
  return null;
}

export function* tokenBlock(id: GestureId) {
  const access = yield* Access;
  const session = yield* Session;

  const gesture = session.gesture;
  if (gesture === null || gesture.id !== id) return Errors.stale;
  return access.check(needOf(gesture.intent));
}

export function* plan(need: Need, build: (context: CommandContext) => PlanOutcome) {
  const access = yield* Access;
  const document = yield* Document;
  const indexes = yield* Indexes;
  const session = yield* Session;

  const revision = document.revision;
  access.enter("planning");
  try {
    const planned = build({ document, indexes, selection: session.selection });
    if (planned.kind !== "planned") return planned;
    const denied = access.check(need);
    if (denied !== null) return reject(denied);
    return document.revision === revision ? planned : reject(Errors.stale);
  } finally {
    access.leave();
  }
}

export function* commitPlan(plan: EditPlan, selectionBefore: SelectionRef) {
  const history = yield* History;
  const session = yield* Session;

  if (isEmpty(plan.changeSet)) {
    if (plan.selectionAfter !== undefined) yield* changeSelection(plan.selectionAfter);
    if (plan.points !== undefined) yield* applyPoints(plan.points);
    return UNCHANGED;
  }
  const pointsBefore = session.points.keep();
  let invalidated = yield* apply(plan.changeSet, "forward");
  if (plan.selectionAfter !== undefined) invalidated |= session.replace(yield* resolve(plan.selectionAfter));
  if (plan.points !== undefined) yield* applyPoints(plan.points);
  else yield* syncPoints();
  history.record({
    label: plan.changeSet.label,
    changeSet: plan.changeSet,
    selectionBefore,
    selectionAfter: session.selection,
    coalesce: plan.coalesce ?? null,
    pointsBefore,
    pointsAfter: session.points.keep(),
  });
  const commit = yield* publish(plan.changeSet, "forward", invalidated);
  return { kind: "applied", commit } as const;
}

export function* apply(changeSet: ChangeSet, direction: Direction) {
  const document = yield* Document;
  const indexes = yield* Indexes;
  const session = yield* Session;

  document.apply(changeSet, direction);
  return indexes.apply(changeSet, direction) | session.reconcile(changeSet, direction);
}

export function* publish(changeSet: ChangeSet, direction: Direction, invalidated: TopicMask) {
  const access = yield* Access;
  const document = yield* Document;
  const session = yield* Session;
  const publisher = yield* Publisher;

  const commit: Commit = {
    generation: document.generation,
    revision: document.revision,
    changeSet,
    direction,
    selection: session.selection,
    invalidated,
  };
  access.enter("dispatching");
  try {
    publisher.commit(commit);
  } finally {
    access.leave();
  }
  return commit;
}

export function* changeSelection(intent: SelectIntent) {
  const session = yield* Session;
  const publisher = yield* Publisher;

  publisher.mark(session.replace(yield* resolve(intent)));
  yield* syncPoints();
}

function* pointTarget() {
  const access = yield* Access;
  const document = yield* Document;
  const session = yield* Session;

  const target = session.points.target;
  if (target === null) return null;
  const element = document.byId.get(target);
  if (element === undefined || element.type !== "path" || !element.visible || element.locked) return null;
  if (access.mode !== "ready") return null;
  if (session.selection.size !== 1 || session.selection.primary !== target) return null;
  return element as PathElement;
}

export function* leavePoints() {
  const session = yield* Session;
  const publisher = yield* Publisher;

  const gesture = session.gesture;
  if (gesture !== null && pointIntent(gesture.intent)) {
    session.end();
    publisher.mark(Topic.gesture);
  }
  if (session.points.end()) publisher.mark(Topic.points | Topic.gesture);
}

export function* syncPoints() {
  const session = yield* Session;
  const publisher = yield* Publisher;

  const editor = session.points;
  if (editor.target === null) return;
  const element = yield* pointTarget();
  if (element === null) return yield* leavePoints();
  if (element !== editor.element) {
    editor.bind(element);
    publisher.mark(Topic.points);
  }
}

export function* applyPoints(plan: PointsPlan) {
  const session = yield* Session;
  const publisher = yield* Publisher;

  if (plan.exit === true) return yield* leavePoints();
  const editor = session.points;
  const element = yield* pointTarget();
  if (element === null) return yield* leavePoints();
  if (plan.topology === true) editor.lineage++;
  editor.bind(element, plan.marks ?? null);
  if (plan.select !== undefined) editor.setMarks(selectMarks(editor, plan.select));
  publisher.mark(Topic.points);
}

export function* restorePoints(keep: PointKeep | null) {
  const session = yield* Session;
  const publisher = yield* Publisher;

  const editor = session.points;
  if (editor.target === null) return;
  const element = yield* pointTarget();
  if (element === null) return yield* leavePoints();
  if (keep !== null && editor.matches(keep, element)) editor.bind(element, keep.marks);
  else if (element !== editor.element) editor.bind(element);
  publisher.mark(Topic.points);
}

function* resolve(intent: SelectIntent) {
  const document = yield* Document;
  const indexes = yield* Indexes;
  const session = yield* Session;
  const projections = yield* Projections;

  return selectionFor(intent, {
    document,
    indexes,
    selection: session.selection,
    anchor: session.anchor,
    rows: projections,
  });
}

interface SelectContext extends CommandContext {
  readonly anchor: Id | null;
  readonly rows: RowOrder;
}

export declare const Errors: { readonly busy: EditError; readonly stale: EditError; readonly owner: EditError };
export declare const UNCHANGED: Unchanged;
export declare const MOVED: Moved;
export declare const CANCELLED: Cancelled;
export declare const SELECTED: Selected;
export declare const INSTALLED: Installed;

export declare const reject: (error: EditError) => Rejected;
export declare const needOf: (intent: GestureIntent) => Need;
export declare const snapsFor: (intent: GestureIntent) => boolean;
export declare const gestureCheck: (intent: GestureIntent, context: CommandContext) => EditError | null;
export declare const planGesture: (gesture: GestureState, context: CommandContext) => PlanOutcome;
export declare const handleAt: (selection: Slices["selection"], zoom: number, point: Point) => Handle | null;
export declare const pointIntent: (intent: GestureIntent) => boolean;
export declare const selectMarks: (editor: PointEditor, intent: PointSelect) => PointMarks;
declare const isEmpty: (changeSet: ChangeSet) => boolean;
declare const selectionFor: (intent: SelectIntent, context: SelectContext) => SelectionRef;
