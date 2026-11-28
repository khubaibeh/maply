export type Id = string;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Affine {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export type SegmentTag = "M" | "L" | "C" | "Q" | "Z";

export type NodeMode = "unspecified" | "corner" | "smooth" | "symmetric";

export interface PathChunk {
  readonly id: number;
  readonly version: number;
  readonly count: number;
  readonly byteLength: number;
  readonly meta: Uint8Array | null;
  tag(index: number): SegmentTag;
  x(index: number, slot: number): number;
  y(index: number, slot: number): number;
  metaAt(index: number): number;
}

export interface PathData {
  readonly chunks: ReadonlyArray<PathChunk>;
  readonly count: number;
  readonly byteLength: number;
  readonly hasMeta: boolean;
}

interface Base {
  readonly id: Id;
  readonly name: string;
  readonly orderKey: string;
  readonly locked: boolean;
  readonly visible: boolean;
}

interface Stroked {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
}

interface RectElement extends Base, Rect, Stroked {
  readonly type: "rect";
  readonly bindable: boolean;
}

interface CircleElement extends Base, Stroked {
  readonly type: "circle";
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly bindable: boolean;
}

export interface PathElement extends Base, Point, Stroked {
  readonly type: "path";
  readonly path: PathData;
  readonly closed: boolean;
  readonly bindable: boolean;
}

interface TextElement extends Base, Rect {
  readonly type: "text";
  readonly text: string;
  readonly fontSize: number;
  readonly fill: string;
  readonly bindable: false;
}

interface ImageElement extends Base, Rect {
  readonly type: "image";
  readonly assetId: string | null;
  readonly crop: Rect;
  readonly bindable: false;
}

export type Element = RectElement | CircleElement | PathElement | TextElement | ImageElement;

export type ElementType = Element["type"];

export type Tool = "select" | "hand" | "rect" | "circle" | "path" | "text" | "image";

export type NameIssue =
  | "empty"
  | "spaces"
  | "starts-with-number"
  | "starts-with-hyphen"
  | "invalid-symbols"
  | "duplicate";

export interface CanvasFrame extends Rect {
  readonly color: string;
}

export interface NameGrid {
  readonly headers: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
}

type ElementChange =
  | { readonly kind: "add"; readonly after: Element }
  | { readonly kind: "remove"; readonly before: Element }
  | { readonly kind: "update"; readonly before: Element; readonly after: Element };

interface CellChange {
  readonly row: number;
  readonly col: number;
  readonly before: string;
  readonly after: string;
}

type GridChange =
  | { readonly kind: "cells"; readonly cells: ReadonlyArray<CellChange> }
  | { readonly kind: "replace"; readonly before: NameGrid; readonly after: NameGrid };

export interface GroupTransform {
  readonly matrix: Affine;
  readonly margin: number;
  readonly members: Int32Array;
  readonly certified: boolean;
}

export interface ChangeSet {
  readonly label: string;
  readonly elements: ReadonlyArray<ElementChange>;
  readonly transform?: GroupTransform;
  readonly canvas?: { readonly before: CanvasFrame; readonly after: CanvasFrame };
  readonly name?: { readonly before: string; readonly after: string };
  readonly grid?: GridChange;
}
