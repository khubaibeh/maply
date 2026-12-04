import { Context, Effect, Layer, Option, Ref } from "effect"
import { EngineInstance } from "../engine/service.ts"
import { Stage, type StageStats } from "../stage/stage.ts"
import { NoStage, WaitTimeout } from "./contract.ts"

export class Host extends Context.Service<Host, HTMLElement>()("mappd/harness/Host") {
  static readonly layer = Layer.effect(
    Host,
    Effect.sync(() => document.getElementById("host")).pipe(Effect.flatMap(Effect.fromNullishOr), Effect.orDie)
  )
}

export interface ProbeLog {
  readonly lags: ReadonlyArray<number>
  readonly frameGaps: ReadonlyArray<number>
  readonly longTasks: ReadonlyArray<number>
}

export class Probes extends Context.Service<Probes, {
  readonly onFrame: (stats: StageStats, now: number) => void
  readonly firstPaint: () => number
  readonly opening: Effect.Effect<number>
  readonly reset: Effect.Effect<void>
  readonly clearLongTasks: Effect.Effect<void>
  readonly longTasks: Effect.Effect<ReadonlyArray<number>>
  readonly composes: Effect.Effect<ReadonlyArray<number>>
  readonly log: Effect.Effect<ProbeLog>
}>()("mappd/harness/Probes") {
  static readonly layer = Layer.effect(
    Probes,
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const lags: Array<number> = []
      const frameGaps: Array<number> = []
      const longTasks: Array<number> = []
      const composes: Array<number> = []
      let lastFrame = 0
      let lastInput = 0
      let firstPaint = 0
      let opened = 0

      yield* Effect.acquireRelease(
        Effect.try(() => {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) longTasks.push(entry.duration)
          })
          observer.observe({ type: "longtask", buffered: false })
          return observer
        }).pipe(Effect.option),
        (observer) => Effect.sync(() => Option.map(observer, (found) => found.disconnect()))
      )

      return {
        onFrame: (stats, now) => {
          composes.push(stats.composeMs)
          if (lastFrame > 0) frameGaps.push(now - lastFrame)
          lastFrame = now
          if (stats.lastInputFrameAt > 0 && stats.lastInputAt !== lastInput && stats.lastInputFrameAt >= stats.lastInputAt) {
            lastInput = stats.lastInputAt
            lags.push(stats.lastInputFrameAt - stats.lastInputAt)
          }
          if (firstPaint === 0 && opened > 0 && stats.exact && engine.document.byId.size > 0) firstPaint = now - opened
        },
        firstPaint: () => firstPaint,
        opening: Effect.sync(() => {
          firstPaint = 0
          opened = performance.now()
          return opened
        }),
        reset: Effect.sync(() => {
          lags.length = 0
          frameGaps.length = 0
          lastFrame = 0
          longTasks.length = 0
        }),
        clearLongTasks: Effect.sync(() => {
          longTasks.length = 0
        }),
        longTasks: Effect.sync(() => longTasks.slice()),
        composes: Effect.sync(() => composes.splice(0)),
        log: Effect.sync(() => ({ lags: lags.slice(), frameGaps: frameGaps.slice(), longTasks: longTasks.slice() }))
      }
    })
  )
}

export class Stages extends Context.Service<Stages, {
  readonly mount: Effect.Effect<Stage>
  readonly current: Effect.Effect<Stage, NoStage>
}>()("mappd/harness/Stages") {
  static readonly layer = Layer.effect(
    Stages,
    Effect.gen(function*() {
      const host = yield* Host
      const engine = yield* EngineInstance
      const probes = yield* Probes
      const slot = yield* Ref.make(Option.none<Stage>())
      const close = Ref.getAndSet(slot, Option.none()).pipe(
        Effect.map(Option.map((stage) => stage.close())),
        Effect.asVoid
      )
      yield* Effect.addFinalizer(() => close)
      return {
        mount: Effect.gen(function*() {
          yield* close
          const stage = new Stage(host, engine, { now: () => performance.now() })
          stage.probe = probes.onFrame
          yield* Ref.set(slot, Option.some(stage))
          return stage
        }),
        current: Ref.get(slot).pipe(
          Effect.flatMap(Option.match({ onNone: () => Effect.fail(new NoStage()), onSome: Effect.succeed }))
        )
      }
    })
  )
}

export const frames = (count: number) =>
  Effect.callback<void>((resume) => {
    let left = count
    let id = requestAnimationFrame(function step() {
      if (--left <= 0) resume(Effect.void)
      else id = requestAnimationFrame(step)
    })
    return Effect.sync(() => cancelAnimationFrame(id))
  })

export const until = (test: () => boolean, timeoutMs: number) =>
  Effect.gen(function*() {
    const start = performance.now()
    while (!test()) {
      if (performance.now() - start > timeoutMs) return yield* new WaitTimeout({ ms: timeoutMs })
      yield* frames(1)
    }
    return performance.now() - start
  })

export const polled = (test: () => boolean, timeoutMs: number) =>
  Effect.gen(function*() {
    const start = performance.now()
    while (!test()) yield* Effect.sleep(10)
    return performance.now() - start
  }).pipe(Effect.timeoutOrElse({ duration: timeoutMs, orElse: () => Effect.fail(new WaitTimeout({ ms: timeoutMs })) }))

export const waited =<E, R>(wait: Effect.Effect<number, WaitTimeout | E, R>) =>
  wait.pipe(Effect.catchTag("WaitTimeout", () => Effect.succeed(-1)))
