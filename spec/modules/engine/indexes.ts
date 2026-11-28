import type { Affine, ChangeSet, ElementType, Id, NameIssue, Point, Rect } from "../model.ts";
import type { Direction, Prepared } from "./document.ts";
import type { TopicMask } from "./publisher.ts";
import type { SelectionRef, View } from "./session.ts";

interface FlatTree {
  readonly revision: number;
  readonly count: number;
  readonly nodeSize: 16;
  readonly boxes: Float64Array;
  readonly entries: Int32Array;
  readonly orderKeys: ReadonlyArray<string>;
}

interface DeltaTree {
  readonly size: number;
  readonly live: number;
}

interface Group {
  readonly id: number;
  readonly matrix: Affine;
  readonly margin: number;
  readonly version: number;
  readonly members: { readonly base: number; readonly delta: ReadonlyArray<number> };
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
  readonly owners: Int32Array;
}

export interface BuiltIndex {
  readonly revision: number;
  readonly tree: FlatTree;
  readonly entryOf: Int32Array;
}

export interface IndexLimits {
  readonly groups: 16;
  readonly forest: 4;
  readonly snapSteps: 64;
  readonly catchUpMs: 1;
  readonly rebuildWithinMs: 300;
}

export interface IndexRead {
  readonly slotOf: ReadonlyMap<Id, number>;
  readonly idOf: ReadonlyArray<Id>;
  readonly names: ReadonlyMap<string, Id | ReadonlySet<Id>>;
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
  readonly limits: IndexLimits;
  readonly base: FlatTree;
  readonly groupOf: Int32Array;
  readonly groups: ReadonlyArray<Group>;
  readonly forest: ReadonlyArray<DeltaTree>;
  readonly unfoldedSince: number | null;
  readonly replayCost: number;
  readonly drops: number;
  readonly snap: SnapIndex | null;
  apply(changeSet: ChangeSet, direction: Direction): TopicMask;
  swap(prepared: Prepared): void;
  snapTargets(selection: SelectionRef, view: View): SnapIndex | null;
  install(built: BuiltIndex): "installed" | "over-cap" | "stale";
  replay(budgetMs: number): boolean;
  installSnap(snap: SnapIndex): boolean;
}
