import type { Task } from "../_decorators.ts";
import type { CanvasFrame, NameGrid } from "../model.ts";
import type { Head, ProjectId, SlotKey } from "../project/store.ts";
import type { View } from "../engine/session.ts";
import type { ElementPage, PayloadPage } from "./pages.ts";

export interface StoredMeta {
  readonly name: string;
  readonly canvas: CanvasFrame;
  readonly grid: NameGrid;
  readonly view: View;
}

export interface PageBatch {
  readonly pages: ReadonlyArray<ElementPage>;
  readonly payloads: ReadonlyArray<PayloadPage>;
  readonly bytes: number;
  readonly next: number | null;
}

export type Bridge =
  | { readonly kind: "bridge"; readonly at: Head; readonly keys: ReadonlyArray<SlotKey> }
  | { readonly kind: "gap" };

export interface Reader {
  head(project: ProjectId): Task<Head | null>;
  meta(project: ProjectId): Task<StoredMeta>;
  pages(project: ProjectId, from: number): Task<PageBatch>;
  bridge(project: ProjectId, since: Head): Task<Bridge>;
  overlay(project: ProjectId, keys: ReadonlyArray<SlotKey>): Task<PageBatch>;
}
