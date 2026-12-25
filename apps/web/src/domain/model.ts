import type { PathData } from "./path/path.ts"

export type Id = string

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Affine {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

export type { PathChunk, PathData, SegmentTag } from "./path/path.ts"

interface Base {
  readonly id: Id
  readonly name: string
  readonly orderKey: string
  readonly locked: boolean
  readonly visible: boolean
}

interface Stroked {
  readonly fill: string
  readonly stroke: string
  readonly strokeWidth: number
}

export interface RectElement extends Base, Rect, Stroked {
  readonly type: "rect"
  readonly rotation?: number
  readonly bindable: boolean
}

export interface CircleElement extends Base, Stroked {
  readonly type: "circle"
  readonly cx: number
  readonly cy: number
  readonly r: number
  readonly bindable: boolean
}

export interface PathElement extends Base, Point, Stroked {
  readonly type: "path"
  readonly path: PathData
  readonly closed: boolean
  readonly bindable: boolean
}

export interface TextElement extends Base, Rect {
  readonly type: "text"
  readonly rotation?: number
  readonly text: string
  readonly fontSize: number
  readonly fill: string
  readonly bindable: false
}

export interface ImageElement extends Base, Rect {
  readonly type: "image"
  readonly rotation?: number
  readonly assetId: string | null
  readonly crop: Rect
  readonly bindable: false
}

export type Element = RectElement | CircleElement | PathElement | TextElement | ImageElement

export type ElementType = Element["type"]

export const elementTypes = ["rect", "circle", "path", "text", "image"] as const satisfies ReadonlyArray<ElementType>

export const bindableByDefault = { rect: true, circle: true, path: true, text: false, image: false } as const satisfies Record<ElementType, boolean>

export const canBind = (type: ElementType): boolean => type === "rect" || type === "circle" || type === "path"

export type Tool = "select" | "hand" | "rect" | "circle" | "path" | "text" | "image"

export type NameIssue =
  | "empty"
  | "spaces"
  | "starts-with-number"
  | "starts-with-hyphen"
  | "invalid-symbols"
  | "duplicate"
  | "reserved"

export interface CanvasFrame extends Rect {
  readonly color: string
}

export interface NameGrid {
  readonly headers: ReadonlyArray<string>
  readonly rows: ReadonlyArray<ReadonlyArray<string>>
}

export type ElementChange =
  | { readonly kind: "add"; readonly after: Element }
  | { readonly kind: "remove"; readonly before: Element }
  | { readonly kind: "update"; readonly before: Element; readonly after: Element }

export interface CellChange {
  readonly row: number
  readonly col: number
  readonly before: string
  readonly after: string
}

export interface ColumnSlice {
  readonly headers: ReadonlyArray<string>
  readonly cells: ReadonlyArray<ReadonlyArray<string>>
}

export type GridChange =
  | { readonly kind: "cells"; readonly cells: ReadonlyArray<CellChange> }
  | { readonly kind: "replace"; readonly before: NameGrid; readonly after: NameGrid }
  | {
    readonly kind: "rows"
    readonly at: number
    readonly removed: ReadonlyArray<ReadonlyArray<string>>
    readonly inserted: ReadonlyArray<ReadonlyArray<string>>
  }
  | { readonly kind: "moveRows"; readonly from: number; readonly count: number; readonly to: number }
  | { readonly kind: "columns"; readonly at: number; readonly removed: ColumnSlice; readonly inserted: ColumnSlice }
  | { readonly kind: "header"; readonly col: number; readonly before: string; readonly after: string }
  | { readonly kind: "batch"; readonly changes: ReadonlyArray<GridChange> }

export interface GroupTransform {
  readonly matrix: Affine
  readonly margin: number
  readonly members: Int32Array
  readonly certified: boolean
}

export interface SlotMove {
  readonly ids: ReadonlyArray<Id>
  readonly members: Int32Array
  readonly dx: number
  readonly dy: number
}

export interface ChangeSet {
  readonly label: string
  readonly elements: ReadonlyArray<ElementChange>
  readonly moves?: ReadonlyArray<SlotMove>
  readonly transform?: GroupTransform
  readonly turn?: true
  readonly canvas?: { readonly before: CanvasFrame; readonly after: CanvasFrame }
  readonly name?: { readonly before: string; readonly after: string }
  readonly grid?: GridChange
  readonly origin?: ChangeSet
}

export const touchCount = (changeSet: ChangeSet): number => {
  let n = changeSet.elements.length
  const moves = changeSet.moves
  if (moves !== undefined) for (const move of moves) n += move.members.length
  return n
}

export const changeBefore = (change: ElementChange): Element | null =>
  change.kind === "add" ? null : change.before

export const changeAfter = (change: ElementChange): Element | null =>
  change.kind === "remove" ? null : change.after

export const changeId = (change: ElementChange): Id =>
  change.kind === "add" ? change.after.id : change.before.id

export interface View {
  readonly x: number
  readonly y: number
  readonly zoom: number
}
