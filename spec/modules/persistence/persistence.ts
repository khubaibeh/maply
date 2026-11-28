import type { TaskClient } from "../_decorators.ts";
import type { Commit } from "../engine/publisher.ts";
import type { FlushReason } from "../project/bus.ts";
import type { Head, ProjectId, Removed, Snapshot } from "../project/store.ts";
import type { Corrupt, PageCodec as Codec, Locator } from "./pages.ts";
import { Compactor, Dirty, EngineView, Locations, Ownership, PageCodec, ProjectBus, Reader, SaveClock, Writer } from "./parts.ts";
import type { PageBatch, StoredMeta } from "./reads.ts";

class PersistenceController {
  static *commit(commit: Commit) {
    const dirty = yield* Dirty;

    dirty.mark(commit);
  }

  static *tick(now: number) {
    const dirty = yield* Dirty;
    const clock = yield* SaveClock;
    const engine = yield* EngineView;

    if (!dirty.any || !clock.due(now) || engine.view().gesture.active) return null;
    return yield* PersistenceController.save();
  }

  static *save() {
    const dirty = yield* Dirty;
    const locations = yield* Locations;
    const writer = yield* Writer;
    const ownership = yield* Ownership;
    const bus = yield* ProjectBus;
    const engine = yield* EngineView;

    if (ownership.project === null || (ownership.state !== "owner" && ownership.state !== "handing-off")) return null;
    const target = dirty.freeze(engine.scene().document, locations.current);
    const result = yield* writer.write(ownership.project, target, ownership.epoch, ownership.incarnation);
    if (result.kind !== "saved") return result;
    dirty.ack(target, result.splits);
    locations.settle(target, result.at, result.splits);
    bus.post({ kind: "saved", ...result.at });
    return result;
  }

  static *flush(reason: FlushReason) {
    const dirty = yield* Dirty;
    const locations = yield* Locations;

    if (!dirty.any) return { kind: "saved", seq: locations.head?.seq ?? 0 } as const;
    const result = yield* PersistenceController.save();
    if (result === null) return { kind: "failed", reason: "not-owner" } as const;
    if (result.kind === "saved") return { kind: "saved", seq: result.at.seq } as const;
    return { kind: "failed", reason: result.kind === "fenced" ? "fenced" : result.reason } as const;
  }

  static *maintain() {
    const dirty = yield* Dirty;
    const compactor = yield* Compactor;
    const locations = yield* Locations;
    const writer = yield* Writer;
    const ownership = yield* Ownership;
    const bus = yield* ProjectBus;

    if (ownership.state !== "owner" || ownership.project === null || dirty.any) return null;
    const plan = compactor.plan(locations.current);
    if (plan === null) return null;
    const result = yield* writer.compact(ownership.project, plan, ownership.epoch, ownership.incarnation);
    if (result.kind !== "saved") return result;
    locations.relocate(plan, result.at);
    bus.post({ kind: "saved", ...result.at });
    return result;
  }

  static *read(project: ProjectId) {
    const reader = yield* Reader;
    const codec = yield* PageCodec;
    const locations = yield* Locations;
    const bus = yield* ProjectBus;

    for (;;) {
      const head = yield* reader.head(project);
      if (head === null) return REMOVED;
      const meta = yield* reader.meta(project);
      const staged = stage(head, codec);
      let next: number | null = 0;
      while (next !== null) {
        const batch: PageBatch = yield* reader.pages(project, next);
        const corrupt = staged.add(batch);
        if (corrupt !== null) return corrupt;
        next = batch.next;
      }
      const bridge = yield* reader.bridge(project, head);
      if (bridge.kind === "bridge") {
        const corrupt = staged.overlay(bridge.at, yield* reader.overlay(project, bridge.keys));
        if (corrupt !== null) return corrupt;
        const snapshot = staged.snapshot(meta);
        locations.load(staged.locator, snapshot.at);
        return snapshot;
      }
      yield* bus.quiet(300);
    }
  }
}

interface Staging {
  readonly locator: Locator;
  add(batch: PageBatch): Corrupt | null;
  overlay(at: Head, batch: PageBatch): Corrupt | null;
  snapshot(meta: StoredMeta): Snapshot;
}

declare const REMOVED: Removed;
declare const stage: (head: Head, codec: Codec) => Staging;

export type PersistenceClient = TaskClient<typeof PersistenceController>;
