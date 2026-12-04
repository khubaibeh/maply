import { Effect } from "effect"
import { makeTurnedElements as makeElements, random } from "../domain/demo.ts"
import type { Element, Id, PathElement, RectElement } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder } from "../domain/path/path.ts"
import { defaultCanvas, emptyGrid, type LoadedProject } from "../engine/document.ts"
import { moveBy } from "../engine/edits.ts"
import { EngineInstance } from "../engine/service.ts"
import { Persistence } from "../persistence/service.ts"
import type { Stage } from "../stage/stage.ts"
import { type DragFrame, Harness, NoElement, type Puts, type TurnFrame } from "./contract.ts"
import {
  blankRecording,
  coverageRecording,
  dragRecording,
  inkOf,
  liftHold,
  makeRecorder,
  putsRecording,
  turnRecording
} from "./recorders.ts"
import { frames, Host, polled, Probes, Stages, until, waited } from "./stages.ts"
import { svgMatch, transfer } from "./transfer.ts"

const forget = (database: string) =>
  Effect.callback<void>((resume) => {
    const request = indexedDB.deleteDatabase(database)
    const done = () => resume(Effect.void)
    request.onsuccess = done
    request.onerror = done
    request.onblocked = done
  })

const nextTask = Effect.callback<void>((resume) => {
  const handle = setTimeout(() => resume(Effect.void), 0)
  return Effect.sync(() => clearTimeout(handle))
})

const bigPathElement = (knots: number): PathElement => {
  const builder = new PathBuilder().moveTo(0, 0, "smooth")
  for (let i = 1; i < knots; i++) {
    const x = i * 4
    const y = i % 2 === 0 ? 0 : 60
    builder.cubicTo(x - 3, 30, x - 1, y, x, y, "smooth")
  }
  return {
    id: "big",
    name: "big",
    orderKey: sequentialKeys(1)[0],
    locked: false,
    visible: true,
    type: "path",
    x: 100,
    y: 400,
    path: builder.build(),
    closed: false,
    fill: "none",
    stroke: "#111111",
    strokeWidth: 2,
    bindable: true
  }
}

const centre = (element: RectElement) => ({ x: element.x + element.width / 2, y: element.y + element.height / 2 })

const turnCorners = [{ sx: 1, sy: -1 }, { sx: -1, sy: -1 }, { sx: 1, sy: 1 }, { sx: -1, sy: 1 }] as const

export const handlers = (database: string) =>
  Harness.toLayer(Effect.gen(function*() {
    const engine = yield* EngineInstance
    const persistence = yield* Persistence
    const host = yield* Host
    const probes = yield* Probes
    const stages = yield* Stages
    const drags = yield* makeRecorder<ReadonlyArray<DragFrame>>("drag")
    const turns = yield* makeRecorder<ReadonlyArray<TurnFrame>>("turn")
    const blanks = yield* makeRecorder<ReadonlyArray<number>>("blank")
    const coverage = yield* makeRecorder<ReadonlyArray<ReadonlyArray<string>>>("coverage")
    const puts = yield* makeRecorder<Puts>("puts")
    const lift = yield* makeRecorder<void>("lift")
    const mount = Effect.andThen(
      Effect.forEach([drags, turns, blanks, coverage, puts, lift], (recorder) => recorder.drop, { discard: true }),
      stages.mount
    )

    const toScreen = (x: number, y: number) => {
      const view = engine.camera
      const rect = host.getBoundingClientRect()
      return { x: (x - view.x) * view.zoom + rect.left, y: (y - view.y) * view.zoom + rect.top }
    }

    const inView = (x: number, y: number) => {
      const view = engine.camera
      const rect = host.getBoundingClientRect()
      const sx = (x - view.x) * view.zoom
      const sy = (y - view.y) * view.zoom
      return sx > 40 && sy > 40 && sx < rect.width - 300 && sy < rect.height - 200
    }

    const visibleRects = () => {
      const view = engine.camera
      const rect = host.getBoundingClientRect()
      const into: Array<Id> = []
      engine.queryRect({ x: view.x, y: view.y, width: rect.width / view.zoom, height: rect.height / view.zoom }, into)
      return into.flatMap((id) => {
        const element = engine.document.byId.get(id)
        return element?.type === "rect" ? [element] : []
      })
    }

    const grabbable = (element: RectElement) => {
      const at = centre(element)
      return inView(at.x, at.y) && engine.pickAt(at, 0) === element.id
    }

    const install = (project: LoadedProject) =>
      Effect.gen(function*() {
        const prepared = engine.prepare({ kind: "load", project }, "fresh")
        while (!prepared.step(8)) yield* nextTask
        engine.install(prepared)
        engine.setMode("ready")
      })

    const exact = (stage: Stage, timeoutMs: number) => until(() => stage.stats.exact, timeoutMs)

    const withStage = <A>(use: (stage: Stage) => A) => Effect.map(stages.current, use)

    const elementOf = (id: Id) => {
      const element = engine.document.byId.get(id)
      return element === undefined ? Effect.fail(new NoElement({ id })) : Effect.succeed<Element>(element)
    }

    return Harness.of({
      clear: () => forget(database),
      create: ({ count, seed }) =>
        Effect.gen(function*() {
          const elements = makeElements(count, seed)
          yield* probes.clearLongTasks
          const start = performance.now()
          const id = yield* Effect.orDie(persistence.create({
            name: "harness",
            canvas: { ...defaultCanvas, width: 11_000, height: 11_000 },
            grid: emptyGrid,
            elements
          }))
          const total = performance.now() - start
          return { id, total, last: persistence.status().last?.kind ?? null, longTasks: yield* probes.longTasks }
        }),
      moveSave: () =>
        Effect.gen(function*() {
          engine.select({ kind: "all" })
          engine.run(moveBy(3, 3))
          engine.select({ kind: "none" })
          yield* probes.clearLongTasks
          const start = performance.now()
          const result = yield* persistence.save
          const ms = performance.now() - start
          return {
            ms,
            kind: result?.kind ?? null,
            records: result?.kind === "saved" ? result.records : 0,
            longTasks: yield* probes.longTasks
          }
        }),
      open: ({ id }) =>
        Effect.gen(function*() {
          const stage = yield* mount
          const opened = yield* probes.opening
          const outcome = yield* Effect.orDie(persistence.open(id))
          const openMs = performance.now() - opened
          const rect = host.getBoundingClientRect()
          engine.moveCamera({ x: 0, y: 0, zoom: Math.min(rect.width / 10_000, rect.height / 10_000) })
          const marks: { mirror?: number; tile?: number } = {}
          const wait = yield* waited(until(() => {
            const t = performance.now() - opened
            if (marks.mirror === undefined && stage["sync"].mirror.idle) marks.mirror = t
            if (marks.tile === undefined && stage.stats.tiles > 0) marks.tile = t
            return probes.firstPaint() > 0
          }, 15_000))
          return { kind: outcome.kind, openMs, firstPaint: probes.firstPaint(), wait, mode: stage.stats.mode, marks }
        }),
      transfer: ({ count, seed }) => transfer(count, seed),
      svgMatch: () => svgMatch,
      load: ({ shapes, canvas }) =>
        Effect.gen(function*() {
          yield* install({ name: "x", canvas, grid: emptyGrid, elements: shapes })
          const stage = yield* Effect.catchTag(stages.current, "NoStage", () => mount)
          return yield* waited(exact(stage, 20_000))
        }),
      bigPath: ({ knots, tall }) =>
        Effect.gen(function*() {
          yield* install({
            name: "big",
            canvas: { ...defaultCanvas, width: 10_000, height: tall },
            grid: emptyGrid,
            elements: [bigPathElement(knots)]
          })
          const stage = yield* mount
          const rect = host.getBoundingClientRect()
          const zoom = rect.width / (knots * 4 + 200)
          engine.moveCamera({ x: 0, y: 400 - rect.height / 2 / zoom + 30, zoom })
          yield* Effect.ignore(exact(stage, 20_000))
          engine.enterPoints("big")
          yield* frames(10)
          return { zoom: engine.camera.zoom, active: engine.session.points.active }
        }),
      zoomTo: ({ zoom, x, y }) =>
        Effect.gen(function*() {
          engine.moveCamera({ x, y, zoom })
          return yield* waited(exact(yield* stages.current, 20_000))
        }),
      settle: ({ timeoutMs }) => Effect.flatMap(stages.current, (stage) => polled(() => stage.stats.exact, timeoutMs)),
      layersReady: ({ timeoutMs }) =>
        Effect.gen(function*() {
          const stage = yield* stages.current
          yield* frames(2)
          return yield* waited(until(() => stage["plan"] !== "lift" || stage["layer"] !== null, timeoutMs))
        }),
      frame: () => frames(2),
      frameCount: () => withStage((stage) => stage.stats.frames),
      composes: () => probes.composes,
      resetProbes: () =>
        Effect.gen(function*() {
          const stage = yield* stages.current
          yield* probes.reset
          stage.stats.maxComposeMs = 0
        }),
      afterRelease: ({ timeoutMs }) =>
        Effect.gen(function*() {
          const stats = (yield* stages.current).stats
          const exactAfter = yield* waited(until(() => engine.session.gesture === null && !stats.holding && stats.exact, timeoutMs))
          const log = yield* probes.log
          return {
            releaseToShown: stats.releaseShownAt - stats.releaseAt,
            exactAfter,
            plan: stats.plan,
            lags: log.lags,
            frameGaps: log.frameGaps,
            maxCompose: stats.maxComposeMs,
            longTasks: log.longTasks,
            revision: engine.document.revision
          }
        }),
      revision: () => Effect.sync(() => engine.document.revision),
      selected: () => Effect.sync(() => engine.session.selection.size),
      select: ({ ids }) => Effect.sync(() => {
        engine.select({ kind: "set", ids })
      }),
      clearSelection: () => Effect.sync(() => {
        engine.select({ kind: "none" })
      }),
      selectScattered: ({ count, seed }) =>
        Effect.sync(() => {
          const view = engine.camera
          const rect = host.getBoundingClientRect()
          const pool = visibleRects().filter((element) => !element.locked)
          const rand = random(seed)
          const picked = new Map<Id, RectElement>()
          while (picked.size < Math.min(count, pool.length)) {
            const element = pool[Math.floor(rand() * pool.length)]
            picked.set(element.id, element)
          }
          engine.select({ kind: "set", ids: Array.from(picked.keys()) })
          const grab = Array.from(picked.values()).find(grabbable)
          if (grab === undefined) return null
          const at = centre(grab)
          return { count: picked.size, x: (at.x - view.x) * view.zoom + rect.left, y: (at.y - view.y) * view.zoom + rect.top }
        }),
      selectAll: () =>
        Effect.sync(() => {
          engine.select({ kind: "all" })
          const grab = visibleRects().find(grabbable)
          if (grab === undefined) return null
          const at = centre(grab)
          return toScreen(at.x, at.y)
        }),
      turnZone: () =>
        Effect.gen(function*() {
          const selection = engine.projections.get("selection")
          const box = selection.frame?.box ?? selection.box
          if (box === null) return null
          const stage = yield* stages.current
          const angle = selection.frame?.angle ?? 0
          const rect = host.getBoundingClientRect()
          const zoom = Math.min(2, Math.min(rect.width / box.width, rect.height / box.height) / 2)
          engine.moveCamera({ x: box.x + box.width / 2 - rect.width / 2 / zoom, y: box.y + box.height / 2 - rect.height / 2 / zoom, zoom })
          yield* Effect.ignore(exact(stage, 20_000))
          yield* frames(2)
          const cx = box.x + box.width / 2
          const cy = box.y + box.height / 2
          const out = 12 / engine.camera.zoom / Math.SQRT2
          const t = (angle * Math.PI) / 180
          const at = turnCorners
            .map(({ sx, sy }) => {
              const dx = sx * (box.width / 2 + out)
              const dy = sy * (box.height / 2 + out)
              return { x: cx + dx * Math.cos(t) - dy * Math.sin(t), y: cy + dx * Math.sin(t) + dy * Math.cos(t) }
            })
            .find((spot) => inView(spot.x, spot.y) && engine.pickHandle(spot) === null && engine.pickTurn(spot) !== null)
          if (at === undefined) return null
          const spot = toScreen(at.x, at.y)
          const middle = toScreen(cx, cy)
          return { x: spot.x, y: spot.y, cx: middle.x, cy: middle.y }
        }),
      screenOf: ({ x, y }) => Effect.sync(() => toScreen(x, y)),
      undo: () => Effect.sync(() => {
        engine.undo()
      }),
      exitPoints: () => Effect.sync(() => engine.exitPoints()),
      canvasWidth: () => Effect.sync(() => engine.document.canvas.width),
      history: () => Effect.sync(() => ({ undo: engine.history.undo.length, redo: engine.history.redo.length })),
      position: ({ id }) =>
        Effect.flatMap(elementOf(id), (element) =>
          element.type === "circle" ? Effect.fail(new NoElement({ id })) : Effect.succeed({ x: element.x, y: element.y })),
      textOf: ({ id }) =>
        Effect.flatMap(elementOf(id), (element) => element.type === "text" ? Effect.succeed(element.text) : Effect.fail(new NoElement({ id }))),
      ink: ({ box, color }) => withStage((stage) => inkOf(stage, box, color)),
      recordDrag: () => Effect.flatMap(stages.current, (stage) => drags.start(() => dragRecording(stage))),
      dragFrames: () => drags.take,
      recordTurn: () => Effect.flatMap(stages.current, (stage) => turns.start(() => turnRecording(stage, host))),
      turnFrames: () => turns.take,
      recordBlank: () => Effect.flatMap(stages.current, (stage) => blanks.start(() => blankRecording(stage))),
      blankCells: () => blanks.take,
      recordCoverage: () => Effect.flatMap(stages.current, (stage) => coverage.start(() => coverageRecording(stage, engine))),
      coverage: () => coverage.take,
      recordPuts: ({ id }) => Effect.flatMap(stages.current, (stage) => puts.start(() => putsRecording(stage, engine, id))),
      puts: () => puts.take,
      holdLiftTiles: () => Effect.flatMap(stages.current, (stage) => lift.start(() => liftHold(stage))),
      releaseLiftTiles: () => lift.take
    })
  }))
