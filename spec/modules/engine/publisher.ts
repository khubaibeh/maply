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

export interface Publisher {
  mark(topics: TopicMask): void;
  commit(commit: Commit): void;
  flush(): void;
  attachDriver(): () => void;
  onCommit(listener: (commit: Commit) => void): () => void;
  onFrame(topics: TopicMask, listener: (changed: TopicMask) => void): () => void;
  reset(generation: number): void;
  close(): void;
}
