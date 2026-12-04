import { Effect } from "effect"
import type { Corners, Frame, Shape } from "../../../src/harness/contract.ts"
import { check } from "../report.ts"
import { pause } from "../time.ts"
import { type HarnessPage, openHarness } from "./client.ts"

const shown = { locked: false, visible: true } as const

const solid = { stroke: "none", strokeWidth: 1, bindable: true } as const

const smallDoc: ReadonlyArray<Shape> = [
  { id: "e0", name: "rect_1", orderKey: "a0", ...shown, type: "rect", x: 60, y: 60, width: 300, height: 180, fill: "#c2410c", ...solid },
  { id: "e1", name: "rect_2", orderKey: "a1", ...shown, type: "rect", x: 500, y: 300, width: 90, height: 80, fill: "#2255ee", ...solid },
  { id: "e2", name: "circle_1", orderKey: "a2", ...shown, type: "circle", cx: 900, cy: 600, r: 80, fill: "#6b4f4f", ...solid },
  { id: "e3", name: "rect_3", orderKey: "a3", ...shown, type: "rect", x: 1200, y: 200, width: 140, height: 90, fill: "#00aa77", ...solid },
  { id: "e4", name: "rect_4", orderKey: "a4", ...shown, type: "rect", x: 1400, y: 700, width: 200, height: 150, fill: "#9b59b6", ...solid },
  { id: "e5", name: "rect_5", orderKey: "a5", ...shown, type: "rect", x: 1000, y: 100, width: 60, height: 60, fill: "#e5c07b", ...solid },
  {
    id: "e6",
    name: "text_1",
    orderKey: "a6",
    ...shown,
    type: "text",
    x: 1100,
    y: 450,
    width: 300,
    height: 40,
    text: "Hello world",
    fontSize: 32,
    fill: "#222222",
    bindable: false
  }
]

const loneText: ReadonlyArray<Shape> = [{
  id: "t0",
  name: "text_0",
  orderKey: "a0",
  ...shown,
  type: "text",
  x: 1650,
  y: 200,
  width: 270,
  height: 60,
  text: "this text runs into the right edge",
  fontSize: 24,
  fill: "#222222",
  bindable: false
}]

const stacked: ReadonlyArray<Shape> = [
  { id: "u0", name: "under", orderKey: "a0", ...shown, type: "rect", x: 100, y: 100, width: 300, height: 200, fill: "#c2410c", ...solid },
  { id: "u1", name: "over", orderKey: "a1", ...shown, type: "rect", x: 150, y: 150, width: 100, height: 80, fill: "#2255ee", ...solid }
]

const canvas: Frame = { x: 0, y: 0, width: 1920, height: 1080, color: "#ffffff" }

const spot = ({ harness }: HarnessPage, x0: number, y0: number, x1: number, y1: number) =>
  Effect.gen(function*() {
    const a = yield* harness.screenOf({ x: x0, y: y0 })
    const b = yield* harness.screenOf({ x: x1, y: y1 })
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y } satisfies Corners
  })

const wheelZoom = (page: HarnessPage, dpr: number) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    yield* harness.load({ shapes: smallDoc, canvas })
    yield* harness.zoomTo({ zoom: 0.6, x: -100, y: -100 })
    yield* pause(600)
    yield* harness.recordCoverage()
    yield* tab.move({ x: 700, y: 400 })
    yield* tab.keyDown("Control")
    for (let i = 0; i < 12; i++) {
      yield* tab.wheel(0, -60)
      yield* pause(16)
    }
    yield* pause(300)
    for (let i = 0; i < 14; i++) {
      yield* tab.wheel(0, 60)
      yield* pause(16)
    }
    yield* tab.keyUp("Control")
    yield* pause(800)
    const coverage = yield* harness.coverage()
    const torn = coverage.filter((odd) => odd.length > 0)
    yield* check(
      `wheel zoom draws every shape once at DPR ${dpr}`,
      `${torn.length} of ${coverage.length} frames off${torn.length > 0 ? `: ${(torn[0] ?? []).join(", ")}` : ""}`,
      coverage.length > 10 && torn.length === 0
    )
    yield* harness.zoomTo({ zoom: 0.6, x: -100, y: -100 })
    yield* pause(400)
  })

const cornerDrag = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    const centre = yield* harness.screenOf({ x: 210, y: 150 })
    yield* tab.click(centre)
    yield* pause(500)
    const corner = yield* harness.screenOf({ x: 360, y: 240 })
    yield* tab.move(corner)
    yield* tab.down
    for (let i = 1; i <= 12; i++) {
      yield* tab.move({ x: corner.x + i * 10, y: corner.y + i * 6 })
      yield* pause(16)
    }
    yield* harness.frame()
    const grown = yield* harness.ink({ box: { x0: corner.x + 8, y0: corner.y - 60, x1: corner.x + 100, y1: corner.y + 50 }, color: "#c2410c" })
    yield* tab.up
    yield* pause(300)
    yield* check("a corner drag draws the shape at its new size while dragging", `${(grown * 100).toFixed(0)}% of the new strip filled`, grown > 0.8)
    yield* harness.undo()
    yield* pause(300)
  })

const edgeStop = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    yield* harness.zoomTo({ zoom: 0.6, x: -100, y: -400 })
    yield* pause(300)
    const start = yield* harness.position({ id: "e5" })
    const grab = yield* harness.screenOf({ x: 1030, y: 130 })
    yield* tab.move(grab)
    yield* tab.down
    for (let i = 1; i <= 14; i++) {
      yield* tab.move({ x: grab.x, y: grab.y - i * 14 })
      yield* pause(16)
    }
    yield* harness.frame()
    const top = yield* harness.screenOf({ x: 1030, y: 0 })
    const pinned = yield* harness.ink({ box: { x0: top.x - 12, y0: top.y + 3, x1: top.x + 12, y1: top.y + 30 }, color: "#e5c07b" })
    for (let i = 13; i >= 0; i--) {
      yield* tab.move({ x: grab.x, y: grab.y - i * 14 })
      yield* pause(16)
    }
    yield* tab.up
    yield* pause(300)
    const end = yield* harness.position({ id: "e5" })
    yield* check(
      "a drag past the canvas edge stops at the edge, and back ends at the start",
      `start ${start.x}, ${start.y}, end ${end.x}, ${end.y}, ${(pinned * 100).toFixed(0)}% ink at the top edge mid-drag`,
      end.x === start.x && end.y === start.y && pinned > 0.8
    )
  })

const canvasEdge = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    const steps = harness.history().pipe(Effect.map(({ undo, redo }) => `${undo}/${redo}`))
    yield* harness.clearSelection()
    yield* harness.zoomTo({ zoom: 0.6, x: -100, y: -100 })
    yield* pause(300)
    const edge = yield* harness.screenOf({ x: 1920, y: 540 })
    const grip = { x: edge.x + 2, y: edge.y }
    const along = (i: number) => ({ x: edge.x + 2 - i * 12, y: edge.y })
    yield* tab.move(grip)
    yield* pause(100)
    const cursor = yield* tab.text("document.getElementById('host').style.cursor")
    yield* tab.down
    for (let i = 1; i <= 10; i++) yield* tab.move(along(i))
    yield* harness.frame()
    const pill = yield* tab.text("(() => { const p = document.querySelector('.stage-pill'); return p && !p.hidden ? p.textContent ?? '' : '' })()")
    yield* tab.up
    yield* pause(200)
    const wide = yield* harness.canvasWidth()
    yield* harness.undo()
    yield* pause(200)
    const back = yield* harness.canvasWidth()
    yield* check(
      "the canvas edge drags to a new width, with a size pill, and one undo restores it",
      `cursor ${cursor.includes("image-set") ? "main's" : cursor.slice(0, 20)}, pill "${pill}", width 1920 to ${wide}, undo ${back}`,
      wide === 1720 && pill.startsWith("1720") && back === 1920 && cursor.includes("image-set")
    )

    yield* harness.undo()
    yield* pause(100)
    const before = yield* steps
    yield* tab.move(grip)
    yield* tab.down
    for (let i = 1; i <= 6; i++) yield* tab.move(along(i))
    yield* tab.press("Escape")
    yield* tab.up
    yield* pause(200)
    const cancelled = { width: yield* harness.canvasWidth(), steps: yield* steps }
    yield* tab.move(grip)
    yield* tab.down
    for (let i = 1; i <= 6; i++) yield* tab.move(along(i))
    for (let i = 5; i >= 0; i--) yield* tab.move(along(i))
    yield* tab.up
    yield* pause(200)
    const backAgain = { width: yield* harness.canvasWidth(), steps: yield* steps }
    yield* check(
      "Escape on a canvas edge drag and a drag back to the start leave history alone",
      `undo/redo ${before}, after Escape ${cancelled.steps} width ${cancelled.width}, after out and back ${backAgain.steps} width ${backAgain.width}`,
      cancelled.width === 1920 && cancelled.steps === before && backAgain.steps === before && backAgain.width === 1920
    )
  })

const textEditing = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    const text = yield* harness.screenOf({ x: 1110, y: 470 })
    yield* tab.doubleClick(text)
    yield* pause(400)
    const box = yield* spot(page, 1100, 450, 1400, 490)
    const editing = yield* tab.flag("document.querySelector('.stage-text:not([hidden])') !== null")
    const ghost = yield* harness.ink({ box, color: "#222222" })
    yield* tab.press("End")
    yield* tab.type(" again")
    yield* tab.press("Escape")
    yield* pause(400)
    const drawn = yield* harness.ink({ box, color: "#222222" })
    const committed = yield* harness.textOf({ id: "e6" })
    yield* check(
      "text editing hides the canvas copy, and the commit draws it once",
      `editor ${editing}, canvas ink while editing ${(ghost * 100).toFixed(2)}%, after ${(drawn * 100).toFixed(2)}%, "${committed}"`,
      editing && ghost < 0.002 && drawn > 0.005 && committed === "Hello world again"
    )

    yield* harness.load({ shapes: loneText, canvas })
    yield* harness.zoomTo({ zoom: 0.6, x: -100, y: -100 })
    yield* pause(500)
    const lone = yield* harness.screenOf({ x: 1660, y: 210 })
    yield* tab.doubleClick(lone)
    yield* pause(400)
    yield* tab.type(" of the canvas")
    yield* harness.frame()
    const color = yield* tab.text("document.querySelector('.stage-text').style.color")
    const loneInk = yield* harness.ink({ box: yield* spot(page, 1650, 190, 1920, 400), color: "#222222" })
    yield* tab.press("Escape")
    yield* pause(300)
    yield* check(
      "editing the only text shows what you type and hides the old copy",
      `editor colour "${color}", old ink under the editor ${(loneInk * 100).toFixed(2)}%`,
      color !== "transparent" && color !== "" && loneInk < 0.002
    )
  })

const liftDrag = (page: HarnessPage) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    yield* harness.load({ shapes: stacked, canvas })
    yield* harness.zoomTo({ zoom: 0.6, x: -100, y: -100 })
    yield* harness.settle({ timeoutMs: 10_000 })
    yield* harness.holdLiftTiles()
    yield* harness.recordDrag()
    const grabAt = yield* harness.screenOf({ x: 200, y: 190 })
    yield* tab.move(grabAt)
    yield* tab.down
    for (let i = 1; i <= 10; i++) {
      yield* tab.move({ x: grabAt.x + i * 20, y: grabAt.y })
      yield* pause(16)
    }
    yield* harness.frame()
    const shift = 200 / 0.6
    const oldSpot = yield* spot(page, 160, 160, 240, 220)
    const newSpot = yield* spot(page, 160 + shift, 160, 240 + shift, 220)
    const mid = {
      ghost: yield* harness.ink({ box: oldSpot, color: "#2255ee" }),
      under: yield* harness.ink({ box: oldSpot, color: "#c2410c" }),
      moved: yield* harness.ink({ box: newSpot, color: "#2255ee" })
    }
    yield* tab.up
    yield* harness.frame()
    const after = { ghost: yield* harness.ink({ box: oldSpot, color: "#2255ee" }), moved: yield* harness.ink({ box: newSpot, color: "#2255ee" }) }
    const drawn = yield* harness.dragFrames()
    yield* harness.releaseLiftTiles()
    const frozen = drawn.filter((f) => f.moving && f.shown !== "live").length
    const moving = drawn.filter((f) => f.moving).length
    yield* check(
      "a drag on an unselected shape follows the pointer before its lift tiles land, with no copy at the start",
      `${frozen} of ${moving} moving frames still, start spot ${(mid.ghost * 100).toFixed(1)}% blue ${(mid.under * 100).toFixed(0)}% orange, new spot ${(mid.moved * 100).toFixed(0)}% blue, after release ${(after.ghost * 100).toFixed(1)}% and ${(after.moved * 100).toFixed(0)}%`,
      moving > 3 && frozen === 0 && mid.ghost < 0.01 && mid.under > 0.95 && mid.moved > 0.95 && after.ghost < 0.01 && after.moved > 0.95
    )
  })

const atDpr = (dpr: number) =>
  Effect.scoped(Effect.gen(function*() {
    const page = yield* openHarness({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr })
    yield* wheelZoom(page, dpr)
    if (dpr === 2) return
    yield* cornerDrag(page)
    yield* edgeStop(page)
    yield* canvasEdge(page)
    yield* textEditing(page)
    yield* liftDrag(page)
  }))

export const render = Effect.gen(function*() {
  for (const dpr of [1, 2]) yield* atDpr(dpr)
})
