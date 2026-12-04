import { Effect } from "effect"
import { check, note } from "../report.ts"
import { pause } from "../time.ts"
import { type HarnessPage, openLoudHarness } from "./client.ts"
import { drag, marqueeDrag, turnDrag } from "./probes.ts"

const settle = ({ harness }: HarnessPage) => harness.settle({ timeoutMs: 30_000 })

const pressDrags = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    let stillFrames = 0
    let movingFrames = 0
    let tries = 0
    for (let attempt = 0; attempt < 3; attempt++) {
      const grab = yield* harness.selectScattered({ count: 500, seed: attempt + 11 })
      yield* harness.clearSelection()
      if (grab === null) continue
      yield* settle(page)
      yield* harness.recordDrag()
      yield* tab.move(grab)
      yield* tab.down
      for (let i = 1; i <= 12; i++) {
        yield* tab.move({ x: grab.x + i * 8, y: grab.y + i * 3 })
        yield* pause(16)
      }
      yield* tab.up
      yield* pause(300)
      const drawn = yield* harness.dragFrames()
      yield* harness.undo()
      stillFrames += drawn.filter((f) => f.moving && f.shown !== "live" && f.shown !== "layer").length
      movingFrames += drawn.filter((f) => f.moving).length
      tries++
    }
    yield* harness.clearSelection()
    return { stillFrames, movingFrames, tries }
  })

const turnChecks = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { harness } = page
    yield* harness.zoomTo({ zoom: 0.5, x: 2000, y: 2000 })
    yield* harness.selectScattered({ count: 1, seed: 21 })
    const zone = yield* harness.turnZone()
    if (zone === null) yield* check("turn drag at 50k", "no turn zone", false)
    else {
      const moving = yield* turnDrag(page, "turn drag at 50k", zone, "committed")
      const still = moving.filter((frame) => frame.shown !== "live" && frame.shown !== "layer")
      yield* check(
        "turn drag at 50k leaves no copy at its start",
        `${still.length} still of ${moving.length} moving frames`,
        moving.length > 10 && still.length === 0
      )
      yield* harness.undo()
    }
    yield* harness.clearSelection()

    yield* harness.zoomTo({ zoom: 0.5, x: 2000, y: 2000 })
    const many = yield* harness.selectScattered({ count: 500, seed: 5 })
    const manyZone = many === null ? null : yield* harness.turnZone()
    if (many === null || manyZone === null) yield* check("turn drag above the live caps", "no turn zone", false)
    else {
      const moving = yield* turnDrag(page, "turn drag above the live caps", manyZone, "committed")
      const turned = moving.filter((frame) => frame.turned)
      const outlined = turned.filter((frame) => frame.outline).length
      const kinds = Array.from(new Set(turned.map((frame) => frame.shown))).join(", ")
      yield* check(
        "turn drag above the live caps shows a turned dashed outline",
        `${outlined} of ${turned.length} turned frames, shown ${kinds}, ${many.count} selected`,
        turned.length > 10 && outlined >= turned.length - 1 && many.count > 400
      )
      yield* harness.undo()
    }
    yield* harness.clearSelection()
  })

export const perf = (count: number) =>
  Effect.scoped(Effect.gen(function*() {
    const page = yield* openLoudHarness({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    const { tab, harness } = page
    yield* harness.clear()
    yield* page.reload

    const created = yield* harness.create({ count, seed: 7 })
    yield* check(`${count} create and save`, created.total, created.last === "saved" && created.total <= 1000)
    const moved = yield* harness.moveSave()
    const longest = Math.max(0, ...moved.longTasks)
    yield* check(`${count} move save`, moved.ms, moved.kind === "saved" && moved.ms <= 600)
    yield* check("move save longest task", longest, longest <= 50)

    yield* page.reload
    const opened = yield* harness.open({ id: created.id })
    yield* note(`  open: ${opened.kind}, raster ${opened.mode}, open ${opened.openMs.toFixed(1)} ms, marks ${JSON.stringify(opened.marks)}`)
    yield* check("load to first exact paint", opened.firstPaint, opened.kind === "opened" && opened.firstPaint > 0 && opened.firstPaint <= 1500)

    yield* harness.zoomTo({ zoom: 0.06, x: -600, y: -600 })
    yield* settle(page)
    yield* harness.recordBlank()
    yield* tab.move({ x: 640, y: 400 })
    yield* tab.keyDown("Control")
    for (let i = 0; i < 6; i++) {
      yield* tab.wheel(0, -100)
      yield* pause(16)
    }
    yield* tab.keyUp("Control")
    yield* pause(800)
    const blank = yield* harness.blankCells()
    yield* harness.zoomTo({ zoom: 0.5, x: 2000, y: 2000 })
    yield* settle(page)
    const press = yield* pressDrags(page)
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

    yield* turnChecks(page)

    yield* harness.zoomTo({ zoom: 0.5, x: 2000, y: 2000 })
    const scattered = yield* harness.selectScattered({ count: 500, seed: 3 })
    if (scattered === null) yield* check("scattered drag", "no grab point", false)
    else {
      yield* note(`  scattered selection: ${scattered.count}`)
      yield* drag(page, "scattered drag", scattered)
    }

    yield* harness.zoomTo({ zoom: 0.5, x: -100, y: 2000 })
    yield* marqueeDrag(page, "marquee with live outlines", yield* harness.screenOf({ x: -60, y: 2200 }), yield* harness.screenOf({ x: 500, y: 2800 }))
    yield* marqueeDrag(page, "marquee over about 1k", yield* harness.screenOf({ x: -60, y: 2200 }), yield* harness.screenOf({ x: 1340, y: 3600 }))
    yield* harness.zoomTo({ zoom: 0.06, x: -600, y: -600 })
    yield* marqueeDrag(page, "marquee over all", yield* harness.screenOf({ x: -400, y: -400 }), yield* harness.screenOf({ x: 10200, y: 10200 }))

    yield* harness.zoomTo({ zoom: 0.12, x: 0, y: 0 })
    const all = yield* harness.selectAll()
    if (all === null) yield* check("all drag", "no grab point", false)
    else yield* drag(page, "all drag", all)

    yield* harness.clearSelection()
    yield* tab.move({ x: 1, y: 1 })
    yield* pause(1000)
    const idleFrom = yield* harness.frameCount()
    yield* pause(2000)
    const idleFrames = (yield* harness.frameCount()) - idleFrom
    yield* check("idle stage frames over 2 s", String(idleFrames), idleFrames <= 4)
  }))
