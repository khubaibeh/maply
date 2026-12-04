import { Effect, Schema } from "effect"
import { check, note } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import {
  drag,
  DragFrames,
  Grab,
  harnessReady,
  marqueeDrag,
  openLoudHarness,
  plainCompose,
  PointSchema,
  screenOf,
  turnDrag,
  TurnZone
} from "./probes.ts"

const Created = Schema.Struct({
  id: Schema.String,
  total: Schema.Number,
  last: Schema.optional(Schema.String),
  longTasks: Schema.Array(Schema.Number)
})

const Moved = Schema.Struct({
  ms: Schema.Number,
  kind: Schema.NullOr(Schema.String),
  records: Schema.Number,
  longTasks: Schema.Array(Schema.Number)
})

const Opened = Schema.Struct({
  kind: Schema.String,
  openMs: Schema.Number,
  firstPaint: Schema.Number,
  wait: Schema.Number,
  mode: Schema.String,
  marks: Schema.Record(Schema.String, Schema.Number)
})

const NullableGrab = Schema.NullOr(PointSchema)

const exact = (tab: Tab) => tab.waitFor("harness.stage().stats.exact === true", 30_000)

const pressDrags = (tab: Tab) =>
  Effect.gen(function*() {
    let stillFrames = 0
    let movingFrames = 0
    let tries = 0
    for (let attempt = 0; attempt < 3; attempt++) {
      const grab = yield* tab.callAs(Grab, `harness.selectScattered(500, ${attempt + 11})`)
      yield* tab.call("harness.clearSelection()")
      if (grab === null) continue
      yield* exact(tab)
      yield* tab.call(`(() => {
        const s = harness.stage()
        window.dragFrames = []
        const compose = s.compose.bind(s)
        s.compose = () => {
          compose()
          dragFrames.push({ moving: s.transformPreview() !== null, shown: s.stats.shown })
        }
      })()`)
      yield* tab.move(grab)
      yield* tab.down
      for (let i = 1; i <= 12; i++) {
        yield* tab.move({ x: grab.x + i * 8, y: grab.y + i * 3 })
        yield* pause(16)
      }
      yield* tab.up
      yield* pause(300)
      const drawn = yield* tab.callAs(DragFrames, "dragFrames")
      yield* plainCompose(tab)
      yield* tab.call("harness.core().undo()")
      stillFrames += drawn.filter((f) => f.moving && f.shown !== "live" && f.shown !== "layer").length
      movingFrames += drawn.filter((f) => f.moving).length
      tries++
    }
    yield* tab.call("harness.clearSelection()")
    return { stillFrames, movingFrames, tries }
  })

const turnChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.call("harness.zoomTo(0.5, 2000, 2000)")
    yield* tab.call("harness.selectScattered(1, 21)")
    const zone = yield* tab.callAs(TurnZone, "harness.turnZone()")
    if (zone === null) yield* check("turn drag at 50k", "no turn zone", false)
    else {
      const moving = yield* turnDrag(tab, "turn drag at 50k", zone, "committed")
      const still = moving.filter((frame) => frame.shown !== "live" && frame.shown !== "layer")
      yield* check(
        "turn drag at 50k leaves no copy at its start",
        `${still.length} still of ${moving.length} moving frames`,
        moving.length > 10 && still.length === 0
      )
      yield* tab.call("harness.core().undo()")
    }
    yield* tab.call("harness.clearSelection()")

    yield* tab.call("harness.zoomTo(0.5, 2000, 2000)")
    const many = yield* tab.callAs(Grab, "harness.selectScattered(500, 5)")
    const manyZone = many === null ? null : yield* tab.callAs(TurnZone, "harness.turnZone()")
    if (many === null || manyZone === null) yield* check("turn drag above the live caps", "no turn zone", false)
    else {
      const moving = yield* turnDrag(tab, "turn drag above the live caps", manyZone, "committed")
      const turned = moving.filter((frame) => frame.turned)
      const outlined = turned.filter((frame) => frame.outline).length
      const kinds = Array.from(new Set(turned.map((frame) => frame.shown))).join(", ")
      yield* check(
        "turn drag above the live caps shows a turned dashed outline",
        `${outlined} of ${turned.length} turned frames, shown ${kinds}, ${many.count} selected`,
        turned.length > 10 && outlined >= turned.length - 1 && many.count > 400
      )
      yield* tab.call("harness.core().undo()")
    }
    yield* tab.call("harness.clearSelection()")
  })

export const perf = (count: number) =>
  Effect.scoped(Effect.gen(function*() {
    const tab = yield* openLoudHarness({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    yield* tab.call("harness.clear()")
    yield* tab.reload
    yield* harnessReady(tab)

    const created = yield* tab.callAs(Created, `harness.create(${count}, 7)`)
    yield* check(`${count} create and save`, created.total, created.last === "saved" && created.total <= 1000)
    const moved = yield* tab.callAs(Moved, "harness.moveSave()")
    const longest = Math.max(0, ...moved.longTasks)
    yield* check(`${count} move save`, moved.ms, moved.kind === "saved" && moved.ms <= 600)
    yield* check("move save longest task", longest, longest <= 50)

    yield* tab.reload
    yield* harnessReady(tab)
    const opened = yield* tab.callAs(Opened, `harness.open(${JSON.stringify(created.id)})`)
    yield* note(`  open: ${opened.kind}, raster ${opened.mode}, open ${opened.openMs.toFixed(1)} ms, marks ${JSON.stringify(opened.marks)}`)
    yield* check("load to first exact paint", opened.firstPaint, opened.kind === "opened" && opened.firstPaint > 0 && opened.firstPaint <= 1500)

    yield* tab.call("harness.zoomTo(0.06, -600, -600)")
    yield* exact(tab)
    yield* tab.call(`(() => {
      const s = harness.stage()
      window.blank = []
      const choose = s.choose.bind(s)
      s.choose = (range, variant, ox, oy) => {
        const plan = choose(range, variant, ox, oy)
        blank.push(plan.gaps)
        return plan
      }
    })()`)
    yield* tab.move({ x: 640, y: 400 })
    yield* tab.keyDown("Control")
    for (let i = 0; i < 6; i++) {
      yield* tab.wheel(0, -100)
      yield* pause(16)
    }
    yield* tab.keyUp("Control")
    yield* pause(800)
    const blank = yield* tab.callAs(Schema.Array(Schema.Number), "blank")
    yield* tab.call("harness.stage().choose = Object.getPrototypeOf(harness.stage()).choose.bind(harness.stage())")
    yield* tab.call("harness.zoomTo(0.5, 2000, 2000)")
    yield* exact(tab)
    const press = yield* pressDrags(tab)
    yield* check(
      "press and drag on an unselected shape at 50k moves it from the first frame",
      `${press.stillFrames} still of ${press.movingFrames} moving frames over ${press.tries} drags`,
      press.tries === 3 && press.movingFrames > 10 && press.stillFrames === 0
    )
    yield* check(
      "wheel zoom at 50k leaves no blank cells",
      `${blank.filter((gaps) => gaps > 0).length} of ${blank.length} frames with blank cells`,
      blank.length > 3 && blank.every((gaps) => gaps === 0)
    )

    yield* turnChecks(tab)

    yield* tab.call("harness.zoomTo(0.5, 2000, 2000)")
    const scattered = yield* tab.callAs(Grab, "harness.selectScattered(500, 3)")
    if (scattered === null) yield* check("scattered drag", "no grab point", false)
    else {
      yield* note(`  scattered selection: ${scattered.count}`)
      yield* drag(tab, "scattered drag", scattered)
    }

    yield* tab.call("harness.zoomTo(0.5, -100, 2000)")
    yield* marqueeDrag(tab, "marquee with live outlines", yield* screenOf(tab, -60, 2200), yield* screenOf(tab, 500, 2800))
    yield* marqueeDrag(tab, "marquee over about 1k", yield* screenOf(tab, -60, 2200), yield* screenOf(tab, 1340, 3600))
    yield* tab.call("harness.zoomTo(0.06, -600, -600)")
    yield* marqueeDrag(tab, "marquee over all", yield* screenOf(tab, -400, -400), yield* screenOf(tab, 10200, 10200))

    yield* tab.call("harness.zoomTo(0.12, 0, 0)")
    const all = yield* tab.callAs(NullableGrab, "harness.selectAll()")
    if (all === null) yield* check("all drag", "no grab point", false)
    else yield* drag(tab, "all drag", all)

    yield* tab.call("harness.clearSelection()")
    yield* tab.move({ x: 1, y: 1 })
    yield* pause(1000)
    const idleFrom = yield* tab.callAs(Schema.Number, "harness.frames()")
    yield* pause(2000)
    const idleFrames = (yield* tab.callAs(Schema.Number, "harness.frames()")) - idleFrom
    yield* check("idle stage frames over 2 s", String(idleFrames), idleFrames <= 4)
  }))
