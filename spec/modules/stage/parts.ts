import type { Part } from "../_decorators.ts";
import type { EngineClient } from "../engine/engine.ts";
import type { GestureId, GestureSample } from "../engine/session.ts";
import type { Layers as LayersPart, LayerSet, ScrubKeys as ScrubKeysPart } from "./layers.ts";
import type { Mirror as MirrorPart, RasterPort as RasterPortPart } from "./raster.ts";
import type { Tiles as TilesPart, TileSet } from "./tiles.ts";

export interface Input {
  readonly gesture: GestureId | null;
  readonly released: boolean;
  latest(): GestureSample | null;
  clear(): void;
  wake(): void;
  settle(): void;
}

export interface Compositor {
  readonly scratch: TileSet;
  draw(tiles: TileSet, layers: LayerSet | null, outline: boolean): void;
}

export declare const EngineView: Part<EngineClient>;
export declare const Input: Part<Input>;
export declare const Compositor: Part<Compositor>;
export declare const Tiles: Part<TilesPart>;
export declare const Mirror: Part<MirrorPart>;
export declare const RasterPort: Part<RasterPortPart>;
export declare const Layers: Part<LayersPart>;
export declare const ScrubKeys: Part<ScrubKeysPart>;
