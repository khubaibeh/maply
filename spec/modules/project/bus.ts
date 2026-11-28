import type { Task } from "../_decorators.ts";
import type { PrepareSource } from "../engine/document.ts";
import type { BuiltIndex } from "../engine/indexes.ts";
import type { ProjectId } from "./store.ts";

export type ProjectHint =
  | { readonly kind: "saved"; readonly project: ProjectId; readonly incarnation: string; readonly epoch: number; readonly seq: number }
  | { readonly kind: "takeover"; readonly project: ProjectId; readonly requestId: string; readonly targetEpoch: number }
  | { readonly kind: "handoff"; readonly project: ProjectId; readonly requestId: string; readonly result: "released" | "failed" }
  | { readonly kind: "catalog"; readonly revision: number }
  | { readonly kind: "deleted"; readonly project: ProjectId };

export interface ProjectBus {
  readonly transport: "channel" | "mailbox";
  post(hint: ProjectHint): void;
  listen(listener: (hint: ProjectHint) => void): () => void;
  quiet(ms: number): Task<void>;
}

export type PageEvent = "visible" | "hidden" | "focus" | "freeze" | "resume" | "pageshow" | "pagehide" | "versionchange";

export interface PageLifecycle {
  readonly visible: boolean;
  listen(listener: (event: PageEvent) => void): () => void;
}

export type FlushReason = "handoff" | "hidden" | "freeze" | "pagehide" | "versionchange";

export type Flushed = { readonly kind: "saved"; readonly seq: number } | { readonly kind: "failed"; readonly reason: string };

export interface SaveQueue {
  readonly dirty: boolean;
  readonly oldestDirtyAt: number | null;
  flush(reason: FlushReason): Task<Flushed>;
}

export interface Scheduler {
  slice(): Task<number>;
}

export interface IndexWorker {
  build(source: PrepareSource): Task<BuiltIndex | null>;
}
