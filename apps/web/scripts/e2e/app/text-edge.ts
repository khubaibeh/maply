import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearStage, cursorAt, stageOf } from "./ui.ts"

const settle = pause(200)

const words = "this text runs into the right edge of the canvas at all times".split(" ")

const Editor = Schema.Struct({ natural: Schema.Number, set: Schema.Number, right: Schema.Number })

const editor = (tab: Tab) =>
  tab.decode(
    Editor,
    `(() => {
    const t = document.querySelector(".stage-text")
    const h = t.style.height
    t.style.height = "0px"
    const n = t.scrollHeight
    t.style.height = h
    return { natural: n, set: parseFloat(h), right: t.getBoundingClientRect().right }
  })()`
  )

export const textEdgeChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* clearStage(tab)
    yield* tab.clickOn("[aria-label='Zoom to fit']")
    yield* settle
    const { at, box } = yield* stageOf(tab)
    yield* tab.move(at(100, 300))
    yield* settle
    const a = yield* cursorAt(tab)
    yield* tab.move(at(500, 300))
    yield* settle
    const b = yield* cursorAt(tab)
    const k = 400 / (b.x - a.x)
    const screen = (x: number, y: number) => ({ x: box.x + 100 + (x - a.x) * k, y: box.y + 300 + (y - a.y) * k })

    yield* tab.press("t")
    yield* tab.click(screen(1650, 300))
    yield* settle
    let drift = 0
    let right = 0
    for (const word of words) {
      yield* tab.type(`${word} `)
      const step = yield* editor(tab)
      drift = Math.max(drift, Math.abs(step.natural - step.set))
      right = Math.max(right, step.right)
    }
    const typed = yield* editor(tab)
    yield* tab.press("Escape")
    yield* settle
    yield* tab.press("v")
    const height = yield* tab.field("Height")
    const x = yield* tab.field("X position")
    const width = yield* tab.field("Width")
    const edge = screen(1920, 0).x
    yield* tab.doubleClick(screen(x + 10, (yield* tab.field("Y position")) + 10))
    yield* settle
    const again = yield* editor(tab)
    yield* tab.press("Escape")
    yield* settle
    yield* check(
      "the text editor wraps like the canvas and stays inside it",
      `worst line gap ${drift}px, editor right ${right.toFixed(1)} vs edge ${edge.toFixed(1)}, saved ${x} + ${width} high ${height} vs editor ${
        (typed.set / k).toFixed(1)
      }`,
      drift < 1 && right <= edge + 1 && x + width <= 1920 && Math.abs(height * k - typed.set) < 1
    )
    yield* check(
      "a reopened text fits its editor box",
      `box ${again.set}px for ${again.natural}px of text, saved ${(height * k).toFixed(1)}px`,
      Math.abs(again.set - again.natural) < 1 && Math.abs(again.set - height * k) < 1
    )
    yield* clearStage(tab)
  })
