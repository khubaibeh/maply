import type { CanvasFrame, ChangeSet, Element, Id, NameGrid } from "../model.ts";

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
  replace(project: LoadedProject): void;
  apply(changeSet: ChangeSet, direction: Direction): void;
  changesFrom(patch: RemotePatch): ChangeSet;
}
