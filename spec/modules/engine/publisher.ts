import type { ChangeSet } from "../model.ts";
import type { Direction } from "./document.ts";
import type { SelectionRef } from "./session.ts";

export type TopicName =
  | "doc"
  | "selection"
  | "summary"
  | "camera"
  | "hover"
  | "gesture"
  | "points"
  | "rows"
  | "grid"
  | "resources"
  | "access";

export type TopicMask = number;

export declare const Topic: { readonly [Name in TopicName]: TopicMask };

export interface Commit {
  readonly generation: number;
  readonly revision: number;
  readonly changeSet: ChangeSet;
  readonly direction: Direction;
  readonly selection: SelectionRef;
  readonly invalidated: TopicMask;
}

export type SceneChange =
  | { readonly kind: "commit"; readonly commit: Commit }
  | { readonly kind: "remote"; readonly revision: number; readonly changeSet: ChangeSet }
  | { readonly kind: "load"; readonly generation: number };

export interface Publisher {
  mark(topics: TopicMask): void;
  commit(commit: Commit): void;
  remote(revision: number, changeSet: ChangeSet): void;
  flush(): void;
  settle(): void;
  attachDriver(wake?: () => void, settle?: () => void): () => void;
  onCommit(listener: (commit: Commit) => void): () => void;
  onScene(listener: (change: SceneChange) => void): () => void;
  onFrame(topics: TopicMask, listener: (changed: TopicMask) => void): () => void;
  reset(generation: number): void;
  close(): void;
}
