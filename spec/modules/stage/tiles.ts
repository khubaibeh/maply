import type { SceneChange } from "../engine/publisher.ts";
import type { View } from "../engine/session.ts";

export interface Bitmap {
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  close(): void;
}

export interface TileKey {
  readonly generation: number;
  readonly revision: number;
  readonly scale: number;
  readonly dpr: number;
  readonly col: number;
  readonly row: number;
  readonly assets: number;
}

export interface Tile {
  readonly key: TileKey;
  readonly bitmap: Bitmap;
}

export type Coverage = "exact" | "scaled" | "overview";

export interface TileSet {
  readonly count: number;
  readonly coverage: Coverage;
  readonly revision: number;
}

export interface TileLimits {
  readonly tilePx: 512;
  readonly budgetBytes: 134_217_728;
  readonly inFlight: 2;
  readonly zoomWaitMs: 150;
  readonly exactWithinMs: 1000;
}

export interface Tiles {
  readonly limits: TileLimits;
  readonly bytes: number;
  readonly overview: Tile | null;
  visible(view: View, into: TileSet): TileSet;
  missing(view: View): ReadonlyArray<TileKey>;
  put(tile: Tile): boolean;
  invalidate(change: SceneChange): void;
  trim(): void;
  free(): void;
}
