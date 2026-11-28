import type { Task } from "../_decorators.ts";
import type { DocumentRead } from "../engine/document.ts";
import type { Commit } from "../engine/publisher.ts";
import type { CanvasFrame, Element, Id, NameGrid, PathChunk } from "../model.ts";
import type { Head, ProjectId } from "../project/store.ts";
import type { Locator, PayloadRef } from "./pages.ts";

interface FrozenPage {
  readonly page: number;
  readonly members: ReadonlyArray<Element>;
}

export interface SaveTarget {
  readonly revision: number;
  readonly dirtyGeneration: number;
  readonly pages: ReadonlyArray<FrozenPage>;
  readonly emptied: ReadonlyArray<number>;
  readonly payloads: ReadonlyArray<readonly [PayloadRef, PathChunk]>;
  readonly removed: ReadonlyArray<Id>;
  readonly meta: { readonly name: string; readonly canvas: CanvasFrame } | null;
  readonly grid: NameGrid | null;
}

interface Split {
  readonly from: number;
  readonly to: number;
  readonly moved: ReadonlyArray<Id>;
}

export type SaveResult =
  | { readonly kind: "saved"; readonly at: Head; readonly splits: ReadonlyArray<Split> }
  | { readonly kind: "fenced" }
  | { readonly kind: "failed"; readonly reason: string };

export interface CompactPlan {
  readonly from: ReadonlyArray<number>;
  readonly into: number;
  readonly entries: ReadonlyArray<PayloadRef>;
}

export interface SaveClock {
  readonly idleMs: 300;
  readonly maxMs: 2000;
  readonly startWithinMs: 10_000;
  readonly sliceMs: 1;
  due(now: number): boolean;
}

export interface Dirty {
  readonly any: boolean;
  readonly generation: number;
  readonly oldestAt: number | null;
  mark(commit: Commit): void;
  freeze(document: DocumentRead, locator: Locator): SaveTarget;
  ack(target: SaveTarget, splits: ReadonlyArray<Split>): void;
}

export interface Writer {
  write(project: ProjectId, target: SaveTarget, epoch: number, incarnation: string): Task<SaveResult>;
  compact(project: ProjectId, plan: CompactPlan, epoch: number, incarnation: string): Task<SaveResult>;
}

export interface Locations {
  readonly current: Locator;
  readonly head: Head | null;
  load(locator: Locator, head: Head): void;
  settle(target: SaveTarget, at: Head, splits: ReadonlyArray<Split>): void;
  relocate(plan: CompactPlan, at: Head): void;
}

export interface Compactor {
  plan(locator: Locator): CompactPlan | null;
}
