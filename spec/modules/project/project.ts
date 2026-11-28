import type { TaskClient } from "../_decorators.ts";
import type { PageEvent, ProjectHint } from "./bus.ts";
import type { SyncTrigger } from "./follower.ts";
import type { TakeoverRequest } from "./ownership.ts";
import { Drafts, EngineControl, Follower, Ownership, PageLifecycle, ProjectBus, ProjectStore, SaveQueue } from "./parts.ts";
import { follow, installSnapshot } from "./steps.ts";
import type { ProjectId } from "./store.ts";

class ProjectController {
  static *open(project: ProjectId) {
    const ownership = yield* Ownership;
    const store = yield* ProjectStore;
    const engine = yield* EngineControl;

    engine.setMode("loading");
    const granted = yield* ownership.open(project);
    const installed = yield* installSnapshot(yield* store.readSnapshot(project), "fresh");
    if (!installed) return "removed" as const;
    ownership.set(granted === "owner" ? "owner" : "follower");
    engine.setMode(granted === "owner" ? "ready" : "read-only");
    return granted;
  }

  static *takeOver() {
    const ownership = yield* Ownership;
    const store = yield* ProjectStore;
    const bus = yield* ProjectBus;
    const engine = yield* EngineControl;

    if (ownership.state !== "follower" || ownership.project === null) return "declined" as const;
    const project = ownership.project;
    ownership.set("taking-over");
    bus.post({ kind: "takeover", ...ownership.request() });
    const result = yield* ownership.granted();
    if (result !== "granted") {
      ownership.set("follower");
      return result;
    }
    engine.setMode("loading");
    const installed = yield* installSnapshot(yield* store.claim(project, ownership.epoch), "fresh");
    if (!installed) return "declined" as const;
    ownership.set("owner");
    engine.setMode("ready");
    return result;
  }

  static *cancelTakeover() {
    const ownership = yield* Ownership;

    ownership.cancel();
  }

  static *yieldTo(request: TakeoverRequest) {
    const ownership = yield* Ownership;
    const drafts = yield* Drafts;
    const saves = yield* SaveQueue;
    const follower = yield* Follower;
    const bus = yield* ProjectBus;
    const engine = yield* EngineControl;

    if (ownership.state !== "owner" || request.targetEpoch !== ownership.epoch) return null;
    ownership.set("handing-off");
    const kept = drafts.seal(ownership.token);
    engine.setMode("read-only");
    const flushed = yield* saves.flush("handoff");
    if (flushed.kind === "failed") {
      ownership.set("owner");
      engine.setMode("ready");
      bus.post({ kind: "handoff", project: request.project, requestId: request.requestId, result: "failed" });
      return { kind: "failed", reason: flushed.reason, drafts: kept } as const;
    }
    engine.endSession();
    ownership.release();
    ownership.set("follower");
    follower.reset(flushed.seq, follower.generation);
    bus.post({ kind: "handoff", project: request.project, requestId: request.requestId, result: "released" });
    return { kind: "released", drafts: kept } as const;
  }

  static *receive(hint: ProjectHint) {
    const ownership = yield* Ownership;
    const follower = yield* Follower;
    const lifecycle = yield* PageLifecycle;

    if (hint.kind === "catalog" || hint.project !== ownership.project) return;
    if (hint.kind === "takeover") {
      yield* ProjectController.yieldTo(hint);
      return;
    }
    if (hint.kind === "saved") follower.note(hint.seq);
    if (lifecycle.visible) yield* follow("hint");
  }

  static *sync(trigger: SyncTrigger) {
    yield* follow(trigger);
  }

  static *page(event: PageEvent) {
    const ownership = yield* Ownership;
    const saves = yield* SaveQueue;
    const engine = yield* EngineControl;

    if (ownership.state === "owner" && (event === "hidden" || event === "freeze" || event === "pagehide")) {
      yield* saves.flush(event);
    }
    if ((event === "freeze" || event === "pagehide") && ownership.state === "owner" && !saves.dirty) {
      engine.setMode("read-only");
      ownership.release();
      ownership.set("follower");
    }
    if (event === "versionchange") {
      if (ownership.state === "owner") yield* saves.flush("versionchange");
      ownership.close();
      engine.setMode("closed");
      return;
    }
    if (event === "visible" || event === "pageshow" || event === "resume" || event === "focus") yield* follow(event);
  }

  static *close() {
    const ownership = yield* Ownership;
    const saves = yield* SaveQueue;
    const engine = yield* EngineControl;

    if (ownership.state === "owner") yield* saves.flush("pagehide");
    ownership.close();
    engine.close();
  }
}

export type ProjectControllerClient = TaskClient<typeof ProjectController>;
