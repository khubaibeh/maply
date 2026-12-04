import { Effect, type Scope } from "effect"
import { RpcClient, RpcClientError, type RpcGroup, type RpcMessage, RpcSerialization } from "effect/rpc"
import type { BrowserContextOptions } from "playwright-core"
import { type Bridge, Harness } from "../../../src/harness/contract.ts"
import { Browser, type Session } from "../browser.ts"
import { AppServer } from "../server.ts"
import type { DriverError, Tab } from "../tab.ts"

declare const harnessRequest: Bridge["harnessRequest"]

const reply = "harnessReply" satisfies keyof Bridge

export type HarnessClient = RpcClient.RpcClient<RpcGroup.Rpcs<typeof Harness>, RpcClientError.RpcClientError>

export interface HarnessPage {
  readonly tab: Tab
  readonly harness: HarnessClient
  readonly reload: Effect.Effect<void, DriverError>
}

const gone = (event: string) =>
  new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({ message: `the harness page fired ${event} before it replied`, cause: event })
  })

const protocol = (tab: Tab) =>
  RpcClient.Protocol.make(Effect.fnUntraced(function*(write, clients) {
    const deliver = Effect.runForkWith(yield* Effect.context<never>())
    const broadcast = (message: RpcMessage.FromServerEncoded) => {
      deliver(Effect.forEach(clients, (client) => write(client, message), { discard: true }))
    }
    yield* tab.use("listen for harness replies", (page) => {
      page.on("crash", () => broadcast({ _tag: "ClientProtocolError", error: gone("crash") }))
      page.on("close", () => broadcast({ _tag: "ClientProtocolError", error: gone("close") }))
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) broadcast({ _tag: "ClientProtocolError", error: gone("framenavigated") })
      })
      return page.exposeBinding(reply, (_source, message: RpcMessage.FromServerEncoded) => broadcast(message))
    })
    return {
      send: (_client, request) =>
        tab.use(`send a harness ${request._tag}`, (page) => page.evaluate((message) => harnessRequest(message), request)).pipe(
          Effect.mapError((error) =>
            new RpcClientError.RpcClientError({
              reason: new RpcClientError.RpcClientDefect({ message: error.message, cause: error.cause })
            })
          )
        ),
      supportsAck: false,
      supportsTransferables: false,
      codecFor: RpcSerialization.json.codecFor
    }
  }))

const ready = (tab: Tab) =>
  tab.use("wait for the harness", (page) => page.waitForFunction(() => typeof harnessRequest === "function")).pipe(Effect.asVoid)

const connect = (
  options: BrowserContextOptions,
  open: (session: Session, url: string) => Effect.Effect<Tab, DriverError, Scope.Scope>
) =>
  Effect.gen(function*() {
    const browser = yield* Browser
    const server = yield* AppServer
    const session = yield* browser.session(options)
    const tab = yield* open(session, server.url("/harness.html"))
    const harness = yield* RpcClient.make(Harness).pipe(Effect.provideServiceEffect(RpcClient.Protocol, protocol(tab)))
    yield* ready(tab)
    return { tab, harness, reload: Effect.andThen(tab.reload, ready(tab)) } satisfies HarnessPage
  })

export const openHarness = (options: BrowserContextOptions) => connect(options, (session, url) => session.open(url, "page"))

export const openLoudHarness = (options: BrowserContextOptions) =>
  connect(options, (session, url) => session.openLoud(url, "page"))
