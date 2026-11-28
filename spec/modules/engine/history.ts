import type { ChangeSet } from "../model.ts";
import type { PointKeep, SelectionRef } from "./session.ts";

interface HistoryRecord {
  readonly label: string;
  readonly changeSet: ChangeSet;
  readonly selectionBefore: SelectionRef;
  readonly selectionAfter: SelectionRef;
  readonly coalesce: string | null;
  readonly pointsBefore: PointKeep | null;
  readonly pointsAfter: PointKeep | null;
}

interface HistoryEntry extends HistoryRecord {
  readonly beforeBytes: number;
  readonly afterBytes: number;
  readonly structuralBytes: number;
}

export interface History {
  readonly undo: ReadonlyArray<HistoryEntry>;
  readonly redo: ReadonlyArray<HistoryEntry>;
  readonly retainedBytes: number;
  readonly limit: { readonly entries: 200; readonly bytes: 67_108_864 };
  readonly pins: ReadonlyMap<string, number>;
  clear(): void;
  record(entry: HistoryRecord): void;
  takeUndo(): HistoryEntry | undefined;
  takeRedo(): HistoryEntry | undefined;
  putUndo(entry: HistoryEntry): void;
  putRedo(entry: HistoryEntry): void;
}
