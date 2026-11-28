import type { Client } from "../_decorators.ts";
import type { Id, Point, Rect } from "../model.ts";
import type { EngineMode } from "./access.ts";
import type { Command } from "./commands.ts";
import type { DocumentRead, PrepareSource, Prepared, RemotePatch } from "./document.ts";
import type { BuiltIndex, SnapIndex } from "./indexes.ts";
import type { SessionKeep } from "./session.ts";
import {
  Access,
  Camera,
  Document,
  History,
  Indexes,
  Projections,
  Publisher,
  Scene,
  Session,
} from "./parts.ts";
import type { CellsRequest, RowsRequest, SliceRequest, Slices, SliceTopic } from "./projections.ts";
import { type Commit, type SceneChange, Topic, type TopicMask } from "./publisher.ts";
import type { GestureId, GestureIntent, GestureSample, SelectIntent, View } from "./session.ts";
import {
  apply,
  CANCELLED,
  changeSelection,
  commitPlan,
  Errors,
  gate,
  gestureCheck,
  handleAt,
  INSTALLED,
  MOVED,
  needOf,
  plan,
  planGesture,
  publish,
  reject,
  SELECTED,
  snapsFor,
  tokenBlock,
  UNCHANGED,
} from "./steps.ts";

class Engine {
  static *run(command: Command) {
    const session = yield* Session;

    const denied = yield* gate("edit");
    if (denied !== null) return reject(denied);
    const planned = yield* plan("edit", command);
    if (planned.kind !== "planned") return planned;
    return yield* commitPlan(planned.plan, session.selection);
  }

  static *undo() {
    const history = yield* History;
    const session = yield* Session;

    const denied = yield* gate("edit");
    if (denied !== null) return reject(denied);
    const entry = history.takeUndo();
    if (entry === undefined) return UNCHANGED;
    const invalidated = (yield* apply(entry.changeSet, "backward")) | session.replace(entry.selectionBefore);
    history.putRedo(entry);
    const commit = yield* publish(entry.changeSet, "backward", invalidated);
    return { kind: "applied", commit } as const;
  }

  static *redo() {
    const history = yield* History;
    const session = yield* Session;

    const denied = yield* gate("edit");
    if (denied !== null) return reject(denied);
    const entry = history.takeRedo();
    if (entry === undefined) return UNCHANGED;
    const invalidated = (yield* apply(entry.changeSet, "forward")) | session.replace(entry.selectionAfter);
    history.putUndo(entry);
    const commit = yield* publish(entry.changeSet, "forward", invalidated);
    return { kind: "applied", commit } as const;
  }

  static *startGesture(intent: GestureIntent) {
    const document = yield* Document;
    const indexes = yield* Indexes;
    const session = yield* Session;
    const camera = yield* Camera;
    const publisher = yield* Publisher;

    const denied = yield* gate(needOf(intent));
    if (denied !== null) return reject(denied);
    const invalid = gestureCheck(intent, { document, indexes, selection: session.selection });
    if (invalid !== null) return reject(invalid);
    const snap = snapsFor(intent) ? indexes.snapTargets(session.selection, camera) : null;
    const gesture = session.start(intent, document.revision, snap);
    publisher.mark(Topic.gesture);
    return { kind: "started", id: gesture.id } as const;
  }

  static *moveGesture(id: GestureId, sample: GestureSample) {
    const session = yield* Session;
    const publisher = yield* Publisher;

    const denied = yield* tokenBlock(id);
    if (denied !== null) return reject(denied);
    session.preview(sample);
    publisher.mark(Topic.gesture);
    return MOVED;
  }

  static *commitGesture(id: GestureId, sample?: GestureSample) {
    const session = yield* Session;
    const publisher = yield* Publisher;

    const denied = yield* tokenBlock(id);
    if (denied !== null) return reject(denied);
    if (sample !== undefined) session.preview(sample);
    const gesture = session.end();
    publisher.mark(Topic.gesture);
    if (gesture === null) return UNCHANGED;
    const planned = yield* plan(needOf(gesture.intent), (context) => planGesture(gesture, context));
    if (planned.kind !== "planned") return planned;
    return yield* commitPlan(planned.plan, gesture.selection);
  }

  static *cancelGesture(id: GestureId) {
    const session = yield* Session;
    const publisher = yield* Publisher;

    const denied = yield* tokenBlock(id);
    if (denied !== null) return reject(denied);
    session.end();
    publisher.mark(Topic.gesture);
    return CANCELLED;
  }

  static *select(intent: SelectIntent) {
    const denied = yield* gate("select");
    if (denied !== null) return reject(denied);
    yield* changeSelection(intent);
    return SELECTED;
  }

  static *hover(id: Id | null) {
    const access = yield* Access;
    const session = yield* Session;
    const publisher = yield* Publisher;

    if (access.check("point") !== null) return;
    publisher.mark(session.hover(id));
  }

  static *moveCamera(view: View) {
    const access = yield* Access;
    const camera = yield* Camera;
    const publisher = yield* Publisher;

    if (access.check("read") !== null) return;
    publisher.mark(camera.set(view));
  }

  static *pickAt(point: Point, tolerance: number) {
    const access = yield* Access;
    const indexes = yield* Indexes;

    if (access.check("point") !== null) return null;
    return indexes.pick(point, tolerance);
  }

  static *pickHandle(point: Point) {
    const access = yield* Access;
    const projections = yield* Projections;
    const camera = yield* Camera;

    if (access.check("point") !== null) return null;
    return handleAt(projections.get("selection"), camera.zoom, point);
  }

  static *queryRect(rect: Rect, into: Array<Id>) {
    const indexes = yield* Indexes;

    return indexes.search(rect, into);
  }

  static *slice<T extends SliceTopic>(request: SliceRequest<T>) {
    const document = yield* Document;
    const projections = yield* Projections;

    if (request.generation !== document.generation) return null;
    return projections.get(request.topic);
  }

  static *rows(request: RowsRequest) {
    const document = yield* Document;
    const projections = yield* Projections;

    if (request.generation !== document.generation) return null;
    return projections.rows(request);
  }

  static *cells(request: CellsRequest) {
    const document = yield* Document;
    const projections = yield* Projections;

    if (request.generation !== document.generation) return null;
    return projections.cells(request);
  }

  static *view() {
    const projections = yield* Projections;

    return projections.view();
  }

  static *scene() {
    const scene = yield* Scene;

    return scene.read;
  }

  static *settle() {
    const access = yield* Access;
    const session = yield* Session;
    const publisher = yield* Publisher;

    if (access.phase === "idle" && session.gesture !== null) publisher.settle();
  }

  static *attachStage(wake: () => void, settle: () => void) {
    const publisher = yield* Publisher;

    return publisher.attachDriver(wake, settle);
  }

  static *flush() {
    const publisher = yield* Publisher;

    publisher.flush();
  }

  static *onCommit(listener: (commit: Commit) => void) {
    const publisher = yield* Publisher;

    return publisher.onCommit(listener);
  }

  static *onFrame(topics: TopicMask, listener: (changed: TopicMask) => void) {
    const publisher = yield* Publisher;

    return publisher.onFrame(topics, listener);
  }

  static *onScene(listener: (change: SceneChange) => void) {
    const publisher = yield* Publisher;

    return publisher.onScene(listener);
  }

  static *installIndex(built: BuiltIndex) {
    const indexes = yield* Indexes;

    return indexes.install(built);
  }

  static *indexDue() {
    const indexes = yield* Indexes;

    return indexes.unfoldedSince !== null;
  }

  static *replayIndex(budgetMs: number) {
    const indexes = yield* Indexes;

    return indexes.replay(budgetMs);
  }

  static *installSnap(snap: SnapIndex) {
    const indexes = yield* Indexes;

    return indexes.installSnap(snap);
  }
}

class EngineController {
  static *prepare(source: PrepareSource, keep: "session" | "fresh") {
    const document = yield* Document;
    const session = yield* Session;

    return prepareFrom(source, document, keep === "session" ? session.keep() : null);
  }

  static *install(prepared: Prepared) {
    const access = yield* Access;
    const document = yield* Document;
    const indexes = yield* Indexes;
    const history = yield* History;
    const session = yield* Session;
    const publisher = yield* Publisher;

    if (access.mode === "closed") return null;
    if (!prepared.done || access.phase !== "idle" || session.gesture !== null) return reject(Errors.busy);
    if (prepared.kept !== null && prepared.kept.selection.revision !== session.selection.revision) return reject(Errors.stale);
    if (prepared.source === "patch" && prepared.baseRevision !== document.revision) return reject(Errors.stale);
    document.swap(prepared);
    indexes.swap(prepared);
    history.clear();
    session.reset();
    if (prepared.kept !== null) session.restore(prepared.kept);
    publisher.reset(document.generation);
    return document.generation;
  }

  static *applyRemote(expectedGeneration: number, patch: RemotePatch) {
    const access = yield* Access;
    const document = yield* Document;
    const session = yield* Session;
    const publisher = yield* Publisher;

    if (access.mode !== "read-only" && access.mode !== "loading") return reject(Errors.owner);
    if (access.phase !== "idle" || session.gesture !== null) return reject(Errors.busy);
    if (document.generation !== expectedGeneration) return reject(Errors.stale);
    const changeSet = document.changesFrom(patch);
    publisher.mark(yield* apply(changeSet, "forward"));
    publisher.remote(document.revision, changeSet);
    return INSTALLED;
  }

  static *endSession() {
    const history = yield* History;

    history.clear();
  }

  static *setMode(mode: EngineMode) {
    const access = yield* Access;
    const session = yield* Session;
    const publisher = yield* Publisher;

    access.set(mode);
    const gesture = session.gesture;
    if (gesture !== null && access.check(needOf(gesture.intent)) !== null) {
      session.end();
      publisher.mark(Topic.gesture);
    }
    publisher.mark(Topic.access);
  }

  static *close() {
    const access = yield* Access;
    const session = yield* Session;
    const history = yield* History;
    const publisher = yield* Publisher;

    access.close();
    session.end();
    history.clear();
    publisher.close();
  }
}

declare const prepareFrom: (source: PrepareSource, document: DocumentRead, kept: SessionKeep | null) => Prepared;

export type EngineClient = Omit<Client<typeof Engine>, "slice"> & {
  readonly slice: <T extends SliceTopic>(request: SliceRequest<T>) => Slices[T] | null;
};

export type EngineControllerClient = Client<typeof EngineController>;
