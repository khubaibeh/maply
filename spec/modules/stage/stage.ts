import type { Client } from "../_decorators.ts";
import { Compositor, EngineView, Input, Layers, Mirror, RasterPort, ScrubKeys, Tiles } from "./parts.ts";
import type { RasterResult } from "./raster.ts";

class StageController {
  static *mount() {
    const engine = yield* EngineView;
    const mirror = yield* Mirror;
    const tiles = yield* Tiles;
    const input = yield* Input;

    const detach = engine.attachStage(() => input.wake(), () => input.settle());
    const stop = engine.onScene((change) => {
      mirror.enqueue(change);
      tiles.invalidate(change);
    });
    mirror.snapshot(engine.scene().document);
    return () => {
      stop();
      detach();
    };
  }

  static *frame() {
    const engine = yield* EngineView;
    const input = yield* Input;
    const tiles = yield* Tiles;
    const layers = yield* Layers;
    const compositor = yield* Compositor;

    const scene = engine.scene();
    const sample = input.latest();
    if (input.gesture !== null && sample !== null) {
      if (input.released) {
        engine.commitGesture(input.gesture, sample);
        layers.hold();
      } else {
        engine.moveGesture(input.gesture, sample);
      }
      input.clear();
    }
    engine.flush();
    const shown = tiles.visible(scene.camera, compositor.scratch);
    compositor.draw(shown, layers.current, scene.session.gesture !== null && layers.current === null);
  }

  static *selectionChanged() {
    const engine = yield* EngineView;
    const layers = yield* Layers;
    const raster = yield* RasterPort;

    const scene = engine.scene();
    const selection = scene.session.selection;
    const plan = layers.planFor(selection, scene.document);
    if (plan !== "run" && plan !== "lift") return;
    raster.post({ kind: "layers", revision: scene.document.revision, selectionRevision: selection.revision, plan, view: scene.camera });
  }

  static *received(result: RasterResult) {
    const engine = yield* EngineView;
    const raster = yield* RasterPort;
    const mirror = yield* Mirror;
    const tiles = yield* Tiles;
    const layers = yield* Layers;
    const scrub = yield* ScrubKeys;
    const compositor = yield* Compositor;

    const scene = engine.scene();
    switch (result.kind) {
      case "tiles":
        for (const tile of result.tiles) if (!tiles.put(tile)) tile.bitmap.close();
        if (layers.holding && tiles.visible(scene.camera, compositor.scratch).coverage === "exact") layers.release();
        return;
      case "layers":
        if (!layers.accept(result)) for (const bitmap of result.bitmaps) bitmap.close();
        return;
      case "keys":
        if (!scrub.accept(result.field, result.bitmaps)) for (const bitmap of result.bitmaps) bitmap.close();
        return;
      case "index":
        engine.installIndex(result.index);
        return;
      case "snap":
        engine.installSnap(result.snap);
        return;
      case "resync":
        mirror.snapshot(scene.document);
        return;
      case "failed":
        raster.fallback();
        return;
    }
  }

  static *pump(budgetMs: number) {
    const engine = yield* EngineView;
    const mirror = yield* Mirror;
    const raster = yield* RasterPort;
    const tiles = yield* Tiles;

    const scene = engine.scene();
    const delta = mirror.encode(budgetMs);
    if (delta !== null) raster.send(delta);
    if (engine.indexDue()) raster.post({ kind: "index", revision: scene.document.revision });
    if (raster.inFlight < tiles.limits.inFlight) {
      const keys = tiles.missing(scene.camera);
      if (keys.length > 0) raster.post({ kind: "tiles", revision: scene.document.revision, keys });
    }
    engine.replayIndex(budgetMs);
  }

  static *hidden() {
    const tiles = yield* Tiles;
    const raster = yield* RasterPort;

    tiles.free();
    raster.sleep();
  }
}

export type StageClient = Client<typeof StageController>;
