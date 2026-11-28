import type { PrepareSource } from "../engine/document.ts";
import type { SyncTrigger } from "./follower.ts";
import { EngineControl, Follower, IndexWorker, Ownership, ProjectBus, ProjectStore, Scheduler } from "./parts.ts";
import type { Patch, ProjectId, Removed, Snapshot } from "./store.ts";

export function* follow(trigger: SyncTrigger) {
  const ownership = yield* Ownership;
  const follower = yield* Follower;
  const engine = yield* EngineControl;

  if (ownership.state !== "follower" || ownership.project === null) return;
  if (!follower.begin()) return;
  const returning = trigger === "visible" || trigger === "pageshow" || trigger === "resume";
  if (returning) engine.setMode("loading");
  try {
    do yield* catchUp(ownership.project);
    while (follower.end());
  } finally {
    if (returning && ownership.state === "follower") engine.setMode("read-only");
  }
}

export function* installSnapshot(read: Snapshot | Removed, keep: "session" | "fresh") {
  const ownership = yield* Ownership;
  const follower = yield* Follower;
  const engine = yield* EngineControl;

  if (read.kind === "removed") {
    ownership.set("removed");
    engine.setMode("closed");
    return false;
  }
  const outcome = yield* prepareAndInstall({ kind: "load", project: read.project }, keep);
  if (typeof outcome !== "number") return false;
  follower.reset(read.at.seq, outcome);
  return true;
}

function* prepareAndInstall(source: PrepareSource, keep: "session" | "fresh") {
  const engine = yield* EngineControl;
  const worker = yield* IndexWorker;
  const scheduler = yield* Scheduler;

  for (;;) {
    const prepared = engine.prepare(source, keep);
    const built = yield* worker.build(source);
    if (built !== null) prepared.attach(built);
    let done = false;
    while (!done) done = prepared.step(yield* scheduler.slice());
    const outcome = engine.install(prepared);
    if (outcome === null || typeof outcome === "number") return outcome;
    if (outcome.error.kind !== "stale") return outcome;
  }
}

function* catchUp(project: ProjectId) {
  const ownership = yield* Ownership;
  const follower = yield* Follower;
  const store = yield* ProjectStore;
  const bus = yield* ProjectBus;

  const head = yield* store.head(project);
  if (head === null) return yield* installSnapshot({ kind: "removed" }, "fresh");
  if (head.incarnation !== ownership.incarnation) return yield* installSnapshot(yield* store.readSnapshot(project), "fresh");
  if (head.seq <= follower.lastSeq) return true;
  let read = yield* store.changesSince(project, follower.lastSeq);
  while (read.kind === "mismatch") read = yield* store.resume(read.staged);
  switch (read.kind) {
    case "current":
      return true;
    case "removed":
      return yield* installSnapshot(read, "fresh");
    case "gap":
      if (!follower.bulkAllowed(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)) return false;
      yield* bus.quiet(300);
      return yield* installSnapshot(yield* store.readSnapshot(project), "session");
    case "patch":
      return yield* installPatch(read);
  }
}

function* installPatch(read: Patch) {
  const follower = yield* Follower;
  const engine = yield* EngineControl;

  if (!follower.bulkAllowed(read.work.members, read.work.bytes)) return false;
  const outcome = follower.inline(read.work.members, read.work.bytes)
    ? engine.applyRemote(follower.generation, read.patch)
    : yield* prepareAndInstall({ kind: "patch", expectedGeneration: follower.generation, patch: read.patch }, "session");
  if (outcome === null) return false;
  if (typeof outcome === "number" || outcome.kind === "installed") {
    follower.advance(read.at.seq, typeof outcome === "number" ? outcome : follower.generation);
    return true;
  }
  if (outcome.error.kind === "busy") follower.defer();
  return false;
}
