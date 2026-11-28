import type { CanvasFrame, ChangeSet, Element, Id, NameGrid } from "../model.ts";
import type { BuiltIndex } from "./indexes.ts";
import type { SessionKeep } from "./session.ts";

export type Direction = "forward" | "backward";

export interface LoadedProject {
  readonly name: string;
  readonly canvas: CanvasFrame;
  readonly grid: NameGrid;
  readonly elements: ReadonlyArray<Element>;
}

export interface RemotePatch {
  readonly elements: ReadonlyArray<Element>;
  readonly removed: ReadonlyArray<Id>;
  readonly name?: string;
  readonly canvas?: CanvasFrame;
  readonly grid?: NameGrid;
}

export type PrepareSource =
  | { readonly kind: "load"; readonly project: LoadedProject }
  | { readonly kind: "patch"; readonly expectedGeneration: number; readonly patch: RemotePatch };

export interface Prepared {
  readonly source: PrepareSource["kind"];
  readonly baseRevision: number;
  readonly kept: SessionKeep | null;
  readonly done: boolean;
  step(budgetMs: number): boolean;
  attach(index: BuiltIndex): void;
  cancel(): void;
}

export interface DocumentRead {
  readonly byId: ReadonlyMap<Id, Element>;
  readonly order: ReadonlyArray<Id>;
  readonly rank: ReadonlyMap<Id, number>;
  readonly name: string;
  readonly canvas: CanvasFrame;
  readonly grid: NameGrid;
  readonly generation: number;
  readonly revision: number;
}

export interface Document extends DocumentRead {
  swap(prepared: Prepared): void;
  apply(changeSet: ChangeSet, direction: Direction): void;
  changesFrom(patch: RemotePatch): ChangeSet;
}
