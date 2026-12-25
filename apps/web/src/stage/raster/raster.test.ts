import { afterEach, describe, expect, it, vi } from "vitest"
import type { FromWorker } from "./protocol.ts"
import { RasterCore } from "./raster.ts"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const sendAsset = (core: RasterCore, id: string) => core.handle({ kind: "asset", id, bytes: new ArrayBuffer(1), type: id })

describe("raster core images", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("closes its images on a new document and decodes them again after", async () => {
    const closed: Array<string> = []
    vi.stubGlobal("createImageBitmap", async (blob: Blob) => ({ width: 4, height: 3, close: () => closed.push(blob.type) }))
    const posted: Array<FromWorker> = []
    const core = new RasterCore((message) => posted.push(message))
    sendAsset(core, "a")
    await settle()
    expect(core.assetView.size("a")?.width).toBe(4)
    core.handle({ kind: "reset", generation: 2, revision: 0 })
    expect(core.assetView.image("a")).toBe(null)
    expect(closed).toEqual(["a"])
    sendAsset(core, "b")
    core.handle({ kind: "reset", generation: 3, revision: 0 })
    await settle()
    expect(core.assetView.image("b")).toBe(null)
    expect(closed).toEqual(["a", "b"])
    sendAsset(core, "a")
    await settle()
    expect(core.assetView.image("a")).not.toBe(null)
    expect(posted.filter((message) => message.kind === "asset").map((message) => message.kind === "asset" && message.id)).toEqual(["a", "a"])
  })
})
