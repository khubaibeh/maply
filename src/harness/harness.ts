import { Effect, Layer } from "effect"
import { RpcServer } from "effect/rpc"
import { EngineInstance } from "../engine/service.ts"
import { Database, Persistence } from "../persistence/service.ts"
import { PageProtocol } from "./bridge.ts"
import { Harness } from "./contract.ts"
import { handlers } from "./handlers.ts"
import { Host, Probes, Stages } from "./stages.ts"

const database = "mappd-harness"

const Stored = Persistence.layerWith({ tickMs: 3_600_000 }).pipe(
  Layer.provideMerge(Layer.mergeAll(Database.layerWith({ factory: indexedDB, name: database }), EngineInstance.layer))
)

const Main = RpcServer.layer(Harness, { disableFatalDefects: true }).pipe(
  Layer.provide(Layer.mergeAll(handlers(database), PageProtocol)),
  Layer.provide(Stages.layer),
  Layer.provide(Probes.layer),
  Layer.provide(Layer.mergeAll(Stored, Host.layer))
)

Layer.launch(Main).pipe(Effect.tapCause(Effect.logError), Effect.runFork)
