import type { Task } from "../_decorators.ts";
import type { Id } from "../model.ts";
import type { LoadedProject, RemotePatch } from "../engine/document.ts";

export type ProjectId = string;

export interface Head {
  readonly project: ProjectId;
  readonly incarnation: string;
  readonly epoch: number;
  readonly seq: number;
}

export type SlotKey =
  | { readonly kind: "page"; readonly page: number; readonly version: number; readonly bytes: number }
  | { readonly kind: "payload"; readonly page: number; readonly version: number; readonly bytes: number; readonly deleted: boolean }
  | { readonly kind: "grid"; readonly block: number; readonly bytes: number }
  | { readonly kind: "meta"; readonly bytes: number };

export type LogSlot =
  | {
      readonly seq: number;
      readonly bytes: number;
      readonly keys: ReadonlyArray<SlotKey>;
      readonly removed: ReadonlyArray<Id>;
      readonly maintenance: boolean;
    }
  | { readonly seq: number; readonly reload: true };

interface Staged {
  readonly from: number;
  readonly at: Head;
  readonly patch: RemotePatch;
  readonly mismatched: ReadonlyArray<SlotKey>;
}

export interface Current {
  readonly kind: "current";
  readonly at: Head;
}

export interface Patch {
  readonly kind: "patch";
  readonly at: Head;
  readonly patch: RemotePatch;
  readonly work: { readonly members: number; readonly bytes: number };
}

interface Mismatch {
  readonly kind: "mismatch";
  readonly staged: Staged;
}

interface Gap {
  readonly kind: "gap";
  readonly reason: "pruned" | "missing-slot" | "reload-marker" | "too-many-keys" | "too-many-bytes";
}

export interface Snapshot {
  readonly kind: "snapshot";
  readonly at: Head;
  readonly project: LoadedProject;
}

export interface Removed {
  readonly kind: "removed";
}

export type CatchUp = Current | Patch | Mismatch | Gap | Removed;

export interface Limits {
  readonly slots: 256;
  readonly slotBytes: 65_536;
  readonly recordBytes: 65_536;
  readonly payloadBytes: 33_554_432;
  readonly pageElements: 64;
  readonly pageBytes: 65_536;
  readonly chunkBytes: 16_384;
  readonly readRecords: 1000;
  readonly readBytes: 262_144;
  readonly bridgeKeys: 1000;
  readonly bridgeBytes: 262_144;
}

export interface ProjectStore {
  readonly limits: Limits;
  head(project: ProjectId): Task<Head | null>;
  changesSince(project: ProjectId, seq: number): Task<CatchUp>;
  resume(staged: Staged): Task<CatchUp>;
  readSnapshot(project: ProjectId): Task<Snapshot | Removed>;
  claim(project: ProjectId, epoch: number): Task<Snapshot | Removed>;
}
