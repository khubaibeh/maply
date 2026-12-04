import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { type Corners, DragFrames, frame, inkOf, openHarness, plainCompose, PointSchema, screenOf } from "./probes.ts"

const smallDoc = `(() => {
  const base = (i, name) => ({ id: "e" + i, name, orderKey: "a" + i, locked: false, visible: true })
  return [
    { ...base(0, "rect_1"), type: "rect", x: 60, y: 60, width: 300, height: 180, fill: "#c2410c", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(1, "rect_2"), type: "rect", x: 500, y: 300, width: 90, height: 80, fill: "#2255ee", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(2, "circle_1"), type: "circle", cx: 900, cy: 600, r: 80, fill: "#6b4f4f", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(3, "rect_3"), type: "rect", x: 1200, y: 200, width: 140, height: 90, fill: "#00aa77", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(4, "rect_4"), type: "rect", x: 1400, y: 700, width: 200, height: 150, fill: "#9b59b6", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(5, "rect_5"), type: "rect", x: 1000, y: 100, width: 60, height: 60, fill: "#e5c07b", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(6, "text_1"), type: "text", x: 1100, y: 450, width: 300, height: 40, text: "Hello world", fontSize: 32, fill: "#222222", bindable: false }
  ]
})()`

const canvasFrame = `{ x: 0, y: 0, width: 1920, height: 1080, color: "#ffffff" }`

const spot = (tab: Tab, x0: number, y0: number, x1: number, y1: number) =>
  Effect.gen(function*() {
    const a = yield* screenOf(tab, x0, y0)
    const b = yield* screenOf(tab, x1, y1)
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y } satisfies Corners
  })

const canvasWidth = (tab: Tab) => tab.callAs(Schema.Number, "harness.core().document.canvas.width")

const wheelZoom = (tab: Tab, dpr: number) =>
  Effect.gen(function*() {
    yield* tab.call(`harness.load(${smallDoc}, ${canvasFrame})`)
    yield* tab.call("harness.zoomTo(0.6, -100, -100)")
    yield* pause(600)
    yield* tab.call(`(() => {
      const s = harness.stage(); const c = harness.core(); const ctx = s.canvas.getContext("2d")
      window.coverage = []
      const solid = [...c.document.byId.values()].filter((e) => e.type !== "text")
      const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
      const compose = s.compose.bind(s)
      s.compose = () => {
        compose()
        const view = c.camera; const k = view.zoom * s.dpr; const W = s.canvas.width; const H = s.canvas.height
        const data = ctx.getImageData(0, 0, W, H).data
        const odd = []
        for (const e of solid) {
          const box = e.type === "circle" ? { x0: e.cx - e.r, y0: e.cy - e.r, x1: e.cx + e.r, y1: e.cy + e.r } : { x0: e.x, y0: e.y, x1: e.x + e.width, y1: e.y + e.height }
          const sx0 = Math.ceil((box.x0 - view.x) * k), sy0 = Math.ceil((box.y0 - view.y) * k), sx1 = Math.floor((box.x1 - view.x) * k), sy1 = Math.floor((box.y1 - view.y) * k)
          if (sx0 < 0 || sy0 < 0 || sx1 > W || sy1 > H || sx1 - sx0 < 6 || sy1 - sy0 < 6) continue
          const want = rgb(e.fill); let hit = 0
          for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) { const i = (y * W + x) * 4; if (Math.abs(data[i] - want[0]) < 6 && Math.abs(data[i + 1] - want[1]) < 6 && Math.abs(data[i + 2] - want[2]) < 6) hit++ }
          const area = e.type === "circle" ? Math.PI * (e.r * k) ** 2 : (sx1 - sx0) * (sy1 - sy0)
          const ratio = hit / area
          if (ratio < 0.85 || ratio > 1.15) odd.push(e.name + " " + ratio.toFixed(2))
        }
        coverage.push(odd)
      }
    })()`)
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
    const coverage = yield* tab.callAs(Schema.Array(Schema.Array(Schema.String)), "coverage")
    const torn = coverage.filter((odd) => odd.length > 0)
    yield* check(
      `wheel zoom draws every shape once at DPR ${dpr}`,
      `${torn.length} of ${coverage.length} frames off${torn.length > 0 ? `: ${(torn[0] ?? []).join(", ")}` : ""}`,
      coverage.length > 10 && torn.length === 0
    )
    yield* plainCompose(tab)
    yield* tab.call("harness.zoomTo(0.6, -100, -100)")
    yield* pause(400)
  })

const cornerDrag = (tab: Tab) =>
  Effect.gen(function*() {
    const centre = yield* screenOf(tab, 210, 150)
    yield* tab.click(centre)
    yield* pause(500)
    const corner = yield* screenOf(tab, 360, 240)
    yield* tab.move(corner)
    yield* tab.down
    for (let i = 1; i <= 12; i++) {
      yield* tab.move({ x: corner.x + i * 10, y: corner.y + i * 6 })
      yield* pause(16)
    }
    yield* frame(tab)
    const grown = yield* inkOf(tab, { x0: corner.x + 8, y0: corner.y - 60, x1: corner.x + 100, y1: corner.y + 50 }, "#c2410c")
    yield* tab.up
    yield* pause(300)
    yield* check("a corner drag draws the shape at its new size while dragging", `${(grown * 100).toFixed(0)}% of the new strip filled`, grown > 0.8)
    yield* tab.call("harness.core().undo()")
    yield* pause(300)
  })

const edgeStop = (tab: Tab) =>
  Effect.gen(function*() {
    const position = "(() => { const e = harness.core().document.byId.get('e5'); return { x: e.x, y: e.y } })()"
    yield* tab.call("harness.zoomTo(0.6, -100, -400)")
    yield* pause(300)
    const start = yield* tab.callAs(PointSchema, position)
    const grab = yield* screenOf(tab, 1030, 130)
    yield* tab.move(grab)
    yield* tab.down
    for (let i = 1; i <= 14; i++) {
      yield* tab.move({ x: grab.x, y: grab.y - i * 14 })
      yield* pause(16)
    }
    yield* frame(tab)
    const top = yield* screenOf(tab, 1030, 0)
    const pinned = yield* inkOf(tab, { x0: top.x - 12, y0: top.y + 3, x1: top.x + 12, y1: top.y + 30 }, "#e5c07b")
    for (let i = 13; i >= 0; i--) {
      yield* tab.move({ x: grab.x, y: grab.y - i * 14 })
      yield* pause(16)
    }
    yield* tab.up
    yield* pause(300)
    const end = yield* tab.callAs(PointSchema, position)
    yield* check(
      "a drag past the canvas edge stops at the edge, and back ends at the start",
      `start ${start.x}, ${start.y}, end ${end.x}, ${end.y}, ${(pinned * 100).toFixed(0)}% ink at the top edge mid-drag`,
      end.x === start.x && end.y === start.y && pinned > 0.8
    )
  })

const canvasEdge = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.call("harness.clearSelection()")
    yield* tab.call("harness.zoomTo(0.6, -100, -100)")
    yield* pause(300)
    const edge = yield* screenOf(tab, 1920, 540)
    const grip = { x: edge.x + 2, y: edge.y }
    const along = (i: number) => ({ x: edge.x + 2 - i * 12, y: edge.y })
    yield* tab.move(grip)
    yield* pause(100)
    const cursor = yield* tab.callAs(Schema.String, "document.getElementById('host').style.cursor")
    yield* tab.down
    for (let i = 1; i <= 10; i++) yield* tab.move(along(i))
    yield* frame(tab)
    const pill = yield* tab.callAs(Schema.String, "(() => { const p = document.querySelector('.stage-pill'); return p && !p.hidden ? p.textContent : '' })()")
    yield* tab.up
    yield* pause(200)
    const wide = yield* canvasWidth(tab)
    yield* tab.call("harness.core().undo()")
    yield* pause(200)
    const back = yield* canvasWidth(tab)
    yield* check(
      "the canvas edge drags to a new width, with a size pill, and one undo restores it",
      `cursor ${cursor.includes("image-set") ? "main's" : cursor.slice(0, 20)}, pill "${pill}", width 1920 to ${wide}, undo ${back}`,
      wide === 1720 && pill.startsWith("1720") && back === 1920 && cursor.includes("image-set")
    )

    const steps = "(() => { const h = harness.core().history; return h.undo.length + '/' + h.redo.length })()"
    yield* tab.call("harness.core().undo()")
    yield* pause(100)
    const before = yield* tab.callAs(Schema.String, steps)
    yield* tab.move(grip)
    yield* tab.down
    for (let i = 1; i <= 6; i++) yield* tab.move(along(i))
    yield* tab.press("Escape")
    yield* tab.up
    yield* pause(200)
    const cancelled = { width: yield* canvasWidth(tab), steps: yield* tab.callAs(Schema.String, steps) }
    yield* tab.move(grip)
    yield* tab.down
    for (let i = 1; i <= 6; i++) yield* tab.move(along(i))
    for (let i = 5; i >= 0; i--) yield* tab.move(along(i))
    yield* tab.up
    yield* pause(200)
    const backAgain = { width: yield* canvasWidth(tab), steps: yield* tab.callAs(Schema.String, steps) }
    yield* check(
      "Escape on a canvas edge drag and a drag back to the start leave history alone",
      `undo/redo ${before}, after Escape ${cancelled.steps} width ${cancelled.width}, after out and back ${backAgain.steps} width ${backAgain.width}`,
      cancelled.width === 1920 && cancelled.steps === before && backAgain.steps === before && backAgain.width === 1920
    )
  })

const textEditing = (tab: Tab) =>
  Effect.gen(function*() {
    const text = yield* screenOf(tab, 1110, 470)
    yield* tab.doubleClick(text)
    yield* pause(400)
    const box = yield* spot(tab, 1100, 450, 1400, 490)
    const editing = yield* tab.callAs(Schema.Boolean, "document.querySelector('.stage-text:not([hidden])') !== null")
    const ghost = yield* inkOf(tab, box, "#222222")
    yield* tab.press("End")
    yield* tab.type(" again")
    yield* tab.press("Escape")
    yield* pause(400)
    const shown = yield* inkOf(tab, box, "#222222")
    const committed = yield* tab.callAs(Schema.String, "harness.core().document.byId.get('e6').text")
    yield* check(
      "text editing hides the canvas copy, and the commit draws it once",
      `editor ${editing}, canvas ink while editing ${(ghost * 100).toFixed(2)}%, after ${(shown * 100).toFixed(2)}%, "${committed}"`,
      editing && ghost < 0.002 && shown > 0.005 && committed === "Hello world again"
    )

    yield* tab.call(`harness.load([{ id: "t0", name: "text_0", orderKey: "a0", locked: false, visible: true, type: "text", x: 1650, y: 200, width: 270, height: 60, text: "this text runs into the right edge", fontSize: 24, fill: "#222222", bindable: false }], ${canvasFrame})`)
    yield* tab.call("harness.zoomTo(0.6, -100, -100)")
    yield* pause(500)
    const lone = yield* screenOf(tab, 1660, 210)
    yield* tab.doubleClick(lone)
    yield* pause(400)
    yield* tab.type(" of the canvas")
    yield* frame(tab)
    const typed = yield* tab.callAs(Schema.Struct({ color: Schema.String }), "({ color: document.querySelector('.stage-text').style.color })")
    const loneBox = {
      x0: (yield* screenOf(tab, 1650, 190)).x,
      y0: (yield* screenOf(tab, 1650, 190)).y,
      x1: (yield* screenOf(tab, 1920, 0)).x,
      y1: (yield* screenOf(tab, 1920, 400)).y
    }
    const loneInk = yield* inkOf(tab, loneBox, "#222222")
    yield* tab.press("Escape")
    yield* pause(300)
    yield* check(
      "editing the only text shows what you type and hides the old copy",
      `editor colour "${typed.color}", old ink under the editor ${(loneInk * 100).toFixed(2)}%`,
      typed.color !== "transparent" && typed.color !== "" && loneInk < 0.002
    )
  })

const liftDrag = (tab: Tab) =>
  Effect.gen(function*() {
    const pair = `[
      { id: "u0", name: "under", orderKey: "a0", locked: false, visible: true, type: "rect", x: 100, y: 100, width: 300, height: 200, fill: "#c2410c", stroke: "none", strokeWidth: 1, bindable: true },
      { id: "u1", name: "over", orderKey: "a1", locked: false, visible: true, type: "rect", x: 150, y: 150, width: 100, height: 80, fill: "#2255ee", stroke: "none", strokeWidth: 1, bindable: true }
    ]`
    yield* tab.call(`harness.load(${pair}, ${canvasFrame})`)
    yield* tab.call("harness.zoomTo(0.6, -100, -100)")
    yield* tab.waitFor("harness.stage().stats.exact === true", 10_000)
    yield* tab.call(`(() => {
      const s = harness.stage()
      window.liftSend = s.sync.port.send.bind(s.sync.port)
      s.sync.port.send = (message, transfer) => message.kind === "tiles" && message.variant > 0 ? undefined : liftSend(message, transfer)
      window.dragFrames = []
      const compose = s.compose.bind(s)
      s.compose = () => {
        compose()
        dragFrames.push({ moving: s.transformPreview() !== null, shown: s.stats.shown })
      }
    })()`)
    const grabAt = yield* screenOf(tab, 200, 190)
    yield* tab.move(grabAt)
    yield* tab.down
    for (let i = 1; i <= 10; i++) {
      yield* tab.move({ x: grabAt.x + i * 20, y: grabAt.y })
      yield* pause(16)
    }
    yield* frame(tab)
    const shift = 200 / 0.6
    const oldSpot = yield* spot(tab, 160, 160, 240, 220)
    const newSpot = yield* spot(tab, 160 + shift, 160, 240 + shift, 220)
    const mid = {
      ghost: yield* inkOf(tab, oldSpot, "#2255ee"),
      under: yield* inkOf(tab, oldSpot, "#c2410c"),
      moved: yield* inkOf(tab, newSpot, "#2255ee")
    }
    yield* tab.up
    yield* frame(tab)
    const after = { ghost: yield* inkOf(tab, oldSpot, "#2255ee"), moved: yield* inkOf(tab, newSpot, "#2255ee") }
    const drawn = yield* tab.callAs(DragFrames, "dragFrames")
    yield* tab.call(`(() => {
      const s = harness.stage()
      s.sync.port.send = liftSend
      s.compose = Object.getPrototypeOf(s).compose.bind(s)
      s.sync.requested.clear()
      s.wake()
    })()`)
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
    const tab = yield* openHarness({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr })
    yield* wheelZoom(tab, dpr)
    if (dpr === 2) return
    yield* cornerDrag(tab)
    yield* edgeStop(tab)
    yield* canvasEdge(tab)
    yield* textEditing(tab)
    yield* liftDrag(tab)
  }))

export const render = Effect.gen(function*() {
  for (const dpr of [1, 2]) yield* atDpr(dpr)
})
