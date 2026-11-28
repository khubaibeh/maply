import type { DocumentRead, Direction } from "../engine/document.ts";
import type { BuiltIndex, SnapIndex } from "../engine/indexes.ts";
import type { SceneChange } from "../engine/publisher.ts";
import type { View } from "../engine/session.ts";
import type { Affine } from "../model.ts";
import type { Bitmap, Tile, TileKey } from "./tiles.ts";

interface Step {
  readonly base: number;
  readonly target: number;
  readonly direction: Direction;
}

export type MirrorDelta =
  | (Step & { readonly kind: "transform"; readonly members: Int32Array; readonly matrix: Affine; readonly margin: number })
  | (Step & { readonly kind: "elements"; readonly data: ArrayBuffer; readonly removed: Int32Array })
  | (Step & { readonly kind: "order"; readonly slots: Int32Array })
  | { readonly kind: "reset"; readonly target: number; readonly data: ReadonlyArray<ArrayBuffer> };

export type ScrubField = "fill" | "stroke";

export type RasterJob =
  | { readonly kind: "tiles"; readonly revision: number; readonly keys: ReadonlyArray<TileKey> }
  | { readonly kind: "layers"; readonly revision: number; readonly selectionRevision: number; readonly plan: "run" | "lift"; readonly view: View }
  | { readonly kind: "keys"; readonly revision: number; readonly selectionRevision: number; readonly field: ScrubField; readonly oneKey: boolean; readonly view: View }
  | { readonly kind: "index"; readonly revision: number }
  | { readonly kind: "snap"; readonly revision: number; readonly selectionRevision: number };

export type RasterResult =
  | { readonly kind: "tiles"; readonly tiles: ReadonlyArray<Tile> }
  | { readonly kind: "layers"; readonly revision: number; readonly selectionRevision: number; readonly plan: "run" | "lift"; readonly bitmaps: ReadonlyArray<Bitmap> }
  | { readonly kind: "keys"; readonly revision: number; readonly selectionRevision: number; readonly field: ScrubField; readonly bitmaps: ReadonlyArray<Bitmap> }
  | { readonly kind: "index"; readonly index: BuiltIndex }
  | { readonly kind: "snap"; readonly snap: SnapIndex }
  | { readonly kind: "resync"; readonly revision: number }
  | { readonly kind: "failed"; readonly reason: string };

export interface Mirror {
  readonly acked: number;
  readonly pending: number;
  readonly pinnedBytes: number;
  enqueue(change: SceneChange): void;
  encode(budgetMs: number): MirrorDelta | null;
  snapshot(document: DocumentRead): void;
}

export interface RasterPort {
  readonly alive: boolean;
  readonly workers: 1;
  readonly inFlight: number;
  send(delta: MirrorDelta): void;
  post(job: RasterJob): void;
  sleep(): void;
  fallback(): void;
}
