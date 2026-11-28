import type { ChangeSet, Id, Point } from "../model.ts";
import type { Need } from "./access.ts";
import type {
  Cancelled,
  CommandContext,
  EditError,
  EditPlan,
  Installed,
  Moved,
  PlanOutcome,
  Rejected,
  Selected,
  Unchanged,
} from "./commands.ts";
import type { Direction } from "./document.ts";
import { Access, Document, History, Indexes, Projections, Publisher, Session } from "./parts.ts";
import type { RowOrder, Slices } from "./projections.ts";
import type { Commit, TopicMask } from "./publisher.ts";
import type { GestureId, GestureIntent, GestureState, Handle, SelectIntent, SelectionRef } from "./session.ts";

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
    return UNCHANGED;
  }
  let invalidated = yield* apply(plan.changeSet, "forward");
  if (plan.selectionAfter !== undefined) invalidated |= session.replace(yield* resolve(plan.selectionAfter));
  history.record({
    label: plan.changeSet.label,
    changeSet: plan.changeSet,
    selectionBefore,
    selectionAfter: session.selection,
    coalesce: plan.coalesce ?? null,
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
declare const isEmpty: (changeSet: ChangeSet) => boolean;
declare const selectionFor: (intent: SelectIntent, context: SelectContext) => SelectionRef;
