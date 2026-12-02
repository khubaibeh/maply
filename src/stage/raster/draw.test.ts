import { describe, expect, it } from "vitest"
import type { ImageElement, RectElement, TextElement } from "../../domain/model.ts"
import { type Context2D, drawElement, noAssets } from "./draw.ts"

const recorder = () => {
  const calls: Array<{ readonly name: string; readonly args: ReadonlyArray<unknown> }> = []
  let matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
  const ctx = new Proxy({}, {
    get: (_, name: string) => {
      if (name === "getTransform") return () => matrix
      if (name === "setTransform") return (m: typeof matrix) => {
        calls.push({ name, args: [m] })
        matrix = m
      }
      if (name === "measureText") return (value: string) => ({ width: value.length * 10 })
      return (...args: ReadonlyArray<unknown>) => calls.push({ name, args })
    },
    set: () => true
  }) as unknown as Context2D
  return { ctx, calls }
}

const text: TextElement = {
  id: "t",
  orderKey: "a0",
  type: "text",
  name: "t",
  locked: false,
  visible: true,
  x: 100,
  y: 200,
  width: 120,
  height: 30,
  text: "hello",
  fontSize: 24,
  fill: "#000000",
  bindable: false,
  rotation: 180
}

describe("turned text draw", () => {
  it("draws text at 180° upside down in the same box", () => {
    const { ctx, calls } = recorder()
    drawElement(ctx, text, noAssets, 1)
    const turn = calls.find((call) => call.name === "transform")
    expect(turn?.args).toEqual([-1, 0, -0, -1, 320, 430])
    const glyphs = calls.find((call) => call.name === "fillText")
    expect(glyphs?.args).toEqual(["hello", 100, 200])
    const reset = calls.filter((call) => call.name === "setTransform")
    expect(reset.at(-1)?.args).toEqual([{ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }])
  })

  it("draws plain text with no transform", () => {
    const { ctx, calls } = recorder()
    const { rotation: _, ...plain } = text
    drawElement(ctx, plain, noAssets, 1)
    expect(calls.some((call) => call.name === "transform")).toBe(false)
  })
})

const points = (calls: ReadonlyArray<{ readonly name: string; readonly args: ReadonlyArray<unknown> }>) =>
  calls.filter((call) => call.name === "moveTo" || call.name === "lineTo").map((call) => (call.args as Array<number>).map((n) => Math.round(n * 100) / 100))

describe("turned flat draws", () => {
  const rect: RectElement = {
    id: "r",
    orderKey: "a0",
    type: "rect",
    name: "r",
    locked: false,
    visible: true,
    x: 0,
    y: 0,
    width: 40,
    height: 20,
    fill: "#123456",
    stroke: "#000000",
    strokeWidth: 2,
    bindable: true,
    rotation: 90
  }

  it("traces a turned rect about its centre with no transform", () => {
    const { ctx, calls } = recorder()
    drawElement(ctx, rect, noAssets, 1)
    expect(points(calls)).toEqual([[30, -10], [30, 30], [10, 30], [10, -10]])
    expect(calls.some((call) => call.name === "transform")).toBe(false)
    expect(calls.filter((call) => call.name === "fill" || call.name === "stroke").map((call) => call.name)).toEqual(["fill", "stroke"])
  })

  it("draws a far text as a turned bar about the text centre", () => {
    const { ctx, calls } = recorder()
    drawElement(ctx, { ...text, rotation: 90 }, noAssets, 0.1)
    expect(points(calls)).toEqual([[167.8, 155], [167.8, 275], [154.6, 275], [154.6, 155]])
    expect(calls.some((call) => call.name === "fillText" || call.name === "transform")).toBe(false)
  })

  it("draws a turned image with no pixels as a turned placeholder", () => {
    const { ctx, calls } = recorder()
    const image: ImageElement = {
      id: "i",
      orderKey: "a0",
      type: "image",
      name: "i",
      locked: false,
      visible: true,
      x: 0,
      y: 0,
      width: 40,
      height: 20,
      assetId: null,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      bindable: false,
      rotation: 90
    }
    drawElement(ctx, image, noAssets, 1)
    expect(points(calls)).toEqual([[30, -10], [30, 30], [10, 30], [10, -10], [30, -10], [10, 30], [30, 30], [10, -10]])
    expect(calls.some((call) => call.name === "transform")).toBe(false)
  })
})
