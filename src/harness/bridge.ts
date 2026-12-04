import { Effect, Layer, Queue } from "effect"
import { RpcSerialization, RpcServer } from "effect/rpc"
import type { Bridge } from "./contract.ts"

declare global {
  interface Window extends Bridge {}
}

export const PageProtocol = Layer.effect(
  RpcServer.Protocol,
  RpcServer.Protocol.make(Effect.fnUntraced(function*(request) {
    const run = Effect.runForkWith(yield* Effect.context<never>())
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        window.harnessRequest = (message) => {
          run(request(0, message))
        }
      }),
      () => Effect.sync(() => Reflect.deleteProperty(window, "harnessRequest"))
    )
    return {
      disconnects: yield* Queue.make<number>(),
      send: (_client, response) => Effect.promise(() => window.harnessReply(response)),
      end: () => Effect.void,
      clientIds: Effect.succeed(new Set([0])),
      initialMessage: Effect.succeedNone,
      supportsAck: false,
      supportsTransferables: false,
      supportsSpanPropagation: false,
      supportsNotifications: false,
      codecFor: RpcSerialization.json.codecFor
    }
  }))
)
