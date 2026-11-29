import type { Affine, ChangeSet, Id, PathData, PathElement, Point, Rect } from "../model.ts";
import type { Direction } from "./document.ts";
import type { SnapIndex } from "./indexes.ts";
import type { RowFilter } from "./projections.ts";
import type { TopicMask } from "./publisher.ts";

export interface SelectionRef {
  readonly revision: number;
  readonly size: number;
  readonly ids: ReadonlyArray<Id>;
  readonly membership: ReadonlySet<Id>;
  readonly slots: Int32Array;
  readonly primary: Id | null;
}

export type SelectIntent =
  | { readonly kind: "set" | "add"; readonly ids: ReadonlyArray<Id> }
  | { readonly kind: "toggle"; readonly id: Id }
  | { readonly kind: "range"; readonly to: Id; readonly filter: RowFilter }
  | { readonly kind: "rect"; readonly rect: Rect; readonly inside: boolean; readonly add: boolean }
  | { readonly kind: "same"; readonly by: "type" | "fill" }
  | { readonly kind: "all" | "none" };

export type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

export type GestureId = number;

export type GestureIntent =
  | { readonly kind: "move" | "marquee"; readonly at: Point }
  | { readonly kind: "resize"; readonly at: Point; readonly handle: Handle }
  | { readonly kind: "style"; readonly field: "fill" | "stroke" | "strokeWidth" }
  | { readonly kind: "point-marquee"; readonly at: Point; readonly add?: boolean; readonly leave?: boolean }
  | PointIntent;

export type PointIntent =
  | { readonly kind: "anchors"; readonly at: Point; readonly node: number; readonly pull: boolean }
  | { readonly kind: "handle"; readonly at: Point; readonly node: number; readonly side: "in" | "out" }
  | { readonly kind: "bend"; readonly at: Point; readonly segment: number; readonly t: number }
  | { readonly kind: "point-box"; readonly at: Point; readonly handle: Handle | null };

export type PointFocus =
  | { readonly kind: "anchor"; readonly node: number }
  | { readonly kind: "handle"; readonly node: number; readonly side: "in" | "out" }
  | { readonly kind: "segment"; readonly segment: number };

export interface PointMarks {
  readonly anchors: ReadonlyArray<number>;
  readonly segments: ReadonlyArray<number>;
  readonly focus: PointFocus | null;
}

export type PointSelect =
  | { readonly kind: "set"; readonly marks: PointMarks }
  | { readonly kind: "anchor"; readonly node: number; readonly toggle: boolean }
  | { readonly kind: "segment"; readonly segment: number; readonly toggle: boolean }
  | { readonly kind: "all" | "none" | "toggle-focus" }
  | { readonly kind: "rect"; readonly rect: Rect; readonly add: boolean }
  | { readonly kind: "focus"; readonly focus: PointFocus | null }
  | { readonly kind: "traverse"; readonly step: 1 | -1 };

export interface PointKeep {
  readonly target: Id;
  readonly session: number;
  readonly path: PathData;
  readonly x: number;
  readonly y: number;
  readonly marks: PointMarks;
}

export interface PointEditor {
  readonly target: Id | null;
  readonly session: number;
  readonly element: PathElement | null;
  readonly marks: PointMarks;
  readonly active: boolean;
  lineage: number;
  begin(element: PathElement): void;
  bind(element: PathElement, marks?: PointMarks | null): void;
  setMarks(marks: PointMarks): boolean;
  end(): boolean;
  keep(): PointKeep | null;
  matches(keep: PointKeep | null, element: PathElement): boolean;
}

export interface GestureSample {
  readonly x: number;
  readonly y: number;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly mod: boolean;
  readonly value?: string | number;
}

type Preview =
  | { readonly kind: "transform"; readonly matrix: Affine; readonly copy: boolean }
  | { readonly kind: "style"; readonly field: string; readonly value: string | number }
  | { readonly kind: "marquee"; readonly rect: Rect; readonly inside: boolean; readonly add: boolean }
  | { readonly kind: "points"; readonly result: PathResult; readonly marks: PointMarks; readonly seq: number }
  | { readonly kind: "point-marquee"; readonly rect: Rect; readonly add: boolean; readonly leave: boolean };

type PathResult =
  | { readonly kind: "unchanged" }
  | { readonly kind: "rejected"; readonly reason: string }
  | { readonly kind: "changed"; readonly path: PathData; readonly remap: (key: number) => number | null };

export interface Guide {
  readonly axis: "x" | "y";
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

export interface GestureState {
  readonly id: GestureId;
  readonly intent: GestureIntent;
  readonly baseRevision: number;
  readonly selection: SelectionRef;
  readonly baseBounds: Rect | null;
  readonly preview: Preview;
  readonly guides: ReadonlyArray<Guide>;
  readonly snap: SnapIndex | null;
}

export interface SessionKeep {
  readonly selection: SelectionRef;
  readonly anchor: Id | null;
}

export interface Session {
  readonly selection: SelectionRef;
  readonly anchor: Id | null;
  readonly hovered: Id | null;
  readonly gesture: GestureState | null;
  readonly points: PointEditor;
  replace(selection: SelectionRef): TopicMask;
  reconcile(changeSet: ChangeSet, direction: Direction): TopicMask;
  hover(id: Id | null): TopicMask;
  start(intent: GestureIntent, revision: number, snap: SnapIndex | null): GestureState;
  preview(sample: GestureSample): void;
  end(): GestureState | null;
  reset(): void;
  keep(): SessionKeep;
  restore(kept: SessionKeep): TopicMask;
}

export interface View {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Camera extends View {
  set(view: View): TopicMask;
}
