import type { ChangeSet, Id, Point, Rect } from "../model.ts";
import type { Direction, DocumentRead } from "./document.ts";
import type { SnapIndex } from "./indexes.ts";
import type { RowFilter } from "./projections.ts";
import type { TopicMask } from "./publisher.ts";

export interface SelectionRef {
  readonly revision: number;
  readonly size: number;
  readonly ids: ReadonlyArray<Id>;
  readonly membership: ReadonlySet<Id>;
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
  | { readonly kind: "vertex"; readonly at: Point; readonly id: Id; readonly index: number }
  | { readonly kind: "crop"; readonly at: Point; readonly id: Id }
  | { readonly kind: "style"; readonly field: "fill" | "stroke" | "strokeWidth" };

export interface GestureSample {
  readonly x: number;
  readonly y: number;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly mod: boolean;
  readonly value?: string | number;
}

interface Affine {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

type Preview =
  | { readonly kind: "transform"; readonly matrix: Affine; readonly copy: boolean }
  | { readonly kind: "style"; readonly field: string; readonly value: string | number }
  | { readonly kind: "vertex"; readonly id: Id; readonly index: number; readonly to: Point }
  | { readonly kind: "crop"; readonly id: Id; readonly crop: Rect }
  | { readonly kind: "marquee"; readonly rect: Rect; readonly inside: boolean; readonly add: boolean };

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
  readonly view: View;
}

export interface Session {
  readonly selection: SelectionRef;
  readonly anchor: Id | null;
  readonly hovered: Id | null;
  readonly cropTarget: Id | null;
  readonly gesture: GestureState | null;
  replace(selection: SelectionRef): TopicMask;
  reconcile(changeSet: ChangeSet, direction: Direction): TopicMask;
  hover(id: Id | null): TopicMask;
  start(intent: GestureIntent, revision: number, snap: SnapIndex | null): GestureState;
  preview(sample: GestureSample): void;
  end(): GestureState | null;
  reset(): void;
  keep(view: View): SessionKeep;
  restore(keep: SessionKeep, document: DocumentRead): TopicMask;
}

export interface View {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Camera extends View {
  set(view: View): TopicMask;
}
