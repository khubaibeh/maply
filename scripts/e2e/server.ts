import { Context, Data, Effect, Layer } from "effect"
import { createServer } from "vite"

export class ServerError extends Data.TaggedError("ServerError")<{
  readonly message: string
  readonly cause: unknown
}> {}

const fail = (action: string) => (cause: unknown) =>
  new ServerError({ message: `${action}: ${cause instanceof Error ? cause.message : String(cause)}`, cause })

export class AppServer extends Context.Service<AppServer, {
  readonly url: (path: string) => string
}>()("e2e/AppServer") {
  static readonly layer = Layer.effect(
    AppServer,
    Effect.gen(function*() {
      const server = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => createServer({ server: { port: 0, host: "127.0.0.1" }, logLevel: "error" }),
          catch: fail("create the vite server")
        }),
        (server) => Effect.promise(() => server.close())
      )
      yield* Effect.tryPromise({ try: () => server.listen(), catch: fail("start the vite server") })
      const address = server.httpServer?.address()
      if (typeof address !== "object" || address === null) {
        return yield* new ServerError({ message: "the vite server has no TCP address", cause: address })
      }
      const origin = `http://127.0.0.1:${address.port}`
      return { url: (path) => `${origin}${path}` }
    })
  )
}
