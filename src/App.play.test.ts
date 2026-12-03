import "fake-indexeddb/auto"
import { HtmlLocator, HtmlPlay, TestGlobalEvents } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { App } from "./root.ts"

const imageTool = HtmlLocator.role("button", { name: "Image (I)" })
const bootCover = HtmlLocator.role("status", { name: "Opening mappd" })

const realPause = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

const eventually = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    for (let i = 0; i < 200; i++) {
      const exit = yield* Effect.exit(check)
      if (exit._tag === "Success") return exit.value
      yield* realPause
      yield* TestHost.settle
    }
    return yield* check
  })

it.layer(Layer.mergeAll(TestHost.layer(), TestGlobalEvents.layer), { buildPerTest: true })("App as a Play", (it) => {
  it.effect("double-click picks the image tool without locking it, and Escape on the document leaves it for Select", () =>
    Effect.gen(function*() {
      const play = yield* HtmlPlay.make(App, { initialTheme: "light", initialPanel: true, demo: null })
      yield* eventually(play.expect(imageTool).toBeDisabled(false))
      yield* TestClock.adjust("500 millis")
      yield* eventually(play.expect(bootCover).toBeAbsent())
      yield* play.fire(imageTool, "dblclick", { button: 0, x: 0, y: 0, shift: false, ctrl: false, alt: false, meta: false, pointerId: 1, pointerType: "mouse" })
      yield* play.expect(imageTool).toHaveAttributes({ "aria-pressed": "true", "aria-description": "" })
      const handled = yield* TestGlobalEvents.fire("document", "keydown", { key: "Escape" })
      assert.isTrue(handled)
      yield* play.expect(imageTool).toHaveAttributes({ "aria-pressed": "false" })
    }))
})
