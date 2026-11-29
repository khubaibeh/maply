import { HtmlScene } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { PlaceTip, placeTip, sideOf, type TipAnchor, TipLayer, TipLayerMessage, tipGap, tipMargin, TrackTips } from "./Tips.ts"

const room = { width: 1200, height: 800 }
const size = { width: 120, height: 22 }
const anchor = (over: Partial<TipAnchor>): TipAnchor => ({ text: "Hide", side: "down", x: 500, y: 300, width: 24, height: 24, ...over })

describe("placeTip", () => {
  it("centres below the anchor when there is room", () => {
    assert.deepStrictEqual(placeTip(anchor({}), size, room), { side: "down", left: 452, top: 324 + tipGap })
  })

  it("flips above when the bottom edge would cut it", () => {
    const spot = placeTip(anchor({ y: 770 }), size, room)
    assert.strictEqual(spot.side, "up")
    assert.strictEqual(spot.top, 770 - tipGap - size.height)
  })

  it("flips below when an up tip would leave the top", () => {
    assert.strictEqual(placeTip(anchor({ side: "up", y: 4 }), size, room).side, "down")
  })

  it("shifts along the edge so it never leaves the viewport", () => {
    assert.strictEqual(placeTip(anchor({ x: 2 }), size, room).left, tipMargin)
    assert.strictEqual(placeTip(anchor({ x: 1190, width: 8 }), size, room).left, room.width - size.width - tipMargin)
    assert.strictEqual(placeTip(anchor({ side: "down-end", x: 20 }), size, room).left, tipMargin)
  })

  it("flips a left tip to the right at the left edge", () => {
    const spot = placeTip(anchor({ side: "left", x: 40 }), size, room)
    assert.strictEqual(spot.side, "right")
    assert.strictEqual(spot.left, 40 + 24 + tipGap)
  })

  it("reads unknown sides as down", () => {
    assert.strictEqual(sideOf("sideways"), "down")
    assert.strictEqual(sideOf(undefined), "down")
    assert.strictEqual(sideOf("up-start"), "up-start")
  })
})

describe("TipLayer", () => {
  it.effect("story: keeps one tip at a time", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(TipLayer, {})
      s.send(TipLayerMessage.EnteredTip({ tip: anchor({}) }))
      assert.strictEqual(s.model.tip?.text, "Hide")
      s.send(TipLayerMessage.EnteredTip({ tip: anchor({ text: "Lock", x: 530 }) }))
      assert.strictEqual(s.model.tip?.text, "Lock")
      s.send(TipLayerMessage.LeftTip())
      assert.isNull(s.model.tip)
    }))

  it.effect("scene: shows the tracked tip in the top layer and places it next to its anchor", () =>
    Effect.gen(function*() {
      const tip = Locator.attr("role", "tooltip")
      const s = yield* HtmlScene.make(TipLayer, {})
      s.expectMount(TrackTips())
        .expect(tip).toBeAbsent()
        .mounted(TrackTips, { kind: "show", tip: anchor({ text: "Names with issues", side: "down-end" }) })
        .expect(tip).toHaveText("Names with issues")
        .expect(tip).toHaveAttributes({ popover: "manual" })
        .expectMount(PlaceTip({ x: 500, y: 300, width: 24, height: 24, side: "down-end" }))
        .mounted(TrackTips, { kind: "hide" })
        .expect(tip).toBeAbsent()
    }))
})
