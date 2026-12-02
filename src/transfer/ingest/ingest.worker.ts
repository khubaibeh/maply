import { ingestBytes, type IngestOutcome } from "./ingest.ts"

const scope = self as unknown as {
  postMessage(message: IngestOutcome): void
  onmessage: ((event: MessageEvent<{ readonly name: string; readonly bytes: ArrayBuffer }>) => void) | null
}

scope.onmessage = (event) => {
  void ingestBytes(event.data.name, new Uint8Array(event.data.bytes)).then(
    (outcome) => scope.postMessage(outcome),
    () => scope.postMessage({ kind: "failed", reason: "unreadable" })
  )
}
