import type { ToWorker } from "./protocol.ts"
import { seenStamp } from "../../domain/path/path.ts"
import { RasterCore } from "./raster.ts"

const scope = self as unknown as {
  postMessage(message: unknown, transfer: Array<Transferable>): void
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
}

seenStamp(Date.now() * 1000)

const core = new RasterCore((message, transfer) => scope.postMessage(message, transfer))

scope.onmessage = (event) => core.handle(event.data)
