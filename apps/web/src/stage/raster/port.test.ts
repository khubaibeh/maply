import { describe, expect, it } from "vitest"
import { RasterPort } from "./port.ts"
import type { FromWorker, ToWorker } from "./protocol.ts"

const layerJob = (job: number): ToWorker => ({
  kind: "layer",
  job,
  variant: 0,
  x: 0,
  y: 0,
  scale: 1,
  width: 16,
  height: 16
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

describe("raster port", () => {
  it("frees its job slots and stops taking jobs when drawing fails on the main thread", async () => {
    const received: Array<FromWorker> = []
    const port = new RasterPort((message) => received.push(message), false)
    port.send(layerJob(1))
    port.send(layerJob(2))
    await settle()
    expect(received.map((message) => message.kind)).toEqual(["failed"])
    expect(port.inFlight).toBe(0)
    port.send(layerJob(3))
    await settle()
    expect(port.inFlight).toBe(0)
    expect(received.length).toBe(1)
    port.close()
  })
})
