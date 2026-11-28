import type { ChangeSet, ElementType, Id, NameIssue, Point, Rect } from "../model.ts";
import type { Direction, DocumentRead } from "./document.ts";
import type { TopicMask } from "./publisher.ts";
import type { SelectionRef, View } from "./session.ts";

interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly id: Id;
  readonly orderKey: string;
}

interface RTree {
  readonly root: Box;
}

interface MaxHeap {
  readonly live: number;
  readonly stale: number;
  peek(): number;
}

export interface SnapIndex {
  readonly revision: number;
  readonly selectionRevision: number;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly owners: ReadonlyArray<Id>;
}

export interface IndexRead {
  readonly boxes: ReadonlyMap<Id, Box>;
  readonly names: ReadonlyMap<string, ReadonlySet<Id>>;
  readonly nameRows: ReadonlyMap<string, ReadonlyArray<number>>;
  readonly ownIssues: ReadonlyMap<Id, ReadonlyArray<NameIssue>>;
  readonly issueCount: number;
  readonly locked: ReadonlySet<Id>;
  readonly docAssetRefs: ReadonlyMap<string, number>;
  readonly types: Readonly<Record<ElementType, number>>;
  readonly minSize: { readonly width: MaxHeap; readonly height: MaxHeap };
  search(rect: Rect, into: Array<Id>): number;
  pick(point: Point, tolerance: number): Id | null;
}

export interface Indexes extends IndexRead {
  readonly tree: RTree;
  apply(changeSet: ChangeSet, direction: Direction): TopicMask;
  rebuild(document: DocumentRead): void;
  snapTargets(selection: SelectionRef, view: View): SnapIndex | null;
}
