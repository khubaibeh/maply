import { Effect } from "effect"
import { ingestBytes, ingestLimits, type IngestOutcome } from "./ingest.ts"

const inWorker = (name: string, bytes: ArrayBuffer): Effect.Effect<IngestOutcome> =>
  Effect.callback<IngestOutcome>((resume) => {
    let worker: Worker
    try {
      worker = new Worker(new URL("./ingest.worker.ts", import.meta.url), { type: "module" })
    } catch {
      resume(Effect.promise(() => ingestBytes(name, new Uint8Array(bytes))))
      return
    }
    worker.onmessage = (event: MessageEvent<IngestOutcome>) => {
      worker.terminate()
      resume(Effect.succeed(event.data))
    }
    worker.onerror = () => {
      worker.terminate()
      resume(Effect.promise(() => ingestBytes(name, new Uint8Array(bytes))))
    }
    worker.postMessage({ name, bytes })
    return Effect.sync(() => worker.terminate())
  })

export const ingestFile = (file: File): Effect.Effect<IngestOutcome> =>
  Effect.gen(function*() {
    if (file.size > ingestLimits.fileBytes) return { kind: "failed", reason: "too-big" } as const
    const read = yield* Effect.result(Effect.tryPromise(() => file.arrayBuffer()))
    if (read._tag === "Failure") return { kind: "failed", reason: "unreadable" } as const
    const bytes = read.success
    if (typeof Worker === "undefined") return yield* Effect.promise(() => ingestBytes(file.name, new Uint8Array(bytes)))
    return yield* inWorker(file.name, bytes)
  })
