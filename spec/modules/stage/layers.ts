import type { DocumentRead } from "../engine/document.ts";
import type { SelectionRef } from "../engine/session.ts";
import type { Bitmap } from "./tiles.ts";
import type { ScrubField } from "./raster.ts";

export type DragPlan = "all" | "run" | "lift" | "outline";

export interface LayerSet {
  readonly revision: number;
  readonly selectionRevision: number;
  readonly plan: DragPlan;
  readonly bitmaps: ReadonlyArray<Bitmap>;
}

export interface Layers {
  readonly current: LayerSet | null;
  readonly holding: boolean;
  planFor(selection: SelectionRef, document: DocumentRead): DragPlan;
  accept(set: LayerSet): boolean;
  hold(): void;
  release(): void;
}

export type ScrubRoute = "keys" | "sample";

export interface ScrubKeys {
  readonly field: ScrubField | null;
  readonly ready: boolean;
  routeFor(field: ScrubField | "strokeWidth"): ScrubRoute;
  accept(field: ScrubField, bitmaps: ReadonlyArray<Bitmap>): boolean;
  clear(): void;
}
